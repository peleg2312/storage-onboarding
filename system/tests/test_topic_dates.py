"""The mentor's target date per topic for one trainee: only the mentor sets it and only the mentor sees it."""
import unittest

import helpers

S = None


def setUpModule():
    global S
    S = helpers.Server(helpers.fresh_data_dir())


def tearDownModule():
    S.stop()


class TopicDatesTest(unittest.TestCase):
    def test_set_change_remove_and_hide_from_trainee(self):
        admin = helpers.admin_client(S.base)
        helpers.create_user(admin, "dates.one", "pw-dates-1")
        t = helpers.login(S.base, "dates.one", "pw-dates-1")
        uid = t.get("/api/me")[1]["user"]["id"]
        url = "/api/manager/trainee/%d" % uid
        card = admin.get(url)[1]
        self.assertEqual(card["topic_dates"], {})
        a, b = [p["part"] for p in card["progress"]["parts"]][:2]
        self.assertEqual(admin.call("PATCH", url, {"topic_dates": {a: "2031-01-15"}})[0], 200)
        self.assertEqual(admin.call("PATCH", url, {"topic_dates": {b: "2031-02-01"}})[0], 200)
        self.assertEqual(admin.get(url)[1]["topic_dates"], {a: "2031-01-15", b: "2031-02-01"})
        self.assertEqual(admin.call("PATCH", url, {"topic_dates": {a: None}})[0], 200)
        self.assertEqual(admin.get(url)[1]["topic_dates"], {b: "2031-02-01"})
        for path in ("/api/me", "/api/my", "/api/outline"):
            body = str(t.get(path)[1])
            self.assertNotIn("2031-02-01", body, path)
            self.assertNotIn("topic_dates", body, path)
        self.assertEqual(admin.call("PATCH", url, {"topic_dates": {"no such topic": "2031-01-01"}})[0], 404)
        self.assertEqual(admin.call("PATCH", url, {"topic_dates": {a: "15/01/2031"}})[0], 400)
        self.assertEqual(admin.call("PATCH", url, {"topic_dates": ["x"]})[0], 400)
        self.assertEqual(t.call("PATCH", url, {"topic_dates": {a: "2031-01-15"}})[0], 403)


if __name__ == "__main__":
    unittest.main()
