"""Login, throttling, password rules, logout, CSRF header and the two roles (manager, trainee)."""
import os
import unittest

import helpers

DATA = helpers.fresh_data_dir()

from onboarding import db, security  # noqa: E402

S = None


def setUpModule():
    global S
    S = helpers.Server(DATA)


def tearDownModule():
    S.stop()


class AuthTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.admin = helpers.admin_client(S.base)
        cls.trainee_b_id, pw = helpers.create_user(cls.admin, "trainee.b")
        cls.trainee_id, pw = helpers.create_user(cls.admin, "trainee.a")
        cls.trainee = helpers.activate(S.base, "trainee.a", pw)

    def setUp(self):
        security.throttle.fails.clear()

    def test_login_ok_and_me(self):
        c = helpers.Client(S.base)
        st, b = c.login("trainee.a", helpers.NEW_PW % "trainee.a")
        self.assertEqual(st, 200)
        self.assertEqual(b["user"]["role"], "trainee")
        self.assertNotIn("pw_hash", b["user"])
        st, me = c.get("/api/me")
        self.assertEqual(st, 200)
        self.assertEqual(me["user"]["username"], "trainee.a")
        self.assertNotIn("pending", me)  # the manager's only
        self.assertNotIn("must_change", me["user"])

    def test_login_username_case_insensitive(self):
        st, _ = helpers.Client(S.base).login("TRAINEE.A", helpers.NEW_PW % "trainee.a")
        self.assertEqual(st, 200)

    def test_wrong_password_and_unknown_user(self):
        c = helpers.Client(S.base, ip="10.1.1.1")
        st, b = c.login("trainee.a", "nope-nope-nope")
        self.assertEqual(st, 401)
        self.assertIn("error", b)
        self.assertIsNone(c.cookie)
        st, _ = c.login("nobody", "whatever-123")
        self.assertEqual(st, 401)
        st, _ = c.get("/api/me")
        self.assertEqual(st, 401)

    def test_throttle_after_8_failures(self):
        c = helpers.Client(S.base, ip="10.2.2.2")
        for i in range(8):
            st, _ = c.login("trainee.b", "wrong-pass-%d" % i)
            self.assertEqual(st, 401)
        # even the right password is refused now, for this user and from this address
        st, b = c.login("trainee.b", helpers.NEW_PW % "trainee.b")
        self.assertEqual(st, 429)
        st, _ = helpers.Client(S.base, ip="10.3.3.3").login("trainee.b", helpers.NEW_PW % "trainee.b")
        self.assertEqual(st, 429, "username key blocks from any address")
        st, _ = c.login("trainee.a", helpers.NEW_PW % "trainee.a")
        self.assertEqual(st, 429, "address key blocks any username")
        st, _ = helpers.Client(S.base, ip="10.4.4.4").login("trainee.a", helpers.NEW_PW % "trainee.a")
        self.assertEqual(st, 200)
        st, b = S_admin_audit(self.admin, "login.fail")
        self.assertGreaterEqual(len(b), 8)

    def test_failures_below_limit_then_success_resets_user(self):
        c = helpers.Client(S.base, ip="10.5.5.5")
        for i in range(7):
            self.assertEqual(c.login("trainee.a", "bad-%d-xxxx" % i)[0], 401)
        self.assertEqual(c.login("trainee.a", helpers.NEW_PW % "trainee.a")[0], 200)
        c2 = helpers.Client(S.base, ip="10.6.6.6")
        self.assertEqual(c2.login("trainee.a", "bad-again-xx")[0], 401)
        self.assertEqual(c2.login("trainee.a", helpers.NEW_PW % "trainee.a")[0], 200)

    def test_no_forced_change_and_password_rules(self):
        # the manager types the trainee's password; the trainee works with it right away
        uid, pw = helpers.create_user(self.admin, "fresh.user", password="abc")
        c = helpers.login(S.base, "fresh.user", "abc")
        for path in ("/api/me", "/api/outline", "/api/my", "/api/notifications", "/api/chapter/start"):
            self.assertEqual(c.get(path)[0], 200, path)
        self.assertEqual(c.post("/api/my/read/start", {})[0], 200)
        self.assertEqual(db.q1("SELECT must_change FROM users WHERE id=?", (uid,))["must_change"], 0)
        # changing it is optional; the rules are short: 3 characters, different from the current one
        st, b = c.post("/api/me/password", {"current": "wrong", "new": "Good-Password-1"})
        self.assertEqual(st, 400)
        st, b = c.post("/api/me/password", {"current": "abc", "new": "ab"})
        self.assertEqual(st, 400)
        self.assertIn("3", b["error"])
        st, b = c.post("/api/me/password", {"current": "abc", "new": "abc"})
        self.assertEqual(st, 400)
        st, b = c.post("/api/me/password", {"current": "abc", "new": 123})
        self.assertEqual(st, 400)
        st, b = c.post("/api/me/password", {"current": "abc", "new": "xyz"})
        self.assertEqual(st, 200, b)
        # the old password no longer works
        self.assertEqual(helpers.Client(S.base, ip="10.7.7.7").login("fresh.user", "abc")[0], 401)
        self.assertEqual(helpers.Client(S.base, ip="10.7.7.8").login("fresh.user", "xyz")[0], 200)
        # a new trainee's password follows the same rule
        st, b = self.admin.post("/api/users", {"username": "short.pw", "display_name": "S", "password": "12"})
        self.assertEqual(st, 400)
        st, b = self.admin.post("/api/users", {"username": "no.pw", "display_name": "S"})
        self.assertEqual(st, 400)

    def test_password_change_drops_other_sessions(self):
        uid, temp = helpers.create_user(self.admin, "two.sessions")
        a = helpers.activate(S.base, "two.sessions", temp)
        b = helpers.login(S.base, "two.sessions", helpers.NEW_PW % "two.sessions")
        st, _ = a.post("/api/me/password", {"current": helpers.NEW_PW % "two.sessions", "new": "Another-Pass-77"})
        self.assertEqual(st, 200)
        self.assertEqual(a.get("/api/me")[0], 200)
        self.assertEqual(b.get("/api/me")[0], 401)

    def test_logout(self):
        c = helpers.login(S.base, "trainee.a", helpers.NEW_PW % "trainee.a")
        token = c.cookie
        self.assertEqual(c.get("/api/me")[0], 200)
        st, _ = c.post("/api/logout")
        self.assertEqual(st, 200)
        self.assertIsNone(c.cookie)
        c.cookie = token  # replaying the old cookie must not work
        self.assertEqual(c.get("/api/me")[0], 401)

    def test_csrf_header_required(self):
        c = helpers.login(S.base, "trainee.a", helpers.NEW_PW % "trainee.a")
        st, b = c.post("/api/logout", csrf=False)
        self.assertEqual(st, 403)
        st, b = c.post("/api/my/read/start", {}, csrf=False)
        self.assertEqual(st, 403)
        st, b = helpers.Client(S.base).post("/api/login", {"username": "trainee.a", "password": helpers.NEW_PW % "trainee.a"},
                                            csrf=False)
        self.assertEqual(st, 403)
        st, b = c.call("POST", "/api/logout", {}, headers={"X-ONB": "0"})
        self.assertEqual(st, 403)
        self.assertEqual(c.get("/api/me")[0], 200, "still logged in")

    def test_unauthenticated(self):
        c = helpers.Client(S.base)
        for p in ("/api/me", "/api/outline", "/api/manager/queue", "/api/gameday"):
            self.assertEqual(c.get(p)[0], 401, p)
        self.assertEqual(c.get("/api/nothing-here")[0], 404)

    def test_trainee_cannot_call_manager_endpoints(self):
        t = self.trainee
        for p in ("/api/manager/queue", "/api/manager/overview", "/api/manager/trainee/%d" % self.trainee_id, "/api/users",
                  "/api/activity", "/api/admin/targets", "/api/admin/audit", "/api/admin/export",
                  "/api/gameday", "/api/gameday/runs"):
            self.assertEqual(t.get(p)[0], 403, p)
        self.assertEqual(t.get("/api/outline?user=%d" % self.trainee_id)[0], 403)
        self.assertEqual(t.post("/api/users", {"username": "x1", "display_name": "x", "password": "abc"})[0], 403)
        self.assertEqual(t.post("/api/users/%d/password" % self.trainee_b_id, {"password": "abc"})[0], 403)
        self.assertEqual(t.patch("/api/users/%d" % self.trainee_id, {"active": True})[0], 403)
        self.assertEqual(t.patch("/api/manager/trainee/%d" % self.trainee_id, {"note": "x"})[0], 403)
        self.assertEqual(t.post("/api/admin/import", {"content": {}})[0], 403)
        self.assertEqual(t.post("/api/submissions/1/review", {"decision": "approved"})[0], 403)
        self.assertEqual(t.post("/api/drills", {"trainee_id": self.trainee_id, "task_id": "gameday-11"})[0], 403)
        self.assertEqual(t.put("/api/admin/deny", {"items": []})[0], 403)

    def test_one_manager_two_roles(self):
        a = self.admin
        # the manager opens trainee accounts only: no mentors, no more managers
        for role in ("mentor", "admin"):
            st, b = a.post("/api/users", {"username": "x." + role, "display_name": "X", "role": role, "password": "abc"})
            self.assertEqual(st, 400, role)
        # the mentor endpoints of the old version are gone
        for p in ("/api/mentors", "/api/mentor/queue", "/api/mentor/overview"):
            self.assertEqual(a.get(p)[0], 404, p)
        st, b = a.get("/api/users")
        self.assertEqual({x["role"] for x in b["items"]}, {"admin", "trainee"})
        self.assertFalse(any("mentor_id" in x or "must_change" in x for x in b["items"]))
        # the manager sets a trainee's new password himself
        self.assertEqual(a.post("/api/users/%d/password" % self.trainee_b_id, {"password": "zz"})[0], 400)
        st, b = a.post("/api/users/%d/password" % self.trainee_b_id, {"password": "new-b"})
        self.assertEqual(st, 200, b)
        self.assertEqual(helpers.Client(S.base, ip="10.9.9.9").login("trainee.b", "new-b")[0], 200)
        st, me = a.get("/api/me")
        self.assertEqual(a.post("/api/users/%d/password" % me["user"]["id"], {"password": "abcd"})[0], 404)
        a.post("/api/users/%d/password" % self.trainee_b_id, {"password": helpers.NEW_PW % "trainee.b"})

    def test_deactivated_user_is_logged_out(self):
        uid, temp = helpers.create_user(self.admin, "leaver")
        c = helpers.activate(S.base, "leaver", temp)
        st, _ = self.admin.patch("/api/users/%d" % uid, {"active": False})
        self.assertEqual(st, 200)
        self.assertEqual(c.get("/api/me")[0], 401)
        self.assertEqual(helpers.Client(S.base, ip="10.8.8.8").login("leaver", helpers.NEW_PW % "leaver")[0], 401)

    def test_manager_account_stays(self):
        st, me = self.admin.get("/api/me")
        uid = me["user"]["id"]
        self.assertEqual(self.admin.patch("/api/users/%d" % uid, {"active": False})[0], 400)
        # a role in the request changes nothing: there is nothing to change it to
        self.assertEqual(self.admin.patch("/api/users/%d" % uid, {"role": "trainee"})[0], 400)
        st, b = self.admin.patch("/api/users/%d" % uid, {"display_name": "החופף הראשי", "role": "trainee"})
        self.assertEqual(st, 200, b)
        st, me = self.admin.get("/api/me")
        self.assertEqual((me["user"]["role"], me["user"]["display_name"]), ("admin", "החופף הראשי"))

    def test_duplicate_and_bad_usernames(self):
        self.assertEqual(self.admin.post("/api/users", {"username": "trainee.a", "display_name": "x", "password": "abc"})[0], 400)
        self.assertEqual(self.admin.post("/api/users", {"username": "bad name!", "display_name": "x", "password": "abc"})[0], 400)
        self.assertEqual(self.admin.post("/api/users", {"username": "ok.name", "display_name": "", "password": "abc"})[0], 400)


def S_admin_audit(admin, action):
    st, b = admin.get("/api/admin/audit?action=%s" % action)
    return st, b["items"]


if __name__ == "__main__":
    unittest.main()
