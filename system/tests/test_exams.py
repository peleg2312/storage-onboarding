"""Exam gating: a chapter after an exam stays locked for a trainee until the manager approves that exam.

Runs on its own course (fixtures/exam_course.json), loaded through the JSON import:
  intro (w1) · mds (w1: mds-1, mds-exam) · pmax (w2: pmax-1, pmax-exam) · netapp (w2) · ocp (w3: ocp-1, gd-t a lab drill) · glossary (library)
"""
import json
import os
import unittest

import helpers


def helpers_exam_body():
    from onboarding import api
    return api.EXAM_BODY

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
        self.assert_locked("pmax", '"MDS"')
        self.assert_locked("netapp", '"MDS"')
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

    def ask(self, cid, note="", status=200):
        st, b = self.t.post("/api/my/exam/%s/request" % cid, {"note": note})
        self.assertEqual(st, status, b)
        return b

    def decide(self, cid, decision, items=None, status=200, uid=None):
        st, b = self.admin.post("/api/manager/exam/%d/%s" % (uid or self.tid, cid), {"decision": decision, "items": items or []})
        self.assertEqual(st, status, b)
        return b

    def test_25_exam_questions_stay_with_the_mentor(self):
        st, ch = self.t.get("/api/chapter/mds")
        ex = next(t for t in ch["tasks"] if t["id"] == "mds-exam")
        self.assertNotIn("EXAM_Q", json.dumps(ch, ensure_ascii=False))
        self.assertEqual((ex["hints"], ex["body_html"]), ([], helpers_exam_body()))
        self.assertEqual(ch["exam"]["status"], "ready")
        self.assertEqual(ch["exam"]["topic"], "Cisco MDS")
        self.assertEqual([p["id"] for p in ch["exam"]["parts"]], ["mds-exam"])
        self.assertEqual(self.t.get("/api/task/mds-exam")[1]["body_html"], helpers_exam_body())
        self.assertEqual(self.t.get("/api/search?q=EXAM_Q")[1]["tasks"], [], "search does not reach the questions")
        self.assertEqual(self.t.post("/api/my/task/mds-exam/hint/0")[0], 400)
        st, b = self.t.post("/api/submissions", {"task_id": "mds-exam", "body": "x"})
        self.assertEqual(st, 400, b)
        self.assertIn("מבקשים מהחופף", b["error"])
        # the mentor's guide: the questions and the answers of every part
        st, g = self.admin.get("/api/manager/exam/%d/mds" % self.tid)
        self.assertEqual(st, 200, g)
        self.assertIn("EXAM_Q", g["guide"][0]["body_html"])
        self.assertEqual(g["guide"][0]["mentor_html"], "<p>שאלות לבוחן</p>")
        self.assertEqual(self.admin.get("/api/manager/exam/%d/intro" % self.tid)[0], 404, "no exam in that chapter")
        self.assertEqual(self.t.get("/api/manager/exam/%d/mds" % self.tid)[0], 403)

    def test_30_request_waits_and_back_to_the_material_stays_locked(self):
        r = self.ask("mds", "מוכן ביום ראשון")
        self.assertEqual(r["exam"]["status"], "waiting")
        self.ask("mds", status=400)  # one request at a time
        self.assertEqual(self.locked()["pmax"], "mds-exam", "asked is not passed")
        self.assert_locked("pmax", "MDS")
        st, q = self.admin.get("/api/manager/queue")
        item = next(i for i in q["items"] if i.get("exam_request") == r["id"])
        self.assertEqual((item["kind"], item["href"], item["note"]), ("exam", "#/exam/%d/mds" % self.tid, "מוכן ביום ראשון"))
        self.assertEqual(sum(1 for i in q["items"] if i["kind"] == "exam" and i["user_id"] == self.tid), 1, "one item per exam")
        st, n = self.admin.get("/api/notifications")
        self.assertTrue(n["items"][0]["text"].startswith("בקשה למבחן"), n["items"][0])
        st, my = self.t.get("/api/my")
        self.assertEqual(my["gate"]["status"], "submitted")
        self.assertIsNone(my["next"])
        self.decide("mds", "again", status=400)  # back to the material needs a list
        b = self.decide("mds", "again", "zoning: לקרוא שוב את MDS\n\n- device-alias מול fcalias")
        self.assertEqual([(i["text"], i["chapter_id"]) for i in b["exam"]["items"]],
                         [("zoning: לקרוא שוב את MDS", "mds"), ("device-alias מול fcalias", None)])
        self.assertEqual(self.locked()["pmax"], "mds-exam", "back to the material stays locked")
        st, ch = self.t.get("/api/chapter/mds")
        self.assertEqual((ch["exam"]["status"], len(ch["exam"]["items"]), len(ch["exam"]["requests"])), ("again", 2, 1))
        self.assertIn("לחזור על החומר", self.t.get("/api/notifications")[1]["items"][0]["text"])
        self.assertEqual(len(self.t.get("/api/inbox")[1]["exams"]), 1)
        self.assertGreaterEqual(self.t.get("/api/me")[1]["waiting"], 1)
        self.assertEqual(self.t.get("/api/my")[1]["gate"]["status"], "needs_work")
        self.assertFalse([i for i in self.admin.get("/api/manager/queue")[1]["items"] if i["kind"] == "exam"])

    def test_40_passing_opens_up_to_the_next_exam(self):
        self.ask("mds", "חזרתי על הכל")
        b = self.decide("mds", "passed")
        self.assertEqual((b["exam"]["status"], b["exam"]["items"], len(b["exam"]["requests"])), ("passed", [], 2))
        self.ask("mds", status=400)
        self.assertEqual(self.locked(), {"netapp": "pmax-exam", "ocp": "pmax-exam"})
        st, ch = self.t.get("/api/chapter/pmax")
        self.assertEqual(st, 200)
        self.assertEqual([t["id"] for t in ch["tasks"]], ["pmax-1", "pmax-exam"])
        self.assertEqual(self.t.post("/api/my/task/pmax-1/hint/0")[0], 200)
        self.assert_locked("netapp", "PowerMax")
        st, n = self.t.get("/api/notifications")
        self.assertIn("הנושא הבא נפתח", n["items"][0]["text"])
        st, my = self.t.get("/api/my")
        self.assertEqual(my["gate"]["task_id"], "pmax-exam")
        acts = [a["kind"] for a in self.admin.get("/api/activity")[1]["items"]]
        self.assertIn("exam_passed", acts)
        self.assertIn("exam_again", acts)

    def test_50_manager_sees_each_trainees_exams(self):
        st, tr = self.admin.get("/api/manager/trainee/%d" % self.tid)
        self.assertEqual(st, 200)
        ex = {e["id"]: e for e in tr["exams"]}
        self.assertEqual((ex["mds-exam"]["status"], ex["mds-exam"]["passed"], ex["mds-exam"]["locks"]), ("approved", True, 0))
        self.assertEqual((ex["pmax-exam"]["status"], ex["pmax-exam"]["passed"], ex["pmax-exam"]["locks"]), (None, False, 2))
        self.assertEqual([(e["chapter_id"], e["status"], e["attempts"], e["locks"]) for e in tr["exam_topics"]],
                         [("mds", "passed", 2, 0), ("pmax", "ready", 0, 2)])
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
        self.assertEqual(ch["exam"]["status"], "ready")
        # the exam's mentor notes stay with the manager
        st, t = self.t.get("/api/task/mds-exam")
        self.assertNotIn("mentor_html", t)
        self.assertEqual(self.admin.get("/api/task/mds-exam")[1]["mentor_html"], "<p>שאלות לבוחן</p>")

    def test_60_a_started_drill_opens_its_task(self):
        st, tg = self.admin.post("/api/admin/targets", {"name": "lab-mds-x", "kind": "mds", "base_url": "https://lab-mds-x.lab.local",
                                                        "identity": "lab-mds-x", "secret_ref": "gd-x", "options": {},
                                                        "allowed_objects": "interface=fc1/5"})
        self.assertEqual(st, 200, tg)
        st, d = self.admin.post("/api/drills", {"trainee_id": self.tid, "task_id": "gd-t", "target_id": tg["id"]})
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
        self.decide("pmax", "passed")  # tested without a request in the system: still kept as an attempt
        self.assertEqual(self.locked(), {})
        self.assertEqual(len(self.t.get("/api/chapter/pmax")[1]["exam"]["requests"]), 1)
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
        self.decide("pmax", "again", ["בדיקה חוזרת: masking view"])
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


class ExamRequestMigrationTest(unittest.TestCase):
    def test_an_older_database_gains_the_exam_requests_table(self):
        import sqlite3
        import tempfile
        from onboarding import db
        path = os.path.join(tempfile.mkdtemp(), "old.db")
        con = sqlite3.connect(path)
        con.executescript(db.SCHEMA)
        con.execute("DROP TABLE IF EXISTS exam_requests")
        con.execute("INSERT INTO meta(key,value) VALUES('schema_version','2')")
        con.commit()
        con.close()
        keep = db._path
        try:
            db.init(path)
            con = sqlite3.connect(path)
            cols = {r[1] for r in con.execute("PRAGMA table_info(exam_requests)")}
            self.assertTrue({"user_id", "chapter_id", "note", "status", "items", "comment", "decided_at", "decided_by"} <= cols)
            self.assertEqual(con.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()[0], str(db.SCHEMA_VERSION))
            con.close()
        finally:
            db._path = keep
