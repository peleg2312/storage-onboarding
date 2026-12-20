"""The manager account at first start, and the move from an older database that had mentors."""
import os
import tempfile
import time
import unittest

import helpers

helpers.fresh_data_dir()

from onboarding import __main__ as main, config, db, security  # noqa: E402


def old_database(data_dir):
    """A database as an older version left it: an admin who must change his password, two mentors (one logged in),
    trainees assigned to a mentor, and a submission the mentor reviewed."""
    config.DATA_DIR = data_dir
    db.close_local()
    db.init(config.db_path())
    security.ITERATIONS = 20000
    t = time.time()
    with db.tx() as c:
        def user(name, role, mentor=None, must_change=1, active=1):
            return c.execute("""INSERT INTO users(username,display_name,role,pw_hash,must_change,active,mentor_id,created_at)
                                VALUES(?,?,?,?,?,?,?,?)""", (name, name.title(), role, security.hash_password("pw-" + name),
                                                             must_change, active, mentor, t)).lastrowid
        admin = user("admin", "admin")
        m1 = user("old.mentor", "mentor", must_change=0)
        user("old.mentor2", "mentor", active=0)
        tr = user("old.trainee", "trainee", mentor=m1)
        security.new_session(c, m1, 12)
        sid = c.execute("INSERT INTO submissions(user_id,task_id,body,status,created_at,reviewed_by,reviewed_at) VALUES(?,?,?,?,?,?,?)",
                        (tr, "performance-1", "answer", "approved", t, m1, t)).lastrowid
        c.execute("INSERT INTO comments(submission_id,author_id,body,kind,created_at) VALUES(?,?,?,?,?)",
                  (sid, m1, "well done", "review_approved", t))
    db.close_local()
    return {"admin": admin, "mentor": m1, "trainee": tr, "sub": sid}


class MigrationTest(unittest.TestCase):
    def test_mentors_are_switched_off_and_history_stays(self):
        d = tempfile.mkdtemp(prefix="onb-old-")
        ids = old_database(d)
        s = helpers.Server(d)  # startup runs the migration
        try:
            rows = {r["username"]: r for r in db.q("SELECT * FROM users")}
            self.assertEqual(rows["old.mentor"]["active"], 0)
            self.assertEqual(rows["old.mentor"]["role"], "mentor", "the row stays, so its history keeps a name")
            self.assertTrue(all(r["mentor_id"] is None for r in rows.values()))
            self.assertTrue(all(r["must_change"] == 0 for r in rows.values()))
            self.assertEqual(db.q("SELECT * FROM sessions WHERE user_id=?", (ids["mentor"],)), [])
            # the mentor can't log in; the manager and the trainee go straight in, no password change
            self.assertEqual(helpers.Client(s.base, ip="10.0.0.1").login("old.mentor", "pw-old.mentor")[0], 401)
            a = helpers.login(s.base, "admin", "pw-admin")
            self.assertEqual(a.get("/api/manager/queue")[0], 200)
            t = helpers.login(s.base, "old.trainee", "pw-old.trainee")
            self.assertEqual(t.get("/api/outline")[0], 200)
            # the manager's lists hold no mentor; the old review still names who wrote it
            st, users = a.get("/api/users")
            self.assertEqual({u["username"] for u in users["items"]}, {"admin", "old.trainee"})
            st, sub = a.get("/api/submissions/%d" % ids["sub"])
            self.assertEqual(sub["reviewer"], "Old.Mentor")
            self.assertEqual(sub["comments"][0]["author"], "Old.Mentor")
            st, my = t.get("/api/my")
            self.assertEqual(st, 200)
            # once is enough: a second start changes nothing and logs nothing new
            n = len(db.q("SELECT 1 FROM audit_log WHERE action='migrate.mentors_off'"))
            self.assertEqual(n, 1)
            main.simplify_roles()
            self.assertEqual(len(db.q("SELECT 1 FROM audit_log WHERE action='migrate.mentors_off'")), 1)
            # the manager can't bring a mentor back through the API
            self.assertEqual(a.patch("/api/users/%d" % ids["mentor"], {"active": True})[0], 404)
            self.assertEqual(a.post("/api/users/%d/password" % ids["mentor"], {"password": "abc"})[0], 404)
        finally:
            s.stop()


class FirstStartTest(unittest.TestCase):
    def test_default_manager_is_admin_123(self):
        d = tempfile.mkdtemp(prefix="onb-first-")
        s = helpers.Server(d, admin_password="")
        try:
            u = db.q1("SELECT * FROM users WHERE username='admin'")
            self.assertEqual((u["role"], u["must_change"], u["display_name"]), ("admin", 0, "החופף"))
            c = helpers.Client(s.base)
            st, b = c.login("admin", "123")
            self.assertEqual(st, 200, b)
            for p in ("/api/me", "/api/manager/overview", "/api/users", "/api/gameday", "/api/admin/targets"):
                self.assertEqual(c.get(p)[0], 200, p)
            # changing it stays possible, and optional
            st, b = c.post("/api/me/password", {"current": "123", "new": "456"})
            self.assertEqual(st, 200, b)
            self.assertEqual(helpers.Client(s.base, ip="10.0.0.2").login("admin", "456")[0], 200)
        finally:
            s.stop()

    def test_password_from_file_or_env_wins(self):
        d = tempfile.mkdtemp(prefix="onb-file-")
        pwfile = os.path.join(tempfile.mkdtemp(prefix="onb-pw-"), "pw")
        with open(pwfile, "w") as f:
            f.write("from-the-file\n")
        s = helpers.Server(d, admin_password="", admin_password_file=pwfile)
        try:
            self.assertEqual(helpers.Client(s.base, ip="10.0.1.1").login("admin", "123")[0], 401)
            self.assertEqual(helpers.Client(s.base, ip="10.0.1.2").login("admin", "from-the-file")[0], 200)
        finally:
            s.stop()
        d = tempfile.mkdtemp(prefix="onb-env-")
        s = helpers.Server(d, admin_password="from-env", admin_password_file=pwfile)
        try:
            self.assertEqual(helpers.Client(s.base, ip="10.0.1.3").login("admin", "from-env")[0], 200)
            self.assertEqual(helpers.Client(s.base, ip="10.0.1.4").login("admin", "from-the-file")[0], 401)
        finally:
            s.stop()

    def test_cli_reset_password(self):
        d = tempfile.mkdtemp(prefix="onb-cli-")
        s = helpers.Server(d)
        try:
            import contextlib
            import io
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(main.main(["reset-password", "admin", "abc"]), 0)
            self.assertIn("abc", out.getvalue())
            self.assertEqual(helpers.Client(s.base, ip="10.0.2.1").login("admin", "abc")[0], 200)
            with self.assertRaises(SystemExit):
                main.main(["reset-password", "admin", "ab"])
        finally:
            s.stop()


if __name__ == "__main__":
    unittest.main()
