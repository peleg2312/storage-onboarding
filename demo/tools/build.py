"""Build the static demo site from the real app's frontend and the demo backend.

    python3 tools/build.py [--out DIR] [--system PATH] [--strict]

The output is a folder, ready to publish as a multi-file static site or to open from disk (file://):

    DIR/index.html          the app's own index.html, pointed at the files below
    DIR/static/             the app's static folder as it is in system/ at build time (JS, CSS, fonts, icon)
    DIR/static/lessons/     the 8 interactive lessons, each its own file (the content's iframes point here)
    DIR/demo/               the demo layer: content.js, gameday-data.js, backend.js, demo.js, demo.css, build-info.js

Nothing under system/ is copied by hand or edited: the frontend is read from system/ on every build, so a restyle
there reaches the demo by building again. The few text changes the demo makes (the login footer, and GameDay saying
it is simulated) are looked up by their text; when the text is gone the build warns and goes on (--strict fails),
and demo.js labels the GameDay screens itself. Nothing in the output loads anything from the network.
"""
import argparse
import atexit
import json
import os
import re
import shutil
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))          # demo/
REPO = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(HERE, "tools"))
from demo_exams import with_exams  # noqa: E402

ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
ap.add_argument("system", nargs="?", help="the system folder (default: ../system)")
ap.add_argument("--system", dest="system_opt", help="the system folder (default: ../system)")
ap.add_argument("--out", default=os.path.join(HERE, "dist"), help="output folder (default: demo/dist); it is replaced")
ap.add_argument("--strict", action="store_true", help="fail when a text the demo patches is no longer in the frontend")
args = ap.parse_args()

SYSTEM = os.path.abspath(args.system_opt or args.system or os.path.join(REPO, "system"))
APP = os.path.join(SYSTEM, "app", "onboarding")
STATIC = os.path.join(APP, "static")
FINAL = os.path.abspath(args.out)
DIST = FINAL + ".building"   # built here, and moved into place only when the whole build succeeded
atexit.register(lambda: os.path.isdir(FINAL + ".building") and shutil.rmtree(FINAL + ".building"))
if not os.path.isfile(os.path.join(STATIC, "index.html")):
    sys.exit("no frontend at %s" % STATIC)
if FINAL in (HERE, REPO, SYSTEM, os.path.dirname(SYSTEM), "/") or SYSTEM.startswith(FINAL + os.sep):
    sys.exit("refusing to replace %s" % FINAL)

warnings = []


def warn(msg):
    warnings.append(msg)
    print("WARNING: " + msg)


if os.path.isdir(DIST):
    shutil.rmtree(DIST)
os.makedirs(os.path.join(DIST, "demo"))

# the whole static folder (fonts, lessons and the like included); index.html is rebuilt below
shutil.copytree(STATIC, os.path.join(DIST, "static"), ignore=shutil.ignore_patterns("__pycache__", "index.html", "*.pyc"))


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def write(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


# ---- text patches: the installed system says it runs on the closed network and that GameDay changes the lab;
# the demo says what it is. Looked up by text, so a restyle that keeps the wording keeps them.
PATCHES = {
    "core.js": [
        ("login", "רץ ברשת הפנימית בלבד. בלי חיבור לאינטרנט.",
         "זו הדגמה. במערכת המותקנת הכל רץ ברשת הפנימית, בלי חיבור לאינטרנט."),
        ("footer", "חפיפת צוות אחסון · רץ ברשת הפנימית</footer>",
         "חפיפת צוות אחסון · הדגמה. במערכת המותקנת הכל רץ ברשת הפנימית</footer>"),
    ],
    "trainee.js": [
        ("files", "(עד 5 קבצים, עד 10 MB כל אחד)", "(עד 5 קבצים. בהדגמה עד 400 KB כל אחד, במערכת המותקנת עד 10 MB)"),
    ],
    "admin.js": [
        ("gameday", "<b>הרצה אמיתית מופעלת</b> (<code>GAMEDAY_APPLY_ENABLED=true</code>). החופף יכול לשבור ולשחזר על ה-targets הפעילים.",
         "<b>הדגמה: שבירה ושחזור מדומים.</b> במערכת המותקנת זה מופעל עם <code>GAMEDAY_APPLY_ENABLED=true</code>. כאן החופף רואה את כל השלבים, אבל שום פקודה לא נשלחת, ו\"בדיקת חיבור\" לא מתחברת לשום מקום."),
        # the probe answers from the simulated lab: don't say "connected"
        ("gameday", '<div class="alert ok"><div class="grow">מחובר. הזהות תואמת: ',
         '<div class="alert ok"><div class="grow">הדגמה, בלי חיבור אמיתי: המערכת המדומה מחזירה את הזהות שהוגדרה, ולכן הזהות תואמת: '),
    ],
    "gameday.js": [
        ("gameday", "הרצה אמיתית מופעלת: לפני כל שינוי יש dry run ואישור מוקלד.",
         "הדגמה: השבירה והשחזור מדומים. השלבים זהים למערכת המותקנת (dry run ואישור מוקלד), אבל שום פקודה לא נשלחת לשום מערכת."),
        ("gameday", "<label class=\"f\"><span>להקליד <span class=\"mono\"", "<label class=\"f\"><span>בהדגמה זה מדומה. להקליד <span class=\"mono\""),
        ("gameday", "<h3>הרצה אמיתית: ' + actLabel(run.action)", "<h3>הרצה (מדומה בהדגמה): ' + actLabel(run.action)"),
        ("gameday", "<p style=\"margin:0\">זה משנה את המעבדה. לפני השינוי", "<p style=\"margin:0\">במערכת המותקנת זה משנה את המעבדה, ובהדגמה שום דבר לא נשלח. לפני השינוי"),
    ],
}
missing = set()
for fname, pairs in PATCHES.items():
    path = os.path.join(DIST, "static", fname)
    if not os.path.isfile(path):
        warn("%s is gone from the frontend: its demo texts were not patched" % fname)
        missing.update(p[0] for p in pairs)
        continue
    s = read(path)
    for what, a, b in pairs:
        if a in s:
            s = s.replace(a, b)
        else:
            missing.add(what)
            warn("%s: text to patch not found (%s): %s" % (fname, what, a[:70]))
    write(path, s)
if args.strict and warnings:
    sys.exit("--strict: %d warning(s)" % len(warnings))

# ---- lessons: their evidence dialog has an autofocus button, which Chrome refuses (and logs as an error) in a sandboxed
# frame; the button still gets focus when the dialog opens. The lesson files themselves stay as they are in system/.
lesson_dir = os.path.join(DIST, "static", "lessons")
for f in sorted(os.listdir(lesson_dir)) if os.path.isdir(lesson_dir) else []:
    if f.endswith(".html"):
        path = os.path.join(lesson_dir, f)
        s = read(path)
        s2 = re.sub(r"(<dialog\b[^>]*>\s*<form method=\"dialog\">.*?<button\b[^>]*?)\s+autofocus\b", r"\1", s, count=1, flags=re.S)
        if s2 != s:
            write(path, s2)

# ---- content: the system's seed, with the stored kind of each task by the real importer's own rule
content = json.loads(read(os.path.join(APP, "seed", "content.json")))
sys.path.insert(0, os.path.dirname(APP))
sys.dont_write_bytecode = True  # read the real app, leave nothing behind in it
from onboarding.importer import exam_kind  # noqa: E402
for t in content["tasks"]:
    t["kind"] = exam_kind(t)
print("exam parts that gate: %d (%s)" % (sum(1 for t in content["tasks"] if t["kind"] == "exam"),
                                          ", ".join(t["id"] for t in content["tasks"] if t["kind"] == "exam")))
content, added = with_exams(content)  # the demo's own exams, only for content that has none
print("exams: %s" % (", ".join(added) + " added to the demo's copy of the content" if added else "the content has its own, none added"))

# the server serves /static/ from its root; the demo site may sit under any path, or open from disk: make them relative
ABS = re.compile(r'((?:src|href)=")/static/')
lessons_used = set()


def rel(html):
    if not isinstance(html, str):
        return html
    lessons_used.update(re.findall(r'(?:src|href)="/static/(lessons/[^"]+)"', html))
    return ABS.sub(r"\1static/", html)


for c in content["chapters"]:
    c["html"] = rel(c.get("html"))
for t in content["tasks"]:
    for k in ("body_html", "mentor_html"):
        t[k] = rel(t.get(k))
    for h in t.get("hints") or []:
        h["html"] = rel(h.get("html"))
for lesson in sorted(lessons_used):
    if not os.path.isfile(os.path.join(DIST, "static", lesson)):
        warn("the content shows %s, which is not in the frontend's static folder" % lesson)
print("lessons: %d, each its own file under static/lessons/" % len(lessons_used))

with open(os.path.join(DIST, "demo", "content.js"), "w", encoding="utf-8") as f:
    f.write("/* course content, from the system's seed/content.json (plus the demo's exams, when it has none) */\nwindow.ONB_CONTENT=")
    f.write(json.dumps(content, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/"))
    f.write(";\n")
for f in ("gameday-data.js", "backend.js", "demo.js", "demo.css"):
    shutil.copy(os.path.join(HERE, "src", f), os.path.join(DIST, "demo", f))
write(os.path.join(DIST, "demo", "build-info.js"),
      "/* what the build could not patch in the frontend's texts (demo.js labels those screens itself) */\n"
      "window.ONB_DEMO_BUILD=" + json.dumps({"unpatched": sorted(missing)}) + ";\n")

# ---- index.html: the app's own page, with relative paths, the demo's title, and the demo layer before the app's scripts
html = read(os.path.join(STATIC, "index.html"))
html = re.sub(r'((?:src|href)=")/static/', r"\1static/", html)
html = re.sub(r"\?v=__BUILD__", "", html)
# font preloads are fetched in CORS mode, which a page opened from disk (file://) refuses; @font-face loads them anyway
html = re.sub(r'[ \t]*<link\b[^>]*\brel="preload"[^>]*\bas="font"[^>]*>\n?', "", html)
title = ('<title>מערכת החפיפה (הדגמה)</title>\n<meta name="claude:search" content="הדגמה של מערכת החפיפה לצוות האחסון: '
         'נחפף וחופף, הגשות, בחנים, בדיקה ו-GameDay מדומה">')
html, n = re.subn(r"<title>.*?</title>", lambda m: title, html, count=1, flags=re.S)
if not n:
    html = html.replace("</head>", title + "\n</head>", 1)
if "</head>" not in html or "</body>" not in html:
    sys.exit("index.html has no </head> or </body>")
html = html.replace("</head>", '<link rel="stylesheet" href="demo/demo.css">\n</head>', 1)
# deferred scripts run in document order: the demo's (fetch goes to the fake backend) must come before the app's
demo_scripts = "".join('<script src="demo/%s" defer></script>\n' % f
                       for f in ("build-info.js", "content.js", "gameday-data.js", "backend.js", "demo.js"))
body = html.index("<body")
m = re.compile(r"<script\b[^>]*\bsrc=\"static/[^\"]+\"[^>]*\bdefer\b[^>]*>", re.I).search(html, body)
if m:
    html = html[:m.start()] + demo_scripts + html[m.start():]
else:
    warn("no deferred app script found in index.html: the demo scripts go before </body>")
    html = html.replace("</body>", demo_scripts + "</body>", 1)
write(os.path.join(DIST, "index.html"), html)

# ---- checks: every local file the page and its styles name is there, and nothing points at the network
problems = []
for ref in re.findall(r'(?:src|href)="([^"#?]+)', html):
    if not re.match(r"^[a-z]+:", ref) and not os.path.isfile(os.path.join(DIST, ref)):
        problems.append("index.html names %s, which is not in the build" % ref)
for root, _, files in os.walk(DIST):
    for f in files:
        if not f.endswith((".css", ".js", ".html")) or f == "content.js":
            continue
        path = os.path.join(root, f)
        text = read(path)
        if f.endswith(".css"):
            for u in re.findall(r"url\(\s*['\"]?([^'\")]+)", text):
                if not u.startswith(("data:", "#")) and not os.path.isfile(os.path.normpath(os.path.join(root, u))):
                    problems.append("%s: url(%s) is not in the build" % (os.path.relpath(path, DIST), u))
        for u in re.findall(r"""(?:src=|href=|url\(|@import\s+|fetch\()\s*['"]?(https?://[^'")\s]+)""", text):
            if "w3.org" not in u:
                problems.append("%s loads from the network: %s" % (os.path.relpath(path, DIST), u))
fonts = [f for f in os.listdir(os.path.join(DIST, "static", "fonts"))] if os.path.isdir(os.path.join(DIST, "static", "fonts")) else []
if not fonts:
    problems.append("no fonts in static/fonts")
for p in problems:
    print("ERROR: " + p)
if problems:
    sys.exit(1)

if os.path.isdir(FINAL):
    shutil.rmtree(FINAL)
os.rename(DIST, FINAL)
DIST = FINAL

total, count = 0, 0
for root, _, files in os.walk(DIST):
    for f in files:
        count += 1
        total += os.path.getsize(os.path.join(root, f))
print("built %s: %d files, %.1f MB (%d fonts, %d lessons)%s" % (DIST, count, total / 1e6, len(fonts), len(lessons_used),
                                                             ", %d warning(s)" % len(warnings) if warnings else ""))
