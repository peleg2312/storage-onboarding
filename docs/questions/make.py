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
ASSUME = os.path.join(HERE, "assumptions.json")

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
.mk{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px}
.mk .seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.mk .seg button{background:var(--sheet);color:var(--ink);border:0;border-inline-start:1px solid var(--line);border-radius:0;padding:8px 14px;font-size:14.5px}
.mk .seg button:first-child{border-inline-start:0}
.mk .seg button:hover{background:var(--code)}
.mk .seg button[aria-pressed=true]{background:var(--ink);color:var(--sheet)}
.mk .seg button.no[aria-pressed=true]{background:var(--red);color:#fff}
.mk .nb{background:none;color:var(--soft);border:1px dashed var(--line);padding:7px 12px}
.mk textarea{flex:1 1 100%;min-height:56px;font:15px/1.5 inherit;font-family:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--sheet);color:var(--ink)}
section.m-ok h4 .n::after{content:" ✓"}
.bar2{max-width:1100px;margin:auto;padding:0 20px 10px;display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;color:#d5d5d8;font-size:14px}
.bar2 b{color:#fff}
#out{display:none;margin:0 0 20px}#out.show{display:block}#out textarea{width:100%;min-height:180px;font:14px/1.5 ui-monospace,monospace;direction:rtl;padding:10px;border-radius:8px;border:1px solid var(--line);background:var(--sheet);color:var(--ink)}
.hide{display:none!important}
.asks{background:var(--sheet);border:1px solid var(--line);border-top:4px solid var(--red);border-radius:12px;padding:8px 28px 18px;margin:0 0 26px}
.asks>p{color:var(--soft);margin:0 0 8px}
.asks h3{color:var(--ink);font-size:18px;margin:20px 0 4px}
.asks ol{margin:0;padding-inline-start:24px}.asks li{padding:12px 0;border-bottom:1px solid var(--line)}
.asks .aq{font-weight:600;font-size:17.5px}.asks .meta{color:var(--faint);font-size:14px;margin:2px 0}
.asks .w{font-size:12px;border:1px solid var(--red);color:var(--redink);border-radius:999px;padding:0 7px;margin-inline-start:6px;font-weight:600}
.asks li.answered .aq::after{content:" ✓";color:var(--ink)}
.ak{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start;margin-top:8px}
.ak .seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.ak .seg button{background:var(--sheet);color:var(--ink);border:0;border-inline-start:1px solid var(--line);border-radius:0;padding:8px 14px;font-size:14.5px}
.ak .seg button:first-child{border-inline-start:0}.ak .seg button[aria-pressed=true]{background:var(--ink);color:var(--sheet)}
.ak .seg button.no[aria-pressed=true]{background:var(--red);color:#fff}
.ak textarea{flex:1 1 320px;min-height:40px;font:15px/1.5 inherit;font-family:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--sheet);color:var(--ink)}
body.only-unmarked section.marked{display:none}
@media print{header{position:static}nav,.tools{display:none}.topic{border:0;padding:0}body{background:#fff}}
@media(max-width:640px){.topic{padding:6px 16px 14px}.tools{margin:0}input[type=search]{width:100%}}
"""

MJS = r"""
(function(){
  var LABEL={ok:"רלוונטי",half:"ככה ככה",no:"לא רלוונטי"},KEY="qmarks-v2",LS=null;
  try{LS=window.localStorage;LS.getItem(KEY);}catch(e){LS=null;}
  var rec={};try{rec=JSON.parse((LS&&LS.getItem(KEY))||"{}")||{};}catch(e){rec={};}
  var boxes={},st=document.getElementById("st");
  document.querySelectorAll(".mk").forEach(function(m){boxes[m.getAttribute("data-id")]=m;});
  function clean(r){var o={};if(r&&LABEL[r.mark])o.mark=r.mark;if(r&&r.note&&String(r.note).trim())o.note=String(r.note);return o;}
  function empty(r){return !r.mark&&!r.note;}
  function same(a,b){a=clean(a);b=clean(b);return a.mark===b.mark&&(a.note||"")===(b.note||"");}
  function paint(id,keepNote){var m=boxes[id];if(!m)return;var r=rec[id]||{};
    m.querySelectorAll(".seg button").forEach(function(b){b.setAttribute("aria-pressed",String(b.getAttribute("data-v")===r.mark));});
    var ta=m.querySelector("textarea"),nb=m.querySelector(".nb");
    if(!keepNote&&document.activeElement!==ta)ta.value=r.note||"";
    if(r.note){ta.hidden=false;nb.setAttribute("aria-expanded","true");}
    var sec=m.parentNode;sec.classList.toggle("m-ok",r.mark==="ok");sec.classList.toggle("m-no",r.mark==="no");sec.classList.toggle("marked",!!r.mark);}
  function counts(){var c={ok:0,half:0,no:0};Object.keys(rec).forEach(function(k){if(boxes[k]&&c[rec[k].mark]!=null)c[rec[k].mark]++;});
    document.getElementById("c-ok").textContent=c.ok;document.getElementById("c-half").textContent=c.half;document.getElementById("c-no").textContent=c.no;
    document.getElementById("c-all").textContent=c.ok+c.half+c.no;}
  function keepLocal(){try{LS&&LS.setItem(KEY,JSON.stringify(rec));}catch(e){}}
  var db=null,inflight={},want={};
  function push(id){if(!db)return;if(inflight[id]){want[id]=true;return;}inflight[id]=true;
    var r=clean(rec[id]),ref=db.doc("marks2/"+id),sec=boxes[id].parentNode;
    var o={n:+sec.getAttribute("data-n"),title:sec.querySelector("h4").childNodes[1].textContent.trim(),at:new Date().toISOString()};
    if(r.mark){o.mark=r.mark;o.label=LABEL[r.mark];}if(r.note)o.note=r.note;
    Promise.resolve(empty(r)?ref.delete():ref.set(o)).then(function(){st.textContent="נשמר";})
      .catch(function(){st.textContent="השמירה נכשלה. הסימונים נשמרים במכשיר הזה, והסיכום עובד.";})
      .then(function(){inflight[id]=false;if(want[id]){want[id]=false;push(id);}});}
  function update(id,patch,fromNote){var r=Object.assign({},rec[id]||{});Object.keys(patch).forEach(function(k){if(patch[k]==null||patch[k]==="")delete r[k];else r[k]=patch[k];});
    r=clean(r);if(empty(r))delete rec[id];else rec[id]=r;paint(id,fromNote);counts();keepLocal();push(id);filter();}
  Object.keys(boxes).forEach(function(id){var m=boxes[id],ta=m.querySelector("textarea"),nb=m.querySelector(".nb"),tm=null;
    m.querySelectorAll(".seg button").forEach(function(b){b.addEventListener("click",function(){var v=b.getAttribute("data-v");update(id,{mark:(rec[id]||{}).mark===v?null:v});});});
    nb.addEventListener("click",function(){ta.hidden=!ta.hidden;nb.setAttribute("aria-expanded",String(!ta.hidden));if(!ta.hidden)ta.focus();});
    ta.addEventListener("input",function(){clearTimeout(tm);tm=setTimeout(function(){update(id,{note:ta.value},true);},600);});
    ta.addEventListener("blur",function(){clearTimeout(tm);if((rec[id]||{}).note!==ta.value&&!((rec[id]||{}).note==null&&ta.value===""))update(id,{note:ta.value},true);});
    paint(id);});
  counts();
  var unm=document.getElementById("unm");
  function filter(){var on=unm.getAttribute("aria-pressed")==="true";document.body.classList.toggle("only-unmarked",on);}
  unm.addEventListener("click",function(){unm.setAttribute("aria-pressed",String(unm.getAttribute("aria-pressed")!=="true"));filter();});
  var timer=setTimeout(function(){if(!db)st.textContent="השמירה לא זמינה כרגע. הסימונים נשמרים במכשיר הזה.";},10000);
  var pending=Object.keys(rec);
  window.claude&&claude.use&&claude.use("db").then(function(d){
    if(!d){clearTimeout(timer);st.textContent="השמירה לא זמינה כאן. הסימונים נשמרים במכשיר הזה.";return;}
    var first=true;
    d.collection("marks2").onSnapshot(function(snap){
      if(first&&snap.metadata&&snap.metadata.fromCache)return;clearTimeout(timer);
      var seen={};snap.docs.forEach(function(x){var r=clean(x.data());if(!empty(r))seen[x.id]=r;});
      if(first){first=false;db=d;
        Object.keys(seen).forEach(function(id){if(!boxes[id])return;rec[id]=pending.indexOf(id)>=0?clean(Object.assign({},seen[id],rec[id])):seen[id];});
        pending.forEach(function(id){if(boxes[id]&&!same(rec[id],seen[id]))push(id);});
        Object.keys(boxes).forEach(function(id){paint(id);});counts();keepLocal();filter();st.textContent="הסימונים נשמרים";return;}
      var ch=false;Object.keys(seen).forEach(function(id){if(boxes[id]&&!inflight[id]&&!same(rec[id],seen[id])&&document.activeElement!==boxes[id].querySelector("textarea")){rec[id]=seen[id];paint(id);ch=true;}});
      if(ch){counts();keepLocal();filter();}
    },function(){clearTimeout(timer);st.textContent="השמירה לא זמינה כרגע. הסימונים נשמרים במכשיר הזה.";});
  }).catch(function(){clearTimeout(timer);st.textContent="השמירה לא זמינה כאן. הסימונים נשמרים במכשיר הזה.";});
  document.getElementById("copy").addEventListener("click",function(){
    var g={ok:[],half:[],no:[]},notes=[],none=0;
    Object.keys(boxes).forEach(function(id){var r=rec[id]||{};if(r.mark)g[r.mark].push(id);else none++;if(r.note)notes.push(id+": "+r.note.replace(/\s+/g," "));});
    var L=["סימוני שאלות: רלוונטי "+g.ok.length+", ככה ככה "+g.half.length+", לא רלוונטי "+g.no.length+", לא סומן "+none];
    if(g.no.length)L.push("לא רלוונטי: "+g.no.join(", "));if(g.half.length)L.push("ככה ככה: "+g.half.join(", "));
    if(notes.length){L.push("הערות:");notes.forEach(function(x){L.push("- "+x);});}
    var t=L.join("\n"),out=document.getElementById("out"),ta=document.getElementById("outText"),note=document.getElementById("outNote");
    ta.value=t;out.classList.add("show");out.scrollIntoView({block:"nearest"});
    function done(ok){note.textContent=ok?"הסיכום הועתק. אפשר להדביק אותו בצ'אט.":"סמן את הטקסט, העתק והדבק בצ'אט.";}
    function fb(){ta.focus();ta.select();var ok=false;try{ok=document.execCommand("copy");}catch(e){}done(ok);}
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(function(){done(true);},fb);else fb();
  });
})();
"""

AJS = r"""
(function(){
  var LABEL={yes:"נכון",no:"לא נכון",unsure:"לא בטוח"},KEY="qanswers-v1",LS=null;
  try{LS=window.localStorage;LS.getItem(KEY);}catch(e){LS=null;}
  var rec={};try{rec=JSON.parse((LS&&LS.getItem(KEY))||"{}")||{};}catch(e){rec={};}
  var boxes={},st=document.getElementById("ast");
  document.querySelectorAll(".ak").forEach(function(m){boxes[m.getAttribute("data-id")]=m;});
  function clean(r){var o={};if(r&&LABEL[r.v])o.v=r.v;if(r&&r.text&&String(r.text).trim())o.text=String(r.text);return o;}
  function empty(r){return !r.v&&!r.text;}
  function same(a,b){a=clean(a);b=clean(b);return a.v===b.v&&(a.text||"")===(b.text||"");}
  function paint(id,keep){var m=boxes[id];if(!m)return;var r=rec[id]||{};
    m.querySelectorAll(".seg button").forEach(function(b){b.setAttribute("aria-pressed",String(b.getAttribute("data-v")===r.v));});
    var ta=m.querySelector("textarea");if(!keep&&document.activeElement!==ta)ta.value=r.text||"";
    m.parentNode.classList.toggle("answered",!empty(r));}
  function count(){var n=0;Object.keys(rec).forEach(function(k){if(boxes[k]&&!empty(rec[k]))n++;});document.getElementById("a-done").textContent=n;}
  function keepLocal(){try{LS&&LS.setItem(KEY,JSON.stringify(rec));}catch(e){}}
  var db=null,inflight={},want={};
  function push(id){if(!db)return;if(inflight[id]){want[id]=true;return;}inflight[id]=true;
    var r=clean(rec[id]),ref=db.doc("answers/"+id),li=boxes[id].parentNode;
    var o={q:li.querySelector(".aq").textContent,at:new Date().toISOString()};if(r.v){o.v=r.v;o.label=LABEL[r.v];}if(r.text)o.text=r.text;
    Promise.resolve(empty(r)?ref.delete():ref.set(o)).then(function(){st.textContent="נשמר";})
      .catch(function(){st.textContent="השמירה נכשלה. התשובות נשמרות במכשיר הזה.";})
      .then(function(){inflight[id]=false;if(want[id]){want[id]=false;push(id);}});}
  function update(id,patch,keep){var r=Object.assign({},rec[id]||{});Object.keys(patch).forEach(function(k){if(patch[k]==null||patch[k]==="")delete r[k];else r[k]=patch[k];});
    r=clean(r);if(empty(r))delete rec[id];else rec[id]=r;paint(id,keep);count();keepLocal();push(id);}
  Object.keys(boxes).forEach(function(id){var m=boxes[id],ta=m.querySelector("textarea"),tm=null;
    m.querySelectorAll(".seg button").forEach(function(b){b.addEventListener("click",function(){var v=b.getAttribute("data-v");update(id,{v:(rec[id]||{}).v===v?null:v});});});
    ta.addEventListener("input",function(){clearTimeout(tm);tm=setTimeout(function(){update(id,{text:ta.value},true);},600);});
    ta.addEventListener("blur",function(){clearTimeout(tm);if(((rec[id]||{}).text||"")!==ta.value)update(id,{text:ta.value},true);});
    paint(id);});
  count();
  var pending=Object.keys(rec);
  window.claude&&claude.use&&claude.use("db").then(function(d){if(!d)return;var first=true;
    d.collection("answers").onSnapshot(function(snap){if(first&&snap.metadata&&snap.metadata.fromCache)return;
      var seen={};snap.docs.forEach(function(x){var r=clean(x.data());if(!empty(r))seen[x.id]=r;});
      if(first){first=false;db=d;Object.keys(seen).forEach(function(id){if(!boxes[id])return;rec[id]=pending.indexOf(id)>=0?clean(Object.assign({},seen[id],rec[id])):seen[id];});
        pending.forEach(function(id){if(boxes[id]&&!same(rec[id],seen[id]))push(id);});Object.keys(boxes).forEach(function(id){paint(id);});count();keepLocal();return;}
      Object.keys(seen).forEach(function(id){if(boxes[id]&&!inflight[id]&&!same(rec[id],seen[id])&&document.activeElement!==boxes[id].querySelector("textarea")){rec[id]=seen[id];paint(id);}});count();keepLocal();
    },function(){});}).catch(function(){});
})();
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
                mk = ('<div class="mk" data-id="%s"><span class="seg" role="group" aria-label="רלוונטיות">'
                      '<button type="button" data-v="ok" aria-pressed="false">רלוונטי</button>'
                      '<button type="button" data-v="half" aria-pressed="false">ככה ככה</button>'
                      '<button type="button" class="no" data-v="no" aria-pressed="false">לא רלוונטי</button></span>'
                      '<button type="button" class="nb" aria-expanded="false">הערה</button>'
                      '<textarea hidden aria-label="הערה על המשימה" placeholder="מה לשנות, להוסיף או להוריד"></textarea></div>') % html.escape(t["id"])
                out.append('<section id="%s" data-n="%d"><h4><span class="n">%d.</span> %s %s</h4>%s%s%s%s</section>'
                           % (html.escape(t["id"]), n, n, html.escape(t["title"]), tags, body, hints, ans, mk))
        out.append("</div>")

    asks = ""
    if os.path.exists(ASSUME):
        A = json.load(open(ASSUME, encoding="utf-8"))
        def tx(v):
            return re.sub(r"`([^`]+)`", r"<code>\1</code>", html.escape(v))
        def render(L):
          groups = []
          for a in L:
            if not groups or groups[-1][0] != a["topic"]:
                groups.append((a["topic"], []))
            groups[-1][1].append(a)
          parts = []
          for tname, items in groups:
            parts.append("<h3>%s</h3><ol>" % html.escape(tname))
            for a in items:
                parts.append('<li id="%s"><div><span class="aq">%s</span>%s</div><div class="meta">%s: %s</div><div class="meta">%s: %s</div>'
                             '<div class="ak" data-id="%s"><span class="seg" role="group" aria-label="תשובה">'
                             '<button type="button" data-v="yes" aria-pressed="false">נכון</button>'
                             '<button type="button" class="no" data-v="no" aria-pressed="false">לא נכון</button>'
                             '<button type="button" data-v="unsure" aria-pressed="false">לא בטוח</button></span>'
                             '<textarea aria-label="תשובה חופשית" placeholder="מה נכון אצלכם (לא חובה)"></textarea></div></li>'
                             % (html.escape(a["id"]), tx(a["q"]), '<span class="w">חשוב</span>' if a.get("weight") == "high" else "",
                                "למה" if a.get("round", 1) >= 3 else "מה הנחתי", tx(a.get("assumed", "")), "משימות" if a.get("round", 1) >= 3 else "איפה זה משפיע", html.escape(a.get("where", "")), html.escape(a["id"])))
            parts.append("</ol>")
          return "".join(parts)
        fresh = [a for a in A if a.get("round", 1) > 1 and not a.get("closed")]
        done = [a for a in A if a not in fresh]
        if fresh:
            body = ('<p><b>%d שאלות חדשות</b>, שמחכות לך. "נכון" = כן, לעשות.</p>%s'
                    '<details class="old"><summary>%d השאלות הקודמות (כבר ענית, אפשר לשנות)</summary>%s</details>') % (len(fresh), render(fresh), len(done), render(done))
        else:
            body = '<details class="old"><summary>%d השאלות שכבר ענית (אפשר לשנות)</summary>%s</details>' % (len(A), render(A))
        asks = ('<div class="asks" id="asks"><h2><bdi>השאלות על הסביבה שלכם</bdi></h2><p>%d דברים שהחומר, המשימות והתשובות מניחים על הסביבה שלכם. '
                'מסמנים נכון / לא נכון / לא בטוח, ואם לא נכון כותבים מה כן. ענית על <b id="a-done">0</b>. <span id="ast" role="status"></span></p>%s</div>') % (len(A), body)
        nav.append('<a href="#asks">השאלות על הסביבה</a>')
    page = ('<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1"><title>השאלות בחפיפה</title>'
            '<style>%s</style></head><body><header><div class="hin"><div class="brand">Block<small>השאלות בחפיפה</small></div>'
            '<div class="tools"><input type="search" id="q" placeholder="חיפוש במשימות" aria-label="חיפוש במשימות">'
            '<button id="ans" aria-pressed="false">הצגת תשובות</button><button id="th" aria-pressed="false" aria-label="מצב כהה">מצב כהה</button></div></div>'
            '<div class="bar2"><span>סומנו <b id="c-all">0</b> מתוך %d · רלוונטי <b id="c-ok">0</b> · ככה ככה <b id="c-half">0</b> · לא רלוונטי <b id="c-no">0</b></span><button id="unm" aria-pressed="false">רק מה שלא סומן</button><button id="copy">העתקת סיכום</button><span id="st" role="status"></span></div>'
            '<nav aria-label="נושאים">%s</nav></header><main><h1>השאלות בחפיפה</h1>'
            '<p class="lead">כל %d המשימות בנוסח שהנחפף מקבל, לפי הנושאים ובסדר שבו לומדים. <b>סבב שני (אחרי הקיצור של 27.12): הסימונים מתחילים מאפס, והסימונים מהסבב הקודם נשמרו אצלי.</b> ליד כל משימה מסמנים רלוונטי, ככה ככה או לא רלוונטי, ואפשר להוסיף הערה. הסימונים נשמרים, ו-Claude קורא אותם. התשובות של החופף מוסתרות מאחורי "הצגת תשובות".</p>'
            '<div id="out"><textarea id="outText" readonly aria-label="סיכום הסימונים"></textarea><p id="outNote"></p></div>%s</main><script>%s</script></body></html>\n') % (CSS, n, "".join(nav), n, asks + "".join(out), JS + MJS + AJS)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(page)
    print("wrote %s: %d tasks, %d topics, %d bytes" % (OUT, n, len(topics), len(page)))


if __name__ == "__main__":
    main()
