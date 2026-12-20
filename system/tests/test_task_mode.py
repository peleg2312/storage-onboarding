"""Task cards name their type of work: the content's mode (readonly, lab, paper, ...) is stored and served."""
import json
import unittest

import helpers

DATA = helpers.fresh_data_dir()


class TaskModeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.S = helpers.Server(DATA)
        cls.admin = helpers.admin_client(cls.S.base)

    @classmethod
    def tearDownClass(cls):
        cls.S.stop()

    def test_chapter_tasks_carry_their_mode(self):
        with open(helpers.REAL_SEED, encoding="utf-8") as f:
            seed = json.load(f)
        want = {t["id"]: t.get("mode") for t in seed["tasks"] if t.get("mode") in ("lab", "paper", "readonly")}
        cid = next(t["chapter_id"] for t in seed["tasks"] if t["id"] in want)
        st, ch = self.admin.get("/api/chapter/" + cid)
        self.assertEqual(st, 200, ch)
        got = {t["id"]: t["mode"] for t in ch["tasks"] if t["id"] in want}
        self.assertTrue(got)
        for tid, mode in got.items():
            self.assertEqual(mode, want[tid], tid)


if __name__ == "__main__":
    unittest.main()
