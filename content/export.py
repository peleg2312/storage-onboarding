#!/usr/bin/env python3
"""Export the storage-team onboarding course (single-file Hebrew site) as structured data.

Usage:
    python3 export.py [SITE_HTML] [SCRIPTS_DIR] [--out OUT_DIR]

Defaults: SITE_HTML=/tmp/site/index.html, SCRIPTS_DIR=/home/user/site/gameday,
OUT_DIR=the folder this script lives in.

The site HTML and the scripts folder are only read, never changed. The exporter owns
these outputs inside OUT_DIR and rewrites them on every run: manifest.json, tasks.json,
glossary.json, chapters/, gameday/. Nothing else in OUT_DIR is touched.

Python 3 standard library only. Exit code 0 = export written and all checks passed,
1 = a validation check failed (the files are still written so they can be inspected),
2 = the input could not be parsed at all.
"""
import argparse
import datetime
import hashlib
import html as htmllib
import json
import os
import re
import shutil
import io
import sys
import tarfile

SCHEMA_VERSION = "1.0.0"
MINUTES_BY_LEVEL = {1: 20, 2: 30, 3: 60, 4: 120, 5: 180}
KINDS = ("hands_on_gameday", "sanset_gameday", "lab", "read_only", "paper", "unspecified")
# task mode: the site's own data-mode attribute on each task div (chip next to the level badge).
# When a task has none, the mode falls back to the inferred kind through this map.
MODES = ("lab", "readonly", "paper", "gameday", "sanset", "exam")
MODE_FROM_KIND = {"lab": "lab", "read_only": "readonly", "paper": "paper", "hands_on_gameday": "gameday",
                  "sanset_gameday": "sanset", "unspecified": "unspecified"}
# role names: the site moved from מנחה/חונך (mentor) and מתאמן/חדש (trainee) to חופף/נחפף.
# Both spellings are accepted so the exporter reads old and new versions of the site.
MENTOR_SUMMARIES = ("נקודות לחופף", "נקודות למנחה", "לחופף", "למנחה")

WARNINGS = []


def warn(msg):
    if msg not in WARNINGS:
        WARNINGS.append(msg)


# --------------------------------------------------------------------------- HTML helpers

def text_of(fragment):
    """Plain text of an HTML fragment: tags removed, entities decoded, spaces collapsed."""
    if fragment is None:
        return None
    t = re.sub(r"<(script|style)\b.*?</\1>", " ", fragment, flags=re.S | re.I)
    t = re.sub(r"</?(?:p|li|br|div|tr|td|th|h[1-6]|ul|ol|table|thead|tbody|details|summary|pre|section)\b[^>]*>",
               " ", t, flags=re.I)
    t = re.sub(r"<[^>]+>", "", t)
    t = htmllib.unescape(t)
    return re.sub(r"\s+", " ", t).strip()


def attrs_of(start_tag):
    return {k: htmllib.unescape(v) for k, v in re.findall(r'([\w:-]+)="([^"]*)"', start_tag)}


def element_end(s, start, tag):
    """Given s[start:] begins with <tag ...>, return the index just past its matching </tag>."""
    pat = re.compile(r"<(/?)%s\b[^>]*>" % tag, re.I)
    depth = 0
    for m in pat.finditer(s, start):
        if m.group(1):
            depth -= 1
            if depth == 0:
                return m.end()
        else:
            depth += 1
    raise ValueError("unbalanced <%s> at %d" % (tag, start))


def top_level_elements(s, tag, cls=None):
    """Yield (start, end, start_tag) of <tag> elements in s that are not nested in another <tag>."""
    pat = re.compile(r"<%s\b[^>]*>" % tag, re.I)
    pos = 0
    while True:
        m = pat.search(s, pos)
        if not m:
            return
        end = element_end(s, m.start(), tag)
        a = attrs_of(m.group(0))
        if cls is None or cls in a.get("class", "").split():
            yield m.start(), end, m.group(0)
            pos = end
        else:
            pos = m.end()


def inner_of(element_html):
    """Inner HTML of a single element string."""
    i = element_html.find(">") + 1
    j = element_html.rfind("</")
    return element_html[i:j]


def remove_spans(s, spans):
    """Remove [start,end) spans (non-overlapping) and one newline that follows each."""
    out, pos = [], 0
    for a, b in sorted(spans):
        out.append(s[pos:a])
        pos = b
        if s[pos:pos + 1] == "\n":
            pos += 1
    out.append(s[pos:])
    return "".join(out)


def tables_in(s):
    """Return list of tables: {'headers': [...text], 'rows': [[cell_html,...]], 'start', 'end'}."""
    res = []
    for a, b, _ in top_level_elements(s, "table"):
        t = s[a:b]
        headers = [text_of(x) for x in re.findall(r"<th\b[^>]*>(.*?)</th>", t, re.S)]
        body = t
        k = t.find("<tbody")
        if k >= 0:
            body = t[k:]
        rows = []
        for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", body, re.S):
            cells = re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.S)
            if cells:
                rows.append(cells)
        res.append({"headers": headers, "rows": rows, "start": a, "end": b})
    return res


def find_table(s, headers):
    for t in tables_in(s):
        if t["headers"] == headers:
            return t
    return None


def headings(s, levels=("h2", "h3")):
    """List of (start, level, text) for headings, in order."""
    out = []
    for m in re.finditer(r"<(h[1-6])\b[^>]*>(.*?)</\1>", s, re.S):
        if m.group(1) in levels:
            out.append((m.start(), m.group(1), text_of(m.group(2))))
    return out


def slice_after_heading(s, heading_text_re, level, stop_levels):
    """HTML between a heading whose text matches and the next heading of a stop level."""
    hs = headings(s, ("h1", "h2", "h3", "h4"))
    for idx, (pos, lv, txt) in enumerate(hs):
        if lv == level and re.search(heading_text_re, txt):
            end = len(s)
            for pos2, lv2, _ in hs[idx + 1:]:
                if lv2 in stop_levels:
                    end = pos2
                    break
            hend = s.find(">", s.find("</%s>" % lv, pos)) + 1
            return s[hend:end]
    return None


def code_blocks(s):
    return [htmllib.unescape(re.sub(r"<[^>]+>", "", c))
            for c in re.findall(r"<pre\b[^>]*>\s*<code\b[^>]*>(.*?)</code>\s*</pre>", s, re.S)]


def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


# --------------------------------------------------------------------------- site parsing

def load_js_array(s, name):
    m = re.search(r"const %s=(\[.*?\]);" % name, s, re.S)
    if not m:
        return None
    return json.loads(m.group(1))


def section_span(s, cid):
    m = re.search(r'<section class="ch" id="c-%s"[^>]*>' % re.escape(cid), s)
    if not m:
        raise ValueError("section c-%s not found" % cid)
    end = s.find("</section>", m.end())
    inner = s[m.end():end]
    if "<section" in inner:
        raise ValueError("nested <section> in c-%s" % cid)
    return m.start(), m.end(), end, end + len("</section>")


TASK_START = re.compile(r'<div\s+class="ex"[^>]*>')


def classify_details(summary_text, cls):
    if "hint" in cls.split():
        return "hint"
    if summary_text.startswith(MENTOR_SUMMARIES):
        return "mentor"
    if summary_text.startswith("פתרון ולקחים"):
        return "solution"
    if summary_text.startswith("רמזים מדורגים"):
        return "mentor_hints"
    return "other"


def parse_task(task_html, chapter_id, order):
    start_tag = TASK_START.match(task_html).group(0)
    a = attrs_of(start_tag)
    tid = a.get("id", "")
    if not tid.startswith("ex-"):
        raise ValueError("task without ex- id in %s: %s" % (chapter_id, start_tag))
    tid = tid[3:]
    site_mode = a.get("data-mode")
    site_hours = None
    if re.match(r"^[0-9]+(\.[0-9]+)?$", a.get("data-h") or ""):
        site_hours = float(a.get("data-h"))
    if site_mode is not None and site_mode not in MODES:
        warn("task %s: unknown data-mode %r ignored" % (tid, site_mode))
        site_mode = None
    inner = inner_of(task_html)
    removed = []
    header = {"level_label": None, "badges": [], "checkbox_id": None}
    for hs, he, _ in top_level_elements(inner, "div", "exh"):
        h = inner[hs:he]
        lv = re.search(r'<span class="lv">(.*?)</span>', h, re.S)
        header["level_label"] = text_of(lv.group(1)) if lv else None
        header["badges"] = [{"class": c, "label": text_of(l)}
                            for c, l in re.findall(r'<span class="gdk ([^"]+)">(.*?)</span>', h, re.S)]
        cb = re.search(r'data-ex="([^"]+)"', h)
        header["checkbox_id"] = cb.group(1) if cb else None
        removed.append((hs, he))
        break
    title_html = None
    m = re.search(r'<p class="ext">(.*?)</p>', inner, re.S)
    if m:
        title_html = m.group(1)
        removed.append((m.start(), m.end()))
    hints, mentor, solution, mentor_hints, other = [], [], [], [], []
    for ds, de, dtag in top_level_elements(inner, "details"):
        d = inner[ds:de]
        sm = re.search(r"<summary\b[^>]*>(.*?)</summary>", d, re.S)
        summary = text_of(sm.group(1)) if sm else ""
        body = d[sm.end():d.rfind("</details>")] if sm else inner_of(d)
        body = body.strip("\n")
        kind = classify_details(summary, attrs_of(dtag).get("class", ""))
        entry = {"summary": summary, "html": body}
        {"hint": hints, "mentor": mentor, "solution": solution,
         "mentor_hints": mentor_hints, "other": other}[kind].append(entry)
        removed.append((ds, de))
    for o in other:
        warn("task %s: <details> with unknown summary %r kept in mentor_extra" % (tid, o["summary"]))
    if len(mentor) > 1:
        warn("task %s: %d mentor <details>; joined in mentor_html" % (tid, len(mentor)))
    body_html = remove_spans(inner, removed).strip("\n")
    try:
        level = int(a.get("data-lv"))
    except (TypeError, ValueError):
        level = None
        warn("task %s: missing or bad data-lv" % tid)
    if header["checkbox_id"] not in (None, tid):
        warn("task %s: checkbox data-ex=%s differs from id" % (tid, header["checkbox_id"]))
    return {
        "id": tid,
        "chapter_id": chapter_id,
        "order_in_chapter": order,
        "level": level,
        "level_label": header["level_label"],
        "badges": header["badges"],
        "site_mode": site_mode,
        "site_hours": site_hours,
        "title": text_of(title_html) if title_html is not None else None,
        "title_html": title_html,
        "body_html": body_html,
        "hints": [{"label": h["summary"], "html": h["html"]} for h in hints],
        "mentor_html": "\n".join(x["html"] for x in mentor) if mentor else None,
        "mentor_summary": mentor[0]["summary"] if mentor else None,
        "mentor_hints_html": "\n".join(x["html"] for x in mentor_hints) if mentor_hints else None,
        "solution_html": "\n".join(x["html"] for x in solution) if solution else None,
        "mentor_extra": [{"summary": o["summary"], "html": o["html"]} for o in other],
    }


# --------------------------------------------------------------------------- kind inference

RE_PAPER = re.compile(r"על הנייר|על דף|בעל פה")
RE_READONLY = re.compile(r"קריאה בלבד|show בלבד|פקודות קריאה|פקודות show")
RE_LAB = re.compile(r"(?<![A-Za-z])lab(?![A-Za-z])", re.I)
RE_CHANGE = re.compile(r"(?:^|[\s(:,])(?:צור|הקצה|מחק את|הגדר|שדרג|הגדל|הוסף|הסר|חשוף|מפה|שחזר|הפעל|הכנס|בצע|"
                       r"הפוך|חבר)(?=[\s,.:])")
RE_SANSET_GAME = re.compile(r"Game days|(?<![A-Za-z])Case \d\d")
RE_SCEN_PREP = re.compile(r"מריץ|break\.sh|מכין את התקלה")


RE_ACT = re.compile(r"בחר|הרץ|מצא|(?:^|\s)קח\s|אמת |בצע|ב-Unisphere|ב-vCenter|ב-ONTAP|ב-PowerFlex Manager|UCS Manager|"
                    r"(?<![A-Za-z])scli(?![A-Za-z])|CLI|בקלאסטר|החונך נותן|עם החונך|החופף נותן|עם החופף|שאל את Claude|קופה ראשית|Herzi Tools|"
                    r"symcli|(?<![A-Za-z])oc (?:get|describe)|show (?:flogi|zone|interface)")
RE_TABLETOP = re.compile(r"(?:משחק|תרגיל) שולחני")
RE_REAL_OBJECT = re.compile(r"(?:מערכת|מערך|cluster|קלאסטר|datastore|VM|SG|volume|host)\s+(?:[A-Za-z0-9-]+\s+)?"
                            r"(?:אחת|אחד)(?![\u0590-\u05FF])")


def infer_kind(task, scenario_ids, chapter_intro_text=""):
    """Return (kind, reason, signals). Uses only trainee-visible text (title + body) and the
    chapter's intro text (the part before its first task)."""
    badges = {b["class"] for b in task["badges"]}
    if "hands" in badges:
        return "hands_on_gameday", "GameDay badge 'מעשי · סקריפט' (gdk hands) in the task header", ["gameday_badge"]
    if "theory" in badges:
        return "sanset_gameday", "GameDay badge 'תיאורטי' (gdk theory) in the task header", ["sanset_badge"]
    text = (task["title"] or "") + " . " + text_of(task["body_html"])
    sentences = re.split(r"(?<=[.:;])\s+", text)
    prep = [sid for sid in scenario_ids
            if any(sid in sen and RE_SCEN_PREP.search(sen) for sen in sentences)]
    paper = bool(RE_PAPER.search(text))
    ro = bool(RE_READONLY.search(text))
    lab = bool(RE_LAB.search(text)) or task["level"] == 5
    change = bool(RE_CHANGE.search(" " + text + " "))
    act = bool(RE_ACT.search(" " + text))
    real_object = bool(RE_REAL_OBJECT.search(text))
    sanset = bool(RE_SANSET_GAME.search(text)) and "SANset" in text
    tabletop = bool(RE_TABLETOP.search(chapter_intro_text))
    signals = [n for n, v in (("gameday_setup", prep), ("paper", paper), ("read_only", ro), ("lab", lab),
                              ("change_verbs", change), ("works_on_a_system", act), ("names_one_real_object", real_object), ("sanset_game", sanset),
                              ("tabletop_chapter", tabletop)) if v]
    if sanset:
        return "sanset_gameday", "text plays cases in SANset's Game days page", signals
    if prep and paper:
        return "unspecified", "offers both a paper answer and a lab run of GameDay scenario %s" % ", ".join(prep), signals
    if prep:
        return "hands_on_gameday", "setup is GameDay scenario %s run by the mentor" % ", ".join(prep), signals
    if tabletop and not (lab or ro or prep):
        return "paper", "chapter intro says its tasks are a tabletop exercise ('תרגיל שולחני'); nothing is really broken", signals
    if paper and (lab or ro):
        return "unspecified", "mixes a paper part ('על הנייר'/'על דף') with work on a system (lab or read-only)", signals
    if paper:
        return "paper", "text says the work is on paper ('על הנייר' / 'על דף' / 'בעל פה')", signals
    if ro and not change:
        return "read_only", "text says read-only ('קריאה בלבד' / show or read commands) and asks for no change", signals
    if lab:
        if ro:
            return "lab", "lab work; part of it is read-only", signals
        return "lab", "text names the lab ('lab') or the task is level 5 (Lab)", signals
    if ro:
        return "unspecified", "says read-only but also uses change verbs, and names no lab", signals
    if task["level"] == 1 and (act or real_object) and not change:
        return "read_only", "level 1 is read-only by definition (start chapter: 'פקודות קריאה בלבד') and the text works on a real system", signals
    if task["level"] in (1, 3, 4) and not act and not change:
        return "paper", "level %d question that names no system or tool to work on" % task["level"], signals
    return "unspecified", "no explicit marker for paper, lab, read-only or GameDay", signals


def related_refs(task, scenario_ids):
    full = " ".join(filter(None, [task["title"], task["body_html"], task["mentor_html"],
                                  task["mentor_hints_html"], task["solution_html"]] +
                        [h["html"] for h in task["hints"]] + [o["html"] for o in task["mentor_extra"]]))
    plain = text_of(full)
    scen = [sid for sid in scenario_ids if sid in full]
    cases = []
    for m in re.finditer(r"(?<![A-Za-z])Case ((?:\d\d)(?:\s*,\s*\d\d)*)", plain):
        for n in re.findall(r"\d\d", m.group(1)):
            c = "Case %s" % n
            if c not in cases:
                cases.append(c)
    return scen, cases


# --------------------------------------------------------------------------- start chapter

def parse_start(sec_inner, weeks_js):
    out = {"levels": [], "week_plan": [], "time_estimate": None}
    t = find_table(sec_inner, ["רמה", "שם", "מה מצופה"])
    if t:
        for r in t["rows"]:
            try:
                lv = int(text_of(r[0]))
            except ValueError:
                warn("start: level table row not numeric: %r" % text_of(r[0]))
                continue
            out["levels"].append({"level": lv, "name": text_of(r[1]), "expectation": text_of(r[2]),
                                  "expectation_html": r[2],
                                  "estimated_minutes_per_task": MINUTES_BY_LEVEL.get(lv)})
    else:
        warn("start: 5-level table (רמה / שם / מה מצופה) not found")
    # The plan is a table by topic (נושאים ופרקים / אבן דרך), one row per internal week in order, with no numbers
    # and no hours: the trainee sees topics, not stages or times. Older pages had a numbered stage table
    # (שלב / פרקים / אבן דרך) or a week table with an hours column; all are read.
    t = find_table(sec_inner, ["נושאים ופרקים", "אבן דרך"])
    hcol, ccol, numbered = None, 0, False
    if not t:
        t = find_table(sec_inner, ["שלב", "פרקים", "אבן דרך"])
        ccol, numbered = 1, True
    if not t:
        t = find_table(sec_inner, ["שבוע", "פרקים", "שעות", "אבן דרך"])
        hcol, ccol, numbered = 2, 1, True
    table_rows = {}
    if t:
        for i, r in enumerate(t["rows"]):
            wk = text_of(r[0]) if numbered else str(i + 1)
            hrs_raw = text_of(r[hcol]) if hcol is not None else None
            m = re.search(r"\d+(?:\.\d+)?", hrs_raw or "")
            table_rows[wk] = {"chapters_text": text_of(r[ccol]), "hours_raw": hrs_raw,
                              "hours_approx": (float(m.group(0)) if "." in m.group(0) else int(m.group(0))) if m else None,
                              "milestone": text_of(r[-1]), "milestone_html": r[-1]}
    else:
        warn("start: topic table (נושאים ופרקים / אבן דרך) not found")
    js = weeks_js or []
    n = max(len(js), len(table_rows))
    for i in range(n):
        label, summary = (js[i] + [None, None])[:2] if i < len(js) else (None, None)
        wk = str(i + 1)
        if label:
            m = re.search(r"\d+", label)
            if m:
                wk = m.group(0)
        row = table_rows.get(wk, {})
        if not row:
            warn("week %s: no row in the start chapter's week table" % wk)
        if i >= len(js):
            warn("week %s: not in the JS WEEKS array" % wk)
        if row and summary and row.get("chapters_text") != summary:
            warn("week %s: WEEKS text differs from the start table's chapters column" % wk)
        out["week_plan"].append({"week": int(wk), "label": label, "summary_js": summary,
                                 "chapters_text": row.get("chapters_text"), "hours_raw": row.get("hours_raw"),
                                 "hours_approx": row.get("hours_approx"), "milestone": row.get("milestone"),
                                 "milestone_html": row.get("milestone_html")})
    m = re.search(r"<p>(ההערכה:.*?)</p>", sec_inner, re.S)
    if m:
        txt = text_of(m.group(1))
        def num(pattern):
            mm = re.search(pattern, txt)
            return int(mm.group(1).replace(",", "")) if mm else None
        out["time_estimate"] = {
            "text": txt,
            "total_hours_approx": num(r"כ-([\d,]+) שעות"),
            # "כ-N שבועות" or a range "A עד B שבועות" (the upper end)
            "weeks": num(r"כ-(\d+) שבועות") or num(r"\d+ עד (\d+) שבועות"),
            "hours_per_week": num(r"שבועות של (\d+) שעות"),
            "reading_hours_approx": num(r"היא כ-([\d,]+) שעות"),
            "tasks_hours_approx": num(r"והמשימות כ-([\d,]+)"),
        }
    return out


# --------------------------------------------------------------------------- gameday chapter

def parse_gameday(sec_inner, gd_tasks, copied_scripts, scripts_dir):
    res = {"hands_on": [], "boss_fight": None, "sanset": None}
    overview = find_table(sec_inner, ["#", "סביבה", "האובייקט היחיד שנוגעים בו", "מה נשבר"])
    ov = {}
    if overview:
        for r in overview["rows"]:
            ov[text_of(r[0])] = {"environment": text_of(r[1]), "object": text_of(r[2]), "what_breaks": text_of(r[3])}
    else:
        warn("gameday: scenario overview table not found")
    mapping = find_table(sec_inner, ["תרחיש מעשי", "מקרה ב-SANset"])
    scen_cases = {}
    if mapping:
        for r in mapping["rows"]:
            m = re.match(r"(\d\d)", text_of(r[0]))
            if m:
                scen_cases[m.group(1)] = {"label": text_of(r[0]),
                                          "cases": re.findall(r"Case \d\d", text_of(r[1]))}
    else:
        warn("gameday: scenario-to-SANset mapping table not found")

    for t in gd_tasks:
        if "hands" not in {b["class"] for b in t["badges"]}:
            continue
        body, mentor = t["body_html"], t["mentor_html"] or ""
        m = re.search(r"(\d\d-[a-z0-9-]+)/break\.sh", body + mentor)
        if not m:
            warn("gameday task %s: no <scenario>/break.sh found" % t["id"])
            continue
        sid = m.group(1)
        num = sid[:2]
        env = re.search(r"<strong>סביבה:</strong>\s*(.*?)\s*(?:<strong>|</p>)", body, re.S)
        obj = re.search(r"<strong>האובייקט היחיד שהסקריפט נוגע בו:</strong>\s*(.*?)</p>", body, re.S)
        card = re.search(r'<p class="gd-card">(.*?)</p>', body, re.S)
        trainee_view = card.group(1) if card else None
        if trainee_view:
            trainee_view = re.sub(r"^\s*<strong>מה (?:המתאמן|הנחפף) רואה:</strong>\s*", "", trainee_view)
        mission = re.search(r"<p><strong>המשימה:</strong>\s*(.*?)</p>", body, re.S)
        blocks = code_blocks(mentor)
        cmd = {"break_dry_run": [], "break_apply": [], "restore_dry_run": [], "restore_apply": []}
        fix_cmds = None
        for b in blocks:
            for line in b.splitlines():
                line = line.strip()
                mm = re.match(r"\./%s/(break|restore)\.sh\b" % re.escape(sid), line)
                if mm:
                    key = mm.group(1) + ("_apply" if re.search(r"\s--apply\b", line) else "_dry_run")
                    cmd[key].append(line)
        fm = re.search(r"<strong>תיקון נכון ביד:</strong>(.*?)<strong>איך בודקים", mentor, re.S)
        if fm:
            fix_cmds = [c.strip("\n") for c in code_blocks(fm.group(1))]
            fix_notes = [text_of(p) for p in re.findall(r"<p>(.*?)</p>", fm.group(1), re.S) if text_of(p)]
        else:
            fix_notes = []
            warn("gameday %s: manual fix section not found" % sid)
        what = re.search(r"<strong>מה הסקריפט משנה:</strong>\s*(.*?)</p>", mentor, re.S)
        verify = re.search(r"<strong>איך בודקים שהתיקון עבד:</strong>\s*(.*?)</p>", mentor, re.S)
        deb = re.search(r"<strong>שאלות לתחקיר:</strong></p>\s*<ul>(.*?)</ul>", mentor, re.S)
        debrief = [text_of(x) for x in re.findall(r"<li>(.*?)</li>", deb.group(1), re.S)] if deb else []
        for k, v in cmd.items():
            if not v:
                warn("gameday %s: no %s command line found" % (sid, k))
        files = sorted(p for p in copied_scripts if p.startswith("gameday/scripts/%s/" % sid))
        shared = ["gameday/scripts/lib.sh"]
        if any(open(os.path.join(scripts_dir, sid, f), encoding="utf-8", errors="replace").read().find("lib-vc.ps1") >= 0
               for f in os.listdir(os.path.join(scripts_dir, sid))) if os.path.isdir(os.path.join(scripts_dir, sid)) else False:
            shared.append("gameday/scripts/lib-vc.ps1")
        if not files:
            warn("gameday %s: no script files in the scripts folder" % sid)
        res["hands_on"].append({
            "id": sid,
            "number": num,
            "task_id": t["id"],
            "chapter_id": "gameday",
            "level": t["level"],
            "title": t["title"],
            "environment": text_of(env.group(1)).rstrip(".") if env else ov.get(num, {}).get("environment"),
            "environment_short": ov.get(num, {}).get("environment"),
            "object": ov.get(num, {}).get("object"),
            "object_detail": text_of(obj.group(1)) if obj else None,
            "object_detail_html": obj.group(1) if obj else None,
            "what_breaks": ov.get(num, {}).get("what_breaks"),
            "trainee_view_html": trainee_view,
            "trainee_task_html": mission.group(1) if mission else None,
            "hints": t["hints"],
            "mentor_view_html": mentor or None,
            "what_the_script_changes": text_of(what.group(1)) if what else None,
            "commands": cmd,
            "manual_fix_commands": fix_cmds,
            "manual_fix_notes": fix_notes,
            "verify_fix": text_of(verify.group(1)) if verify else None,
            "debrief_questions": debrief,
            "related_sanset_cases": scen_cases.get(num, {}).get("cases", []),
            "script_files": {
                "break": [f for f in files if "/break." in f],
                "restore": [f for f in files if "/restore." in f],
                "all": files,
                "shared": [p for p in shared if p in copied_scripts],
            },
        })
    found = {s["number"] for s in res["hands_on"]}
    for n in ov:
        if n not in found:
            warn("gameday: overview row %s has no hands-on task" % n)

    # combined drill ("תרגיל משולב", earlier "Boss fight")
    bf = slice_after_heading(sec_inner, r"^(תרגיל משולב|Boss fight)$", "h2", ("h2",))
    if bf is not None:
        intro = re.search(r"<p>(.*?)</p>", bf, re.S)
        combos = []
        m = re.search(r"<strong>שילובים מומלצים:</strong></p>\s*<ul>(.*?)</ul>", bf, re.S)
        if m:
            for li in re.findall(r"<li>(.*?)</li>", m.group(1), re.S):
                mm = re.match(r"\s*<strong>([\d\s+]+):</strong>\s*(.*)", li, re.S)
                if mm:
                    nums = re.findall(r"\d\d", mm.group(1))
                    ids = [next((s["id"] for s in res["hands_on"] if s["number"] == n), n) for n in nums]
                    combos.append({"scenarios": ids, "description": text_of(mm.group(2))})
        rules = []
        m = re.search(r"<strong>כללים:</strong></p>\s*<ol>(.*?)</ol>", bf, re.S)
        if m:
            rules = [text_of(li) for li in re.findall(r"<li>(.*?)</li>", m.group(1), re.S)]
        res["boss_fight"] = {"intro": text_of(intro.group(1)) if intro else None,
                             "combinations": combos, "rules": rules}
    else:
        warn("gameday: 'תרגיל משולב' section not found")

    # SANset theoretical part
    th = slice_after_heading(sec_inner, r"SANset", "h2", ("h2",))
    if th is None:
        warn("gameday: SANset theoretical section not found")
        return res
    how = slice_after_heading(th, r"^איך (?:עובדים|משחקים)$", "h3", ("h3", "h2"))
    weeks = []
    for pos, lv, txt in headings(th, ("h3",)):
        m = re.match(r"(?:שבוע|סט) (\d+):\s*(.*)", txt)
        if not m:
            continue
        part = slice_after_heading(th, "^" + re.escape(txt) + "$", "h3", ("h3", "h2"))
        intro = re.search(r"<p>(.*?)</p>", part, re.S)
        tab = find_table(part, ["מקרה", "פלטפורמה", "רמה", "טכנולוגיות בכרטיס", "מה לומדים"])
        names = find_table(part, ["מקרה", "id", "שם"])
        name_map = {}
        if names:
            for r in names["rows"]:
                name_map[text_of(r[0])] = {"id": text_of(r[1]), "name": text_of(r[2])}
        else:
            warn("SANset week %s: mentor table of case ids not found" % m.group(1))
        cases = []
        for r in (tab["rows"] if tab else []):
            c = text_of(r[0])
            nm = name_map.get(c, {})
            if not nm:
                warn("SANset week %s: %s has no id/name in the mentor table" % (m.group(1), c))
            cases.append({"case": c, "sanset_id": nm.get("id"), "name": nm.get("name"),
                          "platform": text_of(r[1]), "difficulty": text_of(r[2]),
                          "technologies": [x.strip() for x in text_of(r[3]).split(",") if x.strip()],
                          "teaches": text_of(r[4])})
        if not tab:
            warn("SANset week %s: case table not found" % m.group(1))
        weeks.append({"week": int(m.group(1)), "title": m.group(2), "intro": text_of(intro.group(1)) if intro else None,
                      "cases": cases})
    week_tasks = {}
    for t in gd_tasks:
        if "theory" in {b["class"] for b in t["badges"]}:
            m = re.match(r"(?:שבוע|סט) (\d+)", t["title"] or "")
            if m:
                week_tasks.setdefault(int(m.group(1)), []).append(t["id"])
    for w in weeks:
        w["task_ids"] = week_tasks.get(w["week"], [])
    excluded = []
    m = re.search(r"<summary>(?:למנחה|לחופף): מקרים שלא נכנסו לתוכנית</summary>(.*?)</details>", th, re.S)
    if m:
        for li in re.findall(r"<li>(.*?)</li>", m.group(1), re.S):
            ids = re.findall(r"<code>(.*?)</code>", li)
            if ids:
                excluded.append({"sanset_ids": [htmllib.unescape(i) for i in ids], "reason": text_of(li)})
    res["sanset"] = {
        "intro": text_of(re.search(r"<p>(.*?)</p>", th, re.S).group(1)) if re.search(r"<p>(.*?)</p>", th, re.S) else None,
        "how_to_play_html": how.strip("\n") if how else None,
        "weeks": weeks,
        "hands_on_to_cases": [{"scenario": next((s["id"] for s in res["hands_on"] if s["number"] == n), n),
                               "label": v["label"], "cases": v["cases"]} for n, v in sorted(scen_cases.items())],
        "excluded_cases": excluded,
    }
    return res


# --------------------------------------------------------------------------- glossary

def parse_glossary(sec_inner, chapter_ids):
    t = find_table(sec_inner, ["מונח", "הסבר קצר", "פרק"])
    if not t:
        warn("glossary: table (מונח / הסבר קצר / פרק) not found; glossary.json not written")
        return None
    terms = []
    for r in t["rows"]:
        if len(r) != 3:
            warn("glossary: row with %d cells; glossary.json not written" % len(r))
            return None
        ref = re.search(r'href="#([^"]+)"', r[2])
        ref_id = ref.group(1) if ref else None
        if ref_id and ref_id not in chapter_ids:
            warn("glossary: term %r links to unknown chapter #%s" % (text_of(r[0]), ref_id))
        terms.append({"term": text_of(r[0]), "term_html": r[0], "explanation_html": r[1],
                      "explanation": text_of(r[1]), "chapter_id": ref_id, "chapter_label": text_of(r[2]) or None})
    return terms


# --------------------------------------------------------------------------- scripts

def copy_scripts(scripts_dir, out_dir):
    """Copy scripts with their real extensions. Returns (list of out paths relative to OUT, manifest)."""
    dest = os.path.join(out_dir, "gameday", "scripts")
    os.makedirs(dest, exist_ok=True)
    copied, files = [], []
    for root, dirs, names in os.walk(scripts_dir):
        dirs.sort()
        for n in sorted(names):
            src = os.path.join(root, n)
            rel = os.path.relpath(src, scripts_dir)
            target_rel = rel[:-4] if rel.endswith(".txt") else rel
            dst = os.path.join(dest, target_rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(src, "rb") as f:
                data = f.read()
            with open(dst, "wb") as f:
                f.write(data)
            mode = 0o755 if dst.endswith(".sh") else 0o644
            os.chmod(dst, mode)
            outrel = "gameday/scripts/" + target_rel.replace(os.sep, "/")
            copied.append(outrel)
            files.append({"path": outrel, "source_name": rel.replace(os.sep, "/"), "bytes": len(data),
                          "sha256": sha256_bytes(data), "executable": dst.endswith(".sh")})
    # The exec bit may not survive on some filesystems (e.g. network or FUSE mounts), so the
    # same files also go into a tar archive that carries the modes. Deterministic: fixed
    # mtime, owner and order, so a re-run gives the same bytes.
    lost = [f["path"] for f in files if f["executable"]
            and not os.stat(os.path.join(out_dir, f["path"])).st_mode & 0o111]
    if lost:
        warn("this filesystem dropped the exec bit on %d .sh files; use gameday/scripts.tar "
             "(modes kept) or run: chmod +x gameday/scripts/*.sh gameday/scripts/*/*.sh" % len(lost))
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        dirs_added = set()
        for f in files:
            rel = "scripts/" + f["path"][len("gameday/scripts/"):]
            parts = rel.split("/")[:-1]
            for i in range(1, len(parts) + 1):
                d = "/".join(parts[:i])
                if d not in dirs_added:
                    dirs_added.add(d)
                    ti = tarfile.TarInfo(d)
                    ti.type, ti.mode, ti.mtime, ti.uid, ti.gid, ti.uname, ti.gname = tarfile.DIRTYPE, 0o755, 0, 0, 0, "", ""
                    tar.addfile(ti)
            with open(os.path.join(out_dir, f["path"]), "rb") as fh:
                data = fh.read()
            ti = tarfile.TarInfo(rel)
            ti.size, ti.mode, ti.mtime, ti.uid, ti.gid, ti.uname, ti.gname = (
                len(data), 0o755 if f["executable"] else 0o644, 0, 0, 0, "", "")
            tar.addfile(ti, io.BytesIO(data))
    with open(os.path.join(out_dir, "gameday", "scripts.tar"), "wb") as fh:
        fh.write(buf.getvalue())
    return copied, files


def check_installer(scripts_dir, files):
    """Compare the files embedded in gameday-install.sh(.txt) with the loose copies."""
    inst = None
    for n in ("gameday-install.sh.txt", "gameday-install.sh"):
        p = os.path.join(scripts_dir, n)
        if os.path.exists(p):
            inst = open(p, encoding="utf-8").read()
            break
    if inst is None:
        return None
    by_path = {f["path"][len("gameday/scripts/"):]: f for f in files}
    report = {"embedded": 0, "identical": [], "different": [], "missing_loose": [], "not_embedded": []}
    seen = set()
    for m in re.finditer(r"cat > '(gameday/[^']+)' <<'(GDEOF_\d+)'\n(.*?)\n\2\n", inst, re.S):
        rel = m.group(1)[len("gameday/"):]
        seen.add(rel)
        report["embedded"] += 1
        content = (m.group(3) + "\n").encode("utf-8")
        f = by_path.get(rel)
        if f is None:
            report["missing_loose"].append(rel)
        elif f["sha256"] == sha256_bytes(content):
            report["identical"].append(rel)
        else:
            report["different"].append(rel)
    for rel in sorted(by_path):
        if rel not in seen and not rel.startswith("gameday-install"):
            report["not_embedded"].append(rel)
    for k in ("different", "missing_loose", "not_embedded"):
        for rel in report[k]:
            warn("scripts: %s is %s compared with gameday-install.sh" % (rel, k.replace("_", " ")))
    report["identical"] = len(report["identical"])
    return report


# --------------------------------------------------------------------------- output

def dump(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(json.dumps(obj, ensure_ascii=False, indent=2))
        f.write("\n")


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("html", nargs="?", default="/tmp/site/index.html", help="site HTML file (read only)")
    ap.add_argument("scripts", nargs="?", default="/home/user/site/gameday", help="GameDay scripts folder (read only)")
    ap.add_argument("--out", default=here, help="output folder (default: this script's folder)")
    args = ap.parse_args()
    out = os.path.abspath(args.out)

    with open(args.html, "rb") as f:
        raw = f.read()
    s = raw.decode("utf-8")
    ch = load_js_array(s, "CH")
    if not ch:
        print("ERROR: const CH=[...] not found in %s" % args.html, file=sys.stderr)
        return 2
    weeks_js = load_js_array(s, "WEEKS")
    if weeks_js is None:
        warn("const WEEKS=[...] not found")
    chapter_ids = [c["id"] for c in ch]
    title_m = re.search(r"<title>(.*?)</title>", s, re.S)

    # scenario ids: from the scripts folder and from the gameday chapter's script paths
    scenario_ids = []
    if os.path.isdir(args.scripts):
        scenario_ids = sorted(d for d in os.listdir(args.scripts)
                              if re.match(r"\d\d-[a-z0-9-]+$", d) and os.path.isdir(os.path.join(args.scripts, d)))
    else:
        warn("scripts folder %s not found; no scripts copied" % args.scripts)
    for sid in re.findall(r"\./(\d\d-[a-z0-9-]+)/break\.sh", s):
        if sid not in scenario_ids:
            scenario_ids.append(sid)
            warn("scenario %s is named on the site but has no folder in the scripts folder" % sid)
    scenario_ids.sort()

    # clean owned outputs
    for sub in ("chapters", "gameday"):
        p = os.path.join(out, sub)
        if os.path.isdir(p):
            shutil.rmtree(p)
    for fn in ("manifest.json", "tasks.json", "glossary.json"):
        p = os.path.join(out, fn)
        if os.path.exists(p):
            os.remove(p)

    copied, script_files = ([], [])
    if os.path.isdir(args.scripts):
        copied, script_files = copy_scripts(args.scripts, out)
    installer = check_installer(args.scripts, script_files) if os.path.isdir(args.scripts) else None

    parts, part_index = [], {}
    chapters_out, tasks, problems = [], [], []
    seen_sections = set()
    start_info, gameday_info, glossary = None, None, None
    intros = {}
    for order, c in enumerate(ch, 1):
        cid = c["id"]
        try:
            a, b, e, f = section_span(s, cid)
        except ValueError as ex:
            problems.append(str(ex))
            continue
        seen_sections.add(cid)
        inner = s[b:e]
        first = re.search(r'<div\s+class="ex"', inner)
        intros[cid] = text_of(inner[:first.start()] if first else inner)
        ch_tasks, spans = [], []
        for ts, te, _ in top_level_elements(inner, "div", "ex"):
            t = parse_task(inner[ts:te], cid, len(ch_tasks) + 1)
            ch_tasks.append(t)
            spans.append((ts, te, t["id"]))
        # replace tasks by placeholders
        html_out, pos = [], 0
        for ts, te, tid in spans:
            html_out.append(inner[pos:ts])
            html_out.append('<div data-task-ref="%s"></div>' % tid)
            pos = te
        html_out.append(inner[pos:])
        chapter_html = "".join(html_out)
        if '<div class="ex"' in chapter_html:
            problems.append("chapter %s: a task div is left in the chapter html (nested task?)" % cid)
        n_site = c.get("n")
        if n_site is not None and n_site != len(ch_tasks):
            problems.append("chapter %s: CH n=%s but %d task divs found" % (cid, n_site, len(ch_tasks)))
        part = c.get("p")
        if part not in part_index:
            part_index[part] = len(parts)
            parts.append({"order": len(parts) + 1, "id": "part-%02d" % (len(parts) + 1), "title": part, "chapters": []})
        pobj = parts[part_index[part]]
        fname = "chapters/%02d-%s.json" % (order, cid)
        mentor_blocks = [text_of(m) for m in re.findall(r"<summary\b[^>]*>(.*?)</summary>", chapter_html, re.S)
                         if text_of(m).startswith(MENTOR_SUMMARIES)]
        links = []
        for l in re.findall(r'href="#([a-z0-9-]+)"', chapter_html):
            if l in chapter_ids and l != cid and l not in links:
                links.append(l)
        h1 = re.search(r'<h1 class="ct">(.*?)</h1>', chapter_html, re.S)
        chap = {
            "schema_version": SCHEMA_VERSION,
            "id": cid,
            "order": order,
            "title": c.get("t"),
            "heading": text_of(h1.group(1)) if h1 else None,
            "part": part,
            "part_id": pobj["id"],
            "part_order": pobj["order"],
            "minutes": c.get("min"),
            "task_count": len(ch_tasks),
            "task_ids": [t["id"] for t in ch_tasks],
            "links_to_chapters": links,
            "mentor_only_blocks": mentor_blocks,
            "html": chapter_html,
        }
        dump(os.path.join(out, fname), chap)
        chapters_out.append(chap)
        pobj["chapters"].append({"id": cid, "order": order, "title": c.get("t"), "minutes": c.get("min"),
                                 "task_count": len(ch_tasks), "file": fname})
        for t in ch_tasks:
            t["chapter_order"] = order
        tasks.extend(ch_tasks)
        if cid == "start":
            start_info = parse_start(inner, weeks_js)
        if cid == "glossary":
            glossary = parse_glossary(inner, set(chapter_ids))
        if cid == "gameday":
            gameday_info = (inner, ch_tasks)

    extra_sections = set(re.findall(r'<section class="ch" id="c-([^"]+)"', s)) - set(chapter_ids)
    for x in sorted(extra_sections):
        problems.append("section c-%s is not in CH" % x)

    # finish tasks
    task_out = []
    for t in tasks:
        kind, reason, signals = infer_kind(t, scenario_ids, intros.get(t["chapter_id"], ""))
        scen, cases = related_refs(t, scenario_ids)
        sanset_weeks = []
        if kind == "sanset_gameday":
            sanset_weeks = [int(x) for x in re.findall(r"(?:שבוע|סט) (\d+)", (t["title"] or "") + " " + text_of(t["body_html"]))]
            sanset_weeks = sorted(set(sanset_weeks))
        task_out.append({
            "id": t["id"],
            "chapter_id": t["chapter_id"],
            "chapter_order": t["chapter_order"],
            "order_in_chapter": t["order_in_chapter"],
            "level": t["level"],
            "level_label": t["level_label"],
            "title": t["title"],
            "title_html": t["title_html"],
            "kind": kind,
            "kind_reason": reason,
            "kind_signals": signals,
            "mode": t["site_mode"] or MODE_FROM_KIND[kind],
            "mode_source": "site" if t["site_mode"] else "inferred_kind",
            "badges": t["badges"],
            # the page's own per-task estimate (data-h, hours) when it has one, else the level default
            "estimated_minutes": int(round(t["site_hours"] * 60)) if t.get("site_hours") is not None else MINUTES_BY_LEVEL.get(t["level"]),
            "related_gameday_scenarios": scen,
            "related_sanset_cases": cases,
            "related_sanset_weeks": sanset_weeks,
            "body_html": t["body_html"],
            "hints": t["hints"],
            "mentor_html": t["mentor_html"],
            "mentor_summary": t["mentor_summary"],
            "mentor_hints_html": t["mentor_hints_html"],
            "solution_html": t["solution_html"],
            "mentor_extra": t["mentor_extra"],
        })

    gd = None
    if gameday_info:
        gd_inner, gd_tasks = gameday_info
        gd = parse_gameday(gd_inner, gd_tasks, copied, args.scripts)
        for sc in gd["hands_on"]:
            for k, lst in sc["script_files"].items():
                for p in lst:
                    if p not in copied:
                        problems.append("scenario %s: script file %s missing" % (sc["id"], p))
        readme = "gameday/scripts/README.md" if "gameday/scripts/README.md" in copied else None
        installer_path = next((p for p in copied if re.match(r"gameday/scripts/gameday-install\.sh$", p)), None)
        dump(os.path.join(out, "gameday", "scenarios.json"), {
            "schema_version": SCHEMA_VERSION,
            "scripts_readme": readme,
            "scripts_archive": "gameday/scripts.tar",
            "installer": installer_path,
            "installer_check": installer,
            "shared_files": [f for f in script_files if f["path"].count("/") == 2],
            "hands_on": gd["hands_on"],
            "boss_fight": gd["boss_fight"],
            "sanset": gd["sanset"],
        })
    else:
        problems.append("gameday chapter not found")

    dump(os.path.join(out, "tasks.json"), {"schema_version": SCHEMA_VERSION, "count": len(task_out), "tasks": task_out})
    if glossary is not None:
        dump(os.path.join(out, "glossary.json"),
             {"schema_version": SCHEMA_VERSION, "chapter_id": "glossary", "count": len(glossary), "terms": glossary})

    # ---------------------------------------------------------------- validation
    ids = [t["id"] for t in task_out]
    if len(ids) != len(set(ids)):
        problems.append("duplicate task ids")
    ref_count = {}
    for chap in chapters_out:
        refs = re.findall(r'<div data-task-ref="([^"]+)"></div>', chap["html"])
        if refs != chap["task_ids"]:
            problems.append("chapter %s: placeholders %s differ from task_ids" % (chap["id"], refs))
        for r in refs:
            ref_count[r] = ref_count.get(r, 0) + 1
    for i in ids:
        if ref_count.get(i, 0) != 1:
            problems.append("task %s appears in %d chapter placeholder lists" % (i, ref_count.get(i, 0)))
    for r in ref_count:
        if r not in set(ids):
            problems.append("placeholder %s has no task" % r)
    site_total = sum(c.get("n", 0) for c in ch)
    if site_total != len(task_out):
        problems.append("CH n total %d != %d tasks exported" % (site_total, len(task_out)))
    site_divs = len(re.findall(r'<div\s+class="ex"', s))
    if site_divs != len(task_out):
        problems.append("site has %d task divs, exported %d" % (site_divs, len(task_out)))
    for t in task_out:
        if t["level"] not in MINUTES_BY_LEVEL:
            problems.append("task %s: level %r" % (t["id"], t["level"]))
        if not t["title"]:
            problems.append("task %s: no title" % t["id"])
    if gd is not None and len(gd["hands_on"]) != len([x for x in scenario_ids]):
        problems.append("hands-on scenarios parsed %d, scenario folders %d" % (len(gd["hands_on"]), len(scenario_ids)))

    by_level, by_kind = {}, {k: 0 for k in KINDS}
    by_mode = {k: 0 for k in MODES + ("unspecified",)}
    for t in task_out:
        by_level[str(t["level"])] = by_level.get(str(t["level"]), 0) + 1
        by_kind[t["kind"]] += 1
        by_mode[t["mode"]] += 1
    scripts_digest = hashlib.sha256("".join("%s %s\n" % (f["source_name"], f["sha256"]) for f in script_files).encode()).hexdigest()
    sanset_cases = sum(len(w["cases"]) for w in (gd or {}).get("sanset", {}).get("weeks", [])) if gd and gd.get("sanset") else 0
    manifest = {
        "schema_version": SCHEMA_VERSION,
        "generated_at": datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "generator": "export.py",
        "source": {
            "html_file": os.path.basename(args.html),
            "html_sha256": sha256_bytes(raw),
            "html_bytes": len(raw),
            "scripts_folder": os.path.basename(os.path.normpath(args.scripts)),
            "scripts_files": len(script_files),
            "scripts_sha256": scripts_digest,
        },
        "course": {
            "title": text_of(title_m.group(1)) if title_m else None,
            "language": "he",
            "direction": "rtl",
        },
        "counts": {
            "parts": len(parts),
            "chapters": len(chapters_out),
            "tasks": len(task_out),
            "tasks_site_ch_total": site_total,
            "tasks_by_level": dict(sorted(by_level.items())),
            "tasks_by_kind": by_kind,
            "tasks_by_mode": by_mode,
            "tasks_mode_from_site": sum(1 for t in task_out if t["mode_source"] == "site"),
            "gameday_hands_on_scenarios": len(gd["hands_on"]) if gd else 0,
            "sanset_cases_in_plan": sanset_cases,
            "glossary_terms": len(glossary) if glossary is not None else None,
            "reading_minutes_total": sum(c.get("min") or 0 for c in ch),
            "task_minutes_total_estimate": sum(t["estimated_minutes"] or 0 for t in task_out),
        },
        "estimated_minutes_by_level": {str(k): v for k, v in MINUTES_BY_LEVEL.items()},
        "levels": start_info["levels"] if start_info else [],
        "week_plan": start_info["week_plan"] if start_info else [],
        "weeks_js": weeks_js,
        # For the manager only: computed from the reading minutes and each task's data-h, not from page text,
        # because the page no longer shows the trainee any times.
        "time_estimate": (lambda r, t: {
            "source": "computed: chapter reading minutes + task data-h",
            "reading_hours_approx": round(r / 60),
            "tasks_hours_approx": round(t / 60),
            "total_hours_approx": round((r + t) / 60),
            "hours_per_week": 40,
            "weeks": -(-round((r + t) / 60) // 40),
        })(sum(c.get("min") or 0 for c in ch), sum(t["estimated_minutes"] or 0 for t in task_out)),
        "parts": parts,
        "chapter_order": [c["id"] for c in chapters_out],
        "files": {
            "chapters": [p["file"] for part in parts for p in part["chapters"]],
            "tasks": "tasks.json",
            "glossary": "glossary.json" if glossary is not None else None,
            "gameday_scenarios": "gameday/scenarios.json" if gd else None,
            "gameday_scripts": sorted(copied),
            "gameday_scripts_archive": "gameday/scripts.tar" if copied else None,
        },
        "warnings": WARNINGS,
        "validation": {"passed": not problems, "problems": problems},
    }
    dump(os.path.join(out, "manifest.json"), manifest)

    # re-load every JSON written
    for root, _, names in os.walk(out):
        for n in names:
            if n.endswith(".json"):
                try:
                    with open(os.path.join(root, n), encoding="utf-8") as f:
                        json.load(f)
                except ValueError as ex:
                    problems.append("%s does not load: %s" % (n, ex))

    print("chapters %d, tasks %d (site CH total %d), parts %d, hands-on scenarios %d, SANset cases %d, glossary %s, script files %d"
          % (len(chapters_out), len(task_out), site_total, len(parts), manifest["counts"]["gameday_hands_on_scenarios"],
             sanset_cases, manifest["counts"]["glossary_terms"], len(script_files)))
    print("kinds: " + ", ".join("%s=%d" % kv for kv in by_kind.items()))
    print("modes: " + ", ".join("%s=%d" % kv for kv in by_mode.items()) +
          " (from data-mode: %d)" % manifest["counts"]["tasks_mode_from_site"])
    for w in WARNINGS:
        print("WARNING: " + w)
    if problems:
        for p in problems:
            print("FAIL: " + p)
        return 1
    print("validation passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
