"""Runs game day scenarios with every guard in front of them.

Order of checks for an apply:
  1. caller is the manager (role admin);
  2. the server has GAMEDAY_APPLY_ENABLED=true (default false: dry runs only);
  3. a successful dry run of exactly the same scenario, action, target and values exists,
     made by the same person in the last 15 minutes, and was not used before;
  4. the person typed the object's name to confirm;
  5. target still enabled, kind matches, not on the deny list, every object value matches
     the target's allow list (checked again, the admin may have changed it);
  6. one fault at a time per scenario and target: break refuses while a fault is open,
     restore needs the open fault and uses the values saved by break;
  7. live identity check: the system's own name/ID must equal the target's configured identity,
     and must not match the deny list;
then the scenario's own guards run before any change. Everything is written to the audit log.
"""
import fnmatch
import hashlib
import json
import os
import threading
import time
import traceback
from urllib.parse import urlparse

from .. import db
from . import drivers, scenarios
from .scenarios import Refused
from .transport import HttpTransport, LabError, read_secret

DRY_RUN_TTL = 15 * 60
_target_locks = {}
_locks_guard = threading.Lock()


def apply_enabled():
    return os.environ.get("GAMEDAY_APPLY_ENABLED", "false").lower() == "true"


def secrets_dir():
    return os.environ.get("GAMEDAY_SECRETS_DIR", "/var/run/secrets/gameday")


def deny_list():
    env = [x.strip() for x in os.environ.get("GAMEDAY_DENY", "").split(",") if x.strip()]
    return [x for x in env + (db.get_setting("deny_list", []) or []) if x]


def _denied(values):
    """A deny entry with * ? or [ is a wildcard over the whole value; any other entry blocks
    every value that contains it (so "prod" blocks "lab-prod-01" too)."""
    for pat in deny_list():
        p = pat.lower()
        wild = any(ch in p for ch in "*?[")
        for v in values:
            if not v:
                continue
            val = str(v).lower()
            if (fnmatch.fnmatchcase(val, p) if wild else p in val):
                return pat
    return None


class Log:
    def __init__(self):
        self.lines = []

    def _add(self, k, text, data=None):
        line = {"k": k, "t": str(text), "at": time.time()}
        if data is not None:
            line["d"] = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=1)
            line["d"] = line["d"][:6000]
        self.lines.append(line)

    def read(self, t, d=None):
        self._add("read", t, d)

    def change(self, t):
        self._add("change", t)

    def verify(self, t, d=None):
        self._add("verify", t, d)

    def info(self, t):
        self._add("info", t)

    def warn(self, t):
        self._add("warn", t)

    def guard(self, t):
        self._add("guard", t)

    def error(self, t):
        self._add("error", t)


def digest(scenario, action, target_id, params):
    s = json.dumps([scenario, action, target_id, params], sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(s.encode()).hexdigest()


def target(target_id):
    t = db.q1("SELECT * FROM lab_targets WHERE id=?", (target_id,))
    if t:
        t["options"] = json.loads(t["options"] or "{}")
        t["allowed_objects"] = json.loads(t["allowed_objects"] or "[]")
    return t


def allow_rules(t):
    """{field: [glob, ...]} from the target's 'field=pattern' allow list lines."""
    rules = {}
    for line in t["allowed_objects"]:
        if "=" in line:
            k, v = line.split("=", 1)
            rules.setdefault(k.strip(), []).append(v.strip())
    return rules


def lab_name_check(t, field):
    """A check for names the scenario finds on the system (a parent SG, a masking view): they must
    match the same allow list lines as the object field, and no deny list line. Returns a function
    name -> None when allowed, else the reason (Hebrew)."""
    pats = allow_rules(t).get(field) or []

    def check(name):
        if not any(fnmatch.fnmatchcase(name, p) for p in pats):
            return "לא תואם ל-allow list של %s (%s)" % (field, ", ".join(pats) or "ריק")
        pat = _denied([name])
        if pat:
            return "תואם לשורה ברשימת החסימה (%s)" % pat
        return None
    return check


def check_allowlist(sc, t, params):
    """Each object value must match a 'field=pattern' line of the target's allow list."""
    rules = allow_rules(t)
    for x in sc.params:
        if not x["object"] or x["name"] not in params:
            continue
        pats = rules.get(x["name"])
        if not pats:
            raise Refused("ב-allow list של %s אין שורה ל-%s. מנהל המערכת צריך להוסיף למשל %s=%s"
                          % (t["name"], x["name"], x["name"], params[x["name"]]))
        if not any(fnmatch.fnmatchcase(params[x["name"]], p) for p in pats):
            raise Refused("הערך %s=%s לא ב-allow list של %s" % (x["name"], params[x["name"]], t["name"]))


def static_checks(user, sc, action, t, params):
    if user["role"] != "admin":
        raise Refused("רק החופף יכול להריץ תרחישי game day")
    if not t or not t["enabled"]:
        raise Refused("ה-target לא קיים או מושבת")
    if t["kind"] != sc.kind:
        raise Refused("התרחיש מיועד ל-%s וה-target הוא %s" % (sc.kind, t["kind"]))
    host = urlparse(t["base_url"]).hostname or ""
    pat = _denied([t["name"], t["base_url"], host, t["identity"]] + list(params.values()))
    if pat:
        raise Refused("ה-target או אחד הערכים תואם לשורה ברשימת החסימה של הייצור (%s)" % pat)
    check_allowlist(sc, t, params)


def open_fault(scenario, target_id):
    return db.q1("SELECT * FROM faults WHERE scenario=? AND target_id=?", (scenario, target_id))


def resolve_params(sc, action, target_id, raw):
    """For restore, values come from the open fault (what break changed), not from the form."""
    if action == "restore":
        f = open_fault(sc.key, target_id)
        if not f:
            raise Refused("אין תקלה פתוחה של התרחיש הזה על ה-target הזה. אין מה לשחזר.")
        br = db.q1("SELECT * FROM gameday_runs WHERE id=?", (f["break_run_id"],))
        return json.loads(br["params"]), br
    return scenarios.validate(sc, "break", raw), None


def plan(user, scenario_key, action, target_id, raw_params, drill_id=None, ip=None):
    """Dry run: validates everything that can be checked offline and prints the plan. Connects to nothing."""
    sc = scenarios.BY_KEY.get(scenario_key)
    if not sc or action not in ("break", "restore"):
        raise Refused("תרחיש או פעולה לא מוכרים")
    t = target(target_id)
    if not t:
        raise Refused("ה-target לא קיים או מושבת")
    log = Log()
    status, params, refused = "ok", {}, None
    try:
        params, br = resolve_params(sc, action, target_id, raw_params)
        static_checks(user, sc, action, t, params)
        if action == "break" and open_fault(sc.key, target_id):
            raise Refused("התקלה הזו כבר פעילה על %s. מריצים restore קודם." % t["name"])
        log.info("dry run: לא מתחבר לשום מערכת. זה מה שיקרה ב-apply על %s (%s):" % (t["name"], t["base_url"]))
        for k, line in sc.plan(action, params):
            log._add(k, line)
        log.info("לאישור ה-apply צריך להקליד: %s" % params.get(sc.confirm, ""))
        if not apply_enabled():
            log.warn("השרת מוגדר ל-dry run בלבד (GAMEDAY_APPLY_ENABLED לא true). אפשר לקרוא את התוכנית, לא להריץ.")
    except Refused as e:
        status, refused = "refused", str(e)
        log.error(refused)
    with db.tx() as c:
        cur = c.execute("""INSERT INTO gameday_runs(scenario,action,mode,target_id,params,params_digest,status,output,user_id,drill_id,created_at,finished_at)
                           VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
                        (sc.key, action, "dry_run", target_id, json.dumps(params, ensure_ascii=False),
                         digest(sc.key, action, target_id, params), status, json.dumps(log.lines, ensure_ascii=False),
                         user["id"], drill_id, time.time(), time.time()))
        rid = cur.lastrowid
        db.audit(c, user, "gameday.dry_run", {"run": rid, "scenario": sc.key, "action": action, "target": t and t["name"],
                                              "params": params, "status": status, "refused": refused}, ip)
    return rid


def _lock(target_id):
    with _locks_guard:
        return _target_locks.setdefault(target_id, threading.Lock())


def target_lock(target_id):
    """The lock an apply holds on a target from its start until its run ends."""
    return _lock(target_id)


def apply(user, dry_run_id, confirm, ip=None, background=True):
    """Start the real run. Returns the new run id. Refusals raise Refused before anything starts."""
    if user["role"] != "admin":
        raise Refused("רק החופף יכול להריץ תרחישי game day")
    if not apply_enabled():
        raise Refused("השרת מוגדר ל-dry run בלבד. מנהל המערכת מפעיל הרצה אמיתית עם GAMEDAY_APPLY_ENABLED=true.")
    dr = db.q1("SELECT * FROM gameday_runs WHERE id=? AND mode='dry_run'", (dry_run_id,))
    if not dr or dr["status"] != "ok":
        raise Refused("צריך dry run מוצלח לפני הרצה")
    if dr["user_id"] != user["id"]:
        raise Refused("ה-dry run נעשה על ידי מישהו אחר. כל מי שמריץ עושה dry run בעצמו.")
    if time.time() - dr["created_at"] > DRY_RUN_TTL:
        raise Refused("ה-dry run ישן מ-15 דקות. מריצים dry run חדש וקוראים אותו שוב.")
    if db.q1("SELECT id FROM gameday_runs WHERE dry_run_id=?", (dry_run_id,)):
        raise Refused("ה-dry run הזה כבר שימש להרצה. מריצים dry run חדש.")
    sc = scenarios.BY_KEY.get(dr["scenario"])
    if not sc:
        raise Refused("התרחיש של ה-dry run הזה לא קיים בגרסה הזו. מריצים dry run חדש.")
    params = json.loads(dr["params"])
    expected = params.get(sc.confirm, "")
    if not isinstance(confirm, str) or not expected or confirm.strip() != expected:
        raise Refused("האישור לא תואם. צריך להקליד בדיוק: %s" % expected)
    t = target(dr["target_id"])
    static_checks(user, sc, dr["action"], t, params)
    if digest(sc.key, dr["action"], dr["target_id"], params) != dr["params_digest"]:
        raise Refused("הערכים השתנו מאז ה-dry run")
    lock = _lock(t["id"])
    if not lock.acquire(blocking=False):
        raise Refused("כבר רצה פעולה על %s. מחכים שתסתיים." % t["name"])
    try:
        # checked again under the lock: two requests with the same dry run may both have
        # passed the check above, and the first may already have finished
        if db.q1("SELECT id FROM gameday_runs WHERE dry_run_id=?", (dry_run_id,)):
            raise Refused("ה-dry run הזה כבר שימש להרצה. מריצים dry run חדש.")
        f = open_fault(sc.key, t["id"])
        if dr["action"] == "break" and f:
            raise Refused("התקלה כבר פעילה על %s" % t["name"])
        if dr["action"] == "restore" and not f:
            raise Refused("אין תקלה פתוחה לשחזר")
        if dr["action"] == "restore" and f["created_at"] > dr["created_at"]:
            # the dry run was read for an earlier fault; this one may hold other values and saved state
            raise Refused("התקלה הפתוחה נוצרה אחרי ה-dry run. מריצים dry run חדש של restore.")
        with db.tx() as c:
            cur = c.execute("""INSERT INTO gameday_runs(scenario,action,mode,target_id,params,params_digest,status,user_id,drill_id,dry_run_id,created_at)
                               VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                            (sc.key, dr["action"], "apply", t["id"], dr["params"], dr["params_digest"], "running", user["id"],
                             dr["drill_id"], dry_run_id, time.time()))
            rid = cur.lastrowid
            if dr["action"] == "break":
                # claim the slot now, so a second break cannot start while this one runs
                c.execute("INSERT INTO faults(scenario,target_id,break_run_id,object_key,created_at) VALUES(?,?,?,?,?)",
                          (sc.key, t["id"], rid, sc.object_key(params), time.time()))
            db.audit(c, user, "gameday.apply.start", {"run": rid, "dry_run": dry_run_id, "scenario": sc.key,
                                                      "action": dr["action"], "target": t["name"], "params": params}, ip)
    except Exception:
        lock.release()
        raise
    saved = None
    if dr["action"] == "restore":
        br = db.q1("SELECT saved_state FROM gameday_runs WHERE id=?", (f["break_run_id"],))
        saved = json.loads(br["saved_state"] or "{}")
    args = (user, sc, t, params, dr["action"], rid, saved, lock, ip)
    if background:
        threading.Thread(target=_execute, args=args, daemon=True).start()
    else:
        _execute(*args)
    return rid


def make_driver(t, transport=None):
    if t["kind"] not in drivers.DRIVERS:
        raise LabError("סוג המערכת %s לא נתמך בגרסה הזו. מנהל המערכת צריך להשבית את ה-target הזה." % t["kind"])
    cred = read_secret(t["secret_ref"], secrets_dir())
    tr = transport or HttpTransport(t["base_url"], verify=t["options"].get("tls_verify", True), ca_pem=cred.get("ca.crt"))
    return drivers.DRIVERS[t["kind"]](tr, cred, t["options"])


# tests replace this to use a fake lab
driver_factory = make_driver


def _execute(user, sc, t, params, action, rid, saved, lock, ip):
    log = Log()
    status, state = "ok", None
    try:
        log.info("מתחבר ל-%s (%s)" % (t["name"], t["base_url"]))
        d = driver_factory(t)
        ident = d.identity()
        log.read("זהות המערכת", ident)
        if ident != t["identity"]:
            raise Refused("המערכת מדווחת על זהות '%s' ולא '%s' כפי שהוגדר. עוצר בלי לשנות כלום." % (ident, t["identity"]))
        pat = _denied([ident])
        if pat:
            raise Refused("הזהות של המערכת תואמת לשורה ברשימת החסימה (%s). עוצר." % pat)
        if action == "break":
            kw = {"lab_name": lab_name_check(t, sc.lab_names)} if sc.lab_names else {}
            state = sc.run_break(d, params, log, **kw) or {}
            log.info("השבירה הסתיימה. ה-restore ישתמש בערכים שנשמרו.")
        else:
            try:
                sc.run_restore(d, params, saved or {}, log)
            except KeyError:
                raise LabError("ה-break נכשל באמצע ולא שמר את הערכים הקודמים, אז לשחזור אין ממה לעבוד. "
                               "משחזרים ידנית לפי הלוג של ה-break, ואז מסמנים את התקלה כמשוחזרת ידנית במסוף.")
            log.info("השחזור הסתיים.")
    except Refused as e:
        if any(x["k"] == "change" for x in log.lines):
            # a guard that fires after a change (e.g. the object is gone on the verify read) did not
            # undo that change: this is a failed run, and a break keeps its fault open for restore
            status = "failed"
            log.error("נעצר אחרי שינוי במערכת: %s" % e)
        else:
            status = "refused"
            log.error("נעצר, לא שונה כלום: %s" % e)
    except LabError as e:
        status = "failed"
        log.error(str(e))
    except Exception as e:  # programming error: keep the trace for the admin
        status = "failed"
        log.error("שגיאה לא צפויה: %s" % e)
        log._add("info", "trace", traceback.format_exc()[-3000:])
    finally:
        try:
            with db.tx() as c:
                c.execute("UPDATE gameday_runs SET status=?, output=?, saved_state=?, finished_at=? WHERE id=?",
                          (status, json.dumps(log.lines, ensure_ascii=False), json.dumps(state) if state is not None else None,
                           time.time(), rid))
                run = db.q1("SELECT * FROM gameday_runs WHERE id=?", (rid,))
                if action == "break" and status != "ok":
                    # a refused break changed nothing; a failed one may have changed part of it, keep the fault open
                    if not any(x["k"] == "change" for x in log.lines):
                        c.execute("DELETE FROM faults WHERE scenario=? AND target_id=? AND break_run_id=?", (sc.key, t["id"], rid))
                if action == "restore" and status == "ok":
                    c.execute("DELETE FROM faults WHERE scenario=? AND target_id=?", (sc.key, t["id"]))
                if run["drill_id"]:
                    _drill_after(c, run, action, status)
                db.audit(c, user, "gameday.apply.end", {"run": rid, "status": status, "scenario": sc.key, "target": t["name"]}, ip)
        finally:
            lock.release()
            db.close_local()  # this thread's own connection


def _drill_after(c, run, action, status):
    dr = db.q1("SELECT * FROM drills WHERE id=?", (run["drill_id"],))
    if not dr:
        return
    if action == "break" and status == "ok" and dr["state"] == "planned":
        c.execute("UPDATE drills SET state='live', started_at=? WHERE id=?", (time.time(), dr["id"]))
        db.notify(c, dr["trainee_id"], "drill", "תרגיל GameDay התחיל: יש תקלה לחקור", "#/drill/%d" % dr["id"])
    if action == "restore" and status == "ok" and dr["state"] in ("live", "solved"):
        # the mentor already said how it ended (one click): the restore was the last thing left, so it closes
        done = dr["state"] == "solved" and dr["result"]
        c.execute("UPDATE drills SET state=?, ended_at=COALESCE(ended_at, ?) WHERE id=?",
                  ("closed" if done else "restored", time.time(), dr["id"]))


def identity_probe(user, target_id, ip=None):
    """Admin's read-only connection test: what does the system report as its identity?"""
    if user["role"] != "admin":
        raise Refused("רק מנהל")
    t = target(target_id)
    if not t:
        raise Refused("אין target כזה")
    pat = _denied([t["name"], t["base_url"], t["identity"]])
    if pat:
        raise Refused("ה-target תואם לרשימת החסימה (%s)" % pat)
    try:
        ident = driver_factory(t).identity()
        res = {"ok": True, "identity": ident, "match": ident == t["identity"]}
    except Exception as e:
        res = {"ok": False, "error": str(e)}
    with db.tx() as c:
        db.audit(c, user, "gameday.identity_probe", {"target": t["name"], "result": res}, ip)
    return res
