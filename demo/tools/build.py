"""Build the static demo page from the real app's frontend and the demo backend.
   python3 tools/build.py [/path/to/onboarding-system]  ->  dist/"""
import json, os, re, shutil, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from demo_exams import with_exams

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "system"), "app", "onboarding")
DIST = os.path.join(HERE, "dist")
BUILD = "demo-1"

if os.path.isdir(DIST):
    shutil.rmtree(DIST)
os.makedirs(os.path.join(DIST, "static"))
os.makedirs(os.path.join(DIST, "demo"))

# the whole static folder, subfolders (fonts and the like) included; index.html is rebuilt below
for f in sorted(os.listdir(os.path.join(APP, "static"))):
    src = os.path.join(APP, "static", f)
    if f == "index.html" or f == "__pycache__":
        continue
    if os.path.isdir(src):
        shutil.copytree(src, os.path.join(DIST, "static", f), ignore=shutil.ignore_patterns("__pycache__"))
    else:
        shutil.copy(src, os.path.join(DIST, "static", f))

# the login screen of the installed system says where it runs; the demo says what it is
core = os.path.join(DIST, "static", "core.js")
s = open(core, encoding="utf-8").read()
old = "רץ ברשת הפנימית בלבד. בלי חיבור לאינטרנט."
assert old in s, "login footer text changed"
s = s.replace(old, "זו הדגמה. במערכת המותקנת הכל רץ ברשת הפנימית, בלי חיבור לאינטרנט.")
open(core, "w", encoding="utf-8").write(s)

# the footer on every page says the same
old = "חפיפת צוות אחסון · רץ ברשת הפנימית</footer>"
assert old in s, "footer text changed"
s = s.replace(old, "חפיפת צוות אחסון · הדגמה. במערכת המותקנת הכל רץ ברשת הפנימית</footer>")
open(core, "w", encoding="utf-8").write(s)

# GameDay: the installed system talks to the lab; the demo only simulates it, and must say so where the real one warns
PATCHES = {
    "admin.js": [
        ("<b>הרצה אמיתית מופעלת</b> (<code>GAMEDAY_APPLY_ENABLED=true</code>). החופף יכול לשבור ולשחזר על ה-targets הפעילים.",
         "<b>הדגמה: שבירה ושחזור מדומים.</b> במערכת המותקנת זה מופעל עם <code>GAMEDAY_APPLY_ENABLED=true</code>. כאן החופף רואה את כל השלבים, אבל שום פקודה לא נשלחת, ו\"בדיקת חיבור\" לא מתחברת לשום מקום."),
        # the probe answers from the simulated lab: don't say "connected"
        ('<div class="alert ok"><div class="grow">מחובר. הזהות תואמת: ',
         '<div class="alert ok"><div class="grow">הדגמה, בלי חיבור אמיתי: המערכת המדומה מחזירה את הזהות שהוגדרה, ולכן הזהות תואמת: '),
    ],
    "gameday.js": [
        ("<b>הרצה אמיתית מופעלת בשרת.</b> לפני כל שינוי עוברים dry run ומקלידים אישור, והמערכת בודקת את ה-allow list ואת הזהות של ה-target.",
         "<b>הדגמה: השבירה והשחזור מדומים.</b> השלבים זהים למערכת המותקנת: dry run, הקלדת אישור, בדיקת ה-allow list והזהות של ה-target. כאן לא נשלחת שום פקודה לשום מערכת."),
        ("<h3>הרצה אמיתית: ' + actLabel(run.action)", "<h3>הרצה (מדומה בהדגמה): ' + actLabel(run.action)"),
        ("<p style=\"margin:0\">זה משנה את המעבדה. לפני השינוי", "<p style=\"margin:0\">במערכת המותקנת זה משנה את המעבדה, ובהדגמה שום דבר לא נשלח. לפני השינוי"),
    ],
}
for fname, pairs in PATCHES.items():
    path = os.path.join(DIST, "static", fname)
    s = open(path, encoding="utf-8").read()
    for a, b in pairs:
        assert a in s, "%s: text to patch not found: %s" % (fname, a[:60])
        s = s.replace(a, b)
    open(path, "w", encoding="utf-8").write(s)

content = json.load(open(os.path.join(APP, "seed", "content.json"), encoding="utf-8"))
# the stored kind of each task, by the real importer's own rule: mode "exam" marks a part of a mentor exam,
# and a part that is up to the examiner (optional) stays an ordinary task (importer.exam_kind)
sys.path.insert(0, os.path.dirname(APP))
sys.dont_write_bytecode = True  # read the real app, leave nothing behind in it
from onboarding.importer import exam_kind  # noqa: E402
for t in content["tasks"]:
    t["kind"] = exam_kind(t)
print("exam parts that gate: %d (%s)" % (sum(1 for t in content["tasks"] if t["kind"] == "exam"),
                                          ", ".join(t["id"] for t in content["tasks"] if t["kind"] == "exam")))
# the demo's own exams are only for content that has none (the real course has its own now)
content, added = with_exams(content)
print("exams: %s" % (", ".join(added) + " added to the demo's copy of the content" if added else "the content has its own, none added"))
with open(os.path.join(DIST, "demo", "content.js"), "w", encoding="utf-8") as f:
    f.write("/* course content, from the system's seed/content.json (plus the demo's exams, when it has none) */\nwindow.ONB_CONTENT=")
    f.write(json.dumps(content, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/"))
    f.write(";\n")
for f in ("gameday-data.js", "backend.js", "demo.js", "demo.css"):
    shutil.copy(os.path.join(HERE, "src", f), os.path.join(DIST, "demo", f))

html = open(os.path.join(APP, "static", "index.html"), encoding="utf-8").read()
for need_ in ("<title>חפיפת צוות אחסון</title>", '<link rel="stylesheet" href="/static/app.css', '<script src="/static/core.js'):
    assert need_ in html, "index.html changed: %s not found" % need_
html = html.replace("/static/", "static/").replace("?v=__BUILD__", "")
html = html.replace("<title>חפיפת צוות אחסון</title>",
    '<title>מערכת החפיפה (הדגמה)</title>\n<meta name="claude:search" content="הדגמה של מערכת החפיפה לצוות האחסון: נחפף וחופף, הגשות, בחנים, בדיקה ו-GameDay מדומה">')
html = html.replace('<link rel="stylesheet" href="static/app.css">',
    '<link rel="stylesheet" href="static/app.css">\n<link rel="stylesheet" href="demo/demo.css">')
demo_scripts = "".join('<script src="demo/%s" defer></script>\n' % f
                       for f in ("content.js", "gameday-data.js", "backend.js", "demo.js"))
html = html.replace('<script src="static/core.js', demo_scripts + '<script src="static/core.js', 1)
assert "demo/demo.js" in html and "demo/demo.css" in html and "/static/" not in html
open(os.path.join(DIST, "index.html"), "w", encoding="utf-8").write(html)

total = 0
for root, _, files in os.walk(DIST):
    for f in files:
        total += os.path.getsize(os.path.join(root, f))
print("built %s: %d files, %.1f MB" % (DIST, sum(len(f) for _, _, f in os.walk(DIST)), total / 1e6))
