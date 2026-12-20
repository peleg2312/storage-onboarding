"""Interactive lessons: the sanitiser keeps only a lesson iframe from /static/lessons/, and the server frames
lessons for the app only, sandboxed, with their own CSP; every other response still refuses framing."""
import os
import unittest

import helpers

DATA = helpers.fresh_data_dir()

from onboarding import config, sanitize  # noqa: E402

S = None


def setUpModule():
    global S
    S = helpers.Server(DATA)


def tearDownModule():
    S.stop()


class LessonSanitizerTest(unittest.TestCase):
    def test_lesson_iframe_is_rewritten(self):
        out = sanitize.clean('<figure class="lesson"><iframe src="lessons/netapp-ontap-san.html" title="שיעור" '
                             'onload="x()" allow="camera" sandbox="allow-scripts allow-same-origin"></iframe></figure>')
        self.assertIn('src="/static/lessons/netapp-ontap-san.html"', out)
        self.assertIn('sandbox="allow-scripts"', out)
        self.assertNotIn("allow-same-origin", out)
        self.assertNotIn("onload", out)
        self.assertNotIn("camera", out)
        self.assertIn('title="שיעור"', out)

    def test_absolute_static_path_kept(self):
        out = sanitize.clean('<iframe src="/static/lessons/powerflex-gen1.html"></iframe>')
        self.assertIn('src="/static/lessons/powerflex-gen1.html"', out)

    def test_other_iframes_dropped(self):
        for src in ("https://evil.example/lessons/a.html", "//evil.example/lessons/a.html", "lessons/../core.js",
                    "lessons/a.js", "/static/core.js", "javascript:alert(1)", "lessons/A.html", "data:text/html,x",
                    "lessons/a.html?x=1", ""):
            out = sanitize.clean('<iframe src="%s"><p>FALLBACK</p></iframe><p>after</p>' % src)
            self.assertNotIn("<iframe", out, src)
            self.assertNotIn("FALLBACK", out, src)
            self.assertIn("<p>after</p>", out, src)

    def test_iframe_content_never_kept(self):
        out = sanitize.clean('<iframe src="lessons/a.html"><script>x()</script><p>FALLBACK</p></iframe><p>after</p>')
        self.assertEqual(out.count("<iframe"), 1)
        self.assertNotIn("FALLBACK", out)
        self.assertNotIn("<script", out)
        self.assertNotIn("x()", out)
        self.assertIn("<p>after</p>", out)


class LessonServingTest(unittest.TestCase):
    def setUp(self):
        self.dir = os.path.join(config.STATIC_DIR, "lessons")
        self.made = not os.path.isdir(self.dir)
        os.makedirs(self.dir, exist_ok=True)
        self.path = os.path.join(self.dir, "zz-test-lesson.html")
        with open(self.path, "w") as f:
            f.write("<!DOCTYPE html><title>t</title><p>lesson</p>")

    def tearDown(self):
        os.unlink(self.path)
        if self.made:
            os.rmdir(self.dir)

    def test_lesson_headers(self):
        st, hdrs, body = helpers.Client(S.base).raw("GET", "/static/lessons/zz-test-lesson.html")
        self.assertEqual(st, 200)
        self.assertEqual(hdrs.get("X-Frame-Options"), "SAMEORIGIN")
        self.assertEqual(len(hdrs.get_all("X-Frame-Options")), 1)
        csp = hdrs.get("Content-Security-Policy")
        self.assertEqual(len(hdrs.get_all("Content-Security-Policy")), 1)
        self.assertIn("sandbox allow-scripts", csp)
        self.assertNotIn("allow-same-origin", csp)
        self.assertIn("frame-ancestors 'self'", csp)
        self.assertIn("connect-src 'none'", csp)
        self.assertIn(b"lesson", body)

    def test_everything_else_still_refuses_framing(self):
        c = helpers.Client(S.base)
        for p in ("/", "/static/core.js", "/healthz"):
            st, hdrs, _ = c.raw("GET", p)
            self.assertEqual(hdrs.get("X-Frame-Options"), "DENY", p)
            self.assertIn("frame-ancestors 'none'", hdrs.get("Content-Security-Policy", ""), p)

    def test_lesson_path_traversal(self):
        c = helpers.Client(S.base)
        for p in ("/static/lessons/../core.js", "/static/lessons/%2e%2e/core.js", "/static/lessons/"):
            st, hdrs, _ = c.raw("GET", p)
            if st == 200:
                self.assertEqual(hdrs.get("X-Frame-Options"), "DENY", p)
            else:
                self.assertEqual(st, 404, p)


if __name__ == "__main__":
    unittest.main()
