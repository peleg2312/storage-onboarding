"""Where the trainee stopped reading: saved on the server, so "continue" works from any PC."""
import unittest

import helpers

DATA = helpers.fresh_data_dir()

S = None


def setUpModule():
    global S
    S = helpers.Server(DATA, keep_exams=True)


def tearDownModule():
    S.stop()


class LastPlaceTest(unittest.TestCase):
    def test_saved_and_returned(self):
        admin = helpers.admin_client(S.base)
        helpers.create_user(admin, "lp.trainee", "pw-lp1")
        t = helpers.login(S.base, "lp.trainee", "pw-lp1")
        st, me = t.get("/api/me")
        self.assertEqual(st, 200)
        self.assertIsNone(me["last"], "nothing saved yet")
        st, _ = t.post("/api/me/last", {"route": "/ch/disks", "anchor": "sec-2", "label": "בלוק, סקטור ו-LBA"})
        self.assertEqual(st, 200)
        me = t.get("/api/me")[1]
        self.assertEqual((me["last"]["chapter"], me["last"]["anchor"]), ("disks", "sec-2"))
        self.assertTrue(me["last"]["title"])
        self.assertEqual(me["last"]["label"], "בלוק, סקטור ו-LBA")
        # a new login (another PC) gets the same place
        t2 = helpers.login(S.base, "lp.trainee", "pw-lp1", ip="10.0.0.9")
        self.assertEqual(t2.get("/api/me")[1]["last"]["anchor"], "sec-2")
        # bad input
        self.assertEqual(t.post("/api/me/last", {"route": "/course", "anchor": ""})[0], 400)
        self.assertEqual(t.post("/api/me/last", {"route": "/ch/disks", "anchor": "<script>"})[0], 400)
        self.assertEqual(t.post("/api/me/last", {"route": "/ch/no-such-chapter"})[0], 404)
        self.assertEqual(t.post("/api/me/last", {"route": 5})[0], 400)
        # each user has his own place
        self.assertIsNone(admin.get("/api/me")[1]["last"])

    def test_locked_chapter_is_not_offered(self):
        admin = helpers.admin_client(S.base)
        helpers.create_user(admin, "lp.trainee2", "pw-lp2")
        t = helpers.login(S.base, "lp.trainee2", "pw-lp2")
        locked = t.get("/api/outline")[1].get("locked") or {}
        if not locked:
            self.skipTest("no locked chapter in the seed")
        cid = sorted(locked)[0]
        self.assertEqual(t.post("/api/me/last", {"route": "/ch/" + cid, "anchor": ""})[0], 200)
        self.assertIsNone(t.get("/api/me")[1]["last"], "a locked chapter is not offered")


if __name__ == "__main__":
    unittest.main()
