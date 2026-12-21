"""Progress made visible: a finished topic (every chapter read, every task sent) comes back as a calm card with the
chapters' can-do lines and the next topic, on the read mark that finished it and on the trainee's home."""
import unittest

import helpers

DATA = helpers.fresh_data_dir()
S = None


def setUpModule():
    global S
    S = helpers.Server(DATA)


def tearDownModule():
    S.stop()


def topic_chapters(t, part):
    return [c for c in t.get("/api/outline")[1]["chapters"] if c["part"] == part and c["week"]]


class TopicDoneTest(unittest.TestCase):
    def test_reading_only_topic(self):
        admin = helpers.admin_client(S.base)
        helpers.create_user(admin, "td.one", "pw-td-1")
        t = helpers.login(S.base, "td.one", "pw-td-1")
        self.assertIsNone(t.get("/api/my")[1]["topic_done"], "nothing finished yet")
        st, r = t.post("/api/my/read/start", {"read": True})
        self.assertEqual(st, 200)
        td = r["topic_done"]
        self.assertEqual(td["part"], "פתיחה")
        self.assertEqual(td["next"]["chapter_id"], "disks")
        self.assertFalse(td["next"]["locked"])
        # marking it again is not a new finish; the home keeps the card
        self.assertNotIn("topic_done", t.post("/api/my/read/start", {"read": True})[1])
        self.assertEqual(t.get("/api/my")[1]["topic_done"]["part"], "פתיחה")
        # unmarking takes it away
        t.post("/api/my/read/start", {"read": False})
        self.assertIsNone(t.get("/api/my")[1]["topic_done"])

    def test_topic_with_tasks(self):
        admin = helpers.admin_client(S.base)
        helpers.create_user(admin, "td.two", "pw-td-2")
        t = helpers.login(S.base, "td.two", "pw-td-2")
        t.post("/api/my/read/start", {"read": True})
        chs = topic_chapters(t, "יסודות אחסון")
        self.assertGreater(len(chs), 2)
        # every chapter read but the last: no card yet
        for c in chs[:-1]:
            self.assertNotIn("topic_done", t.post("/api/my/read/" + c["id"], {"read": True})[1])
        # reading the last chapter while tasks are still open: not done
        t.post("/api/my/read/" + chs[-1]["id"], {"read": True})
        self.assertEqual(t.get("/api/my")[1]["topic_done"]["part"], "פתיחה")
        t.post("/api/my/read/" + chs[-1]["id"], {"read": False})
        for c in chs:
            for task in t.get("/api/chapter/" + c["id"])[1]["tasks"]:
                self.assertEqual(t.post("/api/submissions", {"task_id": task["id"], "body": "תשובה"})[0], 200)
        st, r = t.post("/api/my/read/" + chs[-1]["id"], {"read": True})
        td = r["topic_done"]
        self.assertEqual(td["part"], "יסודות אחסון")
        self.assertEqual(td["chapters"], len(chs))
        self.assertGreater(td["tasks"], 0)
        lines = [l for c in td["can"] for l in c["lines"]]
        self.assertTrue(any("TiB" in l for l in lines), lines[:3])
        self.assertTrue(all("<" not in l for l in lines), "plain text")
        self.assertEqual(td["next"]["part"], "Fibre Channel")
        self.assertEqual(t.get("/api/my")[1]["topic_done"]["part"], "יסודות אחסון", "the latest finished topic")
        # no times anywhere in the card
        self.assertNotIn("minutes", str(td))
        self.assertNotIn("week", str(td))


if __name__ == "__main__":
    unittest.main()
