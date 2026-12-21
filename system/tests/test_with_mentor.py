"""The trainee's home shows both sides of the work with the mentor (loop 8): what is with him now (answers sent, an
exam asked for) and what he approved since the trainee last looked, with his words. No times."""
import unittest

import helpers

DATA = helpers.fresh_data_dir()
S = None


def setUpModule():
    global S
    S = helpers.Server(DATA)


def tearDownModule():
    S.stop()


class WithMentorTest(unittest.TestCase):
    def test_sent_then_approved(self):
        admin = helpers.admin_client(S.base)
        helpers.create_user(admin, "wm.one", "pw-wm-1")
        t = helpers.login(S.base, "wm.one", "pw-wm-1")
        my = t.get("/api/my")[1]
        self.assertEqual(my["with_mentor"], [])
        self.assertEqual(my["praise"], [])
        st, sub = t.post("/api/submissions", {"task_id": "performance-1", "body": "תשובה ראשונה"})
        self.assertEqual(st, 200)
        t.post("/api/submissions", {"task_id": "performance-1", "body": "תשובה מתוקנת"})
        wm = t.get("/api/my")[1]["with_mentor"]
        self.assertEqual(len(wm), 1, "one row per task, the latest version")
        self.assertFalse(wm[0]["exam"])
        self.assertEqual(wm[0]["task_id"], "performance-1")
        latest = wm[0]["id"]
        st, _ = admin.post("/api/submissions/%d/review" % latest, {"decision": "approved", "comment": "יפה מאוד"})
        self.assertEqual(st, 200)
        my = t.get("/api/my")[1]
        self.assertEqual(my["with_mentor"], [])
        self.assertEqual([(p["id"], p["note"]) for p in my["praise"]], [(latest, "יפה מאוד")])
        self.assertNotIn("reviewed_at", str(my["praise"]), "no times")
        # opening the answer counts as read: it leaves the home
        t.get("/api/submissions/%d" % latest)
        self.assertEqual(t.get("/api/my")[1]["praise"], [])

    def test_returned_is_not_praise(self):
        admin = helpers.admin_client(S.base)
        helpers.create_user(admin, "wm.two", "pw-wm-2")
        t = helpers.login(S.base, "wm.two", "pw-wm-2")
        st, sub = t.post("/api/submissions", {"task_id": "performance-1", "body": "תשובה"})
        admin.post("/api/submissions/%d/review" % sub["id"], {"decision": "needs_work", "comment": "חסר חשבון"})
        my = t.get("/api/my")[1]
        self.assertEqual(my["praise"], [])
        self.assertEqual(my["with_mentor"], [])


if __name__ == "__main__":
    unittest.main()
