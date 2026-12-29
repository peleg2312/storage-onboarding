"""The course as small files (tools/course.py): nothing is lost on the way, and every mistake is reported, not loaded."""
import copy
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

import helpers

DATA = helpers.fresh_data_dir()

from onboarding import course_files  # noqa: E402

S = None
TASK = "---\ntitle: משימה חדשה\nlevel: 2\nmode: lab\n---\n<p>טקסט</p>\n<!-- hint: רמז 1 -->\n<p>רמז</p>\n<!-- mentor -->\n<p>תשובה</p>\n"


def setUpModule():
    global S
    S = helpers.Server(DATA)


def tearDownModule():
    S.stop()


class CourseFiles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(helpers.REAL_SEED, encoding="utf-8") as f:
            cls.seed = json.load(f)

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="onb-course-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.dir = os.path.join(self.tmp, "course")
        course_files.unpack(self.seed, self.dir)

    def path(self, *p):
        return os.path.join(self.dir, *p)

    def edit(self, rel, old, new):
        with open(self.path(rel), encoding="utf-8") as f:
            text = f.read()
        self.assertIn(old, text)
        with open(self.path(rel), "w", encoding="utf-8") as f:
            f.write(text.replace(old, new, 1))

    def problems(self):
        return "\n".join(course_files.load(self.dir)[1])

    def test_round_trip_is_exact(self):
        content, problems = course_files.load(self.dir)
        self.assertEqual(problems, [])
        self.assertEqual(content, self.seed)

    def test_no_file_holds_a_picture_as_text(self):
        for base, _, names in os.walk(self.path("chapters")):
            for n in names:
                self.assertLess(os.path.getsize(os.path.join(base, n)), 100000, n)

    def test_windows_line_ends_and_bom(self):
        p = self.path("chapters", "mds", "mds-1.html")
        with open(p, "rb") as f:
            raw = f.read()
        with open(p, "wb") as f:
            f.write(b"\xef\xbb\xbf" + raw.replace(b"\n", b"\r\n"))
        self.assertEqual(course_files.load(self.dir), (self.seed, []))

    def test_add_a_task_and_a_chapter(self):
        self.edit("chapters/mds/chapter.html", '<div data-task="mds-1"></div>',
                  '<div data-task="mds-1"></div>\n<div data-task="mds-200"></div>')
        with open(self.path("chapters", "mds", "mds-200.html"), "w", encoding="utf-8") as f:
            f.write(TASK)
        self.edit("course.txt", "\nmds\n", "\nmds\nour-fabric\n")
        os.mkdir(self.path("chapters", "our-fabric"))
        with open(self.path("chapters", "our-fabric", "chapter.html"), "w", encoding="utf-8") as f:
            f.write("---\ntitle: ה-fabric שלנו\nweek: 2\n---\n<p>טקסט, ראו <a href=\"#mds\">MDS</a></p>\n")
        content, problems = course_files.load(self.dir)
        self.assertEqual(problems, [])
        t = next(t for t in content["tasks"] if t["id"] == "mds-200")
        self.assertEqual([t["ord"], t["kind"], t["mode"], t["hints"], t["mentor_html"]],
                         [2, "task", "lab", [{"label": "רמז 1", "html": "<p>רמז</p>"}], "<p>תשובה</p>"])
        ids = [c["id"] for c in content["chapters"]]
        self.assertEqual(ids[ids.index("mds") + 1], "our-fabric")
        self.assertEqual(content["chapters"][ids.index("our-fabric")]["part"], "Cisco MDS ו-Fabric")

    def test_mistakes_are_reported_with_their_file(self):
        self.edit("chapters/mds/mds-1.html", "<p>", "<p><div>")
        self.edit("chapters/mds/mds-5.html", "<p>", '<p onclick="x()">')
        self.edit("chapters/mds/chapter.html", "\n---\n", '\n---\n<p><a href="#no-such">x</a><img src="image:none.png"></p>\n')
        self.edit("chapters/disks/chapter.html", "title:", "titel:")
        self.edit("course.txt", "\narray\n", "\n")
        with open(self.path("chapters", "scsi", "scsi-99.html"), "w", encoding="utf-8") as f:
            f.write(TASK.replace("<!-- mentor -->", "<!--mentor-->"))
        got = self.problems()
        for want in ("chapters/mds/mds-1.html: </p> on line 1", "chapters/mds/mds-5.html: the system does not allow, and would drop: onclick on <p>",
                     'chapters/mds/chapter.html: link to "#no-such"', "picture images/none.png does not exist",
                     "chapters/disks/chapter.html: unknown header line", "chapters/disks/chapter.html: title is missing",
                     "chapters/array: chapter folder is not listed", "chapters/scsi/scsi-99.html: task is not placed"):
            self.assertIn(want, got)

    def test_a_misspelled_mentor_mark_never_reaches_the_trainee(self):
        self.edit("chapters/mds/mds-1.html", "<!-- mentor -->", "<!-- Mentor -->")
        self.assertIn("chapters/mds/mds-1.html: comments are only", self.problems())

    def test_paths_stay_inside_the_folder(self):
        self.edit("chapters/mds/chapter.html", "\n---\n", '\n---\n<p><img src="image:../course.txt"></p>\n')
        self.assertIn("does not exist", self.problems())
        evil = copy.deepcopy(self.seed)
        evil["chapters"][0]["id"] = ".."
        with self.assertRaises(course_files.CourseError):
            course_files.unpack(evil, self.dir)
        other = os.path.join(self.tmp, "mine")
        os.mkdir(other)
        open(os.path.join(other, "keep.txt"), "w").close()
        with self.assertRaises(course_files.CourseError):
            course_files.unpack(self.seed, other)
        self.assertEqual(os.listdir(other), ["keep.txt"])
        repo = os.path.join(self.tmp, "repo")
        os.makedirs(os.path.join(repo, ".git"))
        course_files.unpack(self.seed, repo)  # a new git repository counts as empty
        self.assertIn(".git", os.listdir(repo))

    def test_command_line(self):
        tool = os.path.join(helpers.ROOT, "tools", "course.py")
        out = os.path.join(self.tmp, "new.json")

        def run(*a):
            return subprocess.run([sys.executable, tool] + list(a), capture_output=True, encoding="utf-8")
        self.assertEqual(run("pack", self.dir, out).returncode, 0)
        with open(out, encoding="utf-8") as f:
            self.assertEqual(json.load(f), self.seed)
        os.remove(out)
        self.edit("chapters/mds/mds-1.html", "mode: readonly", "mode: magic")
        r = run("pack", self.dir, out)
        self.assertEqual(r.returncode, 1)
        self.assertIn("mode must be one of", r.stdout)
        self.assertFalse(os.path.exists(out))


class ImportPreview(unittest.TestCase):
    """What the manager reads before approving a file somebody else (or an AI) prepared."""

    def test_changed_text_is_shown_and_export_changes_nothing(self):
        admin = helpers.admin_client(S.base)
        with open(helpers.REAL_SEED, encoding="utf-8") as f:
            self.assertEqual(admin.post("/api/admin/import", {"content": json.load(f), "apply": True})[0], 200)
        content = admin.get("/api/admin/export")[1]
        opt = [t["id"] for t in content["tasks"] if t.get("optional")]
        self.assertEqual(len(opt), 5)  # the optional exam parts say so, whatever their title is
        next(t for t in content["tasks"] if t["id"] == opt[0])["title"] = "חקירה"
        st, r = admin.post("/api/admin/import", {"content": copy.deepcopy(content)})
        self.assertEqual([(x["id"], x["lines"][1][0]) for x in r["diff"]["changed"]], [(opt[0], "+")])
        self.assertEqual(r["stats"]["exams"], 10)  # still optional: it locks nothing

        content = admin.get("/api/admin/export")[1]
        self.assertEqual(admin.post("/api/admin/import", {"content": copy.deepcopy(content)})[1]["diff"]["changed"], [])
        t = next(t for t in content["tasks"] if t["id"] == "mds-1")
        t["mentor_html"] = t["mentor_html"].replace("<ul>", "<ul>\n<li>נקודה <b>חדשה</b></li>", 1)
        content["tasks"].append(dict(t, id="mds-200", title="עוד אחת"))
        ch = next(c for c in content["chapters"] if c["id"] == "disks")
        ch["html"] = '<p id="x"></p>' + ch["html"]
        got = {x["id"]: x for x in admin.post("/api/admin/import", {"content": content})[1]["diff"]["changed"]}
        self.assertEqual(sorted(got), ["disks", "mds-1", "mds-200"])
        self.assertEqual(got["mds-1"]["lines"], [["+", "נקודה חדשה"]])
        self.assertTrue(got["mds-200"]["new"] and not got["mds-1"]["new"])
        self.assertEqual(got["disks"]["lines"], [])


if __name__ == "__main__":
    unittest.main()
