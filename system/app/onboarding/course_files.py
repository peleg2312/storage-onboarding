"""The course as small text files, so a person or an AI tool can edit one chapter or task at a time.

content.json (the file that ניהול › תוכן exports and imports) is one big file. `unpack` splits it:

  <dir>/course.txt                      order of the chapters, under their topic ("## topic" lines)
  <dir>/weeks.json                      the internal plan, rarely touched
  <dir>/images/<name>.png               pictures; the HTML says <img src="image:<name>.png">
  <dir>/chapters/<chapter>/chapter.html a chapter: header (title, week, minutes) and its HTML
  <dir>/chapters/<chapter>/<task>.html  a task: header, body, <!-- hint: label -->, <!-- mentor -->

`check` reports every problem with its file, `pack` checks and writes a content.json to load in the system.
Nothing here talks to a server or a database. Usage and rules: AGENTS.md.
"""
import argparse
import base64
import collections
import functools
import hashlib
import json
import os
import re
import shutil
import sys
from html.parser import HTMLParser

from . import importer, sanitize

ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$")
MARK = re.compile(r"^<!-- (?:hint: ?(.*?)|(mentor)) -->$", re.M)
SLOT = re.compile(r'data-task="([^"]*)"')
DATA_IMG = re.compile(r"data:image/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=\s]+)")
IMG_REF = re.compile(r'src="image:([^"]*)"')
IMG_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]*\.(png|jpe?g|gif|webp)$")
VOID = sanitize.VOID | {"input", "link", "meta", "source", "wbr"}
CHAPTER_KEYS = ("title", "week", "minutes")
TASK_KEYS = ("title", "level", "kind", "mode", "scenario", "hours", "optional")
MODES = ("readonly", "lab", "paper", "exam", "gameday", "sanset")


class CourseError(Exception):
    pass


def _write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def _read(path):
    with open(path, encoding="utf-8-sig") as f:  # -sig: some Windows editors add a BOM
        return f.read()


# ---------- content.json -> files ----------

def _header(item, keys):
    lines = ["---"]
    for k in keys:
        v = item.get(k)
        if v is not None and v is not False:
            lines.append("%s: %s" % (k, "true" if v is True else " ".join(str(v).split())))
    return "\n".join(lines + ["---", ""])


def unpack(content, out):
    """Write the files. An existing course folder is replaced (its git history is the undo)."""
    there = [n for n in os.listdir(out) if not n.startswith(".")] if os.path.isdir(out) else []  # a new .git is fine
    if there and "course.txt" not in there:
        raise CourseError("%s is not empty and is not a course folder" % out)
    chapters = sorted(content["chapters"], key=lambda c: c["ord"])
    tasks = sorted(content["tasks"], key=lambda t: t["ord"])
    for x in chapters + tasks:
        if not ID.match(x["id"]) or x["id"] == "chapter" and x in tasks:
            raise CourseError("id %r can't be a file name" % x["id"])
    for d in ("chapters", "images"):
        shutil.rmtree(os.path.join(out, d), ignore_errors=True)

    def images(html):
        def one(m):
            raw = base64.b64decode(m.group(2))
            name = "%s.%s" % (hashlib.sha256(raw).hexdigest()[:12], m.group(1))
            p = os.path.join(out, "images", name)
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "wb") as f:
                f.write(raw)
            return "image:" + name
        return DATA_IMG.sub(one, html)

    order, part = [], None
    for c in chapters:
        if c["part"] != part:
            part = c["part"]
            order.append("%s## %s" % ("\n" if order else "", part))
        order.append(c["id"])
        folder = os.path.join(out, "chapters", c["id"])
        html, slots = c["html"], SLOT.findall(c["html"])
        for t in tasks:
            if t["chapter_id"] != c["id"]:
                continue
            if t["id"] not in slots:
                html += '\n<div data-task="%s"></div>' % t["id"]
            text = _header(t, TASK_KEYS) + t["body_html"] + "\n"
            for h in t.get("hints") or []:
                text += "<!-- hint: %s -->\n%s\n" % (h.get("label") or "רמז", h.get("html") or "")
            if t.get("mentor_html"):
                text += "<!-- mentor -->\n%s\n" % t["mentor_html"]
            _write(os.path.join(folder, t["id"] + ".html"), images(text))
        _write(os.path.join(folder, "chapter.html"), _header(c, CHAPTER_KEYS) + images(html) + "\n")
    _write(os.path.join(out, "course.txt"), "\n".join(order) + "\n")
    _write(os.path.join(out, "weeks.json"), json.dumps(content.get("weeks") or [], ensure_ascii=False, indent=1) + "\n")
    return len(chapters), len(tasks)


# ---------- files -> content.json ----------

class _Tags(HTMLParser):
    """Counts tags and attributes, and finds tags that are left open or closed twice."""

    def __init__(self, html):
        super().__init__(convert_charrefs=False)
        self.seen, self.stack, self.bad = collections.Counter(), [], None
        self.feed(html)
        self.close()
        if self.stack and not self.bad:
            self.bad = "<%s> opened on line %d of the HTML is never closed" % self.stack[-1]

    def handle_starttag(self, tag, attrs):
        self.seen["<%s>" % tag] += 1
        for k, v in attrs:
            if k not in ("rel", "target"):  # the sanitiser sets these itself
                self.seen["%s on <%s>" % (k, tag)] += 1
        if tag not in VOID:
            self.stack.append((tag, self.getpos()[0]))

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.stack.pop()

    def handle_endtag(self, tag):
        if tag in VOID or self.bad:
            return
        if not self.stack or self.stack[-1][0] != tag:
            self.bad = "</%s> on line %d of the HTML does not match %s" % (
                tag, self.getpos()[0], "<%s> opened on line %d" % self.stack[-1] if self.stack else "any open tag")
            return
        self.stack.pop()


@functools.lru_cache(maxsize=1024)
def _faults(html):
    """(what is badly nested, what the sanitiser would drop) in one piece of HTML."""
    tags = _Tags(html)
    return tags.bad, () if tags.bad else tuple(sorted(tags.seen - _Tags(sanitize.clean(html)).seen))


class _Loader:
    def __init__(self, root):
        self.root, self.problems = root, []

    def bad(self, path, msg):
        self.problems.append("%s: %s" % (os.path.relpath(path, self.root).replace(os.sep, "/"), msg))

    def item(self, path, keys):
        """(header dict, text after it) of one file."""
        try:
            text = _read(path)
        except UnicodeDecodeError:
            self.bad(path, "not saved as UTF-8")
            return {}, ""
        m = re.match(r"---\n(.*?)\n?---\n", text, re.S)
        if not m:
            self.bad(path, "must start with a header between two --- lines")
            return {}, text
        head = {}
        for line in m.group(1).splitlines():
            k, sep, v = line.partition(":")
            k, v = k.strip(), v.strip()
            if not line.strip():
                continue
            if not sep or k not in keys:
                self.bad(path, "unknown header line %r (allowed: %s)" % (line, ", ".join(keys)))
            elif v:
                head[k] = v
        if not head.get("title"):
            self.bad(path, "title is missing")
        for k in ("week", "minutes", "level"):
            if k in head:
                if head[k].isascii() and head[k].isdigit():
                    head[k] = int(head[k])
                else:
                    self.bad(path, "%s must be a whole number" % k)
                    head[k] = 1
        body = text[m.end():]
        return head, body[:-1] if body.endswith("\n") else body

    def html(self, path, html):
        """Check one piece of HTML and put its pictures back in."""
        def one(m):
            name = m.group(1)
            p = os.path.join(self.root, "images", name)
            if not IMG_NAME.match(name) or not os.path.isfile(p):
                self.bad(path, "picture images/%s does not exist (png, jpg, gif or webp)" % name)
                return 'src=""'
            with open(p, "rb") as f:
                raw = f.read()
            kind = name.rsplit(".", 1)[1].replace("jpg", "jpeg")
            return 'src="data:image/%s;base64,%s"' % (kind, base64.b64encode(raw).decode("ascii"))
        full = IMG_REF.sub(one, html)
        broken, lost = _faults(full)
        if broken:
            self.bad(path, broken)
        if lost:
            self.bad(path, "the system does not allow, and would drop: %s" % ", ".join(lost))
        return full

    def load(self):
        order_file = os.path.join(self.root, "course.txt")
        if not os.path.isfile(order_file):
            raise CourseError("%s has no course.txt: not a course folder" % self.root)
        chapters, tasks, part = [], [], ""
        for line in _read(order_file).splitlines():
            line = line.strip()
            if line.startswith("##"):
                part = line.lstrip("#").strip()
            elif line:
                if not ID.match(line):
                    self.bad(order_file, "%r is not a chapter id" % line)
                elif line in [c["id"] for c in chapters]:
                    self.bad(order_file, "chapter %s is listed twice" % line)
                elif not part:
                    self.bad(order_file, "chapter %s has no '## topic' line above it" % line)
                else:
                    self.chapter(line, part, chapters, tasks)
        folder = os.path.join(self.root, "chapters")
        known = {c["id"] for c in chapters}
        for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
            if name not in known and os.path.isdir(os.path.join(folder, name)):
                self.bad(os.path.join(folder, name), "chapter folder is not listed in course.txt")
        self.references(known, chapters, tasks)
        try:
            weeks = json.loads(_read(os.path.join(self.root, "weeks.json")))
        except (OSError, ValueError) as e:
            self.bad(os.path.join(self.root, "weeks.json"), "can't be read: %s" % e)
            weeks = []
        stats = {"chapters": len(chapters), "tasks": len(tasks), "weeks": len(weeks),
                 "hints": sum(len(t["hints"]) for t in tasks),
                 "with_mentor_notes": sum(1 for t in tasks if t["mentor_html"]),
                 "gameday_scripted": sum(1 for t in tasks if t["scenario"]),
                 "exams": sum(1 for t in tasks if t["kind"] == "exam")}
        return {"chapters": chapters, "tasks": tasks, "weeks": weeks, "stats": stats}

    def chapter(self, cid, part, chapters, tasks):
        folder = os.path.join(self.root, "chapters", cid)
        path = os.path.join(folder, "chapter.html")
        if not os.path.isfile(path):
            self.bad(path, "file is missing (the chapter is listed in course.txt)")
            return
        head, html = self.item(path, CHAPTER_KEYS)
        chapters.append({"id": cid, "ord": len(chapters), "part": part, "title": head.get("title", ""),
                         "minutes": head.get("minutes"), "week": head.get("week"), "html": self.html(path, html)})
        slots = SLOT.findall(html)
        for tid in sorted({s for s in slots if slots.count(s) > 1}):
            self.bad(path, "task %s is placed twice" % tid)
        files = {n[:-5] for n in os.listdir(folder) if n.endswith(".html")} - {"chapter"}
        for n in sorted(os.listdir(folder)):
            if not n.endswith(".html"):
                self.bad(os.path.join(folder, n), "unexpected file (only .html files belong here)")
        for tid in sorted(files - set(slots)):
            self.bad(os.path.join(folder, tid + ".html"),
                     'task is not placed: add <div data-task="%s"></div> to chapter.html' % tid)
        for n, tid in enumerate(dict.fromkeys(slots)):
            if tid in files:
                self.task(os.path.join(folder, tid + ".html"), tid, cid, n + 1, tasks)
            else:
                self.bad(path, "task %s is placed here but %s.html does not exist" % (tid, tid))

    def task(self, path, tid, cid, n, tasks):
        head, text = self.item(path, TASK_KEYS)
        if not ID.match(tid):
            self.bad(path, "file name is not a valid task id (English letters, digits, dash)")
        if tid in [t["id"] for t in tasks]:
            self.bad(path, "another chapter already has a task with this id")
        if "level" not in head:
            self.bad(path, "level is missing (1 to 5)")
        kind, mode, sc = head.get("kind", "task"), head.get("mode"), head.get("scenario")
        if mode not in MODES:
            self.bad(path, "mode must be one of: %s" % ", ".join(MODES))
        from .gameday import scenarios
        if sc is not None and sc not in scenarios.BY_KEY:
            self.bad(path, "scenario %s is not one of the system's GameDay scenarios" % sc)
        marks = list(MARK.finditer(text))
        ends = [m.start() for m in marks[1:]] + [len(text) + 1]
        body = text[:marks[0].start() - 1] if marks else text
        if "<!--" in MARK.sub("", text):
            self.bad(path, "comments are only <!-- hint: label --> and <!-- mentor -->, each alone on its line")
        hints, mentor = [], ""
        for m, end in zip(marks, ends):
            html = self.html(path, text[m.end() + 1:max(end - 1, m.end() + 1)])
            if m.group(2):
                if mentor:
                    self.bad(path, "two <!-- mentor --> parts")
                mentor = html
            else:
                hints.append({"label": m.group(1) or "רמז", "html": html})
        if not sanitize.text(body):
            self.bad(path, "the task has no text")
        try:
            hours = float(head["hours"]) if "hours" in head else None
        except ValueError:
            hours = None
            self.bad(path, "hours must be a number")
        t = {"id": tid, "chapter_id": cid, "ord": n, "level": head.get("level", 1), "title": head.get("title", ""),
             "kind": kind, "body_html": self.html(path, body), "hints": hints, "mentor_html": mentor,
             "scenario": sc, "mode": mode, "hours": hours, "optional": head.get("optional") == "true" or None}
        t["kind"] = importer.exam_kind(t)
        tasks.append(t)

    def references(self, known, chapters, tasks):
        lessons = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "lessons")
        for x in chapters + tasks:
            cid = x.get("chapter_id", x["id"])
            path = os.path.join(self.root, "chapters", cid, "chapter.html" if "html" in x else x["id"] + ".html")
            html = x.get("html") or "".join([x.get("body_html", ""), x.get("mentor_html", "")]
                                            + [h["html"] for h in x.get("hints", [])])
            for target in sorted(set(re.findall(r'<a [^>]*href="#([^"]*)"', html))):
                if target not in known and 'id="%s"' % target not in html:
                    self.bad(path, 'link to "#%s": there is no such chapter' % target)
            for name in sorted(set(re.findall(r'<iframe[^>]*src="[^"]*lessons/([^"]*)"', html))):
                if not os.path.isfile(os.path.join(lessons, name)):
                    self.bad(path, "interactive lesson %s does not exist" % name)


def load(root):
    """(content, problems). The content is only safe to use when there are no problems."""
    loader = _Loader(root)
    content = loader.load()
    if not loader.problems:  # the system's own check, the one the import screen runs
        from .api import _validate_content
        from .web import HttpError
        try:
            content = _validate_content(content)
        except HttpError as e:
            loader.problems.append(str(e))
    return content, loader.problems


# ---------- command line ----------

def main(argv=None):
    for stream in (sys.stdout, sys.stderr):  # Hebrew in a Windows console or a pipe
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(prog="course.py", description="Edit the course as small files. Rules: AGENTS.md")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("unpack", help="content.json -> a folder of small files (replaces an existing course folder)")
    p.add_argument("json")
    p.add_argument("dir")
    p = sub.add_parser("check", help="report every problem in the folder; changes nothing")
    p.add_argument("dir")
    p = sub.add_parser("pack", help="check, then write a content.json to load in the system")
    p.add_argument("dir")
    p.add_argument("json")
    a = ap.parse_args(argv)
    try:
        if a.cmd == "unpack":
            print("%d chapters, %d tasks written" % unpack(json.loads(_read(a.json)), a.dir))
            return 0
        content, problems = load(a.dir)
        if problems:
            print("\n".join(problems))
            print("%d problem(s). Nothing was written." % len(problems))
            return 1
        if a.cmd == "pack":
            _write(os.path.abspath(a.json), json.dumps(content, ensure_ascii=False, indent=1) + "\n")
        print("OK: %d chapters, %d tasks%s" % (len(content["chapters"]), len(content["tasks"]),
                                               ", written to " + a.json if a.cmd == "pack" else ""))
        return 0
    except (CourseError, OSError, ValueError, KeyError) as e:
        print("error: %s" % e, file=sys.stderr)
        return 2
