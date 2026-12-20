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

    def test_upgrade_from_1_2_2_fills_modes(self):
        """A 1.2.2 database has no tasks.mode: the column is added on start and filled from the seed by task id."""
        import contextlib
        import io
        import sqlite3
        from onboarding import __main__ as main
        from onboarding import config, db
        db.close_local()
        con = sqlite3.connect(config.db_path())
        con.execute("ALTER TABLE tasks DROP COLUMN mode")
        con.commit()
        con.close()
        with contextlib.redirect_stdout(io.StringIO()):
            main.bootstrap()
        st, ch = self.admin.get("/api/chapter/" + self.cid_with_lab())
        self.assertEqual(st, 200, ch)
        self.assertTrue(any(t["mode"] == "lab" for t in ch["tasks"]), [t["mode"] for t in ch["tasks"]])

    def cid_with_lab(self):
        with open(helpers.REAL_SEED, encoding="utf-8") as f:
            seed = json.load(f)
        return next(t["chapter_id"] for t in seed["tasks"] if t.get("mode") == "lab")


if __name__ == "__main__":
    unittest.main()
