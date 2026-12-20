"""Exam gating: a chapter after an exam stays locked for a trainee until the manager approves that exam.

Runs on its own course (fixtures/exam_course.json), loaded through the JSON import:
  intro (w1) · mds (w1: mds-1, mds-exam) · pmax (w2: pmax-1, pmax-exam) · netapp (w2) · ocp (w3: ocp-1, gd-t) · glossary (library)
"""
import json
import os
import unittest

import helpers

DATA = helpers.fresh_data_dir()

from onboarding import importer  # noqa: E402

S = None
FIXTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "exam_course.json")

EXAM_PAGE = """<!doctype html><html><head><script>
const CH=[{"id":"a","t":"A","p":"Cisco MDS","min":5},{"id":"b","t":"B","p":"PowerMax","min":5}];
const WEEKS=[["שבוע 1","א"]];
</script></head><body>
<section class="ch" data-id="a"><h1>A</h1>
<div class="ex" data-lv="2" id="ex-a-1"><p class="ext">משימה רגילה</p><p>x</p></div>
<div class="ex" data-lv="3" data-kind="exam" id="ex-a-exam"><p class="ext">בוחן MDS</p><p>שאלות</p>
<details><summary>לחופף: מה לבדוק</summary><p>EXAM_MENTOR_NOTE</p></details></div>
</section>
<section class="ch" data-id="b"><h1>B</h1>
<div class="ex exam" data-lv="3" id="ex-b-exam"><p class="ext">בוחן PowerMax</p><p>שאלות</p></div>
<div class="ex" data-lv="1" id="ex-b-1"><span class="gdk theory">GameDay</span><p class="ext">עיוני</p></div>
</section></body></html>
"""


def setUpModule():
    global S
    S = helpers.Server(DATA)
    admin = helpers.admin_client(S.base)
    with open(FIXTURE, encoding="utf-8") as f:
        content = json.load(f)
    st, b = admin.post("/api/admin/import", {"content": content, "apply": True})
    assert st == 200 and b["applied"], b
    assert b["stats"]["exams"] == 2, b["stats"]


def tearDownModule():
    S.stop()


LATER = ("pmax", "netapp", "ocp")


class ExamGatingTest(unittest.TestCase):
    """One trainee, step by step (unittest sorts by name)."""

    @classmethod
    def setUpClass(cls):
        cls.admin = helpers.admin_client(S.base)
        cls.tid, pw = helpers.create_user(cls.admin, "exam.t1")
        cls.t = helpers.activate(S.base, "exam.t1", pw)

    def locked(self, client=None, user=None):
        st, out = (client or self.t).get("/api/outline" + ("?user=%d" % user if user else ""))
        self.assertEqual(st, 200, out)
        return {k: v["exam_id"] for k, v in out["locked"].items()}

    def submit(self, task_id, body="answer"):
        st, b = self.t.post("/api/submissions", {"task_id": task_id, "body": body})
        self.assertEqual(st, 200, b)
        return b["id"]

    def review(self, sid, decision, comment=""):
        st, b = self.admin.post("/api/submissions/%d/review" % sid, {"decision": decision, "comment": comment})
        self.assertEqual(st, 200, b)

    def assert_locked(self, cid, exam_title):
        st, b = self.t.get("/api/chapter/" + cid)
        self.assertEqual(st, 403, (cid, b))
        self.assertTrue(b["locked"])
        self.assertIn(exam_title, b["error"])
        self.assertIn("נעול", b["error"])

    def test_10_locked_before_any_exam_is_passed(self):
        # every locked chapter names the earliest exam that holds the trainee back: that is the one to do next
        self.assertEqual(self.locked(), {"pmax": "mds-exam", "netapp": "mds-exam", "ocp": "mds-exam"})
        for cid in ("intro", "mds", "glossary"):
            self.assertEqual(self.t.get("/api/chapter/" + cid)[0], 200, cid)
        self.assert_locked("pmax", "בוחן MDS")
        self.assert_locked("netapp", "בוחן MDS")
        st, b = self.t.get("/api/chapter/pmax")
        self.assertEqual(b["exam"], {"id": "mds-exam", "title": "בוחן MDS", "chapter_id": "mds"})
        self.assertNotIn("LOCKED_PMAX_BODY", json.dumps(b, ensure_ascii=False))
        # nothing inside a locked chapter can be reached another way
        for st, b in (self.t.get("/api/task/pmax-1"), self.t.get("/api/task/pmax-exam"),
                      self.t.post("/api/my/task/pmax-1/hint/0"), self.t.post("/api/my/task/ocp-1/start"),
                      self.t.post("/api/my/read/netapp", {}),
                      self.t.post("/api/submissions", {"task_id": "pmax-exam", "body": "x"})):
            self.assertEqual(st, 403, b)
            self.assertTrue(b.get("locked"), b)
        # the chapter before a locked one says that the next one is locked
        st, ch = self.t.get("/api/chapter/mds")
        self.assertTrue(ch["next"]["locked"])
        self.assertFalse(ch["prev"]["locked"])
        # search: no text, title or task of a locked chapter; the library still shows
        st, res = self.t.get("/api/search?q=SECRETWORD")
        self.assertEqual(st, 200)
        self.assertEqual([c["id"] for c in res["chapters"]], ["glossary"])
        self.assertEqual(res["tasks"], [])
        self.assertEqual(self.t.get("/api/search?q=LOCKED_PMAX")[1]["chapters"], [])
        # the manager is never locked out, and his search finds everything
        for cid in LATER:
            self.assertEqual(self.admin.get("/api/chapter/" + cid)[0], 200)
        self.assertEqual(self.admin.get("/api/task/pmax-1")[0], 200)
        st, res = self.admin.get("/api/search?q=SECRETWORD")
        self.assertEqual({c["id"] for c in res["chapters"]}, {"netapp", "glossary"})
        self.assertEqual([t["id"] for t in res["tasks"]], ["netapp-1"])
        self.assertNotIn("locked", self.admin.get("/api/outline")[1], "the manager's own outline has no locks")

    def test_20_progress_and_dashboard_while_locked(self):
        st, my = self.t.get("/api/my")
        self.assertEqual(st, 200)
        counts = my["progress"]["counts"]
        self.assertEqual((counts["chapters"], counts["tasks"]), (5, 7), "locked chapters still count in the plan")
        self.assertEqual(my["gate"]["task_id"], "mds-exam")
        self.assertEqual(my["gate"]["locked_chapters"], 3)
        self.assertEqual([e["id"] for e in my["exams"]], ["mds-exam", "pmax-exam"])
        self.assertFalse(any(e["passed"] for e in my["exams"]))
        # what people see is topics (a chapter's part), in chapter order, library left out
        parts = my["progress"]["parts"]
        self.assertEqual([p["part"] for p in parts], ["פתיחה", "Cisco MDS", "PowerMax", "NetApp ONTAP", "OpenShift"])
        self.assertEqual({p["part"]: (p["chapters"], p["tasks"]) for p in parts}["Cisco MDS"], (1, 2))
        self.assertEqual(parts[0]["first"], "intro")
        self.assertEqual(my["progress"]["current_part"], "פתיחה")
        self.assertEqual(my["next"]["part"], "פתיחה")
        self.assertIn("part", self.t.get("/api/outline")[1]["chapters"][0])
        self.assertEqual(self.t.get("/api/outline")[1]["current_part"], "פתיחה")
        # reading week 1 and doing its task: the next step is the exam, not a locked chapter
        for cid in ("intro", "mds"):
            self.assertEqual(self.t.post("/api/my/read/" + cid, {})[0], 200)
        sid = self.submit("mds-1")
        self.review(sid, "approved")
        st, my = self.t.get("/api/my")
        self.assertEqual(my["next"]["task"]["id"], "mds-exam")
        self.assertEqual(my["progress"]["current_part"], "Cisco MDS", "the topic follows the next step")
        mds = next(p for p in my["progress"]["parts"] if p["part"] == "Cisco MDS")
        self.assertEqual((mds["read"], mds["approved"], mds["complete"]), (1, 1, False))
        self.assertTrue(my["progress"]["parts"][0]["complete"])

    def test_30_pending_and_returned_exam_stays_locked(self):
        sid = self.submit("mds-exam", "my exam answers")
        self.assertEqual(self.locked()["pmax"], "mds-exam", "submitted is not passed")
        self.assert_locked("pmax", "בוחן MDS")
        st, q = self.admin.get("/api/manager/queue")
        item = next(i for i in q["items"] if i["id"] == sid)
        self.assertEqual(item["kind"], "exam")
        st, n = self.admin.get("/api/notifications")
        self.assertTrue(n["items"][0]["text"].startswith("בוחן להגשה"), n["items"][0])
        st, my = self.t.get("/api/my")
        self.assertEqual(my["gate"]["status"], "submitted")
        self.assertIsNone(my["next"])
        self.review(sid, "needs_work", "חסר הסבר על zoneset activate")
        self.assertEqual(self.locked()["pmax"], "mds-exam", "returned for fixes stays locked")
        self.assert_locked("pmax", "בוחן MDS")
        type(self).returned = sid

    def test_40_approval_opens_up_to_the_next_exam(self):
        sid = self.submit("mds-exam", "fixed answers")
        # approving the older, returned attempt does not pass the exam: only the latest attempt counts
        self.review(self.returned, "approved")
        self.assertIn("pmax", self.locked())
        self.review(sid, "approved")
        self.assertEqual(self.locked(), {"netapp": "pmax-exam", "ocp": "pmax-exam"})
        st, ch = self.t.get("/api/chapter/pmax")
        self.assertEqual(st, 200)
        self.assertEqual([t["id"] for t in ch["tasks"]], ["pmax-1", "pmax-exam"])
        self.assertEqual(self.t.post("/api/my/task/pmax-1/hint/0")[0], 200)
        self.assert_locked("netapp", "בוחן PowerMax")
        st, n = self.t.get("/api/notifications")
        self.assertIn("עברת את הבוחן", n["items"][0]["text"])
        st, my = self.t.get("/api/my")
        self.assertEqual(my["gate"]["task_id"], "pmax-exam")

    def test_50_manager_sees_each_trainees_exams(self):
        st, tr = self.admin.get("/api/manager/trainee/%d" % self.tid)
        self.assertEqual(st, 200)
        ex = {e["id"]: e for e in tr["exams"]}
        self.assertEqual((ex["mds-exam"]["status"], ex["mds-exam"]["passed"], ex["mds-exam"]["locks"]), ("approved", True, 0))
        self.assertEqual((ex["pmax-exam"]["status"], ex["pmax-exam"]["passed"], ex["pmax-exam"]["locks"]), (None, False, 2))
        self.assertEqual(tr["locked_chapters"], 2)
        st, ov = self.admin.get("/api/manager/overview")
        me = next(x for x in ov["trainees"] if x["user"]["id"] == self.tid)
        self.assertEqual(me["exams"], {"passed": 1, "total": 2, "waiting": 0})
        # looking at the trainee's view: the manager reads the chapter and sees it is locked for the trainee
        self.assertEqual(self.locked(self.admin, self.tid), {"netapp": "pmax-exam", "ocp": "pmax-exam"})
        st, ch = self.admin.get("/api/chapter/netapp?user=%d" % self.tid)
        self.assertEqual(st, 200)
        self.assertEqual(ch["locked_for_trainee"]["exam_id"], "pmax-exam")
        st, ch = self.admin.get("/api/chapter/pmax?user=%d" % self.tid)
        self.assertNotIn("locked_for_trainee", ch)
        # the exam's mentor notes stay with the manager
        st, t = self.t.get("/api/task/mds-exam")
        self.assertNotIn("mentor_html", t)
        self.assertEqual(self.admin.get("/api/task/mds-exam")[1]["mentor_html"], "<p>שאלות לבוחן</p>")

    def test_60_a_started_drill_opens_its_task(self):
        st, d = self.admin.post("/api/drills", {"trainee_id": self.tid, "task_id": "gd-t"})
        self.assertEqual(st, 200, d)
        self.assertEqual(self.t.get("/api/task/gd-t")[0], 403, "a planned drill opens nothing yet")
        self.assertEqual(self.admin.post("/api/drills/%d/state" % d["id"], {"state": "live"})[0], 200)
        self.assertEqual(self.t.get("/api/task/gd-t")[0], 200)
        self.assertEqual(self.t.get("/api/chapter/ocp")[0], 200)
        self.submit("gd-t", "found it")
        self.assertEqual(self.t.get("/api/task/ocp-1")[0], 403, "only the drill's own task opens")
        self.assertEqual(self.admin.post("/api/drills/%d/state" % d["id"], {"state": "closed"})[0], 200)
        self.assertEqual(self.t.get("/api/chapter/ocp")[0], 403)

    def test_70_second_exam_opens_the_rest(self):
        sid = self.submit("pmax-exam")
        self.review(sid, "approved")
        self.assertEqual(self.locked(), {})
        for cid in LATER:
            self.assertEqual(self.t.get("/api/chapter/" + cid)[0], 200, cid)
        st, res = self.t.get("/api/search?q=SECRETWORD")
        self.assertEqual({c["id"] for c in res["chapters"]}, {"netapp", "glossary"})
        st, my = self.t.get("/api/my")
        self.assertIsNone(my["gate"])
        st, ov = self.admin.get("/api/manager/overview")
        me = next(x for x in ov["trainees"] if x["user"]["id"] == self.tid)
        self.assertEqual(me["exams"]["passed"], 2)

    def test_80_returning_a_passed_exam_locks_again(self):
        st, subs = self.admin.get("/api/submissions?user=%d&task=pmax-exam" % self.tid)
        self.review(subs["items"][0]["id"], "needs_work", "בדיקה חוזרת: חסר")
        self.assertEqual(self.locked(), {"netapp": "pmax-exam", "ocp": "pmax-exam"})

    def test_90_locks_are_per_trainee(self):
        uid, pw = helpers.create_user(self.admin, "exam.t2")
        t2 = helpers.activate(S.base, "exam.t2", pw)
        self.assertEqual(set(t2.get("/api/outline")[1]["locked"]), {"pmax", "netapp", "ocp"})
        self.assertEqual(t2.get("/api/chapter/pmax")[0], 403)


class ExamImportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.admin = helpers.admin_client(S.base)

    def test_html_marker(self):
        c = importer.parse(EXAM_PAGE)
        kinds = {t["id"]: t["kind"] for t in c["tasks"]}
        self.assertEqual(kinds, {"a-1": "task", "a-exam": "exam", "b-exam": "exam", "b-1": "gameday_theory"})
        self.assertEqual(c["stats"]["exams"], 2)
        exam = next(t for t in c["tasks"] if t["id"] == "a-exam")
        self.assertIn("EXAM_MENTOR_NOTE", exam["mentor_html"])
        self.assertNotIn("EXAM_MENTOR_NOTE", exam["body_html"])
        st, b = self.admin.post("/api/admin/import", {"html": EXAM_PAGE})
        self.assertEqual(st, 200, b)
        self.assertEqual(b["stats"]["exams"], 2)
        self.assertFalse(b["applied"])

    def test_json_kind_exam_and_round_trip(self):
        st, hdrs, body = self.admin.raw("GET", "/api/admin/export")
        content = json.loads(body)
        self.assertEqual(sorted(t["id"] for t in content["tasks"] if t["kind"] == "exam"), ["mds-exam", "pmax-exam"])
        st, b = self.admin.post("/api/admin/import", {"content": content})
        self.assertEqual(st, 200, b)
        self.assertEqual(b["stats"]["exams"], 2)
        d = b["diff"]
        self.assertEqual(d["chapters_added"] + d["chapters_removed"] + d["tasks_added"] + d["tasks_removed"], [])
        content["tasks"][0]["kind"] = "quiz"
        self.assertEqual(self.admin.post("/api/admin/import", {"content": content})[0], 400)


if __name__ == "__main__":
    unittest.main()


class ExamPartsTest(unittest.TestCase):
    """The course marks exams with mode "exam" and splits each into parts; a part up to the examiner is optional."""

    def test_mode_exam_parts_and_optional(self):
        from onboarding import importer
        self.assertEqual(importer.exam_kind({"kind": "task", "mode": "exam", "title": "מבחן בעל פה"}), "exam")
        self.assertEqual(importer.exam_kind({"kind": "task", "mode": "exam", "title": "חקירה בייצור (אופציונלי)"}), "task")
        self.assertEqual(importer.exam_kind({"kind": "task", "mode": "exam", "title": "חלק 3 (לפי החלטת הבוחן)"}), "task")
        self.assertEqual(importer.exam_kind({"kind": "task", "mode": "exam", "title": "x", "optional": True}), "task")
        self.assertEqual(importer.exam_kind({"kind": "task", "mode": "lab", "title": "x"}), "task")
        self.assertEqual(importer.exam_kind({"kind": "gameday_hands", "mode": "exam", "title": "x"}), "gameday_hands")

    def test_built_in_course_gates_on_required_parts(self):
        import json
        from onboarding import importer
        with open(helpers.REAL_SEED, encoding="utf-8") as f:
            content = json.load(f)
        req = [t["id"] for t in content["tasks"] if importer.exam_kind(t) == "exam"]
        chapters = {t.split("-exam-")[0] for t in req}
        self.assertEqual(chapters, {"mds", "pmax", "ontap", "pflex", "ocp"})
        self.assertNotIn("pflex-exam-3", req)
