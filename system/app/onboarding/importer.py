"""Import course content from the exported "חפיפת צוות אחסון" page (index.html).

What the page holds and how it maps:
  <script> const CH=[...]          -> chapters: id, title (t), part (p), minutes (min)
  <script> const WEEKS=[...]       -> weeks
  <section class="ch" data-id=X>   -> chapter HTML
  <div class="ex" data-lv=N>       -> a task, replaced in the chapter by <div data-task="ID"></div>
     .ext                          -> task title
     <details> with "רמז" in summary -> hints (trainee may open them, each open is recorded)
     any other <details>           -> mentor notes, never sent to trainees
     .gdk.hands / .gdk.theory      -> game day kind
     <div class="ex" data-mode="exam"> (or data-kind="exam", or class "ex exam")
                                   -> kind "exam": a mentor exam. Chapters after it stay locked for a
                                      trainee until the manager approves their submission of it.
"""
import json
import re
from html.parser import HTMLParser

from . import sanitize

# A mentor exam is a task with mode "exam" (or kind "exam"). The third part of each exam on the course page is
# up to the examiner ("אופציונלי", "רשות", "לפי החלטת הבוחן"): it stays an ordinary task, so it never locks anything.
# Content can also say so outright with "optional": true (data-optional on the page).
OPTIONAL_EXAM = re.compile(r"אופציונלי|רשות|לפי החלטת הבוחן")


def exam_kind(t):
    """The stored kind of a task: "exam" for a required mentor exam, else what the content says."""
    kind = t.get("kind") or "task"
    if kind == "task" and t.get("mode") == "exam":
        kind = "exam"
    if kind == "exam" and (t.get("optional") is True or OPTIONAL_EXAM.search(t.get("title") or "")):
        kind = "task"
    return kind


# Which week of the 10-week plan each chapter belongs to (from the page's own week plan).
# Library chapters (docs, cheats, glossary) have no week: they are opened when a task points to them.
PART_WEEK = {}
CHAPTER_WEEK = {
    "start": 1, "disks": 1, "storage-types": 1, "array": 1, "scsi": 1, "performance": 1, "protection": 1, "capacity": 1, "multipath": 1, "fc-phys": 1, "fc-names": 1, "fc-login": 1, "fc-flow": 1, "fc-design": 1, "ip-storage": 1,
    "linux": 2, "virt": 2, "k8s-basics": 2, "mds-intro": 2, "mds-concepts": 2, "mds": 2, "congestion": 2, "ucs": 2, "kupa": 2, "sanset": 2, "paas": 2,
    "mds-lab": 3, "mds-exam": 3, "vmware": 3, "vmware-ops": 3, "vmware-lab": 3,
    "monitoring": 4, "processes": 4, "pmax-family": 4, "powermax": 4, "powermax-ops": 4, "pmax-data": 4, "pmax-perf": 4, "pmax-vmware": 4,
    "pmax-lab": 5, "pmax-exam": 5, "ontap-family": 5, "ontap": 5, "ontap-ops": 5, "ontap-data": 5, "ontap-perf": 5,
    "ontap-vmware": 6, "ontap-nvme": 6, "ontap-lab": 6, "ontap-exam": 6, "pflex-family": 6, "powerflex": 6, "pflex-internals": 6, "pflex-services": 6,
    "pfmp": 7, "powerflex-ops": 7, "pflex-perf": 7, "pflex-lab": 7,
    "pflex-exam": 8, "ocp-platform": 8, "k8s": 8, "ocp-storage": 8, "csi": 8, "trident": 8, "ocp-trouble": 8, "databases": 8, "kafka": 8, "ocp-lab": 8,
    "ocp-exam": 9, "journey": 9, "connect": 9, "cases": 9,
    "gameday": 10, "capstone": 10, "lab": 10,
}

# Game day task number -> scenario key of the built-in runner that does what the page's scenario describes.
GAMEDAY_SCENARIOS = {
    "gameday-1": "01-mds-zone-member", "gameday-2": "02-mds-port-shut",
    "gameday-3": "03-ontap-fc-lif-down", "gameday-4": "04-ontap-qos-throttle",
    "gameday-5": "05-ontap-nvme-hostnqn", "gameday-6": "06-pflex-sdc-iops-limit",
    "gameday-7": "07-ocp-pvc-wrong-sc", "gameday-8": "08-ocp-pvc-access-mode",
    "gameday-9": "09-vc-vm-disk-iops-limit", "gameday-10": "10-vc-vm-leftover-snapshot",
    "gameday-15": "11-pmax-sg-host-io-limit",
}


class ImportError_(Exception):
    pass


class _Tree(HTMLParser):
    """Tiny DOM: enough to find elements by class/attribute and re-serialise them."""
    VOID = {"br", "hr", "img", "col", "input", "meta", "link", "source", "wbr", "area", "base"}

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.root = {"tag": "#root", "attrs": {}, "children": [], "parent": None}
        self.cur = self.root

    def handle_starttag(self, tag, attrs):
        n = {"tag": tag, "attrs": dict((k, v if v is not None else "") for k, v in attrs), "children": [],
             "parent": self.cur}
        self.cur["children"].append(n)
        if tag not in self.VOID:
            self.cur = n

    def handle_startendtag(self, tag, attrs):
        n = {"tag": tag, "attrs": dict((k, v if v is not None else "") for k, v in attrs), "children": [],
             "parent": self.cur, "selfclose": True}
        self.cur["children"].append(n)

    def handle_endtag(self, tag):
        n = self.cur
        while n is not None and n["tag"] != tag:
            n = n["parent"]
        if n is not None and n["parent"] is not None:
            self.cur = n["parent"]

    def handle_data(self, d):
        self.cur["children"].append(d)

    def handle_entityref(self, name):
        self.cur["children"].append("&%s;" % name)

    def handle_charref(self, name):
        self.cur["children"].append("&#%s;" % name)


def _cls(n):
    return n["attrs"].get("class", "").split() if isinstance(n, dict) else []


def _walk(n):
    yield n
    if isinstance(n, dict):
        for c in n["children"]:
            yield from _walk(c)


def _find(n, pred):
    return [x for x in _walk(n) if isinstance(x, dict) and pred(x)]


def _html(n):
    if isinstance(n, str):
        return n
    if n["tag"] == "#root":
        return "".join(_html(c) for c in n["children"])
    from html import escape
    a = "".join(' %s="%s"' % (k, escape(v, quote=True)) for k, v in n["attrs"].items())
    if n["tag"] in _Tree.VOID:
        return "<%s%s>" % (n["tag"], a)
    return "<%s%s>%s</%s>" % (n["tag"], a, "".join(_html(c) for c in n["children"]), n["tag"])


def _inner(n):
    return "".join(_html(c) for c in n["children"])


def _text(n):
    return sanitize.text(_html(n))


def _js_array(src, name):
    m = re.search(r"const\s+%s\s*=\s*(\[.*?\]);\s*\n" % name, src, re.S)
    if not m:
        return None
    return json.loads(m.group(1))


def parse(html):
    """Return {chapters, tasks, weeks, stats}. Raises ImportError_ if the page is not recognised."""
    chs = _js_array(html, "CH")
    if not chs:
        raise ImportError_("לא נמצאה רשימת הפרקים (const CH) בקובץ. זה הקובץ הנכון?")
    weeks = _js_array(html, "WEEKS") or []
    t = _Tree()
    t.feed(html)
    sections = {s["attrs"].get("data-id"): s for s in _find(t.root, lambda x: x["tag"] == "section" and "ch" in _cls(x))}
    chapters, tasks = [], []
    for ordc, c in enumerate(chs):
        sec = sections.get(c["id"])
        if sec is None:
            continue
        tord = 0
        for ex in _find(sec, lambda x: "ex" in _cls(x) and x["tag"] == "div"):
            tord += 1
            tid = ex["attrs"].get("id", "")
            tid = tid[3:] if tid.startswith("ex-") else "%s-%d" % (c["id"], tord)
            level = int(ex["attrs"].get("data-lv", "1") or 1)
            title_n = next(iter(_find(ex, lambda x: "ext" in _cls(x))), None)
            title = _text(title_n) if title_n else "משימה %d" % tord
            kind = "task"
            if ex["attrs"].get("data-kind") == "exam" or ex["attrs"].get("data-mode") == "exam" or "exam" in _cls(ex):
                kind = "exam"
            elif _find(ex, lambda x: "gdk" in _cls(x) and "hands" in _cls(x)):
                kind = "gameday_hands"
            elif _find(ex, lambda x: "gdk" in _cls(x) and "theory" in _cls(x)):
                kind = "gameday_theory"
            hints, mentor, body = [], [], []
            for ch in ex["children"]:
                if isinstance(ch, dict):
                    if "exh" in _cls(ch) or ch is title_n:
                        continue
                    if ch["tag"] == "details":
                        summ = next((x for x in ch["children"] if isinstance(x, dict) and x["tag"] == "summary"), None)
                        label = _text(summ) if summ else ""
                        content = "".join(_html(x) for x in ch["children"] if x is not summ)
                        if "רמז" in label:
                            hints.append({"label": label or "רמז", "html": sanitize.clean(content)})
                        else:
                            mentor.append("<h4>%s</h4>%s" % (sanitize.clean(label or "לחופף"), content))
                        continue
                body.append(_html(ch))
            tasks.append({
                "id": tid, "chapter_id": c["id"], "ord": tord, "level": level, "title": title, "kind": kind,
                "body_html": sanitize.clean("".join(body)).strip(), "hints": hints,
                "mentor_html": sanitize.clean("".join(mentor)), "scenario": GAMEDAY_SCENARIOS.get(tid) if kind == "gameday_hands" else None,
                # the page's mode (paper, lab, readonly, gameday, sanset, exam) and hours estimate; exam tasks are mode "exam"
                "mode": ex["attrs"].get("data-mode") or None,
                "hours": float(ex["attrs"]["data-h"]) if re.match(r"^[0-9]+(\.[0-9]+)?$", ex["attrs"].get("data-h") or "") else None,
            })
            tasks[-1]["optional"] = "data-optional" in ex["attrs"] or None
            tasks[-1]["kind"] = exam_kind(tasks[-1])
            # replace the exercise in the chapter with a placeholder
            parent = ex["parent"]
            i = parent["children"].index(ex)
            parent["children"][i] = {"tag": "div", "attrs": {"data-task": tid}, "children": [], "parent": parent}
        # drop the chapter's own <h1> (the app shows the title) and the in-page "done" boxes
        body_html = _inner(sec)
        body_html = re.sub(r"<h1[^>]*>.*?</h1>", "", body_html, count=1, flags=re.S)
        chapters.append({
            "id": c["id"], "ord": ordc, "part": c.get("p", ""), "title": c.get("t", c["id"]),
            "minutes": c.get("min"), "week": CHAPTER_WEEK.get(c["id"], PART_WEEK.get(c.get("p", ""))),
            "html": sanitize.clean(body_html),
        })
    if not chapters:
        raise ImportError_("לא נמצאו פרקים בקובץ")
    wk = [{"ord": i + 1, "label": w[0], "descr": w[1]} for i, w in enumerate(weeks)]
    stats = {"chapters": len(chapters), "tasks": len(tasks), "weeks": len(wk),
             "hints": sum(len(x["hints"]) for x in tasks),
             "with_mentor_notes": sum(1 for x in tasks if x["mentor_html"]),
             "gameday_scripted": sum(1 for x in tasks if x["scenario"]),
             "exams": sum(1 for x in tasks if x["kind"] == "exam")}
    return {"chapters": chapters, "tasks": tasks, "weeks": wk, "stats": stats}


def store(c, content):
    """Replace all course content. Trainee progress is keyed by task id and survives re-imports."""
    c.execute("DELETE FROM tasks")
    c.execute("DELETE FROM chapters")
    c.execute("DELETE FROM weeks")
    for ch in content["chapters"]:
        c.execute("INSERT INTO chapters(id,ord,part,title,week,minutes,html) VALUES(?,?,?,?,?,?,?)",
                  (ch["id"], ch["ord"], ch["part"], ch["title"], ch["week"], ch["minutes"], ch["html"]))
    for t in content["tasks"]:
        c.execute("""INSERT INTO tasks(id,chapter_id,ord,level,title,kind,body_html,hints,mentor_html,scenario,mode)
                     VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                  (t["id"], t["chapter_id"], t["ord"], t["level"], t["title"],
                   exam_kind(t), t["body_html"],
                   json.dumps(t["hints"], ensure_ascii=False), t["mentor_html"], t["scenario"], t.get("mode")))
    for w in content["weeks"]:
        c.execute("INSERT INTO weeks(ord,label,descr) VALUES(?,?,?)", (w["ord"], w["label"], w["descr"]))


def main(argv=None):
    import argparse
    import sys
    ap = argparse.ArgumentParser(description="Convert the course page (index.html) to content.json")
    ap.add_argument("html")
    ap.add_argument("-o", "--out", default="content.json")
    a = ap.parse_args(argv)
    with open(a.html, encoding="utf-8") as f:
        data = parse(f.read())
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    print(json.dumps(data["stats"], ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
