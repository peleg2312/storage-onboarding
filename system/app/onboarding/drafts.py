"""Course changes that an AI prepared and the manager has not approved yet.

A draft is a set of edited course files (the format of course_files.py) laid over the live course. Nothing in it
reaches a trainee until the manager approves it in ניהול › תוכן. Each file remembers which live version it was
written against, so a change made meanwhile is reported and never overwritten unseen.
"""
import contextlib
import hashlib
import json
import os
import re
import tempfile
import threading
import time

from . import course_files, db

lock = threading.RLock()
MAX_TEXT = 400000


class DraftError(Exception):
    """Something the AI can fix; the text is for it, in English."""


def _sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def live_content():
    """The course in the database, in the shape of content.json."""
    tasks = db.q("SELECT * FROM tasks ORDER BY chapter_id, ord")
    for t in tasks:
        t["hints"] = json.loads(t["hints"] or "[]")
        if t["mode"] == "exam" and t["kind"] == "task":  # an optional exam part: without this, loading the file back
            t["optional"] = True                         # would make it a required one and lock the next topic
    return {"weeks": db.q("SELECT * FROM weeks ORDER BY ord"), "chapters": db.q("SELECT * FROM chapters ORDER BY ord"),
            "tasks": tasks}


def rows():
    return db.q("SELECT * FROM course_draft ORDER BY path")


class Course:
    """The course as files in a temporary folder, with the draft over it. `live` holds what the draft replaced."""

    def __init__(self, root):
        self.root, self.live, self.stale, self.rows = root, {}, [], rows()
        course_files.unpack(live_content(), root)
        for r in self.rows:
            self.live[r["path"]] = self.text(r["path"])
            if _sha(self.live[r["path"]]) != r["base"]:
                self.stale.append(r["path"])
            course_files._write(self._full(r["path"]), r["text"])

    def _full(self, path):
        return os.path.join(self.root, *path.split("/"))

    def text(self, path):
        p = self._full(path)
        return course_files._read(p) if os.path.isfile(p) else ""

    def order(self):
        """[(topic, [chapter id, ...]), ...] from course.txt."""
        out = []
        for line in self.text("course.txt").splitlines():
            if line.startswith("##"):
                out.append((line.lstrip("#").strip(), []))
            elif line.strip() and out:
                out[-1][1].append(line.strip())
        return out

    def files(self):
        """{item id: path} of every chapter and task."""
        out = {}
        base = os.path.join(self.root, "chapters")
        for cid in sorted(os.listdir(base)):
            for n in sorted(os.listdir(os.path.join(base, cid))):
                path = "chapters/%s/%s" % (cid, n)
                if n == "chapter.html":
                    out[cid] = path
                else:
                    out.setdefault(n[:-5], path)
        return out

    def load(self):
        content, problems = course_files.load(self.root)
        return content, ["%s: the live course changed after this was drafted. Read the item again and write it anew" % p
                         for p in self.stale] + problems

    def save(self, path, text):
        """Put one file in the draft (or take it out, when it is the same as the live one)."""
        text = text.replace("\r\n", "\n")
        if len(text) > MAX_TEXT:
            raise DraftError("the text is too long (up to %d characters)" % MAX_TEXT)
        live = self.live.setdefault(path, self.text(path))
        body = live.rstrip("\n")
        text = text.rstrip("\n") + (live[len(body):] or "\n")  # blank lines at the end are not a change
        first = not rows()
        with db.tx() as c:
            c.execute("DELETE FROM course_draft WHERE path=?", (path,))
            if text != live:
                c.execute("INSERT INTO course_draft(path,text,base,at) VALUES(?,?,?,?)", (path, text, _sha(live), time.time()))
                if first:
                    for (uid,) in c.execute("SELECT id FROM users WHERE role='admin' AND active=1").fetchall():
                        db.notify(c, uid, "draft", "Claude Code הכין שינויים בתוכן. הם מחכים לאישור שלך", "#/admin/content")
        if path in self.stale:
            self.stale.remove(path)
        course_files._write(self._full(path), text)


@contextlib.contextmanager
def course():
    with lock, tempfile.TemporaryDirectory(prefix="onb-course-") as root:
        yield Course(root)


def item_path(co, item):
    path = co.files().get(item)
    if not path:
        raise DraftError("there is no chapter or task with the id %r. Use course_outline or search_course" % item)
    return path


def edit(co, item, old, new):
    path = item_path(co, item)
    if path in co.stale:
        raise DraftError("the live version of %s changed after it was drafted. Read it and write it whole" % item)
    text = co.text(path)
    n = text.count(old) if old else 0
    if n != 1:
        raise DraftError("old_text was found %d times in %s; it must match exactly once" % (n, item))
    co.save(path, text.replace(old, new))


def _new_id(item):
    if not course_files.ID.match(item) or item == "chapter":
        raise DraftError("%r can't be an id: English letters, digits and dashes only" % item)


def write_task(co, item, chapter, text):
    _new_id(item)
    home = "chapters/%s/chapter.html" % chapter
    if co.files().get(chapter) != home:
        raise DraftError("there is no chapter with the id %r" % chapter)
    path = "chapters/%s/%s.html" % (chapter, item)
    if co.files().get(item, path) != path:
        raise DraftError("the id %s is already used at %s" % (item, co.files()[item]))
    co.save(path, text)
    page = co.text(home)
    if item in course_files.SLOT.findall(page):
        return
    slot = '<div data-task="%s"></div>' % item
    slots = list(re.finditer(r'<div data-task="[^"]*"></div>', page))
    at = slots[-1].end() if slots else page.rfind('<div class="box link">')
    if at < 0:
        page = page.rstrip("\n") + "\n" + slot
    else:
        page = page[:at] + ("\n" + slot if slots else slot + "\n") + page[at:]
    co.save(home, page)


def write_chapter(co, item, text, after=""):
    _new_id(item)
    files = co.files()
    path = "chapters/%s/chapter.html" % item
    if item in files and files[item] != path:
        raise DraftError("the id %s is already used at %s" % (item, files[item]))
    if item not in files:
        lines = co.text("course.txt").splitlines()
        if after not in lines or after.startswith("#") or not after:
            raise DraftError("a new chapter needs `after`: the id of the existing chapter it follows, in the same topic")
        lines.insert(lines.index(after) + 1, item)
        co.save("course.txt", "\n".join(lines))
    co.save(path, text)


def changed_items(co):
    return ["%s%s" % (r["path"], " (new)" if not co.live[r["path"]] else "") for r in co.rows]


def clear(c, only=None):
    """Drop the draft; with `only`, just the rows that were approved."""
    for r in only if only is not None else c.execute("SELECT path,text FROM course_draft").fetchall():
        c.execute("DELETE FROM course_draft WHERE path=? AND text=?", (r["path"], r["text"]))
    if not c.execute("SELECT 1 FROM course_draft LIMIT 1").fetchone():
        c.execute("UPDATE notifications SET read_at=? WHERE kind='draft' AND read_at IS NULL", (time.time(),))
