"""JSON API. Two roles: admin (the manager, who is also the one and only חופף: everything) and trainee (own work only)."""
import base64
import datetime
import difflib
import hashlib
import json
import os
import re
import secrets
import time

from . import ai_check, config, db, drafts, importer, mcp, sanitize, security
from .gameday import drivers as gd_drivers
from .gameday import runner as gd_runner
from .gameday import scenarios as gd_scenarios
from .gameday.scenarios import Refused
from .web import HttpError, Raw, route

MANAGER = ("admin",)
TASK_STATUSES = ("in_progress", "submitted", "needs_work", "approved")
MAX_FILES = 5


# ---------- helpers ----------

def need(cond, msg, status=400):
    if not cond:
        raise HttpError(status, msg)


def s(v, maxlen=200):
    return (v if isinstance(v, str) else "").strip()[:maxlen]


def text_field(v, what):
    """A free-text body field: missing is empty, anything but a string is a 400."""
    need(v is None or isinstance(v, str), "%s צריך להיות טקסט" % what)
    return (v or "").strip()


def int_id(v, what="מזהה"):
    """A row id from JSON or the URL: a positive whole number (not true/false, not 1.5)."""
    if isinstance(v, bool):
        v = None
    if isinstance(v, str) and v.strip().isdigit() and v.strip().isascii():
        v = int(v.strip())
    need(isinstance(v, int) and 0 < v < 2 ** 62, "%s לא תקין" % what)
    return v


def public_user(u, manager=False):
    """A user as the API shows it. The manager's note about a trainee goes to the manager only."""
    keys = ("id", "username", "display_name", "role", "start_date", "note", "active", "created_at", "last_seen")
    return {k: u[k] for k in keys if k in u and (manager or k != "note")}


def is_manager(user):
    return user["role"] == "admin"


def get_user(uid):
    u = db.q1("SELECT * FROM users WHERE id=?", (uid,))
    need(u, "אין משתמש כזה", 404)
    return u


def get_trainee(uid):
    u = get_user(uid)
    need(u["role"] == "trainee", "המשתמש אינו נחפף", 404)
    return u


def manager_ids():
    """Who hears about a trainee's work: the manager (every active admin account, normally one)."""
    return [r["id"] for r in db.q("SELECT id FROM users WHERE role='admin' AND active=1")]


def new_password(v):
    """A password the manager typed (for a new trainee or a reset)."""
    need(isinstance(v, str), "צריך להקליד סיסמה")
    prob = security.password_problem(v)
    need(not prob, prob or "")
    return v


def today():
    return datetime.date.today()


def parse_date(v):
    if not v:
        return None
    try:
        return datetime.date.fromisoformat(v).isoformat()
    except (TypeError, ValueError):
        raise HttpError(400, "תאריך לא תקין (YYYY-MM-DD)")


# ---------- auth ----------

@route("POST", "/api/login", auth=False)
def login(req):
    b = req.json()
    username, password = s(b.get("username"), 64), b.get("password") or ""
    if security.throttle.blocked("u:" + username.lower(), "ip:" + req.ip):
        raise HttpError(429, "יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.")
    u = db.q1("SELECT * FROM users WHERE username=? AND active=1", (username,))
    if not u:
        security.check_password(password, security.dummy_hash())  # same time as a real check
    if not u or not security.check_password(password, u["pw_hash"]):
        security.throttle.fail("u:" + username.lower(), "ip:" + req.ip)
        with db.tx() as c:
            db.audit(c, None, "login.fail", {"username": username}, req.ip)
        raise HttpError(401, "שם משתמש או סיסמה שגויים")
    security.throttle.ok("u:" + username.lower())
    with db.tx() as c:
        token = security.new_session(c, u["id"], config.SESSION_HOURS)
        c.execute("UPDATE users SET last_seen=? WHERE id=?", (time.time(), u["id"]))
        db.audit(c, u, "login", {}, req.ip)
    req.cookie(token, config.SESSION_HOURS * 3600)
    return {"user": public_user(u, is_manager(u))}


@route("POST", "/api/logout")
def logout(req):
    with db.tx() as c:
        security.drop_session(c, req.token())
    req.cookie("", 0)
    return {"ok": True}


@route("GET", "/api/me")
def me(req):
    u = req.user
    unread = db.q1("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL", (u["id"],))["n"]
    out = {"user": public_user(u, is_manager(u)), "unread": unread, "title": config.APP_TITLE,
           "content": db.get_setting("content_info", {})}
    if not is_manager(u):
        box = inbox(req)
        out["waiting"] = len(box["fixes"]) + len(box["exams"]) + len(reply_rows(u))
    if is_manager(u):
        out["pending"] = len(queue_rows())
        out["replies"] = len(reply_rows(u))
        out["gameday_apply"] = gd_runner.apply_enabled()
    out["last"] = last_place(u)
    return out


ANCHOR_RX = re.compile(r"^[A-Za-z0-9_.:-]{1,120}$")


def last_place(u):
    """Where the user stopped reading (any PC): the chapter, its title and the section, or None.
    A chapter that is gone, or locked for the trainee, is not offered."""
    try:
        lp = json.loads(u["last_place"] or "null") if "last_place" in u.keys() else None
    except ValueError:
        lp = None
    if not isinstance(lp, dict):
        return None
    c = db.q1("SELECT id,title FROM chapters WHERE id=?", (str(lp.get("chapter") or ""),))
    if not c or (u["role"] == "trainee" and c["id"] in chapter_locks(u["id"])):
        return None
    return {"chapter": c["id"], "title": c["title"], "anchor": lp.get("anchor") or "", "label": lp.get("label") or "",
            "block": lp.get("block"), "off": lp.get("off"), "at": lp.get("at")}


@route("POST", "/api/me/last")
def save_last_place(req):
    """Remember the reading place: {route: "/ch/<id>", anchor: "<element id>", label: "<section heading>"}."""
    b = req.json()
    m = re.match(r"^/ch/([^/?#]{1,120})$", s(b.get("route"), 200))
    need(m, "מיקום לא תקין")
    cid = m.group(1)
    need(db.q1("SELECT 1 FROM chapters WHERE id=?", (cid,)), "אין פרק כזה", 404)
    anchor = s(b.get("anchor"), 120)
    need(not anchor or ANCHOR_RX.match(anchor), "מיקום לא תקין")
    label = s(b.get("label"), 120)  # the section's heading, shown on the "continue" button
    # the exact place: the n-th block of the chapter's text at the reading line, and how far into it (px)
    block, off = b.get("block"), b.get("off", 0)
    need(block is None or (_is_int(block) and 0 <= block <= 100000), "מיקום לא תקין")
    need(_is_int(off) and 0 <= off <= 100000, "מיקום לא תקין")
    with db.tx() as c:
        c.execute("UPDATE users SET last_place=? WHERE id=?",
                  (json.dumps({"chapter": cid, "anchor": anchor, "label": label, "block": block,
                               "off": off if block is not None else None, "at": time.time()}), req.user["id"]))
    return {"ok": True}


@route("POST", "/api/me/password")
def change_password(req):
    b = req.json()
    cur, new = b.get("current") or "", b.get("new") or ""
    need(isinstance(cur, str) and isinstance(new, str), "סיסמה צריכה להיות טקסט")
    u = req.user
    key = "pw:%d" % u["id"]  # a stolen session must not become a way to guess the password
    if security.throttle.blocked(key):
        raise HttpError(429, "יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.")
    if not security.check_password(cur, u["pw_hash"]):
        security.throttle.fail(key)
        raise HttpError(400, "הסיסמה הנוכחית שגויה")
    security.throttle.ok(key)
    prob = security.password_problem(new)
    need(not prob, prob or "")
    need(new != cur, "הסיסמה החדשה צריכה להיות שונה מהנוכחית")
    with db.tx() as c:
        c.execute("UPDATE users SET pw_hash=?, must_change=0 WHERE id=?", (security.hash_password(new), u["id"]))
        c.execute("DELETE FROM sessions WHERE user_id=? AND token_hash<>?", (u["id"], security._th(req.token())))
        db.audit(c, u, "password.change", {}, req.ip)
    return {"ok": True}


# ---------- skips: the mentor lets one trainee skip a task (an exam part, a whole chapter's tasks) ----------

def skips_for(uid):
    """{task_id: row} of the tasks the mentor let this trainee skip ("פטור"), with the mentor's note and name."""
    return {r["task_id"]: r for r in db.q("""SELECT k.task_id, k.note, k.created_at, u.display_name AS by_name
                                             FROM skips k LEFT JOIN users u ON u.id=k.by_user WHERE k.user_id=?""", (uid,))}


def skip_out(r):
    return {"note": r["note"] or "", "at": r["created_at"], "by": r["by_name"]} if r else None


def shown_status(status, skipped):
    """A task's status as people see it: a skipped task reads "skipped" unless the trainee's own answer waits for the
    mentor or was approved (the trainee may still answer a skipped task; then the answer is what counts)."""
    if skipped and status not in ("submitted", "approved"):
        return "skipped"
    return status


# ---------- exams: a chapter after an exam stays locked until the manager approves the exam ----------

def exams_for(uid):
    """Every exam task in course order, with this trainee's status on it."""
    rows = db.q("""SELECT t.id, t.title, t.chapter_id, c.ord AS chapter_ord, c.week AS chapter_week, c.title AS chapter_title
                   FROM tasks t JOIN chapters c ON c.id=t.chapter_id WHERE t.kind='exam'
                   ORDER BY COALESCE(c.week, 9999), c.ord, t.ord""")
    if rows:
        st = {r["task_id"]: r["status"] for r in db.q(
            "SELECT task_id,status FROM task_status WHERE user_id=? AND task_id IN (%s)" % ",".join("?" * len(rows)),
            [uid] + [r["id"] for r in rows])}
        sk = skips_for(uid)
        for r in rows:
            r["status"] = st.get(r["id"])
            if r["id"] in sk and r["status"] != "approved":
                r["status"] = "skipped"  # the mentor let the trainee skip this part: it opens the lock as a pass does
            r["passed"] = r["status"] in ("approved", "skipped")
    return rows


def chapter_locks(uid, exams=None):
    """{chapter_id: exam} for the chapters this trainee may not open yet.
    Rule: a chapter of the weekly plan that comes after an exam's chapter (course order) is locked while that
    exam is not approved for the trainee. An exam chapter may hold several parts (practical, oral, ...); the
    lock names the earliest exam chapter that still holds the trainee back, and its first part that still
    needs sending (or, once all are sent, its first part waiting for the manager). Library chapters (no week)
    are reference material and never lock."""
    exams = exams_for(uid) if exams is None else exams
    pending = [e for e in exams if not e["passed"]]
    if not pending:
        return {}
    out = {}
    # plan order is week first, then the chapter's place on the page (a chapter may sit late on the page but in an early week)
    key = lambda week, ord_: (week if week is not None else 9999, ord_)
    for ch in db.q("SELECT id, ord, week FROM chapters WHERE week IS NOT NULL ORDER BY week, ord"):
        before = [e for e in pending if key(e["chapter_week"], e["chapter_ord"]) < key(ch["week"], ch["ord"])]
        if not before:
            continue
        parts = [e for e in before if e["chapter_id"] == before[0]["chapter_id"]]
        gate = next((e for e in parts if e["status"] not in ("submitted", "approved")), parts[0])
        out[ch["id"]] = {"exam_id": gate["id"], "exam_title": gate["title"], "exam_chapter": gate["chapter_id"],
                         "exam_chapter_title": gate["chapter_title"], "exam_parts": len(parts),
                         "exam_status": gate["status"]}
    return out


def lock_message(lock):
    msg = "הפרק עדיין נעול. הוא נפתח אחרי שעוברים עם החופף את \"%s\"." % (lock.get("exam_chapter_title") or lock["exam_title"])
    if lock["exam_status"] == "submitted":
        return msg + " הבקשה למבחן כבר אצל החופף."
    if lock["exam_status"] == "needs_work":
        return msg + " החופף ביקש לחזור על החומר, ואחר כך מבקשים מבחן שוב."
    return msg + " חוזרים על החומר ומבקשים מהחופף לבחון אותך."


def drill_opens(uid, chapter_id, task_id=None):
    """A GameDay drill the manager started for this trainee opens its task (and the chapter it sits in),
    whatever the exams say: the manager chose to run it."""
    if task_id:
        return bool(db.q1("SELECT 1 FROM drills WHERE trainee_id=? AND task_id=? AND started_at IS NOT NULL AND state<>'closed'",
                          (uid, task_id)))
    return bool(db.q1("""SELECT 1 FROM drills d JOIN tasks t ON t.id=d.task_id WHERE d.trainee_id=? AND t.chapter_id=?
                         AND d.started_at IS NOT NULL AND d.state<>'closed'""", (uid, chapter_id)))


def need_open(user, chapter_id, task_id=None):
    """403 when a trainee reaches into a chapter that an exam still locks."""
    if is_manager(user):
        return
    lock = chapter_locks(user["id"]).get(chapter_id)
    if lock and not drill_opens(user["id"], chapter_id, task_id):
        raise HttpError(403, lock_message(lock), {"locked": True, "exam": {"id": lock["exam_id"], "title": lock["exam_title"],
                                                                            "chapter_id": lock["exam_chapter"]}})


def exam_summary(exams):
    return [{"id": e["id"], "title": e["title"], "chapter_id": e["chapter_id"], "chapter_title": e["chapter_title"],
             "status": e["status"], "passed": e["passed"]} for e in exams]


# ---------- the exam of a topic: the trainee asks to be tested, the mentor passes them or sends them back ----------

EXAM_BODY = "<p>במבחן אין שאלות לפתור כאן. חוזרים על החומר של הנושא, וכשמרגישים מוכנים מבקשים מהחופף לבחון אותך.</p>"
EXAM_STATUSES = ("pending", "passed", "again")


def is_exam_task(t):
    """A part of an exam (required, or optional and up to the examiner): its questions stay with the mentor."""
    return t["kind"] == "exam" or (t["mode"] if "mode" in t.keys() else None) == "exam"


def exam_chapter(cid):
    """The exam chapter and its parts (required first-class `exam` tasks and optional mode-"exam" ones), or None."""
    c = db.q1("SELECT id,title,part,week,ord FROM chapters WHERE id=?", (cid,))
    if not c:
        return None
    parts = [t for t in db.q("SELECT * FROM tasks WHERE chapter_id=? ORDER BY ord", (cid,)) if is_exam_task(t)]
    if not any(t["kind"] == "exam" for t in parts):
        return None
    c["parts"] = parts
    return c


def exam_request_row(r):
    r = dict(r)
    r["items"] = json.loads(r.get("items") or "[]")
    if r.get("decided_by"):
        d = db.q1("SELECT display_name FROM users WHERE id=?", (r["decided_by"],))
        r["decided_by_name"] = d and d["display_name"]
    return r


def exam_state(uid, ex):
    """Where one trainee stands on one exam: passed, waiting for the mentor, back to the material, or ready to ask."""
    ids = [t["id"] for t in ex["parts"]]
    st = {r["task_id"]: r["status"] for r in db.q(
        "SELECT task_id,status FROM task_status WHERE user_id=? AND task_id IN (%s)" % ",".join("?" * len(ids)), [uid] + ids)}
    sk = skips_for(uid)
    for tid in ids:
        if tid in sk and st.get(tid) != "approved":
            st[tid] = "skipped"
    req = [t for t in ex["parts"] if t["kind"] == "exam"]
    reqs = [exam_request_row(r) for r in db.q("SELECT * FROM exam_requests WHERE user_id=? AND chapter_id=? ORDER BY id DESC",
                                              (uid, ex["id"]))]
    last = reqs[0] if reqs else None
    if all(st.get(t["id"]) == "approved" for t in req):
        status = "passed"
    elif all(st.get(t["id"]) in ("approved", "skipped") for t in req):
        status = "skipped"  # the mentor let the trainee skip the exam: the next topic opens, shown as "פטור"
    elif last and last["status"] == "pending" or any(st.get(t["id"]) == "submitted" for t in req):
        status = "waiting"
    elif last and last["status"] == "again" or any(st.get(t["id"]) == "needs_work" for t in req):
        status = "again"
    else:
        status = "ready"
    reads = {r["chapter_id"] for r in db.q("SELECT chapter_id FROM chapter_reads WHERE user_id=?", (uid,))}
    # the material to go over: the topic's other chapters of the plan, in plan order
    review = [{"id": c["id"], "title": c["title"], "read": c["id"] in reads}
              for c in db.q("""SELECT id,title FROM chapters WHERE part=? AND id<>? AND week IS NOT NULL
                               ORDER BY week, ord""", (ex["part"], ex["id"]))]
    return {"chapter_id": ex["id"], "title": ex["title"], "topic": ex["part"], "status": status,
            "parts": [{"id": t["id"], "title": t["title"], "required": t["kind"] == "exam", "status": st.get(t["id"])}
                      for t in ex["parts"]],
            "requests": reqs, "pending": bool(last and last["status"] == "pending" and status != "skipped"),
            "skip": skip_out(next((sk[t["id"]] for t in req if t["id"] in sk), None)) if status == "skipped" else None,
            "items": last["items"] if last and last["status"] == "again" and status == "again" else [],
            "review": review}


def exam_items(raw):
    """The mentor's list of what to go over: one item per line (or a list). A chapter named in a line becomes its link."""
    if isinstance(raw, str):
        raw = raw.splitlines()
    need(isinstance(raw, list), "רשימת הנושאים לחזרה לא תקינה")
    lines = []
    for x in raw:
        need(isinstance(x, str), "כל נושא לחזרה הוא שורת טקסט")
        x = x.strip().lstrip("-•*").strip()
        if x:
            need(len(x) <= 500, "שורה ארוכה מדי ברשימה (עד 500 תווים)")
            lines.append(x)
    need(len(lines) <= 40, "עד 40 נושאים לחזרה")
    chs = sorted(db.q("SELECT id,title FROM chapters"), key=lambda c: -len(c["title"]))
    out = []
    for x in lines:
        low = x.lower()
        hit = next((c for c in chs if len(c["title"]) >= 3 and c["title"].lower() in low), None)
        if not hit:
            hit = next((c for c in chs if re.search(r"(?<![\w-])%s(?![\w-])" % re.escape(c["id"].lower()), low)), None)
        out.append({"text": x, "chapter_id": hit["id"] if hit else None, "chapter_title": hit["title"] if hit else None})
    return out


def exam_need(cid):
    ex = exam_chapter(cid)
    need(ex, "אין מבחן בפרק הזה", 404)
    return ex


@route("POST", "/api/my/exam/:cid/request", roles=("trainee",))
def exam_request(req, cid):
    """One request covers the whole exam: every required part waits for the mentor."""
    ex = exam_need(cid)
    need_open(req.user, cid)
    note = text_field(req.json().get("note"), "ההודעה")
    need(len(note) <= 4000, "ההודעה ארוכה מדי")
    u = req.user
    state = exam_state(u["id"], ex)
    need(state["status"] != "passed", "כבר עברת את המבחן הזה")
    need(state["status"] != "waiting", "הבקשה כבר אצל החופף")
    need(state["status"] != "skipped", "החופף פטר אותך מהמבחן הזה. אין צורך לבקש אותו.")
    with db.tx() as c:
        rid = c.execute("INSERT INTO exam_requests(user_id,chapter_id,note,status,created_at) VALUES(?,?,?,?,?)",
                        (u["id"], cid, note, "pending", time.time())).lastrowid
        for t in ex["parts"]:
            if t["kind"] == "exam":
                set_status(c, u["id"], t["id"], "submitted")
        for mid in manager_ids():
            db.notify(c, mid, "exam", "בקשה למבחן מ%s: %s" % (u["display_name"], ex["title"]), "#/exam/%d/%s" % (u["id"], cid))
        db.audit(c, u, "exam.request", {"id": rid, "chapter": cid}, req.ip)
    return {"id": rid, "exam": exam_state(u["id"], ex)}


@route("GET", "/api/manager/exam/:uid/:cid", roles=MANAGER)
def manager_exam(req, uid, cid):
    """The exam screen: the trainee's request and history, and every part's questions and answers as the mentor's guide."""
    t = get_trainee(int_id(uid))
    ex = exam_need(cid)
    out = exam_state(t["id"], ex)
    out["trainee"] = public_user(t, True)
    out["guide"] = [{"id": p["id"], "title": p["title"], "required": p["kind"] == "exam", "body_html": p["body_html"],
                     "mentor_html": p["mentor_html"] or "", "hints": json.loads(p["hints"] or "[]")} for p in ex["parts"]]
    out["chapter_html"] = db.q1("SELECT html FROM chapters WHERE id=?", (cid,))["html"]
    return out


@route("POST", "/api/manager/exam/:uid/:cid", roles=MANAGER)
def manager_exam_decide(req, uid, cid):
    """Passed: every required part is approved and the next topic opens. Again: back to the material, with a list."""
    t = get_trainee(int_id(uid))
    ex = exam_need(cid)
    b = req.json()
    decision = b.get("decision")
    need(decision in ("passed", "again"), "החלטה לא תקינה")
    items = exam_items(b.get("items") or []) if decision == "again" else []
    need(decision == "passed" or items, "כשמחזירים לחומר כותבים מה לחזור עליו, שורה לכל נושא")
    comment = text_field(b.get("comment"), "ההערה")
    need(len(comment) <= 4000, "ההערה ארוכה מדי")
    u, now = req.user, time.time()
    with db.tx() as c:
        pend = c.execute("SELECT id FROM exam_requests WHERE user_id=? AND chapter_id=? AND status='pending' ORDER BY id DESC LIMIT 1",
                         (t["id"], cid)).fetchone()
        if pend:
            rid = pend[0]
        else:  # tested without a request in the system: the decision is still kept as an attempt
            rid = c.execute("INSERT INTO exam_requests(user_id,chapter_id,note,status,created_at) VALUES(?,?,?,?,?)",
                            (t["id"], cid, "", "pending", now)).lastrowid
        c.execute("UPDATE exam_requests SET status=?, items=?, comment=?, decided_at=?, decided_by=? WHERE id=?",
                  (decision, json.dumps(items, ensure_ascii=False), comment, now, u["id"], rid))
        for p in ex["parts"]:
            if p["kind"] == "exam":
                set_status(c, t["id"], p["id"], "approved" if decision == "passed" else "needs_work")
        if decision == "passed":
            text = "עברת את %s. הנושא הבא נפתח." % ex["title"]
        else:
            text = "%s: החופף ביקש לחזור על החומר (%s), ואחר כך לבקש מבחן שוב." % (
                ex["title"], "נושא אחד" if len(items) == 1 else "%d נושאים" % len(items))
        db.notify(c, t["id"], "exam", text, "#/ch/%s" % cid)
        db.audit(c, u, "exam.decide", {"id": rid, "trainee": t["id"], "chapter": cid, "decision": decision, "items": len(items)}, req.ip)
    return {"ok": True, "id": rid, "exam": exam_state(t["id"], ex)}


def exam_queue():
    """Exam requests waiting for the mentor, as items of the review queue (one per trainee and topic). An exam the
    mentor let the trainee skip does not wait (the request comes back if the skip is undone)."""
    return [{"id": r["id"], "exam_request": r["id"], "user_id": r["user_id"], "chapter_id": r["chapter_id"], "task_id": None,
             "created_at": r["created_at"], "trainee": r["trainee"], "title": r["title"], "level": None, "kind": "exam",
             "files": 0, "note": r["note"], "href": "#/exam/%d/%s" % (r["user_id"], r["chapter_id"])}
            for r in db.q("""SELECT e.*, u.display_name trainee, c.title FROM exam_requests e JOIN users u ON u.id=e.user_id
                             JOIN chapters c ON c.id=e.chapter_id WHERE e.status='pending' AND u.active=1 ORDER BY e.created_at""")
            if not exam_skipped(r["user_id"], r["chapter_id"])]


def exam_skipped(uid, cid):
    """Every required part of this exam is skipped for this trainee."""
    req = [r["id"] for r in db.q("SELECT id FROM tasks WHERE chapter_id=? AND kind='exam'", (cid,))]
    if not req:
        return False
    sk = db.q("SELECT task_id FROM skips WHERE user_id=? AND task_id IN (%s)" % ",".join("?" * len(req)), [uid] + req)
    return len(sk) == len(req)


def exam_topics(uid):
    """Every exam of the course for one trainee, one row per topic, in plan order."""
    out = []
    for r in db.q("""SELECT DISTINCT c.id, c.week, c.ord FROM tasks t JOIN chapters c ON c.id=t.chapter_id WHERE t.kind='exam'
                     ORDER BY COALESCE(c.week, 9999), c.ord"""):
        st = exam_state(uid, exam_chapter(r["id"]))
        row = {k: st[k] for k in ("chapter_id", "title", "topic", "status", "pending", "items")}
        row.update(attempts=len(st["requests"]), last=st["requests"][0] if st["requests"] else None)
        out.append(row)
    return out


# ---------- content ----------

def outline_data():
    weeks = db.q("SELECT * FROM weeks ORDER BY ord")
    chapters = db.q("""SELECT c.id, c.ord, c.part, c.title, c.week, c.minutes,
                       (SELECT COUNT(*) FROM tasks t WHERE t.chapter_id=c.id) AS tasks
                       FROM chapters c ORDER BY c.ord""")
    return weeks, chapters


@route("GET", "/api/outline")
def outline(req):
    weeks, chapters = outline_data()
    out = {"weeks": weeks, "chapters": chapters}
    uid = req.user["id"]
    if req.user["role"] == "trainee" or req.query.get("user"):
        if req.query.get("user"):
            need(is_manager(req.user), "אין הרשאה", 403)
            uid = int(req.query["user"])
        out["reads"] = [r["chapter_id"] for r in db.q("SELECT chapter_id FROM chapter_reads WHERE user_id=?", (uid,))]
        out["status"] = {r["task_id"]: r["status"] for r in db.q("SELECT task_id,status FROM task_status WHERE user_id=?", (uid,))}
        sk = skips_for(uid)
        for tid in sk:
            out["status"][tid] = shown_status(out["status"].get(tid), True)
        # skipped tasks per chapter (the mentor's "פטור"), for the chapter list
        out["skipped"] = {}
        for r in db.q("SELECT t.chapter_id, t.id, s.status FROM skips k JOIN tasks t ON t.id=k.task_id LEFT JOIN task_status s ON s.user_id=k.user_id AND s.task_id=k.task_id WHERE k.user_id=?", (uid,)):
            if r["status"] != "approved":
                out["skipped"][r["chapter_id"]] = out["skipped"].get(r["chapter_id"], 0) + 1
        # approved tasks per chapter, for the "done of total" count beside each chapter in the reader's list
        out["done"] = {r["chapter_id"]: r["n"] for r in db.q("""SELECT t.chapter_id, COUNT(*) AS n FROM task_status s JOIN tasks t ON t.id=s.task_id
                                                                WHERE s.user_id=? AND s.status='approved' GROUP BY t.chapter_id""", (uid,))}
        exams = exams_for(uid)
        out["locked"] = chapter_locks(uid, exams)
        # the topic shown as "now" is the one of the next step, as on the home page
        nxt = next_step(uid, out["locked"])
        ncid = nxt and (nxt["task"]["chapter_id"] if "task" in nxt else nxt["id"])
        r = ncid and db.q1("SELECT part FROM chapters WHERE id=?", (ncid,))
        out["current_part"] = r["part"] if r else progress(uid)["current_part"]
        out["exams"] = exam_summary(exams)
    return out


def task_view(t, user, for_uid=None):
    staff = is_manager(user)
    v = {"id": t["id"], "chapter_id": t["chapter_id"], "level": t["level"], "title": t["title"], "kind": t["kind"],
         "body_html": t["body_html"], "hints": json.loads(t["hints"] or "[]"),
         "mode": t["mode"] if "mode" in t.keys() else None}
    if staff:
        v["mentor_html"] = t["mentor_html"]
        v["scenario"] = t["scenario"]  # the scenario key names the fault: a spoiler for a trainee
    uid = for_uid or (user["id"] if not staff else None)
    if uid:
        st = db.q1("SELECT status FROM task_status WHERE user_id=? AND task_id=?", (uid, t["id"]))
        sk = db.q1("""SELECT k.note, k.created_at, u.display_name AS by_name FROM skips k LEFT JOIN users u ON u.id=k.by_user
                      WHERE k.user_id=? AND k.task_id=?""", (uid, t["id"]))
        v["status"] = shown_status(st["status"] if st else None, bool(sk))
        v["skip"] = skip_out(sk)
        v["hints_opened"] = [r["hint_no"] for r in db.q("SELECT hint_no FROM hint_opens WHERE user_id=? AND task_id=?", (uid, t["id"]))]
        v["submissions"] = db.q("""SELECT id,status,created_at,reviewed_at FROM submissions
                                   WHERE user_id=? AND task_id=? ORDER BY id DESC""", (uid, t["id"]))
    if not staff and is_exam_task(t):
        # an exam's questions are the mentor's guide: the trainee reviews the material and asks to be tested
        v["body_html"], v["hints"], v["hints_opened"] = EXAM_BODY, [], []
    if not staff:
        # a trainee gets a hint's text only once they open it, so "hints opened" stays honest
        opened = set(v.get("hints_opened") or [])
        v["hints"] = [{"label": h.get("label"), "html": h.get("html") if i in opened else None}
                      for i, h in enumerate(v["hints"])]
    return v


@route("GET", "/api/chapter/:cid")
def chapter(req, cid):
    c = db.q1("SELECT * FROM chapters WHERE id=?", (cid,))
    need(c, "אין פרק כזה", 404)
    for_uid = None
    if req.query.get("user") and is_manager(req.user):
        for_uid = get_trainee(int(req.query["user"]))["id"]
    uid = for_uid or (req.user["id"] if req.user["role"] == "trainee" else None)
    locks = chapter_locks(uid) if uid else {}
    if not is_manager(req.user) and cid in locks:
        need_open(req.user, cid)
    tasks = [task_view(t, req.user, for_uid) for t in db.q("SELECT * FROM tasks WHERE chapter_id=? ORDER BY ord", (cid,))]
    # previous and next follow the plan order (week, then ord), the way the trainee moves through the course
    plan = db.q("SELECT id,title FROM chapters ORDER BY COALESCE(week, 9999), ord")
    at = next(i for i, x in enumerate(plan) if x["id"] == cid)
    prev = dict(plan[at - 1]) if at > 0 else None
    nxt = dict(plan[at + 1]) if at + 1 < len(plan) else None
    for x in (prev, nxt):
        if x:
            x["locked"] = x["id"] in locks
    read = bool(uid and db.q1("SELECT 1 FROM chapter_reads WHERE user_id=? AND chapter_id=?", (uid, cid)))
    out = {"chapter": c, "tasks": tasks, "prev": prev, "next": nxt, "read": read}
    if req.user["role"] == "trainee":
        out["self_marks"] = chapter_marks(uid, c)
    ex = exam_chapter(cid)
    if ex and uid:
        out["exam"] = exam_state(uid, ex)
    if for_uid and cid in locks:
        out["locked_for_trainee"] = locks[cid]  # the manager sees the chapter, and that the trainee can't yet
    return out


@route("GET", "/api/task/:tid")
def task(req, tid):
    t = db.q1("SELECT * FROM tasks WHERE id=?", (tid,))
    need(t, "אין משימה כזו", 404)
    need_open(req.user, t["chapter_id"], t["id"])
    for_uid = None
    if req.query.get("user") and is_manager(req.user):
        for_uid = get_trainee(int(req.query["user"]))["id"]
    v = task_view(t, req.user, for_uid)
    v["chapter_title"] = db.q1("SELECT title FROM chapters WHERE id=?", (t["chapter_id"],))["title"]
    return v


@route("GET", "/api/search")
def search(req):
    term = s(req.query.get("q"), 80)
    need(len(term) >= 2, "צריך לפחות 2 תווים")
    like = "%" + term.replace("%", "").replace("_", "") + "%"
    # a trainee's search never reaches into chapters an exam still locks: not their text, not their tasks
    hidden = sorted(chapter_locks(req.user["id"])) if req.user["role"] == "trainee" else []
    skip = (" AND id NOT IN (%s)" % ",".join("?" * len(hidden))) if hidden else ""
    chs = db.q("SELECT id,title,part,html FROM chapters WHERE (title LIKE ? OR html LIKE ?)" + skip + " ORDER BY ord LIMIT 40",
               [like, like] + hidden)
    out = []
    from .sanitize import text as html_text
    for c in chs:
        plain = html_text(c["html"])
        i = plain.lower().find(term.lower())
        snippet = plain[max(0, i - 60): i + 100] if i >= 0 else ""
        out.append({"id": c["id"], "title": c["title"], "part": c["part"], "snippet": snippet})
    tskip = (" AND chapter_id NOT IN (%s)" % ",".join("?" * len(hidden))) if hidden else ""
    # nor into an exam's questions: they are the mentor's
    body = "body_html LIKE ?" if req.user["role"] != "trainee" else "(body_html LIKE ? AND kind<>'exam' AND COALESCE(mode,'')<>'exam')"
    tasks = db.q("SELECT id,chapter_id,title FROM tasks WHERE (title LIKE ? OR " + body + ")" + tskip + " LIMIT 20",
                 [like, like] + hidden)
    return {"chapters": out, "tasks": tasks}


# ---------- trainee actions ----------

def set_status(c, uid, tid, status, only_if_absent=False):
    cur = db.q1("SELECT status FROM task_status WHERE user_id=? AND task_id=?", (uid, tid))
    if cur and only_if_absent:
        return
    c.execute("""INSERT INTO task_status(user_id,task_id,status,updated_at) VALUES(?,?,?,?)
                 ON CONFLICT(user_id,task_id) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at""",
              (uid, tid, status, time.time()))


@route("POST", "/api/my/read/:cid", roles=("trainee",))
def mark_read(req, cid):
    ch = db.q1("SELECT part,week FROM chapters WHERE id=?", (cid,))
    need(ch, "אין פרק כזה", 404)
    need_open(req.user, cid)
    done = req.json().get("read", True)
    uid = req.user["id"]
    was = bool(db.q1("SELECT 1 FROM chapter_reads WHERE user_id=? AND chapter_id=?", (uid, cid)))
    with db.tx() as c:
        if done:
            c.execute("INSERT OR IGNORE INTO chapter_reads(user_id,chapter_id,read_at) VALUES(?,?,?)", (uid, cid, time.time()))
        else:
            c.execute("DELETE FROM chapter_reads WHERE user_id=? AND chapter_id=?", (uid, cid))
    out = {"ok": True, "read": bool(done)}
    # this mark finished the topic (every chapter read, every task sent): the reader shows the calm "topic done" card
    if done and not was and ch["week"] is not None:
        parts = progress(uid)["parts"]
        p = next((x for x in parts if x["part"] == (ch["part"] or "")), None)
        if p and p["complete"]:
            out["topic_done"] = topic_done_card(uid, parts, parts.index(p))
    return out


CAN_BOX_RX = re.compile(r'<div class="box note can">(.*?)</div>', re.S)
CAN_LI_RX = re.compile(r"<li>(.*?)</li>", re.S)


def can_lines(html):
    """The chapter's "מה תדע לעשות אחרי הפרק" lines, as plain text."""
    from .sanitize import text as html_text
    m = CAN_BOX_RX.search(html or "")
    return [t for t in (html_text(li).strip() for li in CAN_LI_RX.findall(m.group(1))) if t] if m else []


def topic_done_card(uid, parts, i):
    """A finished topic, for the trainee: what they can do now (the chapters' can-do lines, by chapter) and the next
    topic with its first chapter (and whether it is still locked behind the exam). No times, no score."""
    p = parts[i]
    chs = db.q("SELECT id,title,html FROM chapters WHERE week IS NOT NULL AND COALESCE(part,'')=? ORDER BY ord", (p["part"],))
    can = [{"chapter": c["id"], "title": c["title"], "lines": can_lines(c["html"])} for c in chs]
    nxt = None
    if i + 1 < len(parts):
        n = parts[i + 1]
        first = db.q1("SELECT id,title FROM chapters WHERE id=?", (n["first"],))
        nxt = {"part": n["part"], "chapter_id": first["id"], "title": first["title"],
               "locked": first["id"] in chapter_locks(uid)}
    return {"part": p["part"], "chapters": p["chapters"], "tasks": p["tasks"],
            "can": [c for c in can if c["lines"]], "next": nxt}


# ---------- self-check marks and the review page ("חזרה") ----------
# The "בדוק את עצמך" questions of the chapters. The trainee marks each one "כן" or "לא"; the review page brings
# back what was not known, mixed with questions from every chapter already read. Only the trainee sees any of it.

SELF_RX = re.compile(r'<details class="sc"[^>]*>\s*<summary>(.*?)</summary>(.*?)</details>', re.S)
SELF_NO_RX = re.compile(r"^\s*\d+\.\s*")
REVIEW_ROUND = 8
REVIEW_REST = 600         # a question just marked "לא" waits a little before it comes back
REVIEW_KNOWN = 2 * 86400  # one marked "כן" comes back on another day


def self_questions(html):
    """The chapter's self-check questions, in page order: the question and the answer (HTML) and the question's key."""
    from .sanitize import text as html_text
    out = []
    for q, a in SELF_RX.findall(html or ""):
        q = SELF_NO_RX.sub("", q)
        out.append({"q": q.strip(), "a": a.strip(), "key": hashlib.sha256(html_text(q).encode("utf-8")).hexdigest()[:16]})
    return out


def chapter_marks(uid, ch):
    """{question number (0, 1, ...): "k" or "n"} for one chapter."""
    have = {r["qkey"]: r["v"] for r in db.q("SELECT qkey,v FROM self_marks WHERE user_id=? AND chapter_id=?", (uid, ch["id"]))}
    return {str(i): have[x["key"]] for i, x in enumerate(self_questions(ch["html"])) if x["key"] in have} if have else {}


@route("POST", "/api/my/selfcheck", roles=("trainee",))
def save_self_marks(req):
    """{marks: [{chapter, i, v}]}: v is "k" (knew), "n" (did not) or "" (no mark). A question that is gone, or in a chapter
    the trainee can't open, is skipped: the list may come from marks an older version kept in the browser."""
    marks = req.json().get("marks")
    need(isinstance(marks, list) and 0 < len(marks) <= 500 and all(isinstance(m, dict) for m in marks), "סימון לא תקין")
    for m in marks:
        need(isinstance(m.get("chapter"), str) and _is_int(m.get("i")) and m.get("v") in ("k", "n", ""), "סימון לא תקין")
    uid = req.user["id"]
    locks, qs, saved = chapter_locks(uid), {}, 0
    for cid in {m["chapter"] for m in marks}:
        c = db.q1("SELECT html FROM chapters WHERE id=?", (cid,)) if cid not in locks else None
        qs[cid] = self_questions(c["html"]) if c else []
    with db.tx() as c:
        for m in marks:
            cid, i = m["chapter"], m["i"]
            if not 0 <= i < len(qs[cid]):
                continue
            key = qs[cid][i]["key"]
            if m["v"]:
                c.execute("""INSERT INTO self_marks(user_id,chapter_id,qkey,v,at) VALUES(?,?,?,?,?)
                             ON CONFLICT(user_id,chapter_id,qkey) DO UPDATE SET v=excluded.v, at=excluded.at""",
                          (uid, cid, key, m["v"], time.time()))
            else:
                c.execute("DELETE FROM self_marks WHERE user_id=? AND chapter_id=? AND qkey=?", (uid, cid, key))
            saved += 1
    return {"ok": True, "saved": saved}


def review_pool(uid):
    """Every question the trainee can review: of an open chapter that was read, or that already has a mark."""
    locks = chapter_locks(uid)
    reads = {r["chapter_id"] for r in db.q("SELECT chapter_id FROM chapter_reads WHERE user_id=?", (uid,))}
    marks = {(r["chapter_id"], r["qkey"]): r for r in db.q("SELECT * FROM self_marks WHERE user_id=?", (uid,))}
    ids = sorted((reads | {k[0] for k in marks}) - set(locks) - skipped_chapters(uid))
    out = []
    if not ids:
        return out
    for c in db.q("SELECT id,title,part,html FROM chapters WHERE id IN (%s) ORDER BY ord" % ",".join("?" * len(ids)), ids):
        for i, x in enumerate(self_questions(c["html"])):
            m = marks.get((c["id"], x["key"]))
            if m or c["id"] in reads:
                out.append({"chapter": c["id"], "title": c["title"], "part": c["part"] or "", "i": i, "q": x["q"], "a": x["a"],
                            "v": m["v"] if m else "", "at": m["at"] if m else 0})
    return out


def skipped_chapters(uid):
    """Chapters with tasks where the mentor let this trainee skip every one of them ("פטור מכל המשימות בפרק")."""
    return {r["chapter_id"] for r in db.q("""SELECT t.chapter_id, COUNT(*) n, SUM(k.task_id IS NOT NULL) s FROM tasks t
                                             LEFT JOIN skips k ON k.task_id=t.id AND k.user_id=? GROUP BY t.chapter_id""", (uid,))
            if r["n"] and r["s"] == r["n"]}


def review_round(pool, now, whole_topic=False):
    """The next questions to ask: first what was marked "לא" (oldest first), then questions not asked yet, then ones
    known a while ago. The topics alternate inside each group, so one round never sits on one topic. For one topic (before
    its exam) what was marked just now is allowed too, at the end."""
    groups = [[], [], [], []]
    for x in pool:
        age = now - x["at"]
        g = 1 if not x["v"] else (0 if age >= REVIEW_REST else 3) if x["v"] == "n" else (2 if age >= REVIEW_KNOWN else 3)
        groups[g].append(x)
    out = []
    for n, g in enumerate(groups):
        if n == 3 and not whole_topic:
            break
        by = {}
        for x in sorted(g, key=lambda x: x["at"]):  # stable: course order where the time is the same
            by.setdefault(x["part"], []).append(x)
        rows = list(by.values())
        k = 0
        while any(k < len(r) for r in rows):
            out += [r[k] for r in rows if k < len(r)]
            k += 1
    return out


def review_due(uid):
    """For the home: how many questions can be reviewed now, and how many of them are marked "לא"."""
    due = review_round(review_pool(uid), time.time())
    return {"due": len(due), "again": sum(1 for x in due if x["v"] == "n")}


@route("GET", "/api/my/review", roles=("trainee",))
def my_review(req):
    """One round of the review page. ?part=<topic> keeps to one topic (the exam card links to it)."""
    part = s(req.query.get("part"), 120)
    pool = review_pool(req.user["id"])
    parts = []
    for x in pool:
        if x["part"] not in parts:
            parts.append(x["part"])
    if part:
        pool = [x for x in pool if x["part"] == part]
    due = review_round(pool, time.time(), bool(part))
    keep = ("chapter", "title", "part", "i", "q", "a", "v")
    return {"items": [{k: x[k] for k in keep} for x in due[:REVIEW_ROUND]], "more": max(0, len(due) - REVIEW_ROUND),
            "again": sum(1 for x in pool if x["v"] == "n"), "total": len(pool), "part": part, "parts": parts}


@route("POST", "/api/my/task/:tid/start", roles=("trainee",))
def start_task(req, tid):
    t = db.q1("SELECT chapter_id FROM tasks WHERE id=?", (tid,))
    need(t, "אין משימה כזו", 404)
    need_open(req.user, t["chapter_id"], tid)
    with db.tx() as c:
        set_status(c, req.user["id"], tid, "in_progress", only_if_absent=True)
    return {"ok": True}


@route("POST", "/api/my/task/:tid/hint/:n", roles=("trainee",))
def open_hint(req, tid, n):
    t = db.q1("SELECT hints,chapter_id,kind,mode FROM tasks WHERE id=?", (tid,))
    need(t, "אין משימה כזו", 404)
    need_open(req.user, t["chapter_id"], tid)
    n = int(n) if n.isdigit() else -1
    hints = [] if is_exam_task(t) else json.loads(t["hints"] or "[]")
    need(0 <= n < len(hints), "אין רמז כזה")
    with db.tx() as c:
        c.execute("INSERT OR IGNORE INTO hint_opens(user_id,task_id,hint_no,opened_at) VALUES(?,?,?,?)", (req.user["id"], tid, n, time.time()))
        set_status(c, req.user["id"], tid, "in_progress", only_if_absent=True)
    return {"ok": True, "html": hints[n].get("html") or ""}


SAFE_NAME = re.compile(r"[^\w.\- ()\u0590-\u05FF]+")


MIME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}$")


def _check_files(files):
    """Validate and decode every attachment before anything is written. Returns [(name, mime, bytes)]."""
    need(isinstance(files, list) and len(files) <= MAX_FILES, "אפשר לצרף עד %d קבצים" % MAX_FILES)
    out = []
    for f in files:
        need(isinstance(f, dict), "קובץ מצורף לא תקין")
        name = SAFE_NAME.sub("_", s(f.get("name"), 120)).strip(" .") or "file"
        raw = f.get("data")
        need(isinstance(raw, str) and raw, "הקובץ %s ריק" % name)
        try:
            data = base64.b64decode(raw, validate=True)
        except (ValueError, TypeError):
            raise HttpError(400, "קובץ פגום: %s" % name)
        need(len(data) <= config.MAX_UPLOAD_MB * 1024 * 1024, "הקובץ %s גדול מ-%d MB" % (name, config.MAX_UPLOAD_MB))
        need(len(data) > 0, "הקובץ %s ריק" % name)
        mime = s(f.get("mime"), 100).lower()
        if not MIME.match(mime):
            mime = "application/octet-stream"
        out.append((name, mime, data))
    return out


def _save_files(c, sub_id, files, written, comment_id=None):
    """Write checked files; every path written is added to `written` so a failed transaction can remove them."""
    os.makedirs(config.files_dir(), exist_ok=True)
    for name, mime, data in files:
        path = "%d_%s" % (sub_id, secrets.token_hex(8))
        full = os.path.join(config.files_dir(), path)
        written.append(full)
        with open(full, "wb") as fh:
            fh.write(data)
        c.execute("INSERT INTO files(submission_id,name,mime,size,path,comment_id) VALUES(?,?,?,?,?,?)",
                  (sub_id, name, mime, len(data), path, comment_id))


@route("POST", "/api/submissions", roles=("trainee",))
def submit(req):
    b = req.json()
    tid = s(b.get("task_id"), 80)
    t = db.q1("SELECT id,title,kind,mode,chapter_id FROM tasks WHERE id=?", (tid,))
    need(t, "אין משימה כזו", 404)
    need_open(req.user, t["chapter_id"], tid)
    need(not is_exam_task(t), "במבחן לא מגישים תשובות. חוזרים על החומר ומבקשים מהחופף לבחון אותך.")
    body = text_field(b.get("body"), "התשובה")
    files = _check_files(b.get("files") or [])
    need(body or files, "צריך לכתוב תשובה או לצרף קובץ")
    need(len(body) <= 50000, "התשובה ארוכה מדי (עד 50,000 תווים)")
    u = req.user
    st = db.q1("SELECT status FROM task_status WHERE user_id=? AND task_id=?", (u["id"], tid))
    need(not st or st["status"] != "approved", "המשימה כבר אושרה. אפשר להוסיף הערה בהגשה הקיימת.")
    written = []
    try:
        with db.tx() as c:
            cur = c.execute("INSERT INTO submissions(user_id,task_id,body,status,created_at) VALUES(?,?,?,?,?)",
                            (u["id"], tid, body, "pending", time.time()))
            sid = cur.lastrowid
            _save_files(c, sid, files, written)
            set_status(c, u["id"], tid, "submitted")
            what = "בוחן להגשה" if t["kind"] == "exam" else "הגשה חדשה"
            for mid in manager_ids():
                db.notify(c, mid, "submission", "%s מ%s: %s" % (what, u["display_name"], t["title"]), "#/review/%d" % sid)
            db.audit(c, u, "submission.create", {"id": sid, "task": tid, "files": len(files)}, req.ip)
    except BaseException:
        _cleanup(written)
        raise
    mark_seen(u["id"], sid)
    ai_check.wake.set()
    return {"id": sid}


def sub_access(req, sid):
    sub = db.q1("SELECT * FROM submissions WHERE id=?", (sid,))
    need(sub, "אין הגשה כזו", 404)
    if req.user["role"] == "trainee":
        need(sub["user_id"] == req.user["id"], "אין הגשה כזו", 404)
    return sub


def seen_at(uid, sid):
    r = db.q1("SELECT seen_at FROM sub_seen WHERE user_id=? AND submission_id=?", (uid, sid))
    return r["seen_at"] if r else 0


def mark_seen(uid, sid):
    with db.tx() as c:
        c.execute("""INSERT INTO sub_seen(user_id,submission_id,seen_at) VALUES(?,?,?)
                     ON CONFLICT(user_id,submission_id) DO UPDATE SET seen_at=excluded.seen_at""", (uid, sid, time.time()))


def sub_counts(sub, viewer):
    """What on this submission is new for the viewer, and how many notes are still open."""
    seen = seen_at(viewer["id"], sub["id"])
    other = "u.role<>'trainee'" if viewer["role"] == "trainee" else "u.role='trainee'"
    unread = db.q1("""SELECT COUNT(*) n FROM comments c JOIN users u ON u.id=c.author_id
                      WHERE c.submission_id=? AND c.created_at>? AND """ + other, (sub["id"], seen))["n"]
    open_notes = db.q1("""SELECT COUNT(*) n FROM comments WHERE submission_id=? AND quote IS NOT NULL
                          AND parent_id IS NULL AND resolved_at IS NULL""", (sub["id"],))["n"]
    return unread, open_notes


def sub_full(sub, viewer=None):
    t = db.q1("SELECT id,title,chapter_id,level,kind FROM tasks WHERE id=?", (sub["task_id"],))
    u = db.q1("SELECT id,display_name,username FROM users WHERE id=?", (sub["user_id"],))
    sub = dict(sub)
    sub["task"] = t or {"id": sub["task_id"], "title": "(משימה שהוסרה מהתוכן)"}
    sub["trainee"] = u
    sub["files"] = db.q("SELECT id,name,mime,size FROM files WHERE submission_id=? AND comment_id IS NULL", (sub["id"],))
    comments = db.q("""SELECT c.id,c.body,c.kind,c.created_at,c.quote,c.anchor_start,c.anchor_end,c.parent_id,c.resolved_at,
                       u.display_name author,u.role author_role,u.id author_id
                       FROM comments c JOIN users u ON u.id=c.author_id WHERE submission_id=? ORDER BY c.id""", (sub["id"],))
    cfiles = {}
    for f in db.q("SELECT id,name,mime,size,comment_id FROM files WHERE submission_id=? AND comment_id IS NOT NULL", (sub["id"],)):
        cfiles.setdefault(f.pop("comment_id"), []).append(f)
    for c in comments:
        c["files"] = cfiles.get(c["id"], [])
    sub["comments"] = comments
    sub["open_notes"] = sum(1 for c in comments if c["quote"] is not None and c["parent_id"] is None and not c["resolved_at"])
    sub["versions"] = db.q("SELECT id,status,created_at FROM submissions WHERE user_id=? AND task_id=? ORDER BY id",
                           (sub["user_id"], sub["task_id"]))
    # the mentor's own note stays with the mentor; on a new version he sees the one he left on the version before
    note = sub.pop("private_note", None)
    sub.pop("ai_state", None)
    if viewer is not None and is_manager(viewer):
        sub["private_note"] = note or ""
        prev = db.q1("""SELECT private_note FROM submissions WHERE user_id=? AND task_id=? AND id<? AND COALESCE(private_note,'')<>''
                        ORDER BY id DESC LIMIT 1""", (sub["user_id"], sub["task_id"], sub["id"]))
        sub["private_note_prev"] = prev["private_note"] if prev else ""
    if viewer is not None:
        sub["unread"], _ = sub_counts(sub, viewer)
    if sub["reviewed_by"]:
        r = db.q1("SELECT display_name FROM users WHERE id=?", (sub["reviewed_by"],))
        sub["reviewer"] = r and r["display_name"]
    return sub


@route("GET", "/api/submissions/:sid")
def submission(req, sid):
    sub = sub_access(req, int_id(sid))
    out = sub_full(sub, req.user)
    out["seen_before"] = seen_at(req.user["id"], sub["id"])  # the page marks what arrived since the last visit
    mark_seen(req.user["id"], sub["id"])
    return out


@route("GET", "/api/submissions")
def submissions(req):
    args, where = [], []
    if req.user["role"] == "trainee":
        where.append("user_id=?")
        args.append(req.user["id"])
    elif req.query.get("user"):
        where.append("user_id=?")
        args.append(int(req.query["user"]))
    if req.query.get("task"):
        where.append("task_id=?")
        args.append(req.query["task"])
    sql = "SELECT * FROM submissions" + (" WHERE " + " AND ".join(where) if where else "") + " ORDER BY id DESC LIMIT 200"
    return {"items": [sub_full(x, req.user) for x in db.q(sql, args)]}


def _anchor(sub, b):
    """A note on a part of the answer: the quoted text and where it sits in the submission's text."""
    quote = b.get("quote")
    if quote in (None, ""):
        return None, None, None
    need(isinstance(quote, str) and len(quote) <= 3000, "הקטע המסומן ארוך מדי")
    start, end = b.get("start"), b.get("end")
    ok = all(isinstance(x, int) and not isinstance(x, bool) for x in (start, end))
    need(ok and 0 <= start < end <= len(sub["body"]) and sub["body"][start:end] == quote,
         "הקטע המסומן לא נמצא בתשובה. מסמנים אותו שוב.")
    return quote, start, end


def _add_comment(c, sub, u, body, kind, written, files=(), quote=None, start=None, end=None, parent=None):
    cur = c.execute("""INSERT INTO comments(submission_id,author_id,body,kind,created_at,quote,anchor_start,anchor_end,parent_id)
                       VALUES(?,?,?,?,?,?,?,?,?)""", (sub["id"], u["id"], body, kind, time.time(), quote, start, end, parent))
    cid = cur.lastrowid
    if files:
        _save_files(c, sub["id"], files, written, comment_id=cid)
    return cid


def _cleanup(written):
    for p in written:  # the rows were rolled back: do not leave their files behind
        try:
            os.remove(p)
        except OSError:
            pass


@route("POST", "/api/submissions/:sid/comments")
def comment(req, sid):
    sub = sub_access(req, int_id(sid))
    b = req.json()
    body = text_field(b.get("body"), "ההערה")
    need(len(body) <= 20000, "ההערה ארוכה מדי")
    files = _check_files(b.get("files") or [])
    need(body or files, "ההערה ריקה")
    u = req.user
    parent = b.get("parent_id")
    if parent is not None:
        parent = int_id(parent, "התגובה")
        pr = db.q1("SELECT id,parent_id FROM comments WHERE id=? AND submission_id=?", (parent, sub["id"]))
        need(pr and pr["parent_id"] is None, "אין הערה כזו בהגשה", 404)
        quote = start = end = None
    else:
        quote, start, end = _anchor(sub, b)
        need(body or not quote, "כותבים מה להעיר על הקטע המסומן")
    t = db.q1("SELECT title FROM tasks WHERE id=?", (sub["task_id"],))
    title = t["title"] if t else sub["task_id"]
    written = []
    try:
        with db.tx() as c:
            cid = _add_comment(c, sub, u, body, "comment", written, files, quote, start, end, parent)
            if u["role"] == "trainee":
                what = "תשובה להערה" if parent else "תגובה חדשה"
                for mid in manager_ids():
                    db.notify(c, mid, "comment", "%s מ%s על %s" % (what, u["display_name"], title), "#/review/%d" % sub["id"])
            else:
                what = "הערה על קטע בתשובה שלך" if quote else "תשובה להערה שלך" if parent else "תגובה חדשה על ההגשה שלך"
                db.notify(c, sub["user_id"], "comment", "%s מ%s: %s" % (what, u["display_name"], title), "#/sub/%d" % sub["id"])
            db.audit(c, u, "submission.comment", {"id": sub["id"], "comment": cid, "note": bool(quote),
                                                   "reply": bool(parent), "files": len(files)}, req.ip)
    except BaseException:
        _cleanup(written)
        raise
    mark_seen(u["id"], sub["id"])  # your own message is not news to you
    return {"ok": True, "id": cid}


@route("POST", "/api/comments/:cid/resolve")
def resolve_note(req, cid):
    """Either side marks a note on the answer as handled, or opens it again."""
    cm = db.q1("SELECT * FROM comments WHERE id=?", (int_id(cid),))
    need(cm and cm["parent_id"] is None and cm["quote"] is not None, "אין הערה כזו", 404)
    sub = sub_access(req, cm["submission_id"])
    done = req.json().get("resolved", True)
    need(isinstance(done, bool), "ערך לא תקין")
    with db.tx() as c:
        c.execute("UPDATE comments SET resolved_at=?, resolved_by=? WHERE id=?",
                  (time.time() if done else None, req.user["id"] if done else None, cm["id"]))
        db.audit(c, req.user, "submission.note_resolve", {"id": sub["id"], "comment": cm["id"], "resolved": done}, req.ip)
    return {"ok": True}


@route("POST", "/api/submissions/:sid/review", roles=MANAGER)
def review(req, sid):
    sub = sub_access(req, int(sid))
    b = req.json()
    decision = b.get("decision")
    need(decision in ("approved", "needs_work"), "החלטה לא תקינה")
    text = text_field(b.get("comment"), "ההערה")
    need(len(text) <= 20000, "ההערה ארוכה מדי")
    need(decision == "approved" or text, "כשמחזירים לתיקון צריך לכתוב מה לתקן")
    score = b.get("score")
    need(score is None or (isinstance(score, int) and not isinstance(score, bool) and 1 <= score <= 5), "ציון בין 1 ל-5")
    files = _check_files(b.get("files") or [])
    note = _private_note(b) if "private_note" in b else None
    u = req.user
    latest = db.q1("SELECT id FROM submissions WHERE user_id=? AND task_id=? ORDER BY id DESC LIMIT 1", (sub["user_id"], sub["task_id"]))
    written = []
    try:
        _review_tx(req, sub, u, decision, text, score, files, latest, written)
        if note is not None:
            _save_private_note(sub["id"], note)
    except BaseException:
        _cleanup(written)
        raise
    mark_seen(u["id"], sub["id"])
    return {"ok": True}


def _private_note(b):
    note = b.get("private_note")
    need(note is None or isinstance(note, str), "ההערה לעצמך לא תקינה")
    note = (note or "").strip()
    need(len(note) <= 5000, "ההערה לעצמך ארוכה מדי")
    return note


def _save_private_note(sid, note):
    with db.tx() as c:
        c.execute("UPDATE submissions SET private_note=? WHERE id=?", (note or None, sid))


@route("POST", "/api/submissions/:sid/private_note", roles=MANAGER)
def private_note(req, sid):
    """The mentor's own note on an answer (what to ask him in person, what to check on the next version).
    The trainee never sees it: no comment, no notification."""
    sub = sub_access(req, int_id(sid))
    note = _private_note(req.json())
    _save_private_note(sub["id"], note)
    return {"ok": True, "private_note": note}


def _review_tx(req, sub, u, decision, text, score, files, latest, written, only_if_waiting=False):
    with db.tx() as c:
        if only_if_waiting:  # the AI's decision never replaces one the mentor already made, and skips an old version
            row = c.execute("""SELECT 1 FROM submissions WHERE id=? AND status='pending' AND id=(SELECT MAX(id) FROM submissions
                               WHERE user_id=? AND task_id=?)""", (sub["id"], sub["user_id"], sub["task_id"])).fetchone()
            if not row:
                return False
            c.execute("UPDATE notifications SET read_at=? WHERE kind='submission' AND link=? AND read_at IS NULL",
                      (time.time(), "#/review/%d" % sub["id"]))  # nothing waits for the mentor there any more
        c.execute("UPDATE submissions SET status=?, reviewed_by=?, reviewed_at=?, score=? WHERE id=?",
                  (decision, u["id"], time.time(), score, sub["id"]))
        label = "אושרה" if decision == "approved" else "הוחזרה לתיקון"
        _add_comment(c, sub, u, text or "אושר", "review_" + decision, written, files)
        if latest["id"] == sub["id"]:
            set_status(c, sub["user_id"], sub["task_id"], decision)
        t = db.q1("SELECT title,kind,chapter_id FROM tasks WHERE id=?", (sub["task_id"],))
        left = c.execute("""SELECT COUNT(*) FROM tasks t LEFT JOIN task_status ts ON ts.task_id=t.id AND ts.user_id=?
                            WHERE t.chapter_id=? AND t.kind='exam' AND COALESCE(ts.status,'')<>'approved'""",
                         (sub["user_id"], t["chapter_id"] if t else "")).fetchone()[0] if t else 0
        if t and t["kind"] == "exam" and decision == "approved" and latest["id"] == sub["id"] and left:
            text_n = "עברת את החלק הזה של הבוחן: %s. נשארו עוד %s שהחופף צריך לאשר." % (
                t["title"], "חלק אחד" if left == 1 else "%d חלקים" % left)
        elif t and t["kind"] == "exam" and decision == "approved" and latest["id"] == sub["id"]:
            text_n = "עברת את הבוחן: %s. הפרקים שאחריו נפתחו." % t["title"]
        elif t and t["kind"] == "exam" and decision == "approved":
            text_n = "הבוחן אושר: %s" % t["title"]
        elif t and t["kind"] == "exam":
            text_n = "הבוחן לא עבר הפעם: %s. ההערות של החופף מחכות לך, ואחרי התיקון מגישים שוב." % t["title"]
        else:
            text_n = "ההגשה %s: %s" % (label, t["title"] if t else sub["task_id"])
        db.notify(c, sub["user_id"], "review", text_n, "#/sub/%d" % sub["id"])
        db.audit(c, u, "submission.review", {"id": sub["id"], "decision": decision, "score": score, "files": len(files)}, req.ip)
    return True


@route("GET", "/api/files/:fid")
def file_download(req, fid):
    f = db.q1("SELECT * FROM files WHERE id=?", (int(fid) if fid.isdigit() and len(fid) < 18 else -1,))
    need(f, "אין קובץ כזה", 404)
    sub_access(req, f["submission_id"])
    full = os.path.join(config.files_dir(), os.path.basename(f["path"]))
    need(os.path.isfile(full), "הקובץ חסר באחסון", 404)
    with open(full, "rb") as fh:
        data = fh.read()
    inline = f["mime"] in ("image/png", "image/jpeg", "image/gif", "image/webp", "text/plain", "application/pdf")
    ctype = f["mime"] + ("; charset=utf-8" if f["mime"] == "text/plain" else "") if inline else "application/octet-stream"
    from urllib.parse import quote
    ascii_name = re.sub(r"[^A-Za-z0-9._ ()-]", "_", f["name"])[:120] or "file"
    disp = "%s; filename=\"%s\"; filename*=UTF-8''%s" % ("inline" if inline else "attachment", ascii_name, quote(f["name"]))
    return Raw(data, ctype, {"Content-Disposition": disp, "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"})


# ---------- progress ----------

def task_bucket(tid, st, skipped):
    """Which count a task goes to: its status, or "skipped" when the mentor let the trainee skip it (an approved
    answer still counts as approved)."""
    status = st[tid]["status"] if tid in st else None
    if tid in skipped and status != "approved":
        return "skipped"
    return status


def topic_progress(chapters, tasks, reads, st, skipped=()):
    """Progress per topic (a chapter's `part`), topics in chapter order. What people see is topics; the weeks stay
    internal (exam gating and the manager's tracking). The current topic is the one of the first chapter, in the order
    the trainee sees (topic, then chapter), that still has something to read or to send. Library chapters (no week) are left out."""
    by_ch = {}
    for t in tasks:
        by_ch.setdefault(t["chapter_id"], []).append(t)
    parts, idx = [], {}
    for ch in chapters:
        if ch["week"] is None:
            continue
        name = ch["part"] or ""
        if name not in idx:
            idx[name] = len(parts)
            parts.append({"part": name, "first": ch["id"], "chapters": 0, "read": 0, "tasks": 0,
                          "approved": 0, "submitted": 0, "needs_work": 0, "in_progress": 0, "skipped": 0})
        p = parts[idx[name]]
        p["chapters"] += 1
        p["read"] += 1 if ch["id"] in reads else 0
        for t in by_ch.get(ch["id"], []):
            p["tasks"] += 1
            b = task_bucket(t["id"], st, skipped)
            if b:
                p[b] += 1
    for p in parts:
        units = p["chapters"] + p["tasks"]
        p["pct"] = round(100 * (p["read"] + p["approved"] + p["skipped"]) / units) if units else 0
        p["complete"] = units > 0 and p["read"] == p["chapters"] and (p["approved"] + p["submitted"] + p["skipped"]) == p["tasks"]
    current = None
    for ch in topic_order(chapters):
        sent = all(task_bucket(t["id"], st, skipped) in ("submitted", "approved", "skipped") for t in by_ch.get(ch["id"], []))
        if ch["id"] not in reads or not sent:
            current = ch["part"] or ""
            break
    return parts, current


def progress(uid, start_date=None):
    weeks, chapters = outline_data()
    reads = {r["chapter_id"]: r["read_at"] for r in db.q("SELECT chapter_id,read_at FROM chapter_reads WHERE user_id=?", (uid,))}
    st = {r["task_id"]: r for r in db.q("SELECT task_id,status,updated_at FROM task_status WHERE user_id=?", (uid,))}
    skipped = set(skips_for(uid))
    # an optional exam part is up to the examiner, not something the trainee sends: it is left out of their plan
    tasks = db.q("""SELECT t.id,t.chapter_id,c.week FROM tasks t JOIN chapters c ON c.id=t.chapter_id
                    WHERE c.week IS NOT NULL AND NOT (t.kind='task' AND COALESCE(t.mode,'')='exam')""")
    per = {w["ord"]: {"week": w["ord"], "label": w["label"], "descr": w["descr"], "chapters": 0, "read": 0, "tasks": 0,
                      "approved": 0, "submitted": 0, "needs_work": 0, "in_progress": 0, "skipped": 0} for w in weeks}
    for ch in chapters:
        if ch["week"] in per:
            per[ch["week"]]["chapters"] += 1
            per[ch["week"]]["read"] += 1 if ch["id"] in reads else 0
    for t in tasks:
        if t["week"] in per:
            p = per[t["week"]]
            p["tasks"] += 1
            b = task_bucket(t["id"], st, skipped)
            if b:
                p[b] += 1
    total = sum(p["chapters"] + p["tasks"] for p in per.values()) or 1
    done = sum(p["read"] + p["approved"] + p["skipped"] for p in per.values())
    for p in per.values():
        units = p["chapters"] + p["tasks"]
        p["pct"] = round(100 * (p["read"] + p["approved"] + p["skipped"]) / units) if units else 0
        p["complete"] = units > 0 and p["read"] == p["chapters"] and (p["approved"] + p["submitted"] + p["skipped"]) == p["tasks"]
    current = next((p["week"] for p in sorted(per.values(), key=lambda x: x["week"]) if not p["complete"]), None)
    parts, current_part = topic_progress(chapters, tasks, reads, st, skipped)
    expected = None
    if start_date:
        try:
            days = (today() - datetime.date.fromisoformat(start_date)).days
            expected = max(1, min(len(per) or 10, days // 7 + 1)) if days >= 0 else 0
        except ValueError:
            pass
    acts = [max(reads.values(), default=0), max((x["updated_at"] for x in st.values()), default=0)]
    r = db.q1("SELECT MAX(created_at) m FROM submissions WHERE user_id=?", (uid,))
    acts.append(r["m"] or 0)
    r = db.q1("SELECT MAX(opened_at) m FROM hint_opens WHERE user_id=?", (uid,))
    acts.append(r["m"] or 0)
    last = max(acts) or None
    counts = {k: sum(p[k] for p in per.values()) for k in ("chapters", "read", "tasks", "approved", "submitted", "needs_work", "in_progress", "skipped")}
    if current is None:
        flag = "done"
    elif not last:
        flag = "behind" if expected and expected > 1 else "not_started"
    elif expected and current < expected:
        flag = "behind"
    elif time.time() - last > 3 * 86400:
        flag = "idle"
    else:
        flag = "on_track"
    return {"pct": round(100 * done / total), "weeks": [per[k] for k in sorted(per)], "current_week": current,
            "parts": parts, "current_part": current_part, "expected_week": expected, "last_activity": last, "flag": flag, "counts": counts}


def topic_order(chapters):
    """The plan chapters (library left out) in the order the trainee sees them: topics in chapter order (a topic sits
    where its first chapter sits), then the chapters of each topic by their place on the page."""
    plan = [c for c in chapters if c["week"] is not None]
    first = {}
    for c in sorted(plan, key=lambda c: c["ord"]):
        first.setdefault(c["part"] or "", c["ord"])
    return sorted(plan, key=lambda c: (first[c["part"] or ""], c["ord"]))


def next_step(uid, locks):
    """The trainee's one next step, in the order they see the course (topic, then chapter): within the first topic that
    still has something open, the first chapter not read, else the first task not sent yet. Chapters an exam still
    locks are skipped (while the exam waits for the mentor, the next open topic goes on). None when nothing is left."""
    _, chapters = outline_data()
    reads = {r["chapter_id"] for r in db.q("SELECT chapter_id FROM chapter_reads WHERE user_id=?", (uid,))}
    sent = {r["task_id"] for r in db.q("SELECT task_id FROM task_status WHERE user_id=? AND status IN ('submitted','approved')", (uid,))}
    sent |= set(skips_for(uid))  # a task the mentor let the trainee skip is never the next step
    tasks = {}
    for t in db.q("""SELECT t.id,t.title,t.chapter_id,t.kind,c.part FROM tasks t JOIN chapters c ON c.id=t.chapter_id
                     WHERE c.week IS NOT NULL AND NOT (t.kind='task' AND COALESCE(t.mode,'')='exam') ORDER BY t.ord"""):
        tasks.setdefault(t["chapter_id"], []).append(t)
    topics = []
    for c in topic_order(chapters):
        if c["id"] in locks:
            continue
        if not topics or topics[-1][0] != (c["part"] or ""):
            topics.append((c["part"] or "", []))
        topics[-1][1].append(c)
    for _, chs in topics:
        c = next((c for c in chs if c["id"] not in reads), None)
        if c:
            return {"id": c["id"], "title": c["title"], "minutes": c["minutes"], "part": c["part"]}
        # a lab drill (gameday_hands) starts only when the mentor breaks the lab: never the trainee's next step
        t = next((t for c in chs for t in tasks.get(c["id"], []) if t["id"] not in sent and t["kind"] != "gameday_hands"), None)
        if t:
            return {"task": t}
    return None


@route("GET", "/api/my", roles=("trainee",))
def my_dashboard(req):
    u = req.user
    p = progress(u["id"], u["start_date"])
    exams = exams_for(u["id"])
    locks = chapter_locks(u["id"], exams)
    nxt = next_step(u["id"], locks)
    # the exam that holds the trainee back right now: the one before the first locked chapter
    gate = None
    if locks:
        first = db.q1("SELECT id FROM chapters WHERE id IN (%s) ORDER BY COALESCE(week, 9999), ord LIMIT 1" % ",".join("?" * len(locks)), list(locks))
        g = locks[first["id"]]
        gate = {"task_id": g["exam_id"], "title": g["exam_title"], "chapter_id": g["exam_chapter"], "status": g["exam_status"],
                "chapter_title": g.get("exam_chapter_title"), "parts": g.get("exam_parts", 1), "locked_chapters": len(locks)}
        if not nxt and g["exam_status"] not in ("submitted", "approved"):
            nxt = {"task": {"id": g["exam_id"], "title": g["exam_title"], "chapter_id": g["exam_chapter"], "kind": "exam"}}
    if nxt:
        # the topic shown as "now" follows the one next step
        ncid = nxt["task"]["chapter_id"] if "task" in nxt else nxt["id"]
        r = db.q1("SELECT part FROM chapters WHERE id=?", (ncid,))
        if r:
            p["current_part"] = r["part"]
    fixes = db.q("""SELECT ts.task_id, t.title, t.chapter_id FROM task_status ts JOIN tasks t ON t.id=ts.task_id
                    WHERE ts.user_id=? AND ts.status='needs_work'
                    AND NOT EXISTS (SELECT 1 FROM skips k WHERE k.user_id=ts.user_id AND k.task_id=ts.task_id)
                    ORDER BY ts.updated_at DESC""", (u["id"],))
    feedback = db.q("""SELECT s.id, s.task_id, s.status, s.reviewed_at, t.title FROM submissions s LEFT JOIN tasks t ON t.id=s.task_id
                       WHERE s.user_id=? AND s.reviewed_at IS NOT NULL ORDER BY s.reviewed_at DESC LIMIT 5""", (u["id"],))
    drills = db.q("SELECT id,task_id,state,started_at FROM drills WHERE trainee_id=? AND state IN ('live') ORDER BY id DESC", (u["id"],))
    # the last topic finished, in plan order before the one the trainee is in now: the home shows it as a calm card
    done_i = None
    for i, x in enumerate(p["parts"]):
        if x["part"] == p["current_part"] and not x["complete"]:
            break
        if x["complete"]:
            done_i = i
    topic_done = topic_done_card(u["id"], p["parts"], done_i) if done_i is not None else None
    # what is with the mentor now (answers sent, an exam asked for), so the trainee sees the send went through
    with_mentor = [dict(r, exam=False) for r in db.q(
        """SELECT s.id, s.task_id, t.title, t.chapter_id FROM submissions s JOIN tasks t ON t.id=s.task_id
           WHERE s.user_id=? AND s.status='pending' AND t.kind<>'exam'
           AND s.id=(SELECT MAX(id) FROM submissions s2 WHERE s2.user_id=s.user_id AND s2.task_id=s.task_id)
           ORDER BY s.id""", (u["id"],))]
    with_mentor += [{"exam": True, "chapter_id": e["chapter_id"], "title": e["title"]} for e in exam_topics(u["id"]) if e["status"] == "waiting"]
    # answers the mentor approved since the trainee last opened them, with the mentor's words
    praise = db.q("""SELECT s.id, s.task_id, t.title, (SELECT c.body FROM comments c WHERE c.submission_id=s.id
                     AND c.kind='review_approved' ORDER BY c.id DESC LIMIT 1) note
                     FROM submissions s JOIN tasks t ON t.id=s.task_id
                     WHERE s.user_id=? AND s.status='approved' AND s.reviewed_at >
                     COALESCE((SELECT seen_at FROM sub_seen WHERE user_id=s.user_id AND submission_id=s.id), 0)
                     ORDER BY s.reviewed_at DESC LIMIT 3""", (u["id"],))
    return {"progress": p, "next": nxt, "fixes": fixes, "feedback": feedback, "drills": drills,
            "exams": exam_summary(exams), "gate": gate, "topic_done": topic_done,
            "with_mentor": with_mentor, "praise": praise, "review": review_due(u["id"])}


# ---------- the manager (the one חופף) ----------

def queue_rows():
    """What waits for the manager, oldest first: the latest attempt of each trainee at each task, and the exam requests
    (one item per trainee and topic, `href` to the exam screen)."""
    subs = db.q("""SELECT s.id, s.user_id, s.task_id, s.created_at, u.display_name trainee, t.title, t.level, t.kind,
                   (SELECT COUNT(*) FROM files f WHERE f.submission_id=s.id) files
                   FROM submissions s JOIN users u ON u.id=s.user_id LEFT JOIN tasks t ON t.id=s.task_id
                   WHERE s.status='pending' AND s.id=(SELECT MAX(id) FROM submissions s2 WHERE s2.user_id=s.user_id AND s2.task_id=s.task_id)
                   ORDER BY s.created_at""")
    for r in subs:
        r["href"] = "#/review/%d" % r["id"]
    # an exam part answered in the old way (before exam requests) still waits as a submission; its request does not repeat it
    return sorted(subs + exam_queue(), key=lambda r: r["created_at"])


def reply_rows(viewer):
    """Submissions where the other side wrote since the viewer last opened them (pending ones are in the queue)."""
    if viewer["role"] == "trainee":
        # a decision already reaches the trainee as a fix to do or as feedback; here only the mentor's notes and messages count
        who, other, extra = "s.user_id=?", "u.role<>'trainee' AND c.kind='comment'", ""
        args = [viewer["id"], viewer["id"]]
    else:
        who, other, extra = "1=1", "u.role='trainee'", " AND s.status<>'pending'"
        args = [viewer["id"]]
    rows = db.q("""SELECT s.id, s.user_id, s.task_id, s.status, tu.display_name trainee, t.title, t.kind,
                   (SELECT COUNT(*) FROM comments c JOIN users u ON u.id=c.author_id
                    WHERE c.submission_id=s.id AND """ + other + """
                    AND c.created_at > COALESCE((SELECT seen_at FROM sub_seen WHERE user_id=? AND submission_id=s.id), 0)) unread,
                   (SELECT MAX(c.created_at) FROM comments c WHERE c.submission_id=s.id) last_at
                   FROM submissions s JOIN users tu ON tu.id=s.user_id LEFT JOIN tasks t ON t.id=s.task_id
                   WHERE """ + who + extra + " ORDER BY last_at DESC",
                (args[0],) if viewer["role"] != "trainee" else (args[0], args[1]))
    return [r for r in rows if r["unread"]]


@route("GET", "/api/manager/queue", roles=MANAGER)
def manager_queue(req):
    checked = db.q("""SELECT s.id, s.status, s.reviewed_at, s.task_id, tu.display_name trainee, t.title, t.kind FROM submissions s
                      JOIN users a ON a.id=s.reviewed_by AND a.username=? JOIN users tu ON tu.id=s.user_id
                      LEFT JOIN tasks t ON t.id=s.task_id ORDER BY s.reviewed_at DESC LIMIT 50""", (ai_check.AI_USERNAME,))
    return {"items": queue_rows(), "replies": reply_rows(req.user), "ai_checked": checked}


@route("GET", "/api/manager/answers", roles=MANAGER)
def manager_answers(req):
    """Every task with its question, hints and the answer for the mentor (mentor_html), in course order."""
    rows = db.q("""SELECT t.id, t.chapter_id, c.title AS chapter_title, c.part, c.ord AS chapter_ord, t.ord, t.title,
                   t.kind, t.mode, t.level, t.body_html, t.hints, t.mentor_html
                   FROM tasks t JOIN chapters c ON c.id=t.chapter_id ORDER BY c.ord, t.ord""")
    for r in rows:
        r["hints"] = json.loads(r["hints"] or "[]")
        r["mentor_html"] = r["mentor_html"] or ""
    return {"tasks": rows}


@route("GET", "/api/inbox")
def inbox(req):
    """What waits for this person: for a trainee, answers to fix and new notes; for the manager, answers to check and replies."""
    u = req.user
    if is_manager(u):
        return {"to_check": queue_rows(), "replies": reply_rows(u)}
    fixes = db.q("""SELECT s.id, s.task_id, s.created_at, s.reviewed_at, t.title, t.kind,
                    (SELECT COUNT(*) FROM comments c WHERE c.submission_id=s.id AND c.quote IS NOT NULL
                     AND c.parent_id IS NULL AND c.resolved_at IS NULL) open_notes
                    FROM submissions s LEFT JOIN tasks t ON t.id=s.task_id
                    WHERE s.user_id=? AND s.status='needs_work'
                    AND s.id=(SELECT MAX(id) FROM submissions s2 WHERE s2.user_id=s.user_id AND s2.task_id=s.task_id)
                    AND NOT EXISTS (SELECT 1 FROM skips k WHERE k.user_id=s.user_id AND k.task_id=s.task_id)
                    ORDER BY s.reviewed_at DESC""", (u["id"],))
    fix_ids = {f["id"] for f in fixes}
    # an exam the mentor sent back to the material: the trainee goes over the list, then asks again
    again = [{"chapter_id": e["chapter_id"], "title": e["title"], "items": len(e["items"]),
              "decided_at": e["last"] and e["last"]["decided_at"]} for e in exam_topics(u["id"]) if e["status"] == "again"]
    return {"fixes": fixes, "replies": [r for r in reply_rows(u) if r["id"] not in fix_ids], "exams": again}


@route("GET", "/api/manager/overview", roles=MANAGER)
def manager_overview(req):
    trainees = db.q("SELECT * FROM users WHERE role='trainee' AND active=1 ORDER BY display_name")
    queue = queue_rows()
    pend = {}
    for r in queue:
        pend[r["user_id"]] = pend.get(r["user_id"], 0) + 1
    out = []
    for t in trainees:
        p = progress(t["id"], t["start_date"])
        live = db.q1("SELECT COUNT(*) n FROM drills WHERE trainee_id=? AND state='live'", (t["id"],))["n"]
        exams = exams_for(t["id"])
        out.append({"user": public_user(t, True), "pct": p["pct"], "flag": p["flag"],
                    "current_week": p["current_week"], "current_part": p["current_part"], "expected_week": p["expected_week"], "last_activity": p["last_activity"],
                    "counts": p["counts"], "pending": pend.get(t["id"], 0), "live_drills": live,
                    "exams": {"passed": sum(1 for e in exams if e["passed"]), "total": len(exams),
                              "waiting": len({e["chapter_id"] for e in exams if e["status"] == "submitted"})},
                    "weeks": [{"week": w["week"], "pct": w["pct"], "complete": w["complete"]} for w in p["weeks"]]})
    return {"trainees": out, "queue": len(queue), "faults": len(db.q("SELECT 1 FROM faults"))}


@route("GET", "/api/manager/trainee/:uid", roles=MANAGER)
def manager_trainee(req, uid):
    t = get_trainee(int(uid))
    p = progress(t["id"], t["start_date"])
    subs = db.q("""SELECT s.id,s.task_id,s.status,s.created_at,s.reviewed_at,s.score,t.title,t.level,t.kind FROM submissions s
                   LEFT JOIN tasks t ON t.id=s.task_id WHERE s.user_id=? ORDER BY s.id DESC""", (t["id"],))
    hints = db.q("""SELECT h.task_id,h.hint_no,h.opened_at,t.title FROM hint_opens h LEFT JOIN tasks t ON t.id=h.task_id
                    WHERE h.user_id=? ORDER BY h.opened_at DESC LIMIT 50""", (t["id"],))
    drills = db.q("SELECT d.*, t.title FROM drills d LEFT JOIN tasks t ON t.id=d.task_id WHERE trainee_id=? ORDER BY id DESC", (t["id"],))
    reads = db.q("""SELECT r.chapter_id,r.read_at,c.title FROM chapter_reads r JOIN chapters c ON c.id=r.chapter_id
                    WHERE r.user_id=? ORDER BY r.read_at DESC LIMIT 30""", (t["id"],))
    exams = exams_for(t["id"])
    locks = chapter_locks(t["id"], exams)
    ex = exam_summary(exams)
    for e in ex:  # how many chapters each exam still holds closed for this trainee
        e["locks"] = sum(1 for lk in locks.values() if lk["exam_id"] == e["id"])
    topics = exam_topics(t["id"])
    for e in topics:  # how many chapters each exam still holds closed for this trainee
        e["locks"] = sum(1 for lk in locks.values() if lk["exam_chapter"] == e["chapter_id"])
    return {"user": public_user(t, True), "progress": p, "submissions": subs, "hints": hints,
            "drills": drills, "reads": reads, "exams": ex, "exam_topics": topics, "locked_chapters": len(locks),
            "plan": trainee_plan(t["id"]), "topic_dates": topic_dates(t)}


def topic_dates(u):
    """The mentor's target date per topic for this trainee: {topic: "YYYY-MM-DD"}. Never sent to the trainee."""
    try:
        d = json.loads(u["topic_dates"] or "{}")
    except ValueError:
        d = {}
    return d if isinstance(d, dict) else {}


def trainee_plan(uid):
    """The plan's chapters that have tasks, in the order the trainee sees them, each task with this trainee's status and
    skip: the mentor's list for "פטור" (skip) on a task, an exam part or a whole chapter."""
    _, chapters = outline_data()
    st = {r["task_id"]: r["status"] for r in db.q("SELECT task_id,status FROM task_status WHERE user_id=?", (uid,))}
    sk = skips_for(uid)
    by = {}
    for t in db.q("SELECT id,chapter_id,title,kind,mode,level FROM tasks ORDER BY ord"):
        by.setdefault(t["chapter_id"], []).append(t)
    out = []
    for c in topic_order(chapters):
        ts = by.get(c["id"])
        if not ts:
            continue
        out.append({"id": c["id"], "title": c["title"], "part": c["part"] or "", "tasks": [
            {"id": t["id"], "title": t["title"], "kind": t["kind"], "level": t["level"], "exam": is_exam_task(t),
             "status": shown_status(st.get(t["id"]), t["id"] in sk), "skip": skip_out(sk.get(t["id"]))} for t in ts]})
    return out


def skip_targets(b):
    """The task ids of a skip request: `task_ids` (a list) and/or `chapter_id` (every task of that chapter). All must exist."""
    ids = b.get("task_ids") or []
    need(isinstance(ids, list) and all(isinstance(x, str) for x in ids), "task_ids צריך להיות רשימה של מזהי משימות")
    need(len(ids) <= 300, "יותר מדי משימות בבקשה אחת")
    ids = [x.strip() for x in ids if x.strip()]
    cid = b.get("chapter_id")
    if cid is not None:
        need(isinstance(cid, str) and db.q1("SELECT 1 FROM chapters WHERE id=?", (cid,)), "אין פרק כזה", 404)
        ids += [r["id"] for r in db.q("SELECT id FROM tasks WHERE chapter_id=? ORDER BY ord", (cid,))]
    ids = list(dict.fromkeys(ids))
    need(ids, "לא נבחרו משימות")
    have = {r["id"]: r for r in db.q("SELECT id,title,chapter_id FROM tasks WHERE id IN (%s)" % ",".join("?" * len(ids)), ids)}
    missing = [x for x in ids if x not in have]
    need(not missing, "אין משימה כזו: %s" % ", ".join(missing[:5]), 404)
    return [have[x] for x in ids], cid


def skip_what(rows, cid):
    if cid:
        return "כל המשימות בפרק \"%s\"" % db.q1("SELECT title FROM chapters WHERE id=?", (cid,))["title"]
    return "\"%s\"" % rows[0]["title"] if len(rows) == 1 else "%d משימות" % len(rows)


@route("POST", "/api/manager/trainee/:uid/skip", roles=MANAGER)
def manager_skip(req, uid):
    """The mentor lets this trainee skip tasks ("פטור"): `task_ids`, or `chapter_id` for a whole chapter, and an optional
    note the trainee reads. A skipped task counts as done; a skipped exam opens the next topic. The trainee has no route
    that adds or removes a skip."""
    t = get_trainee(int_id(uid))
    b = req.json()
    rows, cid = skip_targets(b)
    note = text_field(b.get("note"), "ההערה")
    need(len(note) <= 1000, "ההערה ארוכה מדי (עד 1,000 תווים)")
    u, now = req.user, time.time()
    with db.tx() as c:
        for r in rows:
            c.execute("""INSERT INTO skips(user_id,task_id,by_user,note,created_at) VALUES(?,?,?,?,?)
                         ON CONFLICT(user_id,task_id) DO UPDATE SET by_user=excluded.by_user, note=excluded.note,
                         created_at=excluded.created_at""", (t["id"], r["id"], u["id"], note, now))
        link = "#/ch/%s" % (cid or rows[0]["chapter_id"]) + ("" if cid or len(rows) > 1 else "?task=%s" % rows[0]["id"])
        db.notify(c, t["id"], "skip", "החופף פטר אותך מ%s%s" % (skip_what(rows, cid), (": " + note) if note else ""), link)
        db.audit(c, u, "skip.add", {"trainee": t["id"], "tasks": [r["id"] for r in rows], "chapter": cid, "note": bool(note)}, req.ip)
    return {"ok": True, "skipped": [r["id"] for r in rows], "plan": trainee_plan(t["id"])}


@route("DELETE", "/api/manager/trainee/:uid/skip", roles=MANAGER)
def manager_unskip_delete(req, uid):
    return manager_unskip(req, uid)


@route("POST", "/api/manager/trainee/:uid/unskip", roles=MANAGER)
def manager_unskip(req, uid):
    """Undo a skip (same body as the skip): the tasks count again as the trainee's status says."""
    t = get_trainee(int_id(uid))
    rows, cid = skip_targets(req.json())
    ids = [r["id"] for r in rows]
    with db.tx() as c:
        n = c.execute("DELETE FROM skips WHERE user_id=? AND task_id IN (%s)" % ",".join("?" * len(ids)), [t["id"]] + ids).rowcount
        if n:
            db.notify(c, t["id"], "skip", "החופף ביטל את הפטור מ%s" % skip_what(rows, cid), "#/ch/%s" % (cid or rows[0]["chapter_id"]))
            db.audit(c, req.user, "skip.remove", {"trainee": t["id"], "tasks": ids, "chapter": cid}, req.ip)
    return {"ok": True, "removed": n, "plan": trainee_plan(t["id"])}


@route("PATCH", "/api/manager/trainee/:uid", roles=MANAGER)
def manager_trainee_update(req, uid):
    t = get_trainee(int(uid))
    b = req.json()
    sets, args = [], []
    if "start_date" in b:
        sets.append("start_date=?")
        args.append(parse_date(b["start_date"]))
    if "note" in b:
        sets.append("note=?")
        args.append(s(b["note"], 4000))
    if "topic_dates" in b:  # only the topics sent change; an empty date removes one
        new = b["topic_dates"]
        need(isinstance(new, dict), "topic_dates צריך להיות אובייקט")
        parts = {c["part"] or "" for c in outline_data()[1] if c["week"] is not None}
        dates = topic_dates(t)
        for part, day in new.items():
            need(part in parts, "אין נושא כזה", 404)
            day = parse_date(day)
            if day:
                dates[part] = day
            else:
                dates.pop(part, None)
        sets.append("topic_dates=?")
        args.append(json.dumps(dates, ensure_ascii=False))
    need(sets, "אין מה לעדכן")
    with db.tx() as c:
        c.execute("UPDATE users SET %s WHERE id=?" % ",".join(sets), args + [t["id"]])
        db.audit(c, req.user, "trainee.update", {"id": t["id"], "fields": [k for k in b if k in ("start_date", "note", "topic_dates")]}, req.ip)
    return {"ok": True}


@route("GET", "/api/activity", roles=MANAGER)
def activity(req):
    lim = 60
    items = []
    for r in db.q("""SELECT s.id,s.created_at at,u.display_name who,t.title,s.task_id FROM submissions s JOIN users u ON u.id=s.user_id
                     LEFT JOIN tasks t ON t.id=s.task_id ORDER BY s.id DESC LIMIT ?""", (lim,)):
        items.append({"at": r["at"], "kind": "submission", "who": r["who"], "text": "הגשה: %s" % (r["title"] or r["task_id"]), "link": "#/review/%d" % r["id"]})
    for r in db.q("""SELECT c.created_at at,u.display_name who,c.kind,c.submission_id,t.title,tr.display_name trainee FROM comments c
                     JOIN users u ON u.id=c.author_id JOIN submissions s ON s.id=c.submission_id JOIN users tr ON tr.id=s.user_id
                     LEFT JOIN tasks t ON t.id=s.task_id ORDER BY c.id DESC LIMIT ?""", (lim,)):
        what = {"review_approved": "אישור ההגשה של %s", "review_needs_work": "החזרה לתיקון להגשה של %s"}.get(r["kind"], "תגובה על ההגשה של %s")
        what = "תגובה על ההגשה" if r["who"] == r["trainee"] and r["kind"] not in ("review_approved", "review_needs_work") else what % r["trainee"]
        items.append({"at": r["at"], "kind": r["kind"], "who": r["who"], "text": what + (": " + r["title"] if r["title"] else ""),
                      "link": "#/review/%d" % r["submission_id"]})
    for r in db.q("""SELECT e.created_at, e.decided_at, e.status, e.user_id, e.chapter_id, u.display_name who, c.title
                     FROM exam_requests e JOIN users u ON u.id=e.user_id LEFT JOIN chapters c ON c.id=e.chapter_id
                     ORDER BY e.id DESC LIMIT ?""", (lim,)):
        link = "#/exam/%d/%s" % (r["user_id"], r["chapter_id"])
        items.append({"at": r["created_at"], "kind": "exam_request", "who": r["who"], "text": "בקשה למבחן: %s" % (r["title"] or r["chapter_id"]), "link": link})
        if r["decided_at"]:
            what = "עבר את %s" if r["status"] == "passed" else "חוזר על החומר לפני %s"
            items.append({"at": r["decided_at"], "kind": "exam_" + r["status"], "who": r["who"], "text": what % (r["title"] or r["chapter_id"]), "link": link})
    for r in db.q("""SELECT r.read_at at,u.display_name who,c.title,c.id FROM chapter_reads r JOIN users u ON u.id=r.user_id
                     JOIN chapters c ON c.id=r.chapter_id ORDER BY r.read_at DESC LIMIT ?""", (lim,)):
        items.append({"at": r["at"], "kind": "read", "who": r["who"], "text": "סיום קריאה: %s" % r["title"], "link": "#/ch/%s" % r["id"]})
    items.sort(key=lambda x: -x["at"])
    return {"items": items[:lim]}


# ---------- notifications ----------

@route("GET", "/api/notifications")
def notifications(req):
    return {"items": db.q("SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50", (req.user["id"],))}


@route("POST", "/api/notifications/read")
def notifications_read(req):
    ids = req.json().get("ids")
    need(ids is None or isinstance(ids, list), "ids צריך להיות רשימה")
    with db.tx() as c:
        if ids:
            ids = [int(i) for i in ids if not isinstance(i, bool) and str(i).isdigit() and len(str(i)) < 18][:200]
            if ids:
                c.execute("UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL AND id IN (%s)" % ",".join("?" * len(ids)),
                          [time.time(), req.user["id"]] + ids)
        else:
            c.execute("UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL", (time.time(), req.user["id"]))
    return {"ok": True}


# ---------- accounts: the manager opens and manages the trainees' accounts ----------

USERNAME = re.compile(r"^[A-Za-z0-9._-]{2,40}$")


@route("GET", "/api/users", roles=MANAGER)
def users(req):
    """The manager account(s) and the trainees. Mentor accounts from an older version are switched off and left out."""
    rows = db.q("SELECT * FROM users WHERE role IN ('admin','trainee') ORDER BY role, display_name")
    return {"items": [public_user(r, True) for r in rows]}


@route("POST", "/api/users", roles=MANAGER)
def user_create(req):
    """A new trainee. The manager types the password; nobody is asked to change it at first login."""
    b = req.json()
    username, name = s(b.get("username"), 40), s(b.get("display_name"), 80)
    need(b.get("role", "trainee") == "trainee", "אפשר לפתוח רק חשבונות של נחפפים")
    need(USERNAME.match(username), "שם משתמש: 2-40 תווים באנגלית, ספרות, נקודה, מקף או קו תחתון")
    need(name, "צריך שם תצוגה")
    pw = new_password(b.get("password"))
    need(not db.q1("SELECT 1 FROM users WHERE username=?", (username,)), "שם המשתמש תפוס")
    with db.tx() as c:
        cur = c.execute("""INSERT INTO users(username,display_name,role,pw_hash,must_change,start_date,note,created_at)
                           VALUES(?,?,'trainee',?,0,?,?,?)""",
                        (username, name, security.hash_password(pw), parse_date(b.get("start_date")), s(b.get("note"), 4000), time.time()))
        uid = cur.lastrowid
        db.audit(c, req.user, "user.create", {"id": uid, "username": username}, req.ip)
    return {"id": uid}


@route("PATCH", "/api/users/:uid", roles=MANAGER)
def user_update(req, uid):
    """Trainee: name, start date, active. The manager's own account: the name only."""
    u = get_user(int(uid))
    need(u["role"] == "trainee" or u["id"] == req.user["id"], "אין משתמש כזה", 404)
    b = req.json()
    sets, args = [], []
    if "display_name" in b:
        need(s(b["display_name"], 80), "צריך שם תצוגה")
        sets.append("display_name=?")
        args.append(s(b["display_name"], 80))
    if "active" in b:
        need(u["role"] == "trainee", "את חשבון המנהל אי אפשר להשבית")
        need(isinstance(b["active"], bool), "הערך של active צריך להיות true או false")
        sets.append("active=?")
        args.append(1 if b["active"] else 0)
    if "start_date" in b:
        need(u["role"] == "trainee", "תאריך התחלה יש רק לנחפף")
        sets.append("start_date=?")
        args.append(parse_date(b["start_date"]))
    need(sets, "אין מה לעדכן")
    with db.tx() as c:
        c.execute("UPDATE users SET %s WHERE id=?" % ",".join(sets), args + [u["id"]])
        if b.get("active") is False:
            security.drop_user_sessions(c, u["id"])
        db.audit(c, req.user, "user.update", {"id": u["id"], "fields": {k: b[k] for k in ("display_name", "active", "start_date") if k in b}}, req.ip)
    return {"ok": True}


@route("POST", "/api/users/:uid/password", roles=MANAGER)
def user_set_password(req, uid):
    """The manager sets a trainee's new password (forgotten password). The trainee is logged out everywhere."""
    u = get_trainee(int(uid))
    pw = new_password(req.json().get("password"))
    with db.tx() as c:
        c.execute("UPDATE users SET pw_hash=?, must_change=0 WHERE id=?", (security.hash_password(pw), u["id"]))
        security.drop_user_sessions(c, u["id"])
        db.audit(c, req.user, "user.reset_password", {"id": u["id"], "username": u["username"]}, req.ip)
    return {"ok": True}


# ---------- content import (admin) ----------

def _diff(content):
    old_ch = {r["id"] for r in db.q("SELECT id FROM chapters")}
    old_t = {r["id"] for r in db.q("SELECT id FROM tasks")}
    new_ch = {c["id"] for c in content["chapters"]}
    new_t = {t["id"] for t in content["tasks"]}
    gone_t = sorted(old_t - new_t)
    used = []
    if gone_t:
        marks = ",".join("?" * len(gone_t))
        used = [r["task_id"] for r in db.q("SELECT DISTINCT task_id FROM task_status WHERE task_id IN (%s)" % marks, gone_t)]
    return {"chapters_added": sorted(new_ch - old_ch), "chapters_removed": sorted(old_ch - new_ch),
            "tasks_added": sorted(new_t - old_t), "tasks_removed": gone_t, "removed_with_progress": used,
            "changed": _changed(content)}


def _changed(content):
    """What the manager reads before replacing the content: every new or edited chapter and task, in course order,
    with the lines that go out ("-") and come in ("+") as plain text. No lines: only the markup or a picture changed."""
    def lines(x, meta, htmls):
        out = ["%s: %s" % (k, x[k]) for k in meta if x.get(k) not in (None, "")]
        for h in htmls:
            out += [t for t in (sanitize.text(ln) for ln in h.split("\n")) if t]
        return out

    def chapter(c):
        meta = ("title", "part", "week", "minutes")
        return [c.get(k) for k in meta] + [c["html"]], lines(c, meta, [c["html"]])

    def task(t):
        meta = ("title", "chapter_id", "level", "kind", "mode", "scenario")
        hints = t["hints"] if isinstance(t["hints"], list) else json.loads(t["hints"] or "[]")
        htmls = [t["body_html"]] + [h["label"] + "\n" + h["html"] for h in hints] + [t["mentor_html"]]
        return [t.get(k) for k in meta] + htmls, lines(t, meta, htmls)

    out = []
    for kind, new, view in (("chapter", content["chapters"], chapter), ("task", content["tasks"], task)):
        old = {r["id"]: r for r in db.q("SELECT * FROM %ss" % kind)}
        for x in new:
            now, b = view(x)
            was, a = view(old[x["id"]]) if x["id"] in old else (None, [])
            if now == was:
                continue
            diff = []
            for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
                if op != "equal":
                    diff += [["-", ln] for ln in a[i1:i2]] + [["+", ln] for ln in b[j1:j2]]
            out.append({"type": kind, "id": x["id"], "title": x["title"], "new": was is None, "lines": diff})
    return out


CONTENT_ID = re.compile(r"^[A-Za-z0-9_.-]{1,80}$")
TASK_KINDS = ("task", "exam", "gameday_hands", "gameday_theory")


def _is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def _opt_int(v, what):
    need(v is None or (_is_int(v) and 0 <= v < 100000), "%s צריך להיות מספר" % what)
    return v


def _validate_content(content):
    """Check the shape and types of imported content, and sanitise every piece of HTML in it."""
    need(isinstance(content, dict) and isinstance(content.get("chapters"), list) and isinstance(content.get("tasks"), list),
         "מבנה תוכן לא תקין: צריך chapters ו-tasks")
    need(content["chapters"], "לא נמצאו פרקים בקובץ")
    ids, tids = set(), set()
    for c in content["chapters"]:
        need(isinstance(c, dict) and all(k in c for k in ("id", "ord", "part", "title", "html")), "פרק חסר שדות חובה")
        need(isinstance(c["id"], str) and CONTENT_ID.match(c["id"]), "מזהה פרק לא תקין")
        need(c["id"] not in ids, "מזהה פרק כפול: %s" % c["id"])
        need(_is_int(c["ord"]) and all(isinstance(c[k], str) for k in ("part", "title", "html")),
             "פרק %s: שדות מסוג לא נכון" % c["id"])
        ids.add(c["id"])
        c["title"], c["part"] = c["title"].strip()[:200], c["part"].strip()[:200]
        c["html"] = sanitize.clean(c["html"])
        c["week"] = _opt_int(c.get("week"), "שבוע")
        c["minutes"] = _opt_int(c.get("minutes"), "זמן קריאה")
    for t in content["tasks"]:
        need(isinstance(t, dict) and all(k in t for k in ("id", "chapter_id", "ord", "level", "title", "body_html")),
             "משימה חסרה שדות חובה")
        need(isinstance(t["id"], str) and CONTENT_ID.match(t["id"]), "מזהה משימה לא תקין")
        need(t["id"] not in tids, "מזהה משימה כפול: %s" % t["id"])
        tids.add(t["id"])
        need(isinstance(t["chapter_id"], str) and t["chapter_id"] in ids, "משימה %s מפנה לפרק שלא קיים" % t["id"])
        need(_is_int(t["ord"]) and _is_int(t["level"]) and isinstance(t["title"], str) and isinstance(t["body_html"], str)
             and isinstance(t.get("mentor_html") or "", str), "משימה %s: שדות מסוג לא נכון" % t["id"])
        t["title"] = t["title"].strip()[:300]
        t["body_html"] = sanitize.clean(t["body_html"])
        t["mentor_html"] = sanitize.clean(t.get("mentor_html") or "")
        hints = t.get("hints") or []
        need(isinstance(hints, list) and all(isinstance(h, dict) and isinstance(h.get("html") or "", str) for h in hints),
             "משימה %s: רמזים לא תקינים" % t["id"])
        t["hints"] = [{"label": s(h.get("label"), 80) or "רמז", "html": sanitize.clean(h.get("html") or "")} for h in hints]
        t["kind"] = t.get("kind") or "task"
        need(t["kind"] in TASK_KINDS, "משימה %s: סוג לא מוכר" % t["id"])
        mode = t.get("mode")
        need(mode is None or (isinstance(mode, str) and len(mode) <= 20), "משימה %s: mode לא תקין" % t["id"])
        t["kind"] = importer.exam_kind(t)  # mode "exam" marks a mentor exam; an optional part stays a task
        sc = t.get("scenario")
        need(sc is None or (isinstance(sc, str) and sc in gd_scenarios.BY_KEY), "תרחיש לא מוכר: %s" % sc)
        t["scenario"] = sc
    weeks = content.get("weeks") or []
    need(isinstance(weeks, list), "weeks צריך להיות רשימה")
    seen = set()
    for w in weeks:
        need(isinstance(w, dict) and _is_int(w.get("ord")) and w["ord"] not in seen and isinstance(w.get("label"), str)
             and isinstance(w.get("descr", ""), str), "שבוע לא תקין ברשימת השבועות")
        seen.add(w["ord"])
        w["label"], w["descr"] = w["label"][:200], (w.get("descr") or "")[:500]
    content["weeks"] = weeks
    return content


@route("POST", "/api/admin/import", roles=("admin",))
def admin_import(req):
    b = req.json()
    if b.get("html"):
        raw = b["html"]
        need(isinstance(raw, str), "html צריך להיות טקסט")
        try:
            content = importer.parse(raw)
        except importer.ImportError_ as e:
            raise HttpError(400, str(e))
        except (KeyError, IndexError, AttributeError, TypeError, ValueError):
            raise HttpError(400, "הקובץ לא במבנה של עמוד החפיפה (רשימת הפרקים או השבועות לא תקינה)")
        except RecursionError:  # absurdly deep nesting
            raise HttpError(400, "הקובץ מקונן לעומק רב מדי")
        source = "html"
    else:
        content = b.get("content")
        raw = json.dumps(content, ensure_ascii=False, sort_keys=True)
        source = "json"
    content = _validate_content(content)
    out = {"stats": _stats(content), "diff": _diff(content), "applied": False}
    if b.get("apply"):
        _apply(req, content, source, raw)
        out["applied"] = True
    return out


def _stats(content):
    stats = content.get("stats") if isinstance(content.get("stats"), dict) else {}
    return dict(stats, chapters=len(content["chapters"]), tasks=len(content["tasks"]),
                exams=sum(1 for t in content["tasks"] if t["kind"] == "exam"))


def _apply(req, content, source, raw, draft_rows=None):
    info = {"at": time.time(), "by": req.user["display_name"], "source": source,
            "sha256": hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16], "stats": _stats(content)}
    with db.tx() as c:
        importer.store(c, content)
        db.set_setting(c, "content_info", info)
        db.audit(c, req.user, "content.import", info, req.ip)
        if draft_rows is not None:
            drafts.clear(c, draft_rows)


@route("GET", "/api/admin/export", roles=("admin",))
def admin_export(req):
    body = json.dumps(dict({"format": "onboarding-content/1"}, **drafts.live_content()), ensure_ascii=False, indent=1).encode("utf-8")
    return Raw(body, "application/json; charset=utf-8", {"Content-Disposition": "attachment; filename=content.json"})


# ---------- Claude Code: its key, and the course changes it prepared ----------

def _draft_view(co):
    """(content, raw, view): the course as it would be with the draft, and what the manager sees of it."""
    content, problems = co.load()
    if problems:
        return None, "", {"count": len(co.rows), "problems": problems}
    raw = json.dumps(content, ensure_ascii=False, sort_keys=True)
    return content, raw, {"count": len(co.rows), "problems": [], "diff": _diff(content),
                          "digest": hashlib.sha256(raw.encode("utf-8")).hexdigest()}


@route("GET", "/api/admin/draft", roles=("admin",))
def admin_draft(req):
    if not drafts.rows():
        return {"count": 0}
    with drafts.course() as co:
        return _draft_view(co)[2]


@route("POST", "/api/admin/draft", roles=("admin",))
def admin_draft_apply(req):
    """Approve exactly what was on the screen: `digest` is of the course with the draft, as it was shown."""
    with drafts.course() as co:
        content, raw, view = _draft_view(co)
        need(co.rows and content, "אין שינויים שאפשר לאשר")
        need(req.json().get("digest") == view["digest"], "השינויים התעדכנו אחרי שפתחת את הדף. עוברים עליהם שוב.", 409)
        _apply(req, content, "draft", raw, co.rows)
    return {"ok": True}


@route("DELETE", "/api/admin/draft", roles=("admin",))
def admin_draft_drop(req):
    with drafts.lock, db.tx() as c:
        drafts.clear(c)
        db.audit(c, req.user, "content.draft_drop", {}, req.ip)
    return {"ok": True}


@route("GET", "/api/admin/mcp", roles=("admin",))
def mcp_state(req):
    saved = db.get_setting("mcp_key")
    return {"on": bool(saved), "at": saved and saved["at"]}


@route("POST", "/api/admin/mcp", roles=("admin",))
def mcp_new_key(req):
    """A new key replaces the old one. It is shown once; only its hash is kept."""
    with db.tx() as c:
        key = mcp.new_key(c)
        db.audit(c, req.user, "mcp.key_new", {}, req.ip)
    return {"key": key}


@route("DELETE", "/api/admin/mcp", roles=("admin",))
def mcp_off(req):
    with db.tx() as c:
        c.execute("DELETE FROM settings WHERE key='mcp_key'")
        db.audit(c, req.user, "mcp.key_off", {}, req.ip)
    return {"ok": True}


@route("GET", "/api/admin/audit", roles=("admin",))
def admin_audit(req):
    before = int(req.query.get("before") or 0) or 2 ** 62
    action = s(req.query.get("action"), 60)
    if action:
        rows = db.q("SELECT * FROM audit_log WHERE id<? AND action LIKE ? ORDER BY id DESC LIMIT 100", (before, action + "%"))
    else:
        rows = db.q("SELECT * FROM audit_log WHERE id<? ORDER BY id DESC LIMIT 100", (before,))
    for r in rows:
        r["detail"] = json.loads(r["detail"] or "{}")
    return {"items": rows}


# ---------- lab targets and settings (admin) ----------

TARGET_NAME = re.compile(r"^[A-Za-z0-9_.-]{2,64}$")


def _glob_literal(p):
    """The characters of an fnmatch pattern that only match themselves (not * ? or a [...] class).
    Parsed the way fnmatch does: "[!]]" and "[]]" are classes, a "[" with no closing "]" is literal."""
    out, i, n = [], 0, len(p)
    while i < n:
        c = p[i]
        i += 1
        if c in "*?":
            continue
        if c == "[":
            j = i
            if j < n and p[j] == "!":
                j += 1
            if j < n and p[j] == "]":
                j += 1
            while j < n and p[j] != "]":
                j += 1
            if j < n:
                i = j + 1
                continue
        out.append(c)
    return "".join(out)


def _target_payload(b, existing=None):
    e = existing or {}
    name = s(b.get("name", e.get("name")), 64)
    kind = b.get("kind", e.get("kind"))
    url = s(b.get("base_url", e.get("base_url")), 300).rstrip("/")
    ident = s(b.get("identity", e.get("identity")), 200)
    ref = s(b.get("secret_ref", e.get("secret_ref")), 63)
    opts = b.get("options", e.get("options") or {})
    allowed = b.get("allowed_objects", e.get("allowed_objects") or [])
    need(TARGET_NAME.match(name), "שם target: אנגלית, ספרות, נקודה, מקף, קו תחתון")
    need(kind in gd_drivers.DRIVERS, "סוג מערכת לא מוכר")
    need(re.match(r"^https://[A-Za-z0-9.-]+(:\d{1,5})?(/[A-Za-z0-9._/-]*)?$", url), "הכתובת צריכה להיות https://host[:port]")
    need(ident, "צריך זהות מערכת (מה שהמערכת מדווחת על עצמה)")
    need(re.match(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$", ref), "secret_ref: שם של Secret ב-OpenShift (אותיות קטנות, ספרות ומקף)")
    need(isinstance(opts, dict), "options צריך להיות אובייקט")
    if isinstance(allowed, str):
        allowed = [x.strip() for x in allowed.splitlines() if x.strip()]
    need(isinstance(allowed, list) and all(isinstance(x, str) and "=" in x for x in allowed),
         "allow list: שורה לכל ערך מותר, בצורה field=pattern")
    for line in allowed:
        k, v = line.split("=", 1)
        literal = _glob_literal(v.strip())  # "?*", "[a-z]*" or "[!]]*" match everything too
        need(k.strip(), "allow list: שורה לכל ערך מותר, בצורה field=pattern")
        need(literal, "השורה %s מתירה הכל. כל שורה צריכה לצמצם לאובייקט מסוים." % line)
    return {"name": name, "kind": kind, "base_url": url, "identity": ident, "secret_ref": ref,
            "options": json.dumps(opts, ensure_ascii=False), "allowed_objects": json.dumps(allowed, ensure_ascii=False),
            "enabled": 1 if b.get("enabled", e.get("enabled", 1)) else 0}


def _one_target_per_system(p, own_id=0):
    """Two enabled targets for one system would each get their own lock and their own fault slot,
    so a second break (or a restore over a restore) could run on the same object."""
    if p["enabled"]:
        other = db.q1("SELECT name FROM lab_targets WHERE kind=? AND identity=? COLLATE NOCASE AND enabled=1 AND id<>?",
                      (p["kind"], p["identity"], own_id))
        need(not other, "ה-target %s כבר מוגדר לאותה מערכת (אותה זהות). target אחד לכל מערכת." % (other or {}).get("name"))


def _target_out(t):
    t = dict(t)
    t["options"] = json.loads(t["options"] or "{}")
    t["allowed_objects"] = json.loads(t["allowed_objects"] or "[]")
    return t


@route("GET", "/api/admin/targets", roles=("admin",))
def targets_list(req):
    return {"items": [_target_out(t) for t in db.q("SELECT * FROM lab_targets ORDER BY name")],
            "kinds": [{"kind": k, "label": gd_drivers.KIND_LABELS.get(k, k), "identity": gd_drivers.IDENTITY_HINT.get(k, "")}
                      for k in gd_drivers.DRIVERS],
            "apply_enabled": gd_runner.apply_enabled(), "secrets_dir": gd_runner.secrets_dir(),
            "deny_list": db.get_setting("deny_list", []),
            "deny_env": [x for x in os.environ.get("GAMEDAY_DENY", "").split(",") if x.strip()]}


@route("POST", "/api/admin/targets", roles=("admin",))
def target_create(req):
    p = _target_payload(req.json())
    need(not db.q1("SELECT 1 FROM lab_targets WHERE name=?", (p["name"],)), "השם תפוס")
    _one_target_per_system(p)
    with db.tx() as c:
        cur = c.execute("""INSERT INTO lab_targets(name,kind,base_url,identity,secret_ref,options,allowed_objects,enabled,created_at,updated_at)
                           VALUES(?,?,?,?,?,?,?,?,?,?)""", (p["name"], p["kind"], p["base_url"], p["identity"], p["secret_ref"],
                                                           p["options"], p["allowed_objects"], p["enabled"], time.time(), time.time()))
        db.audit(c, req.user, "target.create", {"id": cur.lastrowid, **{k: p[k] for k in ("name", "kind", "base_url", "identity")}}, req.ip)
    return {"id": cur.lastrowid}


@route("PATCH", "/api/admin/targets/:tid", roles=("admin",))
def target_update(req, tid):
    t = db.q1("SELECT * FROM lab_targets WHERE id=?", (int(tid),))
    need(t, "אין target כזה", 404)
    p = _target_payload(req.json(), _target_out(t))
    need(not db.q1("SELECT 1 FROM lab_targets WHERE name=? AND id<>?", (p["name"], t["id"])), "השם תפוס")
    _one_target_per_system(p, t["id"])
    if p["kind"] != t["kind"]:
        need(not db.q1("SELECT 1 FROM faults WHERE target_id=?", (t["id"],)), "יש תקלה פתוחה על ה-target. משחזרים לפני שמשנים סוג.")
    with db.tx() as c:
        c.execute("""UPDATE lab_targets SET name=?,kind=?,base_url=?,identity=?,secret_ref=?,options=?,allowed_objects=?,enabled=?,updated_at=?
                     WHERE id=?""", (p["name"], p["kind"], p["base_url"], p["identity"], p["secret_ref"], p["options"],
                                     p["allowed_objects"], p["enabled"], time.time(), t["id"]))
        db.audit(c, req.user, "target.update", {"id": t["id"], "name": p["name"], "allowed_objects": json.loads(p["allowed_objects"]),
                                                "enabled": p["enabled"]}, req.ip)
    return {"ok": True}


@route("DELETE", "/api/admin/targets/:tid", roles=("admin",))
def target_delete(req, tid):
    t = db.q1("SELECT * FROM lab_targets WHERE id=?", (int(tid),))
    need(t, "אין target כזה", 404)
    need(not db.q1("SELECT 1 FROM faults WHERE target_id=?", (t["id"],)), "יש תקלה פתוחה על ה-target. משחזרים קודם.")
    with db.tx() as c:
        if db.q1("SELECT 1 FROM gameday_runs WHERE target_id=?", (t["id"],)) or db.q1("SELECT 1 FROM drills WHERE target_id=?", (t["id"],)):
            c.execute("UPDATE lab_targets SET enabled=0, updated_at=? WHERE id=?", (time.time(), t["id"]))
            db.audit(c, req.user, "target.disable", {"id": t["id"], "name": t["name"], "reason": "has history"}, req.ip)
            return {"ok": True, "disabled_instead": True}
        c.execute("DELETE FROM lab_targets WHERE id=?", (t["id"],))
        db.audit(c, req.user, "target.delete", {"id": t["id"], "name": t["name"]}, req.ip)
    return {"ok": True}


@route("POST", "/api/admin/targets/:tid/probe", roles=("admin",))
def target_probe(req, tid):
    try:
        return gd_runner.identity_probe(req.user, int(tid), req.ip)
    except Refused as e:
        raise HttpError(400, str(e))


@route("PUT", "/api/admin/deny", roles=("admin",))
def deny_update(req):
    items = req.json().get("items")
    if isinstance(items, str):
        items = [x.strip() for x in items.splitlines()]
    need(isinstance(items, list), "רשימה לא תקינה")
    items = [s(x, 120) for x in items if s(x, 120)]
    with db.tx() as c:
        db.set_setting(c, "deny_list", items)
        db.audit(c, req.user, "deny_list.update", {"items": items}, req.ip)
    return {"ok": True}


# ---------- game day ----------

def run_out(r, full=False):
    t = db.q1("SELECT name,kind FROM lab_targets WHERE id=?", (r["target_id"],))
    u = db.q1("SELECT display_name FROM users WHERE id=?", (r["user_id"],))
    sc = gd_scenarios.BY_KEY.get(r["scenario"])
    o = {k: r[k] for k in ("id", "scenario", "action", "mode", "target_id", "status", "created_at", "finished_at", "drill_id", "dry_run_id")}
    o.update({"params": json.loads(r["params"] or "{}"), "target": t and t["name"], "user": u and u["display_name"],
              "title": sc.title if sc else r["scenario"]})
    if full:
        o["output"] = json.loads(r["output"] or "[]")
        if sc:
            o["confirm_field"] = sc.confirm
            o["confirm_value"] = o["params"].get(sc.confirm, "")
    return o


@route("GET", "/api/gameday", roles=MANAGER)
def gameday(req):
    scs = []
    for sc in gd_scenarios.ALL:
        p = gd_scenarios.public(sc)
        t = db.q1("SELECT title,chapter_id FROM tasks WHERE id=?", (sc.task_id,))
        p["task_title"] = t and t["title"]
        p["kind_label"] = gd_drivers.KIND_LABELS.get(sc.kind, sc.kind)
        scs.append(p)
    targets = [{"id": t["id"], "name": t["name"], "kind": t["kind"], "allowed_objects": json.loads(t["allowed_objects"])}
               for t in db.q("SELECT * FROM lab_targets WHERE enabled=1 ORDER BY name")]
    faults = []
    for f in db.q("SELECT * FROM faults ORDER BY created_at"):
        r = db.q1("SELECT * FROM gameday_runs WHERE id=?", (f["break_run_id"],))
        o = run_out(r)
        o["object_key"] = f["object_key"]
        o["break_run_id"] = f["break_run_id"]
        o["since"] = f["created_at"]
        faults.append(o)
    runs = [run_out(r) for r in db.q("SELECT * FROM gameday_runs ORDER BY id DESC LIMIT 30")]
    # only lab drills are started by the mentor; SANset practice (gameday_theory) the trainee opens alone
    tasks = [dict(t) for t in db.q("""SELECT t.id,t.title,t.kind,t.scenario FROM tasks t JOIN chapters ch ON ch.id=t.chapter_id
                                     WHERE t.kind='gameday_hands' AND t.scenario IS NOT NULL ORDER BY ch.ord,t.ord""")]
    return {"apply_enabled": gd_runner.apply_enabled(), "scenarios": scs, "targets": targets, "faults": faults, "runs": runs,
            "tasks": tasks}


@route("POST", "/api/gameday/plan", roles=MANAGER)
def gameday_plan(req):
    b = req.json()
    drill = b.get("drill_id")
    target_id = int_id(b.get("target_id"), "target")
    params = b.get("params") or {}
    need(isinstance(params, dict), "params צריך להיות אובייקט")
    need(b.get("action") in ("break", "restore"), "פעולה לא מוכרת")
    if drill is not None:
        drill = int_id(drill, "תרגיל")
        d = db.q1("SELECT * FROM drills WHERE id=?", (drill,))
        need(d and d["state"] in ("planned", "live", "solved"), "התרגיל לא קיים או כבר נסגר")
        need(d["scenario"] == s(b.get("scenario"), 80) and d["target_id"] == target_id,
             "התרגיל מוגדר לתרחיש אחר או ל-target אחר")
    try:
        rid = gd_runner.plan(req.user, s(b.get("scenario"), 80), b.get("action"), target_id,
                             params, drill, req.ip)
    except Refused as e:
        raise HttpError(400, str(e))
    return run_out(db.q1("SELECT * FROM gameday_runs WHERE id=?", (rid,)), full=True)


@route("POST", "/api/gameday/apply", roles=MANAGER)
def gameday_apply(req):
    b = req.json()
    dry = b.get("dry_run_id")
    try:
        rid = gd_runner.apply(req.user, int_id(dry, "dry run") if dry else 0, b.get("confirm"), req.ip)
    except Refused as e:
        with db.tx() as c:
            db.audit(c, req.user, "gameday.apply.refused", {"dry_run": dry if isinstance(dry, (int, str)) else None,
                                                            "reason": str(e)}, req.ip)
        raise HttpError(400, str(e))
    return run_out(db.q1("SELECT * FROM gameday_runs WHERE id=?", (rid,)), full=True)


@route("POST", "/api/gameday/faults/:rid/dismiss", roles=MANAGER)
def fault_dismiss(req, rid):
    """The manager restored by hand (or the lab was rebuilt): close the fault without running anything."""
    f = db.q1("SELECT * FROM faults WHERE break_run_id=?", (int_id(rid, "הרצה"),))
    need(f, "אין תקלה פתוחה כזו", 404)
    note = s(req.json().get("note"), 300)
    need(note, "כותבים בקצרה מה נעשה במעבדה")
    # a break or restore still running on this target holds its lock: closing the fault under it
    # would let its end state disagree with the lab (or let a second break start)
    lock = gd_runner.target_lock(f["target_id"])
    need(lock.acquire(blocking=False), "רצה עכשיו פעולה על ה-target. מחכים שתסתיים ואז סוגרים.", 409)
    try:
        run = db.q1("SELECT * FROM gameday_runs WHERE id=?", (f["break_run_id"],))
        need(not run or run["status"] != "running", "ה-break עדיין רץ. מחכים שיסתיים.", 409)
        with db.tx() as c:
            cur = c.execute("DELETE FROM faults WHERE break_run_id=?", (f["break_run_id"],))
            need(cur.rowcount == 1, "התקלה כבר נסגרה", 404)
            if run and run["drill_id"]:
                c.execute("""UPDATE drills SET state=CASE WHEN state='solved' AND result IS NOT NULL THEN 'closed' ELSE 'restored' END,
                             ended_at=COALESCE(ended_at, ?) WHERE id=? AND state IN ('live','solved')""",
                          (time.time(), run["drill_id"]))
            db.audit(c, req.user, "gameday.fault.dismiss", {"run": f["break_run_id"], "scenario": f["scenario"],
                                                            "target_id": f["target_id"], "note": note}, req.ip)
    finally:
        lock.release()
    return {"ok": True}


@route("GET", "/api/gameday/runs/:rid", roles=MANAGER)
def gameday_run(req, rid):
    r = db.q1("SELECT * FROM gameday_runs WHERE id=?", (int_id(rid, "הרצה"),))
    need(r, "אין הרצה כזו", 404)
    return run_out(r, full=True)


@route("GET", "/api/gameday/runs", roles=MANAGER)
def gameday_runs(req):
    before = int(req.query.get("before") or 0) or 2 ** 62
    return {"items": [run_out(r) for r in db.q("SELECT * FROM gameday_runs WHERE id<? ORDER BY id DESC LIMIT 100", (before,))]}


# ---------- drills ----------

def drill_out(d, staff):
    t = db.q1("SELECT id,title,body_html,kind,scenario,chapter_id FROM tasks WHERE id=?", (d["task_id"],))
    tr = db.q1("SELECT id,display_name FROM users WHERE id=?", (d["trainee_id"],))
    o = {k: d[k] for k in ("id", "task_id", "state", "created_at", "started_at", "ended_at", "trainee_id")}
    o["title"] = t and t["title"]
    if not staff and d["state"] == "live":
        # some drill titles name the cause; the trainee sees it once the drill is solved
        o["title"] = "תרגיל תקלה"
    o["body_html"] = t and t["body_html"]
    o["chapter_id"] = t and t["chapter_id"]
    o["trainee"] = tr and tr["display_name"]
    if staff:
        o["scenario"] = d["scenario"]  # names the fault: never to the trainee
        o["outcome"] = d["outcome"]
        o["target_id"] = d["target_id"]
        o["params"] = json.loads(d["params"] or "{}")
        tg = d["target_id"] and db.q1("SELECT name FROM lab_targets WHERE id=?", (d["target_id"],))
        o["target"] = tg and tg["name"]
        o["fault_open"] = bool(d["scenario"] and d["target_id"] and gd_runner.open_fault(d["scenario"], d["target_id"]))
        o["runs"] = [run_out(r) for r in db.q("SELECT * FROM gameday_runs WHERE drill_id=? ORDER BY id DESC", (d["id"],))]
        o["result"] = d["result"]
        sc = gd_scenarios.BY_KEY.get(d["scenario"] or "")
        if sc:
            # what the drill page needs to break and restore on one screen
            o["sc"] = dict(gd_scenarios.public(sc), kind_label=gd_drivers.KIND_LABELS.get(sc.kind, sc.kind))
            o["apply_enabled"] = gd_runner.apply_enabled()
            # the values of the last break of this scenario on this target, so the mentor fills the form once
            last = db.q1("""SELECT params FROM gameday_runs WHERE scenario=? AND target_id=? AND action='break' AND status='ok'
                            ORDER BY id DESC LIMIT 1""", (d["scenario"], d["target_id"]))
            o["last_params"] = json.loads(last["params"]) if last else {}
    sub = db.q1("SELECT id,status FROM submissions WHERE user_id=? AND task_id=? AND created_at>=? ORDER BY id DESC LIMIT 1",
                (d["trainee_id"], d["task_id"], d["created_at"]))
    o["submission"] = sub
    return o


@route("GET", "/api/drills")
def drills(req):
    staff = is_manager(req.user)
    if staff:
        rows = db.q("SELECT * FROM drills ORDER BY CASE state WHEN 'live' THEN 0 WHEN 'planned' THEN 1 WHEN 'solved' THEN 2 ELSE 3 END, id DESC LIMIT 100")
    else:
        rows = db.q("SELECT * FROM drills WHERE trainee_id=? AND started_at IS NOT NULL ORDER BY id DESC", (req.user["id"],))
    return {"items": [drill_out(d, staff) for d in rows]}


@route("GET", "/api/drills/:did")
def drill(req, did):
    d = db.q1("SELECT * FROM drills WHERE id=?", (int(did),))
    staff = is_manager(req.user)
    need(d and (staff or (d["trainee_id"] == req.user["id"] and d["started_at"] is not None)), "אין תרגיל כזה", 404)
    return drill_out(d, staff)


@route("POST", "/api/drills", roles=MANAGER)
def drill_create(req):
    b = req.json()
    tr = get_trainee(int_id(b.get("trainee_id"), "נחפף"))
    t = db.q1("SELECT * FROM tasks WHERE id=?", (s(b.get("task_id"), 80),))
    need(t and t["kind"] in ("gameday_hands", "gameday_theory"), "צריך לבחור תרחיש GameDay מהתוכן")
    need(t["kind"] == "gameday_hands" and t["scenario"], "תרגול SANset לא צריך הפעלה: הנחפף פותח אותו לבד בפרק GameDay.")
    target_id = b.get("target_id")
    if t["scenario"]:
        need(target_id, "התרחיש הזה שובר משהו במעבדה, צריך לבחור target")
        target_id = int_id(target_id, "target")
        tg = db.q1("SELECT * FROM lab_targets WHERE id=? AND enabled=1", (target_id,))
        need(tg, "ה-target לא קיים או מושבת")
        sc = gd_scenarios.BY_KEY.get(t["scenario"])
        need(sc, "התרחיש של המשימה הזו לא קיים בגרסה הזו")
        need(tg["kind"] == sc.kind, "ה-target לא מתאים לסוג התרחיש")
    with db.tx() as c:
        cur = c.execute("""INSERT INTO drills(trainee_id,mentor_id,task_id,scenario,target_id,params,state,created_at)
                           VALUES(?,?,?,?,?,?,?,?)""", (tr["id"], req.user["id"], t["id"], t["scenario"],
                                                       int(target_id) if (t["scenario"] and target_id) else None, "{}", "planned", time.time()))
        db.audit(c, req.user, "drill.create", {"id": cur.lastrowid, "trainee": tr["username"], "task": t["id"]}, req.ip)
    return {"id": cur.lastrowid}


@route("POST", "/api/drills/:did/state", roles=MANAGER)
def drill_state(req, did):
    d = db.q1("SELECT * FROM drills WHERE id=?", (int(did),))
    need(d, "אין תרגיל כזה", 404)
    b = req.json()
    new = b.get("state")
    outcome = text_field(b.get("outcome"), "התוצאה")[:4000]
    allowed = {"planned": ("live", "closed"), "live": ("solved", "closed"), "solved": ("closed", "live"), "restored": ("closed",), "closed": ()}
    need(new in allowed.get(d["state"], ()), "אי אפשר לעבור מ-%s ל-%s" % (d["state"], new))
    if new == "live":
        # with real apply off, the manager breaks the lab by hand and starts the drill here
        need(not d["scenario"] or d["state"] == "solved" or not gd_runner.apply_enabled(),
             "בתרחיש עם סקריפט, התרגיל מתחיל כשה-break מצליח. מריצים אותו ממסך GameDay.")
    if new == "closed" and d["scenario"] and d["target_id"] and gd_runner.open_fault(d["scenario"], d["target_id"]):
        raise HttpError(400, "התקלה עדיין פתוחה במעבדה. מריצים restore לפני שסוגרים את התרגיל.")
    tm = time.time()
    with db.tx() as c:
        if new == "live":
            c.execute("UPDATE drills SET state='live', started_at=COALESCE(started_at,?) WHERE id=?", (tm, d["id"]))
            if d["state"] == "planned":
                db.notify(c, d["trainee_id"], "drill", "תרגיל GameDay התחיל: יש תקלה לחקור", "#/drill/%d" % d["id"])
        elif new == "solved":
            c.execute("UPDATE drills SET state='solved', ended_at=?, outcome=? WHERE id=?", (tm, outcome, d["id"]))
        else:
            c.execute("UPDATE drills SET state='closed', ended_at=COALESCE(ended_at,?), outcome=CASE WHEN ?<>'' THEN ? ELSE outcome END WHERE id=?",
                      (tm, outcome, outcome, d["id"]))
        db.audit(c, req.user, "drill.state", {"id": d["id"], "from": d["state"], "to": new}, req.ip)
    return {"ok": True}


@route("POST", "/api/drills/:did/end", roles=MANAGER)
def drill_end(req, did):
    """One click: the trainee solved it or not. With the lab already restored (or nothing to restore) the drill
    closes; while the fault is still open it waits as ended (state solved), and a successful restore closes it."""
    d = db.q1("SELECT * FROM drills WHERE id=?", (int_id(did, "תרגיל"),))
    need(d, "אין תרגיל כזה", 404)
    b = req.json()
    result = b.get("result")
    need(result in ("solved", "unsolved"), "בוחרים נפתר או לא נפתר")
    need(d["state"] in ("live", "solved", "restored"), "התרגיל עוד לא התחיל או שכבר נסגר")
    outcome = text_field(b.get("outcome"), "התוצאה")[:4000]
    fault = bool(d["scenario"] and d["target_id"] and gd_runner.open_fault(d["scenario"], d["target_id"]))
    new = "solved" if fault else "closed"
    with db.tx() as c:
        c.execute("""UPDATE drills SET state=?, result=?, ended_at=COALESCE(ended_at,?),
                     outcome=CASE WHEN ?<>'' THEN ? ELSE outcome END WHERE id=?""",
                  (new, result, time.time(), outcome, outcome, d["id"]))
        db.audit(c, req.user, "drill.end", {"id": d["id"], "from": d["state"], "to": new, "result": result}, req.ip)
    return {"ok": True, "state": new}
