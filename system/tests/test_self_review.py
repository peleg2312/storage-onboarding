"""The trainee's self-check marks and the review page: saved on the server, private, mixed across topics."""
import unittest

import helpers

DATA = helpers.fresh_data_dir()

S = None


def setUpModule():
    global S
    S = helpers.Server(DATA, keep_exams=True)


def tearDownModule():
    S.stop()


class SelfReviewTest(unittest.TestCase):
    def trainee(self, name):
        self.admin = helpers.admin_client(S.base)
        helpers.create_user(self.admin, name, "pw-" + name)
        return helpers.login(S.base, name, "pw-" + name)

    def review(self, t, part=""):
        from urllib.parse import quote
        st, d = t.get("/api/my/review" + ("?part=" + quote(part) if part else ""))
        self.assertEqual(st, 200)
        return d

    def test_every_course_chapter_has_questions(self):
        from onboarding import api, db
        missing = [c["id"] for c in db.q("SELECT id,part,html FROM chapters WHERE week IS NOT NULL")
                   if not api.exam_chapter(c["id"]) and '"sc"' in c["html"] and not api.self_questions(c["html"])]
        self.assertEqual(missing, [])
        q = api.self_questions(db.q1("SELECT html FROM chapters WHERE id='disks'")["html"])
        self.assertGreaterEqual(len(q), 3)
        self.assertFalse(q[0]["q"][0].isdigit(), "the page's own number is not part of the question")
        self.assertEqual(len({x["key"] for x in q}), len(q))

    def test_mark_comes_back(self):
        from onboarding import db
        t = self.trainee("rv.a")
        d = self.review(t)
        self.assertEqual((d["items"], d["total"]), ([], 0), "nothing before a chapter is read")
        self.assertEqual(t.get("/api/my")[1]["review"], {"due": 0, "again": 0})
        for cid in ("disks", "storage-types", "fc-phys"):
            self.assertEqual(t.post("/api/my/read/" + cid, {})[0], 200)
        d = self.review(t)
        self.assertEqual(len(d["items"]), 8)
        self.assertNotEqual(d["items"][0]["part"], d["items"][1]["part"], "topics alternate")
        self.assertEqual(t.post("/api/my/selfcheck", {"marks": [{"chapter": "disks", "i": 1, "v": "n"}, {"chapter": "disks", "i": 0, "v": "k"}]})[1]["saved"], 2)
        self.assertEqual(t.get("/api/chapter/disks")[1]["self_marks"], {"0": "k", "1": "n"})
        seen = {(x["chapter"], x["i"]) for x in self.review(t)["items"]}
        self.assertFalse(seen & {("disks", 0), ("disks", 1)}, "just answered: not again in the next round")
        # later, on another day
        with db.tx() as c:
            c.execute("UPDATE self_marks SET at=at-?", (3 * 86400,))
        d = self.review(t)
        self.assertEqual((d["items"][0]["chapter"], d["items"][0]["i"], d["items"][0]["v"]), ("disks", 1, "n"), "what was not known comes first")
        self.assertEqual(d["again"], 1)
        # another PC
        t2 = helpers.login(S.base, "rv.a", "pw-rv.a", ip="10.0.0.8")
        self.assertEqual(t2.get("/api/my")[1]["review"]["again"], 1)
        # unmark
        self.assertEqual(t.post("/api/my/selfcheck", {"marks": [{"chapter": "disks", "i": 1, "v": ""}]})[0], 200)
        self.assertEqual(self.review(t)["again"], 0)

    def test_one_topic_and_private(self):
        t = self.trainee("rv.b")
        for cid in ("disks", "fc-phys"):
            t.post("/api/my/read/" + cid, {})
        part = t.get("/api/chapter/fc-phys")[1]["chapter"]["part"]
        d = self.review(t, part)
        self.assertTrue(d["items"])
        self.assertEqual({x["part"] for x in d["items"]}, {part})
        self.assertEqual(len(d["parts"]), 2, "the topic list stays whole")
        for x in d["items"]:
            t.post("/api/my/selfcheck", {"marks": [{"chapter": x["chapter"], "i": x["i"], "v": "k"}]})
        self.assertEqual(len(self.review(t, part)["items"]), len(d["items"]), "before an exam the whole topic can be asked again")
        self.assertEqual(self.admin.get("/api/my/review")[0], 403)
        self.assertNotIn("self_marks", self.admin.get("/api/chapter/disks")[1])

    def test_bad_input_and_locks(self):
        t = self.trainee("rv.c")
        for bad in ({}, {"marks": []}, {"marks": "x"}, {"marks": [3]}, {"marks": [{"chapter": "disks", "i": "0", "v": "n"}]},
                    {"marks": [{"chapter": "disks", "i": True, "v": "n"}]}, {"marks": [{"chapter": "disks", "i": 0, "v": "z"}]},
                    {"marks": [{"chapter": "disks", "i": 0}]}, {"marks": [{"chapter": ["disks"], "i": 0, "v": "n"}]}):
            self.assertEqual(t.post("/api/my/selfcheck", bad)[0], 400, bad)
        locked = sorted(t.get("/api/outline")[1]["locked"])
        self.assertTrue(locked)
        st, d = t.post("/api/my/selfcheck", {"marks": [{"chapter": locked[0], "i": 0, "v": "n"}, {"chapter": "gone", "i": 0, "v": "n"}, {"chapter": "disks", "i": 99, "v": "n"}]})
        self.assertEqual((st, d["saved"]), (200, 0))
        self.assertEqual(self.review(t)["total"], 0)


if __name__ == "__main__":
    unittest.main()
