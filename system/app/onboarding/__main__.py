"""Start the server: python -m onboarding"""
import json
import os
import sys
import time

from . import ai_check, config, db, importer, security, web
from . import api  # noqa: F401  (registers the routes)


def close_orphaned_runs():
    """A game day run still 'running' at startup died with the previous pod (one pod, Recreate).
    Mark it failed, so the manager can restore or dismiss its fault; the fault itself stays open,
    because nobody knows how far the run got."""
    stale = db.q("SELECT id,output FROM gameday_runs WHERE status='running'")
    if not stale:
        return
    with db.tx() as c:
        for r in stale:
            out = json.loads(r["output"] or "[]")
            out.append({"k": "error", "t": "השרת הופעל מחדש באמצע ההרצה. לא ידוע מה הספיק להשתנות: "
                                            "בודקים במעבדה, ואז משחזרים או מסמנים את התקלה כמשוחזרת ידנית.",
                        "at": time.time()})
            c.execute("UPDATE gameday_runs SET status='failed', output=?, finished_at=? WHERE id=?",
                      (json.dumps(out, ensure_ascii=False), time.time(), r["id"]))
            db.audit(c, None, "gameday.apply.orphaned", {"run": r["id"]})
    print("game day: %d run(s) interrupted by the restart marked failed" % len(stale), flush=True)


def fill_task_modes():
    """After an upgrade from 1.2.2, tasks.mode (added then) is empty: take each task's mode from the built-in seed,
    by task id, so the task cards show their type of work without a content re-import."""
    if not os.path.isfile(config.SEED_FILE) or not db.q1("SELECT 1 FROM tasks WHERE mode IS NULL LIMIT 1"):
        return
    with open(config.SEED_FILE, encoding="utf-8") as f:
        modes = {t["id"]: t.get("mode") for t in json.load(f).get("tasks", []) if t.get("mode")}
    n = 0
    with db.tx() as c:
        for (tid,) in c.execute("SELECT id FROM tasks WHERE mode IS NULL").fetchall():
            if tid in modes:
                c.execute("UPDATE tasks SET mode=? WHERE id=?", (modes[tid], tid))
                n += 1
    if n:
        print("content: filled the type of work for %d task(s) from the built-in seed" % n, flush=True)


def remap_gameday_scenarios():
    """After an upgrade, point the course's game day tasks at this version's runners.
    A task may still carry a key from an older version, whose runner no longer exists."""
    from .gameday import scenarios as gd_scenarios
    changed = []
    with db.tx() as c:
        for t in c.execute("SELECT id,scenario FROM tasks WHERE kind='gameday_hands'").fetchall():
            want = importer.GAMEDAY_SCENARIOS.get(t["id"])
            if t["scenario"] and t["scenario"] in gd_scenarios.BY_KEY and t["scenario"] == want:
                continue
            if want is None and (not t["scenario"] or t["scenario"] in gd_scenarios.BY_KEY):
                continue
            c.execute("UPDATE tasks SET scenario=? WHERE id=?", (want, t["id"]))
            changed.append(t["id"])
    if changed:
        print("game day: %d task(s) moved to this version's runners" % len(changed), flush=True)


def bootstrap():
    db.init(config.db_path())
    os.makedirs(config.files_dir(), exist_ok=True)
    close_orphaned_runs()
    if not db.q1("SELECT 1 FROM chapters LIMIT 1") and os.path.isfile(config.SEED_FILE):
        with open(config.SEED_FILE, encoding="utf-8") as f:
            content = json.load(f)
        with db.tx() as c:
            importer.store(c, content)
            db.set_setting(c, "content_info", {"at": time.time(), "by": "seed", "source": "built-in",
                                               "stats": content.get("stats", {})})
        print("content: loaded %d chapters and %d tasks from the built-in seed" % (len(content["chapters"]), len(content["tasks"])), flush=True)
    fill_task_modes()
    remap_gameday_scenarios()
    simplify_roles()
    if not db.q1("SELECT 1 FROM users WHERE role='admin' AND active=1"):
        pw, source = config.ADMIN_PASSWORD, "env"
        if not pw and config.ADMIN_PASSWORD_FILE and os.path.isfile(config.ADMIN_PASSWORD_FILE):
            with open(config.ADMIN_PASSWORD_FILE, encoding="utf-8") as f:
                pw, source = f.read().strip(), "file"
        if not pw:
            pw, source = config.DEFAULT_ADMIN_PASSWORD, "default"
        with db.tx() as c:
            c.execute("""INSERT INTO users(username,display_name,role,pw_hash,must_change,created_at)
                         VALUES(?,?,?,?,0,?) ON CONFLICT(username) DO UPDATE SET role='admin', active=1, pw_hash=excluded.pw_hash, must_change=0""",
                      (config.ADMIN_USER, config.ADMIN_NAME, "admin", security.hash_password(pw), time.time()))
            db.audit(c, None, "bootstrap.admin", {"username": config.ADMIN_USER, "password_from": source})
        if source == "default":
            print("manager account created: user %s, password %s (worth changing on a shared network)"
                  % (config.ADMIN_USER, pw), flush=True)
        else:
            print("manager account created: %s (password from the %s)" % (config.ADMIN_USER, "secret" if source == "env" else "file"), flush=True)


def simplify_roles():
    """Two roles only: the manager (role admin, the one חופף) and trainees.
    A database from an older version may hold mentor accounts and per-trainee mentor assignments:
    mentors are switched off (their history stays, they can no longer log in), assignments are cleared,
    and nobody is forced to change a password any more. Safe to run on every start."""
    mentors = db.q("SELECT id,username FROM users WHERE role='mentor' AND active=1")
    stale = db.q1("SELECT 1 FROM users WHERE mentor_id IS NOT NULL OR must_change<>0 LIMIT 1")
    if not mentors and not stale:
        return
    with db.tx() as c:
        for m in mentors:
            c.execute("UPDATE users SET active=0 WHERE id=?", (m["id"],))
            c.execute("DELETE FROM sessions WHERE user_id=?", (m["id"],))
        c.execute("UPDATE users SET mentor_id=NULL WHERE mentor_id IS NOT NULL")
        c.execute("UPDATE users SET must_change=0 WHERE must_change<>0")
        if mentors:
            db.audit(c, None, "migrate.mentors_off", {"usernames": [m["username"] for m in mentors]})
    if mentors:
        print("accounts: %d mentor account(s) from an older version switched off (one manager now)" % len(mentors), flush=True)


def backup(src_path, target):
    """Online copy of the database (SQLite backup API: consistent while the server writes)."""
    import sqlite3
    if not os.path.isfile(src_path):
        sys.exit("no database at %s (is ONB_DATA_DIR right?)" % src_path)
    if os.path.exists(target) and (os.path.isdir(target) or os.path.samefile(src_path, target)):
        sys.exit("target must be a new file path, not the database itself or a directory")
    tdir = os.path.dirname(os.path.abspath(target))
    if not os.path.isdir(tdir):
        sys.exit("no such directory: %s" % tdir)
    tmp = target + ".part"
    src = sqlite3.connect("file:%s?mode=ro" % src_path, uri=True, timeout=30)
    try:
        dst = sqlite3.connect(tmp)
        try:
            src.backup(dst)
            ok = dst.execute("PRAGMA integrity_check").fetchone()[0]
        finally:
            dst.close()
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
    finally:
        src.close()
    if ok != "ok":
        os.remove(tmp)
        sys.exit("backup failed the integrity check: %s" % ok)
    os.replace(tmp, target)
    print("backup written to %s (uploaded files are in %s, copy them too)" % (target, config.files_dir()))
    return 0


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] == "convert":            # page.html -> content.json, no database
        return importer.main(argv[1:])
    if argv and argv[0] == "import":             # load page.html or content.json into the database
        need = argv[1:] or sys.exit("usage: python -m onboarding import <index.html|content.json>")
        db.init(config.db_path())
        raw = open(need[0], encoding="utf-8").read()
        content = json.loads(raw) if need[0].endswith(".json") else importer.parse(raw)
        from .api import _validate_content
        content = _validate_content(content)
        with db.tx() as c:
            importer.store(c, content)
            db.set_setting(c, "content_info", {"at": time.time(), "by": "cli", "source": os.path.basename(need[0]),
                                               "stats": content.get("stats", {})})
        print("imported %d chapters, %d tasks" % (len(content["chapters"]), len(content["tasks"])))
        return 0
    if argv and argv[0] == "reset-password":     # oc rsh deploy/onboarding python -m onboarding reset-password admin [new]
        if len(argv) not in (2, 3):
            sys.exit("usage: python -m onboarding reset-password <username> [new-password]")
        db.init(config.db_path())
        u = db.q1("SELECT id,role FROM users WHERE username=?", (argv[1],))
        if not u or u["role"] not in ("admin", "trainee"):
            sys.exit("no such user")
        pw = argv[2] if len(argv) == 3 else security.secrets.token_urlsafe(9)
        prob = security.password_problem(pw)
        if prob:
            sys.exit("password too short (at least %d characters)" % security.MIN_PASSWORD)
        with db.tx() as c:
            c.execute("UPDATE users SET pw_hash=?, must_change=0, active=1 WHERE id=?", (security.hash_password(pw), u["id"]))
            security.drop_user_sessions(c, u["id"])
            db.audit(c, None, "cli.reset_password", {"username": argv[1]})
        print("new password for %s: %s" % (argv[1], pw))
        return 0
    if argv and argv[0] == "backup":             # consistent copy of the database while the server runs
        if len(argv) != 2:
            sys.exit("usage: python -m onboarding backup <target.db>")
        return backup(config.db_path(), argv[1])
    if argv and argv[0] == "ai-test":
        return ai_check.self_test()
    bootstrap()
    ai_check.start()
    # python as PID 1 ignores SIGTERM by default; exit cleanly so rollouts don't wait for the grace period
    import signal
    signal.signal(signal.SIGTERM, lambda *a: sys.exit(0))
    web.serve(config.BIND, config.PORT)


if __name__ == "__main__":
    sys.exit(main())
