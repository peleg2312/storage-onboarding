"""End-to-end training flow: several trainees and the manager (the one חופף) working at the same time."""
import json
import unittest
from concurrent.futures import ThreadPoolExecutor

import helpers

DATA = helpers.fresh_data_dir()

from onboarding import db  # noqa: E402

S = None
FILE_BYTES = "יומן בדיקה\nmultipath -ll output\n".encode("utf-8")


def setUpModule():
    global S
    S = helpers.Server(DATA)


def tearDownModule():
    S.stop()


def strings(obj):
    """Every string inside a JSON value, joined."""
    out = []

    def walk(o):
        if isinstance(o, str):
            out.append(o)
        elif isinstance(o, dict):
            for k, v in o.items():
                out.append(str(k))
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(obj)
    return "\n".join(out)


class FlowTest(unittest.TestCase):
    """One long scenario, split in ordered steps (unittest sorts by name)."""

    @classmethod
    def setUpClass(cls):
        cls.admin = helpers.admin_client(S.base)
        cls.ids, temps = {}, {}
        for name in ("t1", "t2", "t3"):
            cls.ids[name], temps[name] = helpers.create_user(cls.admin, name, start_date="2026-12-01")
        # everybody logs in at once
        with ThreadPoolExecutor(5) as ex:
            futs = {n: ex.submit(helpers.activate, S.base, n, temps[n]) for n in temps}
            cls.c = {n: f.result() for n, f in futs.items()}
        cls.m = cls.admin

    # ---- trainees work in parallel
    def test_10_trainees_work_concurrently(self):
        def work(name):
            c = self.c[name]
            res = []
            for ch in ("start", "disks", "storage-types"):
                res.append(c.post("/api/my/read/" + ch, {"read": True}))
            res.append(c.post("/api/my/task/performance-1/start"))
            res.append(c.post("/api/my/task/cases-1/hint/0"))
            res.append(c.post("/api/my/task/cases-1/hint/0"))  # opening twice is fine
            res.append(c.post("/api/submissions", {"task_id": "performance-1", "body": "תשובה של %s" % name,
                                                   "files": [{"name": "log %s.txt" % name, "mime": "text/plain",
                                                              "data": helpers.b64(FILE_BYTES)}]}))
            res.append(c.post("/api/submissions", {"task_id": "performance-2", "body": "answer 2 by %s" % name}))
            return res

        with ThreadPoolExecutor(3) as ex:
            results = dict(zip(("t1", "t2", "t3"), ex.map(work, ("t1", "t2", "t3"))))
        for name, res in results.items():
            for st, b in res:
                self.assertEqual(st, 200, (name, b))
        type(self).subs = {n: (r[-2][1]["id"], r[-1][1]["id"]) for n, r in results.items()}
        st, b = self.c["t1"].post("/api/my/task/cases-1/hint/7")
        self.assertEqual(st, 400)
        st, b = self.c["t1"].post("/api/submissions", {"task_id": "performance-1"})
        self.assertEqual(st, 400, "empty answer refused")
        st, b = self.c["t1"].post("/api/submissions", {"task_id": "no-such-task", "body": "x"})
        self.assertEqual(st, 404)
        st, b = self.c["t1"].post("/api/submissions", {"task_id": "performance-2", "body": "x",
                                                       "files": [{"name": "a", "data": "!!!not base64"}]})
        self.assertEqual(st, 400)

    def test_20_trainee_view(self):
        st, my = self.c["t1"].get("/api/my")
        self.assertEqual(st, 200)
        self.assertEqual(my["progress"]["counts"]["read"], 3)
        self.assertEqual(my["progress"]["counts"]["submitted"], 2)
        self.assertNotIn("mentor", my)
        type(self).done_before = sum(w["approved"] for w in my["progress"]["weeks"])
        st, t = self.c["t1"].get("/api/task/cases-1")
        self.assertEqual(t["hints_opened"], [0])
        self.assertTrue(t["hints"][0]["html"], "an opened hint keeps its text")
        st, r = self.c["t1"].post("/api/my/task/cases-1/hint/0")
        self.assertTrue(r.get("html"), "opening a hint returns its text")
        self.assertEqual(t["status"], "in_progress")
        st, t = self.c["t1"].get("/api/task/performance-1")
        self.assertEqual(t["status"], "submitted")
        self.assertEqual(len(t["submissions"]), 1)
        st, ch = self.c["t1"].get("/api/chapter/disks")
        self.assertTrue(ch["read"])
        st, out = self.c["t1"].get("/api/outline")
        self.assertIn("disks", out["reads"])
        self.assertEqual(out["status"]["performance-1"], "submitted")
        # a trainee only lists their own submissions
        st, subs = self.c["t1"].get("/api/submissions")
        self.assertEqual({s["trainee"]["username"] for s in subs["items"]}, {"t1"})

    def test_25_prev_and_next_follow_the_plan(self):
        """A chapter with a high ord but an early week sits in its week, so paging forward never jumps back."""
        st, plan = self.m.get("/api/outline")
        self.assertEqual(st, 200)
        chs = sorted((c for c in plan["chapters"]), key=lambda c: ((c.get("week") or 9999), c["ord"]))
        ids = [c["id"] for c in chs]
        for i in (1, len(ids) // 2, len(ids) - 2):
            st, ch = self.m.get("/api/chapter/" + ids[i])
            self.assertEqual(st, 200)
            self.assertEqual(ch["prev"]["id"], ids[i - 1])
            self.assertEqual(ch["next"]["id"], ids[i + 1])
        weeks = [(c.get("week") or 9999) for c in chs]
        self.assertEqual(weeks, sorted(weeks))

    def test_30_manager_queue_and_notifications(self):
        st, q = self.m.get("/api/manager/queue")
        self.assertEqual(st, 200)
        items = q["items"]
        self.assertEqual(len(items), 6)
        self.assertEqual({(i["trainee"], i["task_id"]) for i in items},
                         {(t, d) for t in ("T1", "T2", "T3") for d in ("performance-1", "performance-2")})
        self.assertFalse(any("mine" in i or "mentor_id" in i for i in items))
        d1 = next(i for i in items if i["trainee"] == "T1" and i["task_id"] == "performance-1")
        self.assertEqual(d1["files"], 1)
        self.assertEqual(d1["kind"], "task")
        # every submission notifies the manager
        st, n1 = self.m.get("/api/notifications")
        self.assertEqual(len([n for n in n1["items"] if n["kind"] == "submission"]), 6)
        st, me = self.m.get("/api/me")
        self.assertEqual(me["pending"], 6)
        self.assertEqual(me["unread"], 6)

    def test_40_overview(self):
        st, ov = self.m.get("/api/manager/overview")
        self.assertEqual(st, 200)
        self.assertEqual(ov["queue"], 6)
        by = {t["user"]["username"]: t for t in ov["trainees"]}
        self.assertEqual(set(by), {"t1", "t2", "t3"})
        for n in by.values():
            self.assertEqual(n["pending"], 2)
            self.assertEqual(n["counts"]["read"], 3)
            self.assertEqual(n["counts"]["submitted"], 2)
            self.assertGreater(n["pct"], 0)
        self.assertNotIn("mentor", by["t3"])
        st, tr = self.m.get("/api/manager/trainee/%d" % self.ids["t1"])
        self.assertEqual(len(tr["submissions"]), 2)
        self.assertEqual(len(tr["hints"]), 1)
        st, me = self.m.get("/api/me")
        self.assertEqual(self.m.get("/api/manager/trainee/%d" % me["user"]["id"])[0], 404)

    def test_50_review(self):
        m, sub1, sub2 = self.m, self.subs["t1"][0], self.subs["t1"][1]
        st, b = m.post("/api/submissions/%d/review" % sub1, {"decision": "needs_work"})
        self.assertEqual(st, 400, "needs_work needs a comment")
        st, b = m.post("/api/submissions/%d/review" % sub1, {"decision": "maybe"})
        self.assertEqual(st, 400)
        st, b = m.post("/api/submissions/%d/review" % sub1, {"decision": "approved", "score": 9})
        self.assertEqual(st, 400)
        st, b = m.post("/api/submissions/%d/review" % sub1, {"decision": "needs_work", "comment": "חסר הסבר על RAID"})
        self.assertEqual(st, 200)
        st, b = m.post("/api/submissions/%d/review" % sub2, {"decision": "approved", "score": 5})
        self.assertEqual(st, 200)
        st, n = self.c["t1"].get("/api/notifications")
        reviews = [x for x in n["items"] if x["kind"] == "review"]
        self.assertEqual(len(reviews), 2)
        self.assertEqual({x["link"] for x in reviews}, {"#/sub/%d" % sub1, "#/sub/%d" % sub2})
        st, s1 = self.c["t1"].get("/api/submissions/%d" % sub1)
        self.assertEqual(s1["status"], "needs_work")
        self.assertEqual(s1["comments"][-1]["body"], "חסר הסבר על RAID")
        self.assertEqual(s1["reviewer"], "החופף")
        st, my = self.c["t1"].get("/api/my")
        self.assertEqual([f["task_id"] for f in my["fixes"]], ["performance-1"])
        self.assertEqual(my["progress"]["counts"]["approved"], 1)
        self.assertEqual(my["progress"]["counts"]["needs_work"], 1)
        self.assertGreater(sum(w["approved"] for w in my["progress"]["weeks"]), self.done_before)
        st, q = m.get("/api/manager/queue")
        self.assertEqual(len(q["items"]), 4)
        # approved task cannot be submitted again
        st, b = self.c["t1"].post("/api/submissions", {"task_id": "performance-2", "body": "again"})
        self.assertEqual(st, 400)
        # mark notifications read
        st, _ = self.c["t1"].post("/api/notifications/read", {"ids": [reviews[0]["id"]]})
        self.assertEqual(st, 200)
        self.assertEqual(self.c["t1"].get("/api/me")[1]["unread"], 1)
        st, _ = self.c["t1"].post("/api/notifications/read", {"ids": ["not-a-number"]})
        self.assertEqual(st, 200)
        self.assertEqual(self.c["t1"].get("/api/me")[1]["unread"], 1, "bad ids mark nothing")
        st, _ = self.c["t1"].post("/api/notifications/read", {})
        self.assertEqual(self.c["t1"].get("/api/me")[1]["unread"], 0)

    def test_60_resubmit_and_comments(self):
        t1 = self.c["t1"]
        st, b = t1.post("/api/submissions", {"task_id": "performance-1", "body": "תיקנתי: RAID 6"})
        self.assertEqual(st, 200)
        new_id = b["id"]
        st, t = t1.get("/api/task/performance-1")
        self.assertEqual(t["status"], "submitted")
        self.assertEqual(len(t["submissions"]), 2)
        st, q = self.m.get("/api/manager/queue")
        ids = [i["id"] for i in q["items"] if i["task_id"] == "performance-1" and i["trainee"] == "T1"]
        self.assertEqual(ids, [new_id], "only the latest attempt waits for review")
        # reviewing the old attempt does not change the task status
        st, _ = self.m.post("/api/submissions/%d/review" % self.subs["t1"][0], {"decision": "approved"})
        self.assertEqual(t1.get("/api/task/performance-1")[1]["status"], "submitted")
        st, _ = t1.post("/api/submissions/%d/comments" % new_id, {"body": "שאלה על התיקון"})
        self.assertEqual(st, 200)
        st, n = self.m.get("/api/notifications")
        self.assertTrue(any(x["kind"] == "comment" for x in n["items"]))
        self.assertEqual(self.c["t2"].post("/api/submissions/%d/comments" % new_id, {"body": "x"})[0], 404)
        st, _ = self.m.post("/api/submissions/%d/review" % new_id, {"decision": "approved", "score": 4})
        self.assertEqual(t1.get("/api/task/performance-1")[1]["status"], "approved")
        st, my = t1.get("/api/my")
        self.assertEqual(my["progress"]["counts"]["approved"], 2)
        self.assertEqual(my["fixes"], [])

    def test_70_file_access(self):
        st, sub = self.c["t1"].get("/api/submissions/%d" % self.subs["t1"][0])
        self.assertEqual(len(sub["files"]), 1)
        fid = sub["files"][0]["id"]
        self.assertEqual(sub["files"][0]["name"], "log t1.txt")
        st, hdrs, body = self.c["t1"].raw("GET", "/api/files/%d" % fid)
        self.assertEqual(st, 200)
        self.assertEqual(body, FILE_BYTES)
        csp = hdrs.get_all("Content-Security-Policy")
        self.assertEqual(len(csp), 1, csp)
        self.assertIn("sandbox", csp[0])
        self.assertIn("inline", hdrs["Content-Disposition"])
        st, hdrs, body = self.admin.raw("GET", "/api/files/%d" % fid)
        self.assertEqual(st, 200)
        self.assertEqual(self.c["t2"].get("/api/files/%d" % fid)[0], 404)
        self.assertEqual(self.c["t2"].get("/api/submissions/%d" % self.subs["t1"][0])[0], 404)
        self.assertEqual(self.c["t2"].get("/api/files/99999")[0], 404)
        self.assertEqual(self.c["t2"].get("/api/files/abc")[0], 404)
        self.assertEqual(helpers.Client(S.base).get("/api/files/%d" % fid)[0], 401)

    def test_80_mentor_notes_never_reach_trainees(self):
        notes = [r for r in db.q("SELECT id, chapter_id, mentor_html FROM tasks WHERE mentor_html<>''")]
        self.assertEqual(self.c["t3"].get("/api/outline")[1]["locked"], {}, "the test seed has no exams")
        self.assertGreater(len(notes), 100)
        chapters = {r["chapter_id"] for r in notes}
        t3 = self.c["t3"]
        for cid in sorted(chapters):
            st, ch = t3.get("/api/chapter/" + cid)
            self.assertEqual(st, 200)
            for t in ch["tasks"]:
                self.assertNotIn("mentor_html", t, cid)
            blob = strings(ch)
            for r in notes:
                if r["chapter_id"] == cid:
                    self.assertNotIn(r["mentor_html"], blob, r["id"])
        for r in notes[:40]:
            st, t = t3.get("/api/task/" + r["id"])
            self.assertEqual(st, 200)
            self.assertNotIn("mentor_html", t)
            self.assertNotIn(r["mentor_html"], strings(t))
            # the manager does get them, also when looking at a trainee's view
            st, t = self.m.get("/api/task/%s?user=%d" % (r["id"], self.ids["t3"]))
            self.assertEqual(t["mentor_html"], r["mentor_html"])
        # a trainee asking "as another user" still gets the trainee view
        st, ch = t3.get("/api/chapter/performance?user=%d" % self.ids["t1"])
        self.assertNotIn("mentor_html", ch["tasks"][0])
        st, res = t3.get("/api/search?q=RAID")
        self.assertEqual(st, 200)
        self.assertNotIn("mentor_html", strings(res))

    def test_85_answers_page_for_the_manager_only(self):
        st, r = self.m.get("/api/manager/answers")
        self.assertEqual(st, 200)
        tasks = r["tasks"]
        total = db.q1("SELECT COUNT(*) n FROM tasks")["n"]
        self.assertEqual(len(tasks), total)
        keys = {"id", "chapter_id", "chapter_title", "part", "ord", "title", "kind", "mode", "level", "body_html", "hints",
                "mentor_html"}
        self.assertTrue(keys <= set(tasks[0]), set(tasks[0]))
        self.assertIsInstance(tasks[0]["hints"], list)
        notes = {x["id"]: x["mentor_html"] for x in db.q("SELECT id, mentor_html FROM tasks")}
        self.assertEqual({t["id"]: t["mentor_html"] for t in tasks}, {k: v or "" for k, v in notes.items()})
        # course order: chapter order, then task order inside the chapter
        order = {c["id"]: c["ord"] for c in db.q("SELECT id, ord FROM chapters")}
        seq = [(order[t["chapter_id"]], t["ord"]) for t in tasks]
        self.assertEqual(seq, sorted(seq))
        # a trainee or a stranger gets nothing, and no answer text comes back in the error
        for who in ("t1", "t3"):
            st, r = self.c[who].get("/api/manager/answers")
            self.assertEqual(st, 403)
            blob = strings(r)
            for v in list(notes.values())[:60]:
                if v:
                    self.assertNotIn(v, blob)
        self.assertEqual(helpers.Client(S.base).get("/api/manager/answers")[0], 401)

    def test_90_activity_and_export(self):
        st, a = self.m.get("/api/activity")
        kinds = {x["kind"] for x in a["items"]}
        self.assertTrue({"submission", "review_approved", "review_needs_work", "read"} <= kinds)
        st, hdrs, body = self.admin.raw("GET", "/api/admin/export")
        self.assertEqual(st, 200)
        self.assertEqual(len(json.loads(body)["chapters"]), db.q1("SELECT COUNT(*) n FROM chapters")["n"])

    def test_95_manager_updates_trainee(self):
        m = self.m
        uid = self.ids["t3"]
        st, _ = m.patch("/api/manager/trainee/%d" % uid, {"start_date": "2026-10-01", "note": "שבוע קשה"})
        self.assertEqual(st, 200)
        self.assertEqual(m.patch("/api/manager/trainee/%d" % uid, {"start_date": "1.10.2026"})[0], 400)
        self.assertEqual(m.patch("/api/manager/trainee/%d" % uid, {"mentor_id": None})[0], 400, "nothing to assign any more")
        st, me = m.get("/api/me")
        self.assertEqual(m.patch("/api/manager/trainee/%d" % me["user"]["id"], {"note": "x"})[0], 404)
        st, tr = m.get("/api/manager/trainee/%d" % uid)
        self.assertEqual(tr["user"]["note"], "שבוע קשה")
        self.assertNotIn("mentor", tr)
        self.assertGreater(tr["progress"]["expected_week"], tr["progress"]["current_week"])
        self.assertEqual(tr["progress"]["flag"], "behind")
        before = len(m.get("/api/notifications")[1]["items"])
        st, _ = self.c["t3"].post("/api/submissions", {"task_id": "capacity-1", "body": "answer"})
        self.assertEqual(len(m.get("/api/notifications")[1]["items"]), before + 1)
        self.assertEqual(self.c["t3"].patch("/api/manager/trainee/%d" % uid, {"note": "x"})[0], 403)


if __name__ == "__main__":
    unittest.main()



class HintGatingTest(unittest.TestCase):
    def test_unopened_hint_text_is_withheld(self):
        admin = helpers.admin_client(S.base)
        _, temp = helpers.create_user(admin, "hintgate")
        t = helpers.activate(S.base, "hintgate", temp)
        st, task = t.get("/api/task/cases-1")
        self.assertEqual(st, 200)
        self.assertTrue(task["hints"])
        self.assertIsNone(task["hints"][0]["html"])
        self.assertTrue(task["hints"][0]["label"])
        st, r = t.post("/api/my/task/cases-1/hint/0")
        self.assertTrue(r["html"])
        st, task = t.get("/api/task/cases-1")
        self.assertEqual(task["hints"][0]["html"], r["html"])
        st, task = admin.get("/api/task/cases-1")
        self.assertTrue(task["hints"][0]["html"], "the manager always sees the hint")
