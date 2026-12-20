"""Shared test plumbing: a fresh data dir, the real server on a free port, and an HTTP client.

Every test module calls fresh_data_dir() before it imports onboarding, then start_server()
in setUpModule and stop_server() in tearDownModule. Modules run in one process, so
start_server() also points the already imported config at the module's own data dir.
"""
import base64
import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "app")
if APP not in sys.path:
    sys.path.insert(0, APP)

ADMIN_PW = "Bootstrap-Pass-1"
NEW_PW = "Strong-Pass-%s-9"  # % username
# the course site's HTML (the claude.ai page), kept in the repo under site/; ONB_SRC_HTML overrides it
SRC_HTML = os.environ.get("ONB_SRC_HTML") or os.path.join(os.path.dirname(ROOT), "site", "index.html")


def fresh_data_dir():
    d = tempfile.mkdtemp(prefix="onb-test-")
    os.environ["ONB_DATA_DIR"] = d
    os.environ["ONB_ADMIN_PASSWORD"] = ADMIN_PW
    os.environ.pop("GAMEDAY_APPLY_ENABLED", None)
    os.environ.pop("GAMEDAY_DENY", None)
    return d


REAL_SEED = os.path.join(APP, "onboarding", "seed", "content.json")


def seed_without_exams(data_dir):
    """The built-in course with any exam turned into an ordinary task.
    The seed's content belongs to another part of the project and may gain exams at any time; most tests read
    chapters freely and must not depend on that. Exam gating has its own tests with a fixture (test_exams.py)."""
    with open(REAL_SEED, encoding="utf-8") as f:
        content = json.load(f)
    for t in content["tasks"]:
        if t.get("kind") == "exam" or t.get("mode") == "exam":
            t["kind"], t["mode"] = "task", None
    path = os.path.join(data_dir, "seed-for-tests.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(content, f, ensure_ascii=False)
    return path


def html_without_exams(html):
    """The same for the course page fixture: drop the exam markers."""
    return (html.replace('data-kind="exam"', 'data-kind="task"').replace('data-mode="exam"', 'data-mode="paper"')
            .replace('class="ex exam"', 'class="ex"'))


class Server:
    def __init__(self, data_dir, admin_password=ADMIN_PW, admin_password_file="", keep_exams=False):
        from onboarding import config, db, security, web
        from onboarding import __main__ as main
        from onboarding.gameday import runner
        self.data_dir = data_dir
        config.DATA_DIR = data_dir           # config was read at import time by the first module
        config.ADMIN_PASSWORD = admin_password
        config.ADMIN_PASSWORD_FILE = admin_password_file
        config.SEED_FILE = REAL_SEED if keep_exams else seed_without_exams(data_dir)
        security.ITERATIONS = 20000          # faster hashing; check_password reads the stored count
        security.throttle.fails.clear()
        web._last_touch.clear()
        runner._target_locks.clear()
        db.close_local()
        with contextlib.redirect_stdout(io.StringIO()):
            main.bootstrap()

        class QuietHandler(web.Handler):
            def log_message(self, *a):
                pass

        self.srv = web.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        self.srv.daemon_threads = True
        self.port = self.srv.server_address[1]
        self.base = "http://127.0.0.1:%d" % self.port
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()

    def stop(self):
        from onboarding import db
        self.srv.shutdown()
        self.srv.server_close()
        db.close_local()
        shutil.rmtree(self.data_dir, ignore_errors=True)


class Client:
    """Keeps the session cookie, sends X-ONB: 1 on every request (unless csrf=False)."""

    def __init__(self, base, ip=None):
        self.base, self.ip, self.cookie = base, ip, None
        self.opener = urllib.request.build_opener()

    def raw(self, method, path, body=None, csrf=True, headers=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        h = {"Accept": "application/json"}
        if data is not None:
            h["Content-Type"] = "application/json"
        if csrf:
            h["X-ONB"] = "1"
        if self.ip:
            h["X-Forwarded-For"] = self.ip
        if self.cookie:
            h["Cookie"] = "onb_session=%s" % self.cookie
        h.update(headers or {})
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=h)
        try:
            with self.opener.open(req, timeout=60) as r:
                status, hdrs, b = r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            status, hdrs, b = e.code, e.headers, e.read()
        for sc in hdrs.get_all("Set-Cookie") or []:
            first = sc.split(";", 1)[0]
            if first.startswith("onb_session="):
                v = first.split("=", 1)[1]
                self.cookie = v if (v and "Max-Age=0" not in sc) else None
        return status, hdrs, b

    def call(self, method, path, body=None, **kw):
        status, hdrs, b = self.raw(method, path, body, **kw)
        try:
            data = json.loads(b.decode("utf-8")) if b else None
        except ValueError:
            data = b
        return status, data

    def get(self, path, **kw):
        return self.call("GET", path, **kw)

    def post(self, path, body=None, **kw):
        return self.call("POST", path, {} if body is None else body, **kw)

    def patch(self, path, body, **kw):
        return self.call("PATCH", path, body, **kw)

    def put(self, path, body, **kw):
        return self.call("PUT", path, body, **kw)

    def delete(self, path, **kw):
        return self.call("DELETE", path, **kw)

    def login(self, username, password):
        return self.post("/api/login", {"username": username, "password": password})


def login(base, username, password, ip=None):
    c = Client(base, ip)
    st, body = c.login(username, password)
    assert st == 200, (st, body)
    return c


def admin_client(base):
    """Log in as the manager (the bootstrap admin account)."""
    return login(base, "admin", ADMIN_PW)


def create_user(admin, username, password=None, **extra):
    """The manager opens a trainee account with a password he types. Returns (id, password)."""
    pw = password or NEW_PW % username
    b = {"username": username, "display_name": username.title(), "password": pw}
    b.update(extra)
    st, body = admin.post("/api/users", b)
    assert st == 200, (st, body)
    return body["id"], pw


def activate(base, username, pw, ip=None):
    """A trainee's client, logged in (no password change is needed any more)."""
    return login(base, username, pw, ip)


def b64(data):
    return base64.b64encode(data).decode()


def wait_run(client, rid, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        st, r = client.get("/api/gameday/runs/%d" % rid)
        assert st == 200, (st, r)
        if r["status"] != "running":
            return r
        time.sleep(0.05)
    raise AssertionError("run %d still running" % rid)
