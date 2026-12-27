"""Skips ("פטור"): the mentor lets one trainee skip a task, an exam or a whole chapter's tasks. The trainee can't.

Runs on the small exam course (fixtures/exam_course.json):
  intro (w1) · mds (w1: mds-1, mds-exam) · pmax (w2: pmax-1, pmax-exam) · netapp (w2) · ocp (w3: ocp-1, gd-t) · glossary
"""
import json
import os
import sqlite3
import unittest

import helpers

DATA = helpers.fresh_data_dir()
S = None
FIXTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "exam_course.json")


def setUpModule():
    global S
    S = helpers.Server(DATA)
    admin = helpers.admin_client(S.base)
    with open(FIXTURE, encoding="utf-8") as f:
        content = json.load(f)
    st, b = admin.post("/api/admin/import", {"content": content, "apply": True})
    assert st == 200 and b["applied"], b


def tearDownModule():
    S.stop()


class SkipTest(unittest.TestCase):
    """One trainee, step by step (unittest sorts by name); a second trainee shows a skip is per trainee."""

    @classmethod
    def setUpClass(cls):
        cls.admin = helpers.admin_client(S.base)
        cls.tid, pw = helpers.create_user(cls.admin, "skip.t1")
        cls.t = helpers.activate(S.base, "skip.t1", pw)
        cls.other_id, pw2 = helpers.create_user(cls.admin, "skip.t2")
        cls.other = helpers.activate(S.base, "skip.t2", pw2)

    def skip(self, body, uid=None, client=None):
        return (client or self.admin).post("/api/manager/trainee/%d/skip" % (uid or self.tid), body)

    def unskip(self, body, uid=None, client=None):
        return (client or self.admin).post("/api/manager/trainee/%d/unskip" % (uid or self.tid), body)

    def task(self, tid, client=None):
        st, b = (client or self.t).get("/api/task/" + tid)
        self.assertEqual(st, 200, b)
        return b

    def test_0_trainee_cannot_skip(self):
        for client in (self.t, self.other):
            for path in ("/api/manager/trainee/%d/skip" % self.tid, "/api/manager/trainee/%d/unskip" % self.tid):
                st, b = client.post(path, {"task_ids": ["mds-1"]})
                self.assertEqual(st, 403, (path, b))
            st, b = client.call("DELETE", "/api/manager/trainee/%d/skip" % self.tid, {"task_ids": ["mds-1"]})
            self.assertEqual(st, 403, b)
        # the mentor's trainee page (which lists the skip actions) is not the trainee's either
        self.assertEqual(self.t.get("/api/manager/trainee/%d" % self.tid)[0], 403)
        self.assertIsNone(self.task("mds-1")["skip"])
        self.assertEqual(self.db1("SELECT COUNT(*) FROM skips")[0], 0)

    def test_1_bad_input(self):
        self.assertEqual(self.skip({"task_ids": ["no-such-task"]})[0], 404)
        self.assertEqual(self.skip({"task_ids": []})[0], 400)
        self.assertEqual(self.skip({"task_ids": "mds-1"})[0], 400)
        self.assertEqual(self.skip({"chapter_id": "nope"})[0], 404)
        self.assertEqual(self.skip({"task_ids": ["mds-1"], "note": "x" * 1001})[0], 400)
        # only a trainee can be skipped
        self.assertEqual(self.skip({"task_ids": ["mds-1"]}, uid=1)[0], 404)
        self.assertEqual(self.db1("SELECT COUNT(*) FROM skips")[0], 0)

    def db1(self, sql, args=()):
        con = sqlite3.connect(os.path.join(DATA, "onboarding.db"))
        try:
            return con.execute(sql, args).fetchone()
        finally:
            con.close()

    def test_2_skip_a_task(self):
        self.t.post("/api/my/read/intro", {})
        self.t.post("/api/my/read/mds", {})
        st, my = self.t.get("/api/my")
        self.assertEqual(my["next"]["task"]["id"], "mds-1")
        before = my["progress"]["parts"]
        st, b = self.skip({"task_ids": ["mds-1"], "note": "עשית את זה בעבודה הקודמת"})
        self.assertEqual(st, 200, b)
        self.assertEqual(b["skipped"], ["mds-1"])
        row = next(t for c in b["plan"] for t in c["tasks"] if t["id"] == "mds-1")
        self.assertEqual(row["status"], "skipped")
        self.assertEqual(row["skip"]["note"], "עשית את זה בעבודה הקודמת")
        # the trainee reads it as "skipped", with the note, and can still open it
        t = self.task("mds-1")
        self.assertEqual(t["status"], "skipped")
        self.assertEqual(t["skip"]["note"], "עשית את זה בעבודה הקודמת")
        # not the next step any more, and it counts toward the topic
        st, my = self.t.get("/api/my")
        self.assertNotEqual((my["next"] or {}).get("task", {}).get("id"), "mds-1")
        mds = next(p for p in my["progress"]["parts"] if p["part"] == "Cisco MDS")
        self.assertEqual(mds["skipped"], 1)
        self.assertGreater(mds["pct"], next(p for p in before if p["part"] == "Cisco MDS")["pct"])
        self.assertEqual(my["progress"]["counts"]["skipped"], 1)
        st, ol = self.t.get("/api/outline")
        self.assertEqual(ol["status"]["mds-1"], "skipped")
        self.assertEqual(ol["skipped"], {"mds": 1})
        # the mentor's views count it
        st, ov = self.admin.get("/api/manager/overview")
        me = next(x for x in ov["trainees"] if x["user"]["id"] == self.tid)
        self.assertEqual(me["counts"]["skipped"], 1)
        st, mt = self.admin.get("/api/manager/trainee/%d" % self.tid)
        self.assertEqual(mt["progress"]["counts"]["skipped"], 1)
        # nothing waits for review
        st, q = self.admin.get("/api/manager/queue")
        self.assertEqual([x for x in q["items"] if x["user_id"] == self.tid], [])
        # per trainee: the other one still has it to do
        self.assertIsNone(self.task("mds-1", self.other)["status"])
        # the trainee was told, and the action is in the audit log
        st, n = self.t.get("/api/notifications")
        self.assertEqual(n["items"][0]["kind"], "skip")
        self.assertIn("עשית את זה בעבודה הקודמת", n["items"][0]["text"])
        st, a = self.admin.get("/api/admin/audit?action=skip.add")
        self.assertEqual(len(a["items"]), 1)

    def test_3_trainee_may_still_submit(self):
        st, b = self.t.post("/api/submissions", {"task_id": "mds-1", "body": "בכל זאת"})
        self.assertEqual(st, 200, b)
        self.assertEqual(self.task("mds-1")["status"], "submitted")
        st, q = self.admin.get("/api/manager/queue")
        self.assertEqual([x["task_id"] for x in q["items"] if x["user_id"] == self.tid], ["mds-1"])
        self.assertEqual(self.admin.post("/api/submissions/%d/review" % b["id"], {"decision": "approved"})[0], 200)
        self.assertEqual(self.task("mds-1")["status"], "approved")
        st, my = self.t.get("/api/my")
        mds = next(p for p in my["progress"]["parts"] if p["part"] == "Cisco MDS")
        self.assertEqual((mds["approved"], mds["skipped"]), (1, 0))

    def test_4_skipped_exam_opens_the_next_topic(self):
        st, ol = self.t.get("/api/outline")
        self.assertIn("pmax", ol["locked"])
        self.assertEqual(self.t.get("/api/chapter/pmax")[0], 403)
        st, b = self.skip({"task_ids": ["mds-exam"]})
        self.assertEqual(st, 200, b)
        st, ol = self.t.get("/api/outline")
        self.assertNotIn("pmax", ol["locked"])
        self.assertIn("netapp", ol["locked"])  # the PowerMax exam still holds the rest
        self.assertEqual(self.t.get("/api/chapter/pmax")[0], 200)
        st, ch = self.t.get("/api/chapter/mds")
        self.assertEqual(ch["exam"]["status"], "skipped")
        self.assertIsNotNone(ch["exam"]["skip"])
        st, mt = self.admin.get("/api/manager/trainee/%d" % self.tid)
        self.assertEqual(next(e for e in mt["exam_topics"] if e["chapter_id"] == "mds")["status"], "skipped")
        # the next step moves on to the next topic
        st, my = self.t.get("/api/my")
        nid = my["next"].get("id") or my["next"]["task"]["chapter_id"]
        self.assertEqual(nid, "pmax")
        # nothing to ask for: an exam the trainee is exempt from is not requested
        self.assertEqual(self.t.post("/api/my/exam/mds/request", {"note": ""})[0], 400)

    def test_5_skip_a_whole_chapter_and_undo(self):
        st, b = self.skip({"chapter_id": "pmax", "note": "PowerMax ראית כבר"})
        self.assertEqual(st, 200, b)
        self.assertEqual(sorted(b["skipped"]), ["pmax-1", "pmax-exam"])
        st, ol = self.t.get("/api/outline")
        self.assertEqual(ol["locked"], {})
        self.assertEqual(ol["skipped"].get("pmax"), 2)
        st, n = self.t.get("/api/notifications")
        self.assertIn("כל המשימות בפרק", n["items"][0]["text"])
        # undo the chapter: the lock comes back
        st, b = self.unskip({"chapter_id": "pmax"})
        self.assertEqual(st, 200, b)
        self.assertEqual(b["removed"], 2)
        st, ol = self.t.get("/api/outline")
        self.assertIn("netapp", ol["locked"])
        self.assertIsNone(self.task("pmax-1")["skip"])
        # undo with DELETE works too
        self.assertEqual(self.skip({"task_ids": ["pmax-1"]})[0], 200)
        st, b = self.admin.call("DELETE", "/api/manager/trainee/%d/skip" % self.tid, {"task_ids": ["pmax-1"]})
        self.assertEqual((st, b["removed"]), (200, 1))
        st, a = self.admin.get("/api/admin/audit?action=skip.remove")
        self.assertEqual(len(a["items"]), 2)

    def test_6_undo_exam_skip_locks_again(self):
        st, b = self.unskip({"task_ids": ["mds-exam"]})
        self.assertEqual((st, b["removed"]), (200, 1))
        st, ol = self.t.get("/api/outline")
        self.assertIn("pmax", ol["locked"])
        st, ch = self.t.get("/api/chapter/mds")
        self.assertEqual(ch["exam"]["status"], "ready")

    def test_7_skipped_exam_request_leaves_the_queue(self):
        st, b = self.t.post("/api/my/exam/mds/request", {"note": ""})
        self.assertEqual(st, 200, b)
        q = lambda: [x for x in self.admin.get("/api/manager/queue")[1]["items"] if x["user_id"] == self.tid]
        self.assertEqual(len(q()), 1)
        self.assertEqual(self.skip({"task_ids": ["mds-exam"]})[0], 200)
        self.assertEqual(q(), [])
        st, ch = self.t.get("/api/chapter/mds")
        self.assertEqual(ch["exam"]["status"], "skipped")


class SkipMigrationTest(unittest.TestCase):
    def test_an_older_database_gains_the_skips_table(self):
        import tempfile
        from onboarding import db
        path = os.path.join(tempfile.mkdtemp(), "old.db")
        con = sqlite3.connect(path)
        con.executescript(db.SCHEMA)
        con.execute("DROP TABLE IF EXISTS skips")
        con.commit()
        con.close()
        keep = db._path
        try:
            db.init(path)
            con = sqlite3.connect(path)
            cols = {r[1] for r in con.execute("PRAGMA table_info(skips)")}
            self.assertEqual(cols, {"user_id", "task_id", "by_user", "note", "created_at"})
            con.close()
        finally:
            db._path = keep


if __name__ == "__main__":
    unittest.main()
