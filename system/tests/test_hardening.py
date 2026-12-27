"""HTTP layer and input hardening: keep-alive body draining, HEAD, 405, malformed input -> 400,
data that trainees must never see, the backup CLI, the throttle, the sanitiser and db.tx."""
import contextlib
import io
import json
import os
import socket
import sqlite3
import tempfile
import threading
import unittest

import helpers

DATA = helpers.fresh_data_dir()

from onboarding import __main__ as onb_main  # noqa: E402
from onboarding import config, db, sanitize, security  # noqa: E402

S = None


def setUpModule():
    global S
    S = helpers.Server(DATA)


def tearDownModule():
    S.stop()


def raw_exchange(payload, timeout=10):
    """Send raw bytes on one connection and read until the server closes it (or goes quiet)."""
    s = socket.create_connection(("127.0.0.1", S.port), timeout=timeout)
    try:
        s.sendall(payload)
        s.settimeout(1.5)
        chunks = []
        while True:
            try:
                b = s.recv(65536)
            except socket.timeout:
                break
            if not b:
                break
            chunks.append(b)
        return b"".join(chunks)
    finally:
        s.close()


def responses(data):
    """Split raw HTTP/1.1 responses (Content-Length framed). Returns [(status, headers, body)]."""
    out = []
    while data:
        head, sep, rest = data.partition(b"\r\n\r\n")
        if not sep:
            raise AssertionError("trailing garbage: %r" % data[:200])
        lines = head.decode("latin-1").split("\r\n")
        status = int(lines[0].split()[1])
        hdrs = {}
        for ln in lines[1:]:
            k, _, v = ln.partition(":")
            hdrs[k.strip().lower()] = v.strip()
        n = int(hdrs.get("content-length", "0"))
        out.append((status, hdrs, rest[:n] if n else b""))
        data = rest[n:]
    return out


def req(method, path, body=b"", headers=None):
    h = {"Host": "x"}
    h.update(headers or {})
    if body or method in ("POST", "PUT", "PATCH"):
        h.setdefault("Content-Length", str(len(body)))
    return ("%s %s HTTP/1.1\r\n" % (method, path)).encode() + \
        "".join("%s: %s\r\n" % kv for kv in h.items()).encode() + b"\r\n" + body


class HttpLayerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.admin = helpers.admin_client(S.base)
        uid, pw = helpers.create_user(cls.admin, "http.t1")
        cls.t1 = helpers.activate(S.base, "http.t1", pw)

    def test_keep_alive_body_is_drained_when_handler_ignores_it(self):
        # the handler of /start never reads its body; the body looks like a second request
        smuggled = b"GET /api/nothing-here HTTP/1.1\r\nHost: x\r\n\r\n"
        cookie = "onb_session=%s" % self.t1.cookie
        data = raw_exchange(req("POST", "/api/my/task/performance-1/start", smuggled, {"X-ONB": "1", "Cookie": cookie}) +
                            req("GET", "/api/me", headers={"Cookie": cookie, "Connection": "close"}))
        rs = responses(data)
        self.assertEqual([r[0] for r in rs], [200, 200], data[:600])
        self.assertEqual(json.loads(rs[1][2])["user"]["username"], "http.t1")

    def test_keep_alive_body_drained_on_auth_failure(self):
        smuggled = b"GET /api/nothing-here HTTP/1.1\r\nHost: x\r\n\r\n"
        data = raw_exchange(req("POST", "/api/notifications/read", smuggled, {"X-ONB": "1"}) +
                            req("GET", "/healthz", headers={"Connection": "close"}))
        rs = responses(data)
        self.assertEqual([r[0] for r in rs], [401, 200])
        self.assertEqual(rs[1][2], b"ok")

    def test_static_get_with_body_closes_connection(self):
        smuggled = b"GET /api/nothing-here HTTP/1.1\r\nHost: x\r\n\r\n"
        data = raw_exchange(req("GET", "/healthz", smuggled, {"Content-Length": str(len(smuggled))}) +
                            req("GET", "/healthz"))
        rs = responses(data)
        self.assertEqual(len(rs), 1, "the body is never parsed as a request")
        self.assertEqual(rs[0][1].get("connection"), "close")

    def test_chunked_body_refused_and_closed(self):
        body = b"5\r\nhello\r\n0\r\n\r\n"
        data = raw_exchange(req("POST", "/api/login", body, {"X-ONB": "1", "Transfer-Encoding": "chunked",
                                                             "Content-Length": None}).replace(b"Content-Length: None\r\n", b"") +
                            req("GET", "/healthz"))
        rs = responses(data)
        self.assertEqual(len(rs), 1)
        self.assertEqual(rs[0][0], 411)
        self.assertEqual(rs[0][1].get("connection"), "close")

    def test_bad_content_length(self):
        for v in ("abc", "-5", "99999999999999999999"):
            data = raw_exchange(req("POST", "/api/login", b"", {"X-ONB": "1", "Content-Length": v}))
            rs = responses(data)
            self.assertIn(rs[0][0], (400, 413), v)

    def test_head_sends_no_body(self):
        cookie = "onb_session=%s" % self.t1.cookie
        for path, hdr in (("/", {}), ("/static/core.js", {}), ("/api/me", {"Cookie": cookie}), ("/api/me", {}),
                          ("/healthz", {})):
            data = raw_exchange(req("HEAD", path, headers=hdr) + req("GET", "/healthz", headers={"Connection": "close"}))
            head, _, rest = data.partition(b"\r\n\r\n")
            self.assertTrue(rest.startswith(b"HTTP/1.1 200"), (path, rest[:80]))
            self.assertTrue(rest.endswith(b"ok"), path)
            n = [ln for ln in head.split(b"\r\n") if ln.lower().startswith(b"content-length:")]
            self.assertTrue(n, path)

    def test_post_to_non_api_is_405(self):
        for m, p in (("POST", "/"), ("PUT", "/static/core.js"), ("DELETE", "/index.html"), ("PATCH", "/healthz")):
            st, hdrs, b = helpers.Client(S.base).raw(m, p, {})
            self.assertEqual(st, 405, (m, p))
            self.assertIn("GET", hdrs.get("Allow", ""))

    def test_static_paths(self):
        c = helpers.Client(S.base)
        for p in ("/static/../api.py", "/static/%2e%2e/api.py", "/static/", "/static/x%00y", "/etc/passwd",
                  "/static/..%2f..%2fconfig.py", "/static/a\\b"):
            st, _, _ = c.raw("GET", p)
            self.assertEqual(st, 404, p)
        st, hdrs, _ = c.raw("GET", "/static/core.js")
        self.assertEqual(st, 200)
        self.assertEqual(hdrs.get("X-Content-Type-Options"), "nosniff")

    def test_malformed_cookie_and_json(self):
        c = helpers.Client(S.base)
        st, _, _ = c.raw("GET", "/api/me", headers={"Cookie": 'onb_session="\\x\\"; ;;=;;bad key=1; \x7f'})
        self.assertEqual(st, 401)
        deep = ("[" * 100000 + "]" * 100000).encode()
        data = raw_exchange(req("POST", "/api/login", deep, {"X-ONB": "1", "Connection": "close"}))
        self.assertEqual(responses(data)[0][0], 400)
        data = raw_exchange(req("POST", "/api/login", b"\xff\xfe{", {"X-ONB": "1", "Connection": "close"}))
        self.assertEqual(responses(data)[0][0], 400)
        st, b = c.post("/api/login", None)
        self.assertEqual(st, 401)

    def test_forwarded_for_uses_right_most_hop(self):
        c = helpers.Client(S.base)
        st, _ = c.call("POST", "/api/login", {"username": "nobody-xff", "password": "x"},
                       headers={"X-Forwarded-For": "6.6.6.6, 10.1.2.3"})
        self.assertEqual(st, 401)
        r = db.q1("SELECT ip FROM audit_log WHERE action='login.fail' AND detail LIKE '%nobody-xff%' ORDER BY id DESC")
        self.assertEqual(r["ip"], "10.1.2.3", "the left-most entry is client supplied")

    def test_trusted_hops_setting(self):
        old = config.TRUSTED_HOPS
        config.TRUSTED_HOPS = 2
        try:
            helpers.Client(S.base).call("POST", "/api/login", {"username": "nobody-hops", "password": "x"},
                                        headers={"X-Forwarded-For": "6.6.6.6, 10.7.7.7, 172.16.0.1"})
            helpers.Client(S.base).call("POST", "/api/login", {"username": "nobody-hops1", "password": "x"},
                                        headers={"X-Forwarded-For": "10.8.8.8"})
        finally:
            config.TRUSTED_HOPS = old
        r = db.q1("SELECT ip FROM audit_log WHERE action='login.fail' AND detail LIKE '%nobody-hops\"%' ORDER BY id DESC")
        self.assertEqual(r["ip"], "10.7.7.7")
        r = db.q1("SELECT ip FROM audit_log WHERE action='login.fail' AND detail LIKE '%nobody-hops1%' ORDER BY id DESC")
        self.assertEqual(r["ip"], "10.8.8.8", "fewer entries than hops: the left-most there is")

    def test_password_change_is_throttled(self):
        uid, pw = helpers.create_user(self.admin, "http.pw")
        c = helpers.activate(S.base, "http.pw", pw)
        good = helpers.NEW_PW % "http.pw"
        try:
            for i in range(8):
                st, b = c.post("/api/me/password", {"current": "wrong-%d" % i, "new": "Another-pass-77"})
                self.assertEqual(st, 400, b)
            st, b = c.post("/api/me/password", {"current": good, "new": "Another-pass-77"})
            self.assertEqual(st, 429, b)
        finally:
            security.throttle.fails.clear()
        self.assertEqual(c.post("/api/me/password", {"current": good, "new": "Another-pass-77"})[0], 200)

    def test_spoofed_forwarded_for_does_not_escape_ip_throttle(self):
        security.throttle.fails.clear()
        try:
            for i in range(8):
                c = helpers.Client(S.base)
                c.call("POST", "/api/login", {"username": "spoof%d" % i, "password": "x"},
                       headers={"X-Forwarded-For": "1.1.1.%d, 10.9.9.9" % i})
            st, _ = helpers.Client(S.base).call("POST", "/api/login", {"username": "spoof99", "password": "x"},
                                                headers={"X-Forwarded-For": "2.2.2.2, 10.9.9.9"})
            self.assertEqual(st, 429)
        finally:
            security.throttle.fails.clear()

    def test_timing_safe_login_path_runs(self):
        calls = []
        real = security.check_password

        def spy(pw, stored):
            calls.append(stored)
            return real(pw, stored)
        security.check_password = spy
        try:
            st, b = helpers.Client(S.base).login("no-such-user-at-all", "whatever-pass-1")
        finally:
            security.check_password = real
        self.assertEqual(st, 401)
        self.assertEqual(calls, [security.dummy_hash()], "an unknown user still costs one full hash")
        self.assertTrue(security.dummy_hash().startswith("pbkdf2_sha256$"))
        self.assertFalse(real("anything", security.dummy_hash()))


class MalformedInputTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.admin = helpers.admin_client(S.base)
        cls.manager = cls.admin  # the manager is the one חופף
        cls.t_id, pw = helpers.create_user(cls.admin, "mal.t1")
        cls.t1 = helpers.activate(S.base, "mal.t1", pw)
        cls.t2_id, pw = helpers.create_user(cls.admin, "mal.t2")
        cls.t2 = helpers.activate(S.base, "mal.t2", pw)
        st, b = cls.t1.post("/api/submissions", {"task_id": "performance-1", "body": "first"})
        assert st == 200, b
        cls.sid = b["id"]

    def assert400(self, res, what=""):
        st, b = res
        self.assertEqual(st, 400, (what, b))
        self.assertIn("error", b)

    def files_on_disk(self):
        d = config.files_dir()
        return sorted(os.listdir(d)) if os.path.isdir(d) else []

    def test_submission_files_and_body_shapes(self):
        before = self.files_on_disk()
        good = {"name": "a.txt", "mime": "text/plain", "data": helpers.b64(b"hello")}
        for files in (["x"], [5], [None], [{"name": "a", "data": 5}], [{"name": "a", "data": ["x"]}],
                      [{"name": "a", "data": "!!!notbase64"}], "abc", {"name": "a"}, [good] * 6,
                      [good, {"name": "b", "data": ""}], [good, "x"]):
            self.assert400(self.t1.post("/api/submissions", {"task_id": "capacity-1", "body": "x", "files": files}), files)
        for body in (5, ["x"], {"a": 1}, True):
            self.assert400(self.t1.post("/api/submissions", {"task_id": "capacity-1", "body": body}), body)
        self.assertEqual(self.files_on_disk(), before, "a refused submission leaves no files behind")
        self.assertEqual(self.t1.post("/api/submissions", {"task_id": "nope", "body": "x"})[0], 404)

    def test_upload_mime_and_name_are_normalised(self):
        st, b = self.t1.post("/api/submissions", {"task_id": "capacity-1", "body": "f", "files": [
            {"name": "../../etc/passwd\r\nX: y", "mime": "text/html\r\nSet-Cookie: a=b", "data": helpers.b64(b"<script>x</script>")},
            {"name": "pic.png", "mime": "IMAGE/PNG", "data": helpers.b64(b"\x89PNG....")}]})
        self.assertEqual(st, 200, b)
        st, sub = self.t1.get("/api/submissions/%d" % b["id"])
        f1, f2 = sub["files"]
        self.assertNotIn("/", f1["name"])
        self.assertNotIn("\n", f1["name"])
        self.assertEqual(f1["mime"], "application/octet-stream")
        self.assertEqual(f2["mime"], "image/png")
        st, hdrs, raw = self.t1.raw("GET", "/api/files/%d" % f1["id"])
        self.assertEqual(st, 200)
        self.assertEqual(hdrs["Content-Type"], "application/octet-stream")
        self.assertTrue(hdrs["Content-Disposition"].startswith("attachment;"))
        self.assertIn("sandbox", hdrs["Content-Security-Policy"])
        st, hdrs, raw = self.t1.raw("GET", "/api/files/%d" % f2["id"])
        self.assertTrue(hdrs["Content-Disposition"].startswith("inline;"))
        self.assertEqual(hdrs["Content-Type"], "image/png")
        # another trainee: no such file, no such submission (same answer as a missing id)
        self.assertEqual(self.t2.get("/api/files/%d" % f1["id"])[0], 404)
        self.assertEqual(self.t2.get("/api/submissions/%d" % b["id"])[0], 404)
        self.assertEqual(self.t2.post("/api/submissions/%d/comments" % b["id"], {"body": "x"})[0], 404)

    def test_bad_ids_in_paths_and_query(self):
        for p in ("/api/submissions/abc", "/api/submissions/1.5", "/api/submissions/99999999999999999999999",
                  "/api/drills/abc", "/api/outline?user=abc", "/api/submissions?user=x"):
            st, b = self.manager.get(p)
            self.assertIn(st, (400, 404), (p, b))
        for p in ("/api/gameday/runs/abc", "/api/gameday/runs?before=x", "/api/admin/audit?before=zz",
                  "/api/manager/trainee/abc", "/api/chapter/start?user=abc", "/api/task/performance-1?user=-1"):
            st, b = self.admin.get(p)
            self.assertIn(st, (400, 404), (p, b))
        self.assertEqual(self.t1.get("/api/files/abc")[0], 404)
        self.assertEqual(self.t1.get("/api/files/99999999999999999999999")[0], 404)
        self.assert400(self.manager.post("/api/gameday/faults/abc/dismiss", {"note": "x"}))
        self.assert400(self.t1.post("/api/submissions/abc/comments", {"body": "x"}))

    def test_account_field_validation(self):
        for v in (None, 5, ["abc"], {"a": 1}, True, "", "ab"):
            st, b = self.admin.post("/api/users", {"username": "mal.new", "display_name": "x", "password": v})
            self.assertEqual(st, 400, (v, b))
            self.assert400(self.admin.post("/api/users/%d/password" % self.t_id, {"password": v}), v)
        for v in (5, "x", [True], {"a": 1}):
            self.assert400(self.admin.patch("/api/users/%d" % self.t_id, {"active": v}), v)
        self.assert400(self.admin.patch("/api/users/%d" % self.t_id, {"mentor_id": 3}), "no mentor field any more")
        self.assert400(self.admin.patch("/api/manager/trainee/%d" % self.t_id, {"start_date": "2026-13-45"}))
        self.assert400(self.admin.patch("/api/manager/trainee/%d" % self.t_id, {"start_date": 5}))
        self.assertEqual(self.admin.post("/api/users/abc/password", {"password": "abc"})[0], 400)
        self.assertEqual(self.admin.post("/api/users/999999/password", {"password": "abc"})[0], 404)

    def test_other_body_shapes(self):
        sid = self.sid
        self.assert400(self.t1.post("/api/submissions/%d/comments" % sid, {"body": ["x"]}))
        self.assert400(self.manager.post("/api/submissions/%d/review" % sid, {"decision": "approved", "score": True}))
        self.assert400(self.manager.post("/api/submissions/%d/review" % sid, {"decision": "needs_work", "comment": 5}))
        self.assert400(self.manager.post("/api/submissions/%d/review" % sid, {"decision": ["approved"]}))
        self.assert400(self.t1.post("/api/notifications/read", {"ids": "1,2"}))
        self.assertEqual(self.t1.post("/api/notifications/read", {"ids": ["a", True, None]})[0], 200)
        self.assert400(self.t1.post("/api/me/password", {"current": "x", "new": ["a" * 12]}))
        self.assert400(self.manager.post("/api/drills", {"trainee_id": "abc", "task_id": "gameday-11"}))
        self.assert400(self.manager.post("/api/drills", {"trainee_id": True, "task_id": "gameday-11"}))
        # SANset practice is never a drill: the trainee opens it alone
        self.assert400(self.manager.post("/api/drills", {"trainee_id": self.t_id, "task_id": "gameday-11"}))
        st, tg = self.admin.post("/api/admin/targets", {"name": "lab-mds-h", "kind": "mds", "base_url": "https://lab-mds-h.lab.local",
                                                        "identity": "lab-mds-h", "secret_ref": "gd-h", "options": {},
                                                        "allowed_objects": "interface=fc1/5"})
        self.assertEqual(st, 200, tg)
        st, d = self.manager.post("/api/drills", {"trainee_id": self.t_id, "task_id": "gameday-2", "target_id": tg["id"]})
        self.assertEqual(st, 200, d)
        self.assert400(self.manager.post("/api/drills/%d/state" % d["id"], {"state": "live", "outcome": 5}))
        self.assert400(self.manager.post("/api/drills/%d/state" % d["id"], {"state": ["live"]}))
        self.assert400(self.manager.post("/api/drills/%d/end" % d["id"], {"result": "solved"}), "a planned drill has not started")
        self.assert400(self.manager.post("/api/drills/%d/end" % d["id"], {"result": ["solved"]}))
        self.assert400(self.manager.post("/api/gameday/plan", {"scenario": "02-mds-port-shut", "action": "break",
                                                              "target_id": 1, "params": ["x"]}))
        self.assert400(self.manager.post("/api/gameday/plan", {"scenario": "02-mds-port-shut", "action": "break",
                                                              "target_id": "abc"}))
        self.assert400(self.manager.post("/api/gameday/apply", {"dry_run_id": "abc", "confirm": "x"}))
        self.assert400(self.manager.post("/api/gameday/apply", {"dry_run_id": 1, "confirm": 5}))
        self.assert400(self.admin.post("/api/admin/targets", {"name": ["x"], "kind": {}}))
        self.assert400(self.admin.put("/api/admin/deny", {"items": 5}))

    def test_import_shapes(self):
        ok_ch = {"id": "c1", "ord": 1, "part": "p", "title": "t", "html": "<p>x</p>"}
        ok_t = {"id": "t1", "chapter_id": "c1", "ord": 1, "level": 1, "title": "t", "body_html": "<p>b</p>"}
        bad = [
            {"chapters": ["idordparttitlehtml"], "tasks": []},
            {"chapters": [dict(ok_ch, id=["x"])], "tasks": []},
            {"chapters": [dict(ok_ch, html=5)], "tasks": []},
            {"chapters": [dict(ok_ch, ord="1")], "tasks": []},
            {"chapters": [ok_ch], "tasks": [ok_t, ok_t]},
            {"chapters": [ok_ch], "tasks": [dict(ok_t, hints=["x"])]},
            {"chapters": [ok_ch], "tasks": [dict(ok_t, hints=[{"html": 5}])]},
            {"chapters": [ok_ch], "tasks": [dict(ok_t, kind="evil")]},
            {"chapters": [ok_ch], "tasks": [dict(ok_t, scenario=["x"])]},
            {"chapters": [ok_ch], "tasks": [], "weeks": [{"label": "w"}]},
            {"chapters": [ok_ch], "tasks": [], "weeks": ["x"]},
            {"chapters": [ok_ch], "tasks": [], "weeks": [{"ord": 1, "label": "a"}, {"ord": 1, "label": "b"}]},
            {"chapters": [dict(ok_ch, week="2")], "tasks": []},
        ]
        for content in bad:
            self.assert400(self.admin.post("/api/admin/import", {"content": content}), content)
        for html in ("<script>\nconst CH=[{\"x\":1}];\n</script>", "<script>\nconst CH=[1];\n</script>",
                     "<script>\nconst CH=[{\"id\":\"a\"}];\nconst WEEKS=[[]];\n</script><section class=\"ch\" data-id=\"a\"></section>",
                     ["x"]):
            self.assert400(self.admin.post("/api/admin/import", {"html": html}), html)
        st, b = self.admin.post("/api/admin/import", {"content": {"chapters": [ok_ch], "tasks": [ok_t],
                                                                  "weeks": [{"ord": 1, "label": "w", "descr": "d"}]}})
        self.assertEqual(st, 200, b)
        self.assertFalse(b["applied"])

    def test_no_500_on_random_shapes(self):
        shapes = (None, 1, "x", [], [1], {"a": None}, True, 1.5, {"x": {"y": [1]}})
        posts = ["/api/submissions", "/api/submissions/%d/comments" % self.sid, "/api/notifications/read",
                 "/api/me/password", "/api/my/read/start"]
        for p in posts:
            for v in shapes:
                for key in ("task_id", "body", "files", "ids", "current", "new", "read"):
                    st, b = self.t1.post(p, {key: v})
                    self.assertLess(st, 500, (p, key, v, b))
        staff_posts = ["/api/drills", "/api/gameday/plan", "/api/gameday/apply", "/api/users"]
        for p in staff_posts:
            for v in shapes:
                for key in ("trainee_id", "task_id", "target_id", "drill_id", "scenario", "action", "params",
                            "dry_run_id", "confirm", "username", "role", "password", "start_date"):
                    st, b = self.manager.post(p, {key: v})
                    self.assertLess(st, 500, (p, key, v, b))


class PrivacyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.admin = helpers.admin_client(S.base)
        cls.manager = cls.admin
        cls.t_id, pw = helpers.create_user(cls.admin, "priv.t1")
        cls.t1 = helpers.activate(S.base, "priv.t1", pw)

    def test_manager_note_never_reaches_the_trainee(self):
        secret = "NOTE-ABOUT-TRAINEE-ZX81"
        self.assertEqual(self.manager.patch("/api/manager/trainee/%d" % self.t_id, {"note": secret})[0], 200)
        st, me = self.t1.get("/api/me")
        self.assertNotIn("note", me["user"])
        self.assertNotIn(secret, json.dumps(me))
        c = helpers.Client(S.base)
        st, b = c.login("priv.t1", helpers.NEW_PW % "priv.t1")
        self.assertEqual(st, 200)
        self.assertNotIn(secret, json.dumps(b))
        st, d = self.t1.get("/api/my")
        self.assertNotIn(secret, json.dumps(d))
        st, mt = self.manager.get("/api/manager/trainee/%d" % self.t_id)
        self.assertEqual(mt["user"]["note"], secret)

    def test_scenario_key_hidden_from_trainee(self):
        st, t = self.t1.get("/api/task/gameday-2")
        self.assertEqual(st, 200)
        self.assertNotIn("scenario", t)
        st, ch = self.t1.get("/api/chapter/%s" % t["chapter_id"])
        self.assertFalse(any("scenario" in x for x in ch["tasks"]))
        st, t = self.manager.get("/api/task/gameday-2")
        self.assertEqual(t["scenario"], "02-mds-port-shut")


class BackupCliTest(unittest.TestCase):
    def test_backup(self):
        helpers.admin_client(S.base)
        d = tempfile.mkdtemp(prefix="onb-bk-")
        target = os.path.join(d, "copy.db")
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(onb_main.main(["backup", target]), 0)
        self.assertIn(target, out.getvalue())
        con = sqlite3.connect(target)
        try:
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertTrue(con.execute("SELECT 1 FROM users WHERE username='admin'").fetchone())
            self.assertGreater(con.execute("SELECT COUNT(*) FROM chapters").fetchone()[0], 0)
        finally:
            con.close()
        self.assertFalse(os.path.exists(target + ".part"))
        # a second backup over an older copy replaces it
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(onb_main.main(["backup", target]), 0)

    def test_backup_refusals(self):
        with self.assertRaises(SystemExit):
            onb_main.main(["backup"])
        with self.assertRaises(SystemExit):
            onb_main.main(["backup", config.db_path()])  # never onto the live database
        with self.assertRaises(SystemExit):
            onb_main.main(["backup", tempfile.gettempdir()])
        with self.assertRaises(SystemExit):
            onb_main.main(["backup", "/no/such/dir/copy.db"])
        old = config.DATA_DIR
        config.DATA_DIR = tempfile.mkdtemp(prefix="onb-empty-")
        try:
            with self.assertRaises(SystemExit):
                onb_main.main(["backup", os.path.join(config.DATA_DIR, "x.db")])
            self.assertFalse(os.path.exists(os.path.join(config.DATA_DIR, "onboarding.db")), "no empty db created")
        finally:
            config.DATA_DIR = old


class UnitTest(unittest.TestCase):
    def test_throttle_memory_is_bounded(self):
        t = security.Throttle(limit=3, window=600)
        t.MAX_KEYS = 50
        for i in range(500):
            t.fail("u:%d" % i)
        self.assertLessEqual(len(t.fails), 60)
        for _ in range(10):
            t.fail("ip:x")
        self.assertTrue(t.blocked("ip:x"))
        self.assertLessEqual(len(t.fails["ip:x"]), 6)
        self.assertFalse(t.blocked("u:never"))
        self.assertNotIn("u:never", t.fails)

    def test_tx_survives_a_left_open_transaction_and_failed_begin(self):
        db.conn().execute("BEGIN")  # someone forgot to finish
        with db.tx() as c:
            c.execute("SELECT 1")
        self.assertFalse(db._write_lock.locked())
        with self.assertRaises(RuntimeError):
            with db.tx():
                raise RuntimeError("boom")
        self.assertFalse(db._write_lock.locked())
        self.assertFalse(db.conn().in_transaction)
        db.close_local()

    def test_tx_releases_lock_when_begin_fails(self):
        real = db.conn

        class Broken:
            in_transaction = False

            def execute(self, *a):
                raise sqlite3.OperationalError("database is locked")
        db.conn = lambda: Broken()
        try:
            with self.assertRaises(sqlite3.OperationalError):
                with db.tx():
                    pass
        finally:
            db.conn = real
        self.assertFalse(db._write_lock.locked(), "a failed BEGIN must not keep the write lock")

    def test_sanitizer_style_and_references(self):
        cases = {
            '<p style="background:u\\72l(https://e/x)">a</p>': '<p>a</p>',
            '<p style="position:fixed;top:0;left:0;width:100%;z-index:99">a</p>': '<p style="width:100%">a</p>',
            '<p style="color:red;-moz-binding:x">a</p>': '<p>a</p>',
            '<p style="background-image:image-set(x)">a</p>': '<p>a</p>',
            '<p style="direction:ltr">a</p>': '<p style="direction:ltr">a</p>',
            '<svg><use href="https://e/x.svg#a"/></svg>': '<svg><use></use></svg>',
            '<svg><use href="#m"/></svg>': '<svg><use href="#m"></use></svg>',
            '<a href="  javascript:alert(1)">x</a>': '<a>x</a>',
            '<a href="jav&#x09;ascript:alert(1)">x</a>': '<a>x</a>',
            '<img src="data:image/svg+xml;base64,PHN2Zz4=">': '<img>',
            '<img src="x" onerror="alert(1)">': '<img>',
            '<svg><foreignObject><p onclick=x>y</p></foreignObject></svg>': '<svg></svg>',
            '<math><mi xlink:href="javascript:x">z</mi></math>': 'z',
            '<p>a<!-- <script>x</script> -->b</p>': '<p>ab</p>',
            '<svg><![CDATA[<script>x</script>]]></svg>': '<svg></svg>',
            '<style>p{x}</style><p>k</p>': '<p>k</p>',
            '<p title="&quot;><script>x</script>">t</p>': '<p title="&quot;&gt;&lt;script&gt;x&lt;/script&gt;">t</p>',
        }
        for html, want in cases.items():
            self.assertEqual(sanitize.clean(html), want, html)


if __name__ == "__main__":
    unittest.main()
