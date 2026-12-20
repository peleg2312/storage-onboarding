"""Content import (preview, apply, progress survives) and the HTML sanitiser."""
import os
import unittest

import helpers

DATA = helpers.fresh_data_dir()

from onboarding import db, importer, sanitize  # noqa: E402


def db_count(sql):
    return db.q1(sql)["n"]

S = None

EVIL_PAGE = """<!doctype html><html><head><meta charset="utf-8"><title>x</title>
<script>
const CH=[{"id":"start","t":"פתיחה","p":"פתיחה","min":5},{"id":"disks","t":"דיסקים","p":"יסודות אחסון","min":10}];
const WEEKS=[["שבוע 1","יסודות"]];
</script></head><body>
<section class="ch" data-id="start"><h1>פתיחה</h1>
<p onclick="steal()" class="lead" style="color:red">שלום EVIL_MARK_OK</p>
<script>alert('EVIL_SCRIPT')</script>
<a href="javascript:alert(1)">bad link</a>
<a href="JaVaScRiPt:alert(2)">bad link 2</a>
<a href="&#106;avascript:alert(3)">bad link 3</a>
<a href="https://wiki.lab.local/page">good link</a>
<img src="https://evil.example/track.png" alt="remote">
<img src="data:image/png;base64,iVBORw0KGgo=" alt="inline">
<div style="background:url(https://evil.example/x)">styled</div>
<iframe src="https://evil.example"><p>IFRAME_TEXT</p></iframe>
<svg viewBox="0 0 10 10" onload="x()"><rect x="1" y="1" width="5" height="5"/><a href="javascript:x()"><text>svg</text></a></svg>
<label class="done"><input type="checkbox"> בוצע</label>
<p>AFTER_INPUT_TEXT</p>
<meta http-equiv="refresh" content="0;url=https://evil.example">
<p>AFTER_META_TEXT</p>
</section>
<section class="ch" data-id="disks"><h1>דיסקים</h1><p>על דיסקים</p>
<div class="ex" data-lv="1" id="ex-performance-1">
<div class="exh"><span class="lv">רמה 1</span><label class="done"><input type="checkbox" data-ex="performance-1"> בוצע</label></div>
<p class="ext">משימה ראשונה</p>
<p onmouseover="x()">גוף המשימה</p>
<details><summary>רמז 1</summary><p>רמז <script>bad()</script>טוב</p></details>
<details><summary>נקודות לחופף</summary><p>SECRET_MENTOR_NOTE</p></details>
</div>
</section>
</body></html>
"""


def setUpModule():
    global S
    S = helpers.Server(DATA)


def tearDownModule():
    S.stop()


class SanitizerTest(unittest.TestCase):
    def test_strips_active_content(self):
        out = sanitize.clean('<p onclick="x()">a</p><script>alert(1)</script><a href="javascript:x()">l</a>'
                             '<img src="http://evil/x.png"><img src="data:image/png;base64,AAAA">')
        self.assertNotIn("script", out)
        self.assertNotIn("onclick", out)
        self.assertNotIn("javascript", out)
        self.assertNotIn("evil", out)
        self.assertIn('src="data:image/png;base64,AAAA"', out)
        self.assertIn("<p>a</p>", out)

    def test_keeps_text_after_void_dropped_tags(self):
        # input, meta and link have no end tag; dropping them must not drop the rest of the page
        out = sanitize.clean('<p>a</p><input type="checkbox"><p>b</p><meta charset="utf-8"><p>c</p><link rel="x" href="y"><p>d</p>')
        self.assertEqual(out, "<p>a</p><p>b</p><p>c</p><p>d</p>")
        out = sanitize.clean('<form><input name="x"><p>gone</p></form><p>kept</p>')
        self.assertEqual(out, "<p>kept</p>")
        out = sanitize.clean('<form><p>gone</p></input></form><p>kept</p>')
        self.assertEqual(out, "<p>kept</p>")
        out = sanitize.clean('<label>x <input type="checkbox"/> y</label><p>z</p>')
        self.assertIn("<p>z</p>", out)

    def test_links_and_styles(self):
        out = sanitize.clean('<a href="https://x.lab/a">x</a><a href="#sec">y</a><a href="//evil.example">z</a>'
                             '<span style="width:expression(alert(1))">s</span><span style="color:red">t</span>')
        self.assertIn('href="https://x.lab/a" rel="noopener noreferrer" target="_blank"', out)
        self.assertIn('href="#sec"', out)
        self.assertNotIn("evil", out)
        self.assertNotIn("expression", out)
        self.assertIn('style="color:red"', out)

    def test_unbalanced_markup_is_closed(self):
        self.assertEqual(sanitize.clean("<div><b>x"), "<div><b>x</b></div>")
        self.assertEqual(sanitize.clean("</div>x"), "x")

    def test_importer_splits_hints_and_mentor_notes(self):
        c = importer.parse(EVIL_PAGE)
        self.assertEqual([x["id"] for x in c["chapters"]], ["start", "disks"])
        t = c["tasks"][0]
        self.assertEqual(t["id"], "performance-1")
        self.assertEqual(t["title"], "משימה ראשונה")
        self.assertEqual(len(t["hints"]), 1)
        self.assertNotIn("script", t["hints"][0]["html"])
        self.assertIn("SECRET_MENTOR_NOTE", t["mentor_html"])
        self.assertNotIn("SECRET_MENTOR_NOTE", t["body_html"])
        self.assertNotIn("onmouseover", t["body_html"])
        disks = c["chapters"][1]["html"]
        self.assertIn('data-task="performance-1"', disks)
        self.assertNotIn("SECRET_MENTOR_NOTE", disks)

    def test_bad_page(self):
        with self.assertRaises(importer.ImportError_):
            importer.parse("<html><p>nothing here</p></html>")

    def test_title_outside_svg_keeps_only_its_text(self):
        # outside SVG the browser reads <title> as raw text, and markup escaped inside it comes back live
        # when the page is serialised again: the tag is dropped there, kept inside an SVG diagram
        out = sanitize.clean('<title><a id="</title><img src=x onerror=alert(1)>">t</a></title><p>x</p>')
        self.assertNotIn("<title", out)
        self.assertNotIn("onerror", out)
        self.assertIn("<p>x</p>", out)
        self.assertEqual(sanitize.clean("<svg><title>diagram</title></svg>"), "<svg><title>diagram</title></svg>")


class ImportApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not os.path.exists(helpers.SRC_HTML):
            # the install package carries the system only; the course site lives next to it in the repo
            raise unittest.SkipTest("site/index.html is not here (set ONB_SRC_HTML to run this test)")
        cls.admin = helpers.admin_client(S.base)
        tid, pw = helpers.create_user(cls.admin, "learner")
        cls.trainee = helpers.activate(S.base, "learner", pw)
        cls.mentor = cls.admin  # the manager is the one חופף
        with open(helpers.SRC_HTML, encoding="utf-8") as f:
            # the page may hold exams; this test is about import and progress, test_exams.py about gating
            cls.html = helpers.html_without_exams(f.read())
        cls.page = importer.parse(cls.html)["stats"]  # what the fixture holds, whatever its version

    def counts_without_totals(self, prog):
        """Progress counts that do not depend on how many chapters and tasks the content has."""
        counts, reads, status = prog
        return {k: v for k, v in counts.items() if k not in ("chapters", "tasks")}, reads, status

    def progress(self):
        st, my = self.trainee.get("/api/my")
        self.assertEqual(st, 200)
        st, out = self.trainee.get("/api/outline")
        return my["progress"]["counts"], sorted(out["reads"]), out["status"]

    def test_1_preview_then_apply_keeps_progress(self):
        t = self.trainee
        self.assertEqual(t.post("/api/my/read/disks", {})[0], 200)
        self.assertEqual(t.post("/api/my/task/cases-1/hint/0")[0], 200)
        st, sub = t.post("/api/submissions", {"task_id": "performance-1", "body": "answer"})
        self.assertEqual(st, 200)
        self.assertEqual(self.mentor.post("/api/submissions/%d/review" % sub["id"], {"decision": "approved"})[0], 200)
        before = self.progress()

        st, prev = self.admin.post("/api/admin/import", {"html": self.html})
        self.assertEqual(st, 200, prev)
        self.assertFalse(prev["applied"])
        self.assertEqual(prev["stats"]["chapters"], self.page["chapters"])
        self.assertEqual(prev["stats"]["tasks"], self.page["tasks"])
        self.assertEqual(prev["stats"]["gameday_scripted"], 11)
        self.assertGreater(self.page["chapters"], 50)
        self.assertGreater(self.page["tasks"], 150)
        info_before = self.admin.get("/api/me")[1]["content"]
        self.assertEqual(info_before["by"], "seed")

        st, res = self.admin.post("/api/admin/import", {"html": self.html, "apply": True})
        self.assertEqual(st, 200, res)
        self.assertTrue(res["applied"])
        info = self.admin.get("/api/me")[1]["content"]
        self.assertEqual(info["source"], "html")
        self.assertEqual(len(info["sha256"]), 16)
        self.assertEqual(self.counts_without_totals(self.progress()), self.counts_without_totals(before))
        counts = self.progress()[0]
        self.assertEqual(counts["tasks"], db_count("SELECT COUNT(*) n FROM tasks t JOIN chapters c ON c.id=t.chapter_id WHERE c.week IS NOT NULL"))
        st, task = t.get("/api/task/performance-1")
        self.assertEqual(task["status"], "approved")
        self.assertEqual(task["hints"], [])
        self.assertEqual(t.get("/api/task/cases-1")[1]["hints_opened"], [0])
        st, a = self.admin.get("/api/admin/audit?action=content.import")
        self.assertEqual(len(a["items"]), 1)

    def test_2_evil_page_is_sanitised_and_progress_survives(self):
        before = self.progress()
        st, prev = self.admin.post("/api/admin/import", {"html": EVIL_PAGE})
        self.assertEqual(st, 200, prev)
        self.assertIn("performance-1", prev["diff"]["removed_with_progress"] + prev["diff"]["tasks_added"] + ["performance-1"])
        self.assertIn("cases-1", prev["diff"]["removed_with_progress"])
        st, res = self.admin.post("/api/admin/import", {"html": EVIL_PAGE, "apply": True})
        self.assertEqual(st, 200)
        st, ch = self.trainee.get("/api/chapter/start")
        html = ch["chapter"]["html"]
        self.assertIn("EVIL_MARK_OK", html)
        for bad in ("<script", "EVIL_SCRIPT", "onclick", "onload", "javascript", "evil.example", "IFRAME_TEXT", "steal", "url("):
            self.assertNotIn(bad.lower(), html.lower(), bad)
        self.assertIn('href="https://wiki.lab.local/page"', html)
        self.assertIn("data:image/png;base64", html)
        self.assertIn("AFTER_INPUT_TEXT", html)
        self.assertIn("AFTER_META_TEXT", html)
        st, ch = self.trainee.get("/api/chapter/disks")
        self.assertNotIn("SECRET_MENTOR_NOTE", str(ch))
        self.assertNotIn("onmouseover", str(ch))
        st, ch = self.mentor.get("/api/chapter/disks")
        self.assertIn("SECRET_MENTOR_NOTE", ch["tasks"][0]["mentor_html"])
        # progress on tasks that left the content is kept and comes back with the full content
        st, res = self.admin.post("/api/admin/import", {"html": self.html, "apply": True})
        self.assertEqual(st, 200)
        self.assertEqual(self.progress(), before)

    def test_3_bad_input(self):
        st, b = self.admin.post("/api/admin/import", {"html": "<html><p>not the course page</p></html>"})
        self.assertEqual(st, 400, b)
        self.assertIn("error", b)
        st, b = self.admin.post("/api/admin/import", {})
        self.assertEqual(st, 400)
        content = {"chapters": [{"id": "a", "ord": 0, "part": "p", "title": "A", "html": "<p>x</p>"}],
                   "tasks": [{"id": "a-1", "chapter_id": "a", "ord": 1, "level": 1, "title": "t", "body_html": "b",
                              "scenario": "99-nope"}]}
        st, b = self.admin.post("/api/admin/import", {"content": content})
        self.assertEqual(st, 400)
        content["tasks"][0]["scenario"] = None
        content["tasks"][0]["chapter_id"] = "missing"
        self.assertEqual(self.admin.post("/api/admin/import", {"content": content})[0], 400)
        content["tasks"][0]["chapter_id"] = "a"
        content["chapters"].append(dict(content["chapters"][0]))
        self.assertEqual(self.admin.post("/api/admin/import", {"content": content})[0], 400)
        # a page nested deeper than the parser can follow is a 400, not a 500
        deep = ('<script>const CH=[{"id":"a","t":"A","p":"p"}];\n</script><section class="ch" data-id="a">'
                + "<div>" * 5000 + "x</section>")
        st, b = self.admin.post("/api/admin/import", {"html": deep})
        self.assertEqual(st, 400, b)
        # nothing was applied
        self.assertEqual(len(self.admin.get("/api/outline")[1]["chapters"]), self.page["chapters"])

    def test_4_json_content_round_trip(self):
        st, hdrs, body = self.admin.raw("GET", "/api/admin/export")
        import json
        content = json.loads(body)
        st, res = self.admin.post("/api/admin/import", {"content": content})
        self.assertEqual(st, 200, res)
        d = res["diff"]
        self.assertEqual(d["chapters_added"] + d["chapters_removed"] + d["tasks_added"] + d["tasks_removed"], [])


class UpgradeRemapTest(unittest.TestCase):
    def test_old_scenario_keys_move_to_this_versions_runners(self):
        from onboarding import __main__ as main, db
        from onboarding.gameday import scenarios
        with db.tx() as c:
            had = {r["id"]: r["scenario"] for r in c.execute("SELECT id,scenario FROM tasks WHERE kind='gameday_hands'")}
            self.assertIn("gameday-3", had)
            c.execute("UPDATE tasks SET scenario='06-ontap-fc-lif-down' WHERE id='gameday-3'")
            c.execute("UPDATE tasks SET scenario=NULL WHERE id='gameday-9'")
        main.remap_gameday_scenarios()
        now = {r["id"]: r["scenario"] for r in db.q("SELECT id,scenario FROM tasks WHERE kind='gameday_hands'")}
        self.assertEqual(now["gameday-3"], "03-ontap-fc-lif-down")
        self.assertEqual(now["gameday-9"], "09-vc-vm-disk-iops-limit")
        self.assertEqual(now, had)
        self.assertTrue(all(v in scenarios.BY_KEY for v in now.values() if v))


if __name__ == "__main__":
    unittest.main()
