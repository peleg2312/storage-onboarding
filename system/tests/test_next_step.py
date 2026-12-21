"""The home's one next step follows the order the trainee sees (loop 9): topics in chapter order, then the chapters of
each topic, skipping what an exam still locks. Before, it followed the plan weeks and could jump from Cisco MDS (topic 5)
to "הכלים של הצוות" (topic 12) in the middle of a topic. Also: the mentor's own note on an answer stays with him."""
import time
import unittest

import helpers

DATA = helpers.fresh_data_dir()
S = None


def setUpModule():
    global S
    S = helpers.Server(DATA, keep_exams=True)


def tearDownModule():
    S.stop()


def done_up_to(uid, last_chapter):
    """Mark every plan chapter before and including `last_chapter` (page order) read, and its tasks sent."""
    from onboarding import db
    chs = db.q("SELECT id FROM chapters WHERE week IS NOT NULL ORDER BY ord")
    ids = [c["id"] for c in chs]
    ids = ids[:ids.index(last_chapter) + 1]
    with db.tx() as c:
        for cid in ids:
            c.execute("INSERT OR IGNORE INTO chapter_reads(user_id,chapter_id,read_at) VALUES(?,?,?)", (uid, cid, time.time()))
            for t in db.q("SELECT id FROM tasks WHERE chapter_id=? AND NOT (kind='task' AND COALESCE(mode,'')='exam')", (cid,)):
                c.execute("INSERT OR REPLACE INTO task_status(user_id,task_id,status,updated_at) VALUES(?,?,?,?)",
                          (uid, t["id"], "submitted", time.time()))


class NextStepTest(unittest.TestCase):
    def test_next_step_stays_in_the_topic(self):
        admin = helpers.admin_client(S.base)
        uid = helpers.create_user(admin, "ns.one", "pw-ns-1")[0]
        t = helpers.login(S.base, "ns.one", "pw-ns-1")
        my = t.get("/api/my")[1]
        self.assertEqual(my["next"]["id"], "start", "a new trainee starts at the first chapter")
        # Cisco MDS read up to UCS (week 2); its lab and exam sit in week 3, "הכלים של הצוות" in week 2
        done_up_to(uid, "ucs")
        my = t.get("/api/my")[1]
        self.assertEqual(my["next"]["id"], "mds-lab", "the next step goes on in Cisco MDS, not to a later topic")
        self.assertEqual(my["progress"]["current_part"], "Cisco MDS ו-Fabric")
        out = t.get("/api/outline")[1]
        self.assertEqual(out["current_part"], "Cisco MDS ו-Fabric", "the plan page shows the same topic as the home")
        # reading first: the lab, then the exam chapter, then the topic's tasks
        t.post("/api/my/read/mds-lab", {})
        self.assertEqual(t.get("/api/my")[1]["next"]["id"], "mds-exam")
        t.post("/api/my/read/mds-exam", {})
        nxt = t.get("/api/my")[1]["next"]
        self.assertEqual(nxt["task"]["chapter_id"], "mds-lab", "the topic's tasks before moving on")
        done_up_to(uid, "mds-lab")
        nxt = t.get("/api/my")[1]["next"]
        self.assertEqual((nxt["task"]["id"], nxt["task"]["kind"]), ("mds-exam-1", "exam"), "then the exam")
        # the exam asked for: VMware and the rest stay locked, the next open topic goes on meanwhile
        self.assertEqual(t.post("/api/my/exam/mds-exam/request", {"note": ""})[0], 200)
        my = t.get("/api/my")[1]
        self.assertEqual(my["gate"]["status"], "submitted")
        self.assertEqual(my["next"]["part"], "הכלים של הצוות", my["next"])
        self.assertNotIn(my["next"]["id"], t.get("/api/outline")[1]["locked"])


class PrivateNoteTest(unittest.TestCase):
    def test_the_trainee_never_sees_it(self):
        admin = helpers.admin_client(S.base)
        helpers.create_user(admin, "pn.one", "pw-pn-1")
        t = helpers.login(S.base, "pn.one", "pw-pn-1")
        st, sub = t.post("/api/submissions", {"task_id": "performance-1", "body": "תשובה"})
        self.assertEqual(st, 200, sub)
        sid = sub["id"]
        self.assertEqual(admin.get("/api/submissions/%d" % sid)[1]["private_note"], "")
        st, b = admin.post("/api/submissions/%d/private_note" % sid, {"private_note": "  לשאול בעל פה על rebuild  "})
        self.assertEqual((st, b["private_note"]), (200, "לשאול בעל פה על rebuild"))
        self.assertEqual(t.post("/api/submissions/%d/private_note" % sid, {"private_note": "x"})[0], 403)
        self.assertEqual(admin.post("/api/submissions/%d/private_note" % sid, {"private_note": 5})[0], 400)
        mine = t.get("/api/submissions/%d" % sid)[1]
        self.assertNotIn("private_note", mine)
        self.assertNotIn("private_note_prev", mine)
        self.assertFalse(any("rebuild" in str(x) for x in t.get("/api/submissions")[1]["items"]))
        self.assertFalse(any("rebuild" in n["text"] for n in t.get("/api/notifications")[1]["items"]), "no notification")
        # the decision can carry it too; on the next version the mentor sees the note he left before
        st, _ = admin.post("/api/submissions/%d/review" % sid, {"decision": "needs_work", "comment": "לתקן", "private_note": "לבדוק שוב"})
        self.assertEqual(st, 200)
        self.assertEqual(admin.get("/api/submissions/%d" % sid)[1]["private_note"], "לבדוק שוב")
        st, sub2 = t.post("/api/submissions", {"task_id": "performance-1", "body": "תשובה מתוקנת"})
        v2 = admin.get("/api/submissions/%d" % sub2["id"])[1]
        self.assertEqual((v2["private_note"], v2["private_note_prev"]), ("", "לבדוק שוב"))
        # a review without the field keeps the note as it was
        admin.post("/api/submissions/%d/private_note" % sub2["id"], {"private_note": "נשאר"})
        admin.post("/api/submissions/%d/review" % sub2["id"], {"decision": "approved", "comment": ""})
        self.assertEqual(admin.get("/api/submissions/%d" % sub2["id"])[1]["private_note"], "נשאר")
        self.assertNotIn("נשאר", str(t.get("/api/my")[1]))


if __name__ == "__main__":
    unittest.main()
