"""Submissions and the mentor's feedback: notes on a part of the answer, replies, handled notes,
files sent back, exams that pass or not, and what waits for each side."""
import unittest

import helpers

DATA = helpers.fresh_data_dir()

S = None


def setUpModule():
    global S
    S = helpers.Server(DATA, keep_exams=True)


def tearDownModule():
    S.stop()


ANSWER = "בדקתי את ה-zone ב-MDS.\nshow zoneset active vsan 10\nה-WWN של ה-host חסר ב-zone, ולכן אין נתיב."


class ReviewTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.m = helpers.admin_client(S.base)
        uid, pw = helpers.create_user(cls.m, "rv1", start_date="2026-12-01")
        cls.uid = uid
        cls.t = helpers.activate(S.base, "rv1", pw)
        uid2, pw2 = helpers.create_user(cls.m, "rv2", start_date="2026-12-01")
        cls.other = helpers.activate(S.base, "rv2", pw2)
        content = cls.m.get("/api/admin/export")[1]
        week = {c["id"]: ((c.get("week") or 99), c["ord"]) for c in content["chapters"]}
        from onboarding import importer
        for t in content["tasks"]:
            t["kind"] = importer.exam_kind(t)
        tasks = sorted((t for t in content["tasks"] if t["kind"] == "task"), key=lambda t: (week[t["chapter_id"]], t["ord"]))
        cls.task = tasks[0]["id"]
        exams = sorted((t for t in content["tasks"] if t["kind"] == "exam"), key=lambda t: (week[t["chapter_id"]], t["ord"]))
        cls.exam = exams[0]["id"]
        st, r = cls.t.post("/api/submissions", {"task_id": cls.task, "body": ANSWER,
                                                "files": [{"name": "zones.txt", "mime": "text/plain", "data": helpers.b64(b"zone name x")}]})
        assert st == 200, r
        cls.sid = r["id"]

    def note(self, client, quote, body="", **kw):
        start = ANSWER.index(quote)
        return client.post("/api/submissions/%d/comments" % self.sid, dict(body=body, quote=quote, start=start, end=start + len(quote), **kw))

    def test_10_mentor_marks_a_part_of_the_answer(self):
        st, r = self.note(self.m, "show zoneset active vsan 10", "איזה VSAN? ב-lab זה VSAN 20")
        self.assertEqual(st, 200, r)
        s = self.t.get("/api/submissions/%d" % self.sid)[1]
        n = [c for c in s["comments"] if c["quote"]][0]
        self.assertEqual(ANSWER[n["anchor_start"]:n["anchor_end"]], n["quote"])
        self.assertEqual(s["open_notes"], 1)
        self.assertEqual(len(s["files"]), 1)

    def test_11_a_note_must_match_the_answer(self):
        st, r = self.m.post("/api/submissions/%d/comments" % self.sid, {"body": "x", "quote": "לא קיים", "start": 0, "end": 7})
        self.assertEqual(st, 400)
        st, r = self.m.post("/api/submissions/%d/comments" % self.sid, {"body": "x", "quote": "בדקתי", "start": 0, "end": 99})
        self.assertEqual(st, 400)
        st, r = self.note(self.m, "בדקתי", "")
        self.assertEqual(st, 400, "a highlight needs words")

    def test_20_trainee_sees_it_waiting(self):
        st, me = self.t.get("/api/me")
        st, box = self.t.get("/api/inbox")
        self.assertEqual(st, 200)
        # opening the submission in test_10 marked it seen, so post one more note and check it shows
        self.note(self.m, "ולכן אין נתיב", "מה עוד יכול לגרום לזה?")
        st, box = self.t.get("/api/inbox")
        self.assertIn(self.sid, [r["id"] for r in box["replies"]])
        self.assertGreaterEqual(self.t.get("/api/me")[1]["waiting"], 1)
        s = self.t.get("/api/submissions/%d" % self.sid)[1]
        self.assertGreaterEqual(s["unread"], 1)
        st, box = self.t.get("/api/inbox")
        self.assertNotIn(self.sid, [r["id"] for r in box["replies"]], "opening it clears it")

    def test_30_trainee_replies_and_marks_handled(self):
        s = self.t.get("/api/submissions/%d" % self.sid)[1]
        n = [c for c in s["comments"] if c["quote"]][0]
        st, r = self.t.post("/api/submissions/%d/comments" % self.sid, {"body": "צודק, זה VSAN 20", "parent_id": n["id"]})
        self.assertEqual(st, 200, r)
        st, r = self.t.post("/api/submissions/%d/comments" % self.sid, {"body": "תגובה לתגובה", "parent_id": r["id"]})
        self.assertEqual(st, 404, "replies are one level deep")
        st, q = self.m.get("/api/manager/queue")
        self.assertEqual([x["id"] for x in q["items"]], [self.sid], "still waiting for a decision")
        self.assertEqual(self.t.post("/api/comments/%d/resolve" % n["id"], {"resolved": True})[0], 200)
        s = self.t.get("/api/submissions/%d" % self.sid)[1]
        self.assertEqual(s["open_notes"], 1)
        self.assertEqual(self.m.post("/api/comments/%d/resolve" % n["id"], {"resolved": False})[0], 200)
        self.assertEqual(self.t.get("/api/submissions/%d" % self.sid)[1]["open_notes"], 2)

    def test_40_others_cannot_touch_it(self):
        s = self.m.get("/api/submissions/%d" % self.sid)[1]
        n = [c for c in s["comments"] if c["quote"]][0]
        self.assertEqual(self.other.post("/api/comments/%d/resolve" % n["id"], {})[0], 404)
        self.assertEqual(self.other.post("/api/submissions/%d/comments" % self.sid, {"body": "x"})[0], 404)
        self.assertEqual(self.other.get("/api/submissions/%d" % self.sid)[0], 404)

    def test_50_return_with_a_corrected_file(self):
        st, r = self.m.post("/api/submissions/%d/review" % self.sid, {
            "decision": "needs_work", "comment": "מתקנים לפי ההערות. צירפתי פלט נכון",
            "files": [{"name": "fixed.txt", "mime": "text/plain", "data": helpers.b64("zoneset nm vsan 20".encode())}]})
        self.assertEqual(st, 200, r)
        s = self.t.get("/api/submissions/%d" % self.sid)[1]
        rv = [c for c in s["comments"] if c["kind"] == "review_needs_work"][0]
        self.assertEqual([f["name"] for f in rv["files"]], ["fixed.txt"])
        self.assertEqual(len(s["files"]), 1, "the answer keeps only the trainee's own files")
        fid = rv["files"][0]["id"]
        st, body = self.t.raw("GET", "/api/files/%d" % fid)[:2]
        self.assertEqual(st, 200)
        self.assertEqual(self.other.raw("GET", "/api/files/%d" % fid)[0], 404)
        box = self.t.get("/api/inbox")[1]
        self.assertEqual([f["id"] for f in box["fixes"]], [self.sid])
        self.assertEqual(box["fixes"][0]["open_notes"], 2)

    def test_60_resubmit_shows_versions(self):
        st, r = self.t.post("/api/submissions", {"task_id": self.task, "body": ANSWER.replace("vsan 10", "vsan 20")})
        self.assertEqual(st, 200, r)
        s = self.m.get("/api/submissions/%d" % r["id"])[1]
        self.assertEqual([v["id"] for v in s["versions"]], [self.sid, r["id"]])
        self.assertEqual(self.t.get("/api/inbox")[1]["fixes"], [], "the fix was sent")
        self.assertEqual(self.m.post("/api/submissions/%d/review" % r["id"], {"decision": "approved"})[0], 200)

    def test_70_exam_fail_and_pass(self):
        # an exam has no answers to send: the trainee asks to be tested, the mentor passes or sends back to the material
        st, r = self.t.post("/api/submissions", {"task_id": self.exam, "body": "תשובות לבוחן"})
        self.assertEqual(st, 400, r)
        cid = self.m.get("/api/task/" + self.exam)[1]["chapter_id"]
        st, r = self.m.post("/api/manager/exam/%d/%s" % (self.uid, cid), {"decision": "again", "items": "device-alias"})
        self.assertEqual(st, 200, r)
        n = self.t.get("/api/notifications")[1]
        texts = [x["text"] for x in n["items"]]
        self.assertTrue(any("לחזור על החומר" in x for x in texts), texts)
        self.assertEqual([e["chapter_id"] for e in self.t.get("/api/inbox")[1]["exams"]], [cid])

    def test_80_manager_sees_trainee_replies(self):
        self.t.post("/api/submissions/%d/comments" % self.sid, {"body": "שאלה אחרי התיקון"})
        q = self.m.get("/api/manager/queue")[1]
        self.assertIn(self.sid, [x["id"] for x in q["replies"]])
        self.assertGreaterEqual(self.m.get("/api/me")[1]["replies"], 1)
        self.m.get("/api/submissions/%d" % self.sid)
        self.assertNotIn(self.sid, [x["id"] for x in self.m.get("/api/manager/queue")[1]["replies"]])


if __name__ == "__main__":
    unittest.main()
