#!/usr/bin/env python3
"""Build docs/questions/index.html: every course task in full, by topic, from the system seed.

The successor of archive/artifacts/questions-doc (which was in stage order). Topics, not stages.
Hints are folded; the mentor's answers are hidden until "הצגת תשובות" is pressed.
Usage: python3 docs/questions/make.py   (after the seed is regenerated from site/index.html)
"""
import html
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
SEED = os.path.join(HERE, "..", "..", "system", "app", "onboarding", "seed", "content.json")
OUT = os.path.join(HERE, "index.html")

MODE = {"readonly": "קריאה וחקירה", "lab": "ב-lab", "paper": "עבודה כתובה", "exam": "מבחן חופף",
        "gameday": "GameDay", "sanset": "SANset"}

CSS = """
:root{color-scheme:light;--bg:#f5f5f6;--sheet:#fff;--ink:#141416;--soft:#4a4a50;--faint:#6b6b72;--line:#e2e2e5;--red:#e8202a;--redink:#c8102e;--code:#f0f0f2;--blk:#0f0f10}
:root[data-theme=dark]{color-scheme:dark;--bg:#121214;--sheet:#1b1b1e;--ink:#ececee;--soft:#b0b0b6;--faint:#8e8e95;--line:#2f2f34;--red:#ff4d55;--redink:#ff7a80;--code:#26262a}
*{box-sizing:border-box;min-width:0}
html{scroll-padding-top:120px}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.7 system-ui,"Segoe UI",Arial,sans-serif;overflow-x:clip}
header{position:sticky;top:0;z-index:3;background:var(--blk);color:#f5f5f5;box-shadow:inset 0 -3px 0 var(--red)}
.hin{max-width:1100px;margin:auto;padding:12px 20px 10px;display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center}
.brand{font-weight:800;font-size:20px;letter-spacing:.01em}.brand small{font-weight:500;color:#b5b5b8;font-size:15px;margin-inline-start:8px}
.tools{margin-inline-start:auto;display:flex;gap:8px;flex-wrap:wrap}
button{font:600 14px/1 inherit;font-family:inherit;padding:9px 14px;border-radius:8px;border:1px solid #3d3d42;background:#1c1c1f;color:#f5f5f5;cursor:pointer}
button[aria-pressed=true]{background:var(--red);border-color:var(--red);color:#fff}
input[type=search]{font:15px inherit;font-family:inherit;padding:8px 12px;border-radius:8px;border:1px solid #3d3d42;background:#1c1c1f;color:#f5f5f5;width:220px}
nav{max-width:1100px;margin:auto;padding:0 20px 10px;display:flex;gap:6px;overflow-x:auto}
nav a{flex:none;color:#e5e5e7;text-decoration:none;padding:5px 11px;border:1px solid #3d3d42;border-radius:20px;font-size:14px}
nav a:hover{border-color:var(--red)}
main{max-width:1100px;margin:auto;padding:24px 20px 80px}
h1{font-size:clamp(30px,5vw,44px);line-height:1.1;margin:6px 0 8px}
.lead{color:var(--soft);margin:0 0 20px;max-width:70ch}
.topic{background:var(--sheet);border:1px solid var(--line);border-radius:12px;padding:8px 28px 18px;margin:0 0 22px}
h2{font-size:26px;margin:18px 0 2px}h2 span{color:var(--redink);margin-inline-end:10px}
.topic>p{color:var(--faint);margin:0 0 6px;font-size:15px}
h3{font-size:16px;margin:22px 0 2px;color:var(--soft);font-weight:600}
section{padding:14px 0 16px;border-bottom:1px solid var(--line)}section:last-child{border-bottom:0}
h4{font-size:18.5px;margin:0 0 6px;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}
h4 .n{color:var(--redink);font-variant-numeric:tabular-nums}
.tag{font-size:12.5px;font-weight:600;color:var(--soft);border:1px solid var(--line);border-radius:999px;padding:1px 9px}
.tag.opt{border-style:dashed}
section p,section li{margin:4px 0;max-width:78ch}
code,pre{background:var(--code);border-radius:4px;padding:1px 5px;font-size:14px;direction:ltr;unicode-bidi:isolate}
pre{overflow-x:auto;padding:10px 12px;text-align:left;white-space:pre-wrap}code{overflow-wrap:anywhere}
table{border-collapse:collapse;margin:8px 0;font-size:15px}td,th{border:1px solid var(--line);padding:4px 8px}
img{max-width:100%}
details{margin-top:8px}summary{cursor:pointer;color:var(--redink);font-weight:600;font-size:15px}
details>div{padding:4px 14px;border-inline-start:3px solid var(--line);margin-top:4px;color:var(--soft)}
details.ans{display:none}body.answers details.ans{display:block}
details.ans>summary{color:var(--ink)}details.ans>div{border-color:var(--red)}
a{color:var(--redink)}
.hide{display:none!important}
@media print{header{position:static}nav,.tools{display:none}.topic{border:0;padding:0}body{background:#fff}}
@media(max-width:640px){.topic{padding:6px 16px 14px}.tools{margin:0}input[type=search]{width:100%}}
"""

JS = """
(function(){
  var b=document.body,ans=document.getElementById('ans'),th=document.getElementById('th'),q=document.getElementById('q');
  ans.addEventListener('click',function(){var on=!b.classList.contains('answers');b.classList.toggle('answers',on);ans.setAttribute('aria-pressed',on);ans.textContent=on?'הסתרת תשובות':'הצגת תשובות';});
  th.addEventListener('click',function(){var r=document.documentElement,d=r.getAttribute('data-theme')!=='dark';r.setAttribute('data-theme',d?'dark':'light');th.setAttribute('aria-pressed',d);});
  q.addEventListener('input',function(){var v=q.value.trim().toLowerCase();
    document.querySelectorAll('section').forEach(function(s){s.classList.toggle('hide',!!v&&s.textContent.toLowerCase().indexOf(v)<0);});
    document.querySelectorAll('.topic').forEach(function(t){t.classList.toggle('hide',!!v&&!t.querySelector('section:not(.hide)'));});
    document.querySelectorAll('h3').forEach(function(h){var n=h.nextElementSibling,any=false;while(n&&n.tagName==='SECTION'){if(!n.classList.contains('hide'))any=true;n=n.nextElementSibling;}h.classList.toggle('hide',!!v&&!any);});
  });
})();
"""


def strip_links(h):
    """Links point into the course site; here they are plain text."""
    return re.sub(r"<a\b[^>]*>(.*?)</a>", r"\1", h or "", flags=re.S)


def main():
    d = json.load(open(SEED, encoding="utf-8"))
    chapters = sorted(d["chapters"], key=lambda c: c["ord"])
    tasks = {}
    for t in d["tasks"]:
        tasks.setdefault(t["chapter_id"], []).append(t)
    topics = []
    for c in chapters:
        ts = sorted(tasks.get(c["id"], []), key=lambda t: t["ord"])
        if not topics or topics[-1]["name"] != c["part"]:
            topics.append({"name": c["part"], "chapters": []})
        topics[-1]["chapters"].append((c, ts))
    topics = [tp for tp in topics if any(ts for _, ts in tp["chapters"])]

    n = 0
    out = []
    nav = []
    for i, tp in enumerate(topics, 1):
        count = sum(len(ts) for _, ts in tp["chapters"])
        nav.append('<a href="#t%d"><bdi>%s</bdi></a>' % (i, html.escape(tp["name"])))
        out.append('<div class="topic" id="t%d"><h2><span>%d</span><bdi>%s</bdi></h2><p>%d משימות</p>' % (i, i, html.escape(tp["name"]), count))
        for c, ts in tp["chapters"]:
            if not ts:
                continue
            out.append("<h3>%s</h3>" % html.escape(c["title"]))
            for t in ts:
                n += 1
                tags = '<span class="tag">%s</span>' % MODE.get(t.get("mode"), "משימה")
                if t.get("optional"):
                    tags += '<span class="tag opt">רשות</span>'
                body = strip_links(t["body_html"])
                hints = "".join('<details><summary>%s</summary><div>%s</div></details>' % (html.escape(h.get("label") or "רמז"), strip_links(h["html"]))
                                for h in (t.get("hints") or []))
                ans = ('<details class="ans"><summary>תשובה ונקודות לחופף</summary><div>%s</div></details>' % strip_links(t["mentor_html"])) if t.get("mentor_html") else ""
                out.append('<section id="%s"><h4><span class="n">%d.</span> %s %s</h4>%s%s%s</section>'
                           % (html.escape(t["id"]), n, html.escape(t["title"]), tags, body, hints, ans))
        out.append("</div>")

    page = ('<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1"><title>השאלות בחפיפה</title>'
            '<style>%s</style></head><body><header><div class="hin"><div class="brand">Block<small>השאלות בחפיפה</small></div>'
            '<div class="tools"><input type="search" id="q" placeholder="חיפוש במשימות" aria-label="חיפוש במשימות">'
            '<button id="ans" aria-pressed="false">הצגת תשובות</button><button id="th" aria-pressed="false" aria-label="מצב כהה">מצב כהה</button></div></div>'
            '<nav aria-label="נושאים">%s</nav></header><main><h1>השאלות בחפיפה</h1>'
            '<p class="lead">כל %d המשימות בנוסח שהנחפף מקבל, לפי הנושאים ובסדר שבו לומדים. הרמזים מקופלים. התשובות של החופף מוסתרות, והכפתור "הצגת תשובות" פותח אותן.</p>'
            '%s</main><script>%s</script></body></html>\n') % (CSS, "".join(nav), n, "".join(out), JS)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(page)
    print("wrote %s: %d tasks, %d topics, %d bytes" % (OUT, n, len(topics), len(page)))


if __name__ == "__main__":
    main()
