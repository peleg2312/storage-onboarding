"""SQLite storage. One file on the data volume, WAL mode, one connection per request."""
import json
import os
import sqlite3
import threading
import time

SCHEMA_VERSION = 3

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','mentor','trainee')),
  pw_hash TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  mentor_id INTEGER REFERENCES users(id),
  start_date TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at REAL NOT NULL,
  last_seen REAL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at REAL NOT NULL,
  expires_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS chapters (
  id TEXT PRIMARY KEY,
  ord INTEGER NOT NULL,
  part TEXT NOT NULL,
  title TEXT NOT NULL,
  week INTEGER,
  minutes INTEGER,
  html TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL REFERENCES chapters(id),
  ord INTEGER NOT NULL,
  level INTEGER NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'task',
  body_html TEXT NOT NULL,
  hints TEXT NOT NULL DEFAULT '[]',
  mentor_html TEXT NOT NULL DEFAULT '',
  scenario TEXT
);

CREATE TABLE IF NOT EXISTS weeks (
  ord INTEGER PRIMARY KEY,
  label TEXT NOT NULL,
  descr TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chapter_reads (
  user_id INTEGER NOT NULL REFERENCES users(id),
  chapter_id TEXT NOT NULL,
  read_at REAL NOT NULL,
  PRIMARY KEY (user_id, chapter_id)
);

CREATE TABLE IF NOT EXISTS task_status (
  user_id INTEGER NOT NULL REFERENCES users(id),
  task_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('in_progress','submitted','needs_work','approved')),
  updated_at REAL NOT NULL,
  PRIMARY KEY (user_id, task_id)
);

CREATE TABLE IF NOT EXISTS hint_opens (
  user_id INTEGER NOT NULL REFERENCES users(id),
  task_id TEXT NOT NULL,
  hint_no INTEGER NOT NULL,
  opened_at REAL NOT NULL,
  PRIMARY KEY (user_id, task_id, hint_no)
);

CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  task_id TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','needs_work')),
  created_at REAL NOT NULL,
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at REAL,
  score INTEGER
);
CREATE INDEX IF NOT EXISTS ix_sub_user ON submissions(user_id, task_id);
CREATE INDEX IF NOT EXISTS ix_sub_status ON submissions(status);

CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY,
  submission_id INTEGER NOT NULL REFERENCES submissions(id),
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  path TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY,
  submission_id INTEGER NOT NULL REFERENCES submissions(id),
  author_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'comment',
  created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '',
  created_at REAL NOT NULL,
  read_at REAL
);
CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications(user_id, read_at);

CREATE TABLE IF NOT EXISTS lab_targets (
  id INTEGER PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  kind TEXT NOT NULL,
  base_url TEXT NOT NULL,
  identity TEXT NOT NULL,
  secret_ref TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '{}',
  allowed_objects TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at REAL NOT NULL,
  updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS gameday_runs (
  id INTEGER PRIMARY KEY,
  scenario TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('break','restore')),
  mode TEXT NOT NULL CHECK (mode IN ('dry_run','apply')),
  target_id INTEGER NOT NULL REFERENCES lab_targets(id),
  params TEXT NOT NULL,
  params_digest TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','ok','refused','failed')),
  output TEXT NOT NULL DEFAULT '[]',
  saved_state TEXT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  drill_id INTEGER REFERENCES drills(id),
  dry_run_id INTEGER REFERENCES gameday_runs(id),
  created_at REAL NOT NULL,
  finished_at REAL
);

CREATE TABLE IF NOT EXISTS faults (
  scenario TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  break_run_id INTEGER NOT NULL REFERENCES gameday_runs(id),
  object_key TEXT NOT NULL,
  created_at REAL NOT NULL,
  PRIMARY KEY (scenario, target_id)
);

CREATE TABLE IF NOT EXISTS drills (
  id INTEGER PRIMARY KEY,
  trainee_id INTEGER NOT NULL REFERENCES users(id),
  mentor_id INTEGER NOT NULL REFERENCES users(id),
  task_id TEXT NOT NULL,
  scenario TEXT,
  target_id INTEGER REFERENCES lab_targets(id),
  params TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL CHECK (state IN ('planned','live','solved','restored','closed')),
  created_at REAL NOT NULL,
  started_at REAL,
  ended_at REAL,
  outcome TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  at REAL NOT NULL,
  user_id INTEGER,
  username TEXT,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  ip TEXT
);
CREATE INDEX IF NOT EXISTS ix_audit_at ON audit_log(at);
"""

_local = threading.local()
_path = None
_write_lock = threading.Lock()


def init(path):
    global _path
    _path = path
    d = os.path.dirname(path)
    if d:
        os.makedirs(d, exist_ok=True)
    con = _connect()
    con.executescript(SCHEMA)
    _migrate(con)
    con.execute("INSERT OR IGNORE INTO meta(key,value) VALUES('schema_version',?)", (str(SCHEMA_VERSION),))
    con.execute("UPDATE meta SET value=? WHERE key='schema_version' AND CAST(value AS INTEGER) < ?", (str(SCHEMA_VERSION), SCHEMA_VERSION))
    con.commit()
    con.close()


# Columns added after the first release. A missing column is added on start, so an existing database keeps its data.
ADDED_COLUMNS = [
    ("comments", "quote", "TEXT"),            # the part of the answer a note is about (a highlight)
    ("comments", "anchor_start", "INTEGER"),  # where that part starts and ends in the submission's text
    ("comments", "anchor_end", "INTEGER"),
    ("comments", "parent_id", "INTEGER REFERENCES comments(id)"),  # a reply to a note
    ("comments", "resolved_at", "REAL"),      # a note marked as handled
    ("comments", "resolved_by", "INTEGER REFERENCES users(id)"),
    ("files", "comment_id", "INTEGER REFERENCES comments(id)"),    # a file the mentor sent back with a note
    ("tasks", "mode", "TEXT"),                # readonly, lab, paper, exam, gameday, sanset: shown on the task card
    ("users", "last_place", "TEXT"),
    ("submissions", "private_note", "TEXT"),  # the mentor's own note on an answer: the trainee never sees it          # JSON {chapter, anchor, at}: where the user stopped reading, for "continue"
    ("submissions", "ai_state", "TEXT"),      # "mentor": the AI looked and left this answer to the mentor
    ("users", "topic_dates", "TEXT"),          # JSON {topic: YYYY-MM-DD}: when the mentor wants this trainee to finish each topic; mentor only
    ("drills", "result", "TEXT"),             # how a lab drill ended: solved / unsolved (the mentor's one click)
]

SEEN_TABLE = """CREATE TABLE IF NOT EXISTS sub_seen (
  user_id INTEGER NOT NULL REFERENCES users(id),
  submission_id INTEGER NOT NULL REFERENCES submissions(id),
  seen_at REAL NOT NULL,
  PRIMARY KEY (user_id, submission_id)
);
CREATE INDEX IF NOT EXISTS ix_comments_sub ON comments(submission_id);"""

# One exam per trainee and topic: the trainee asks the mentor to test them (one request covers every part); the
# mentor marks it passed (the required parts become approved, so the gating opens the next topic) or sends the trainee
# back to the material with a list of what to go over (items, JSON: [{"text", "chapter_id"}]). Rows are kept: history.
EXAM_TABLE = """CREATE TABLE IF NOT EXISTS exam_requests (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  chapter_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending','passed','again')),
  items TEXT NOT NULL DEFAULT '[]',
  comment TEXT NOT NULL DEFAULT '',
  created_at REAL NOT NULL,
  decided_at REAL,
  decided_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS ix_exam_req ON exam_requests(user_id, chapter_id);"""

# The trainee's own "עניתי נכון? כן / לא" on a self-check question (k / n). qkey is a hash of the question's text, so a mark
# follows its question when the chapter's questions move, and is dropped when the question itself is rewritten.
# Private: no manager route reads this table.
SELF_TABLE = """CREATE TABLE IF NOT EXISTS self_marks (
  user_id INTEGER NOT NULL REFERENCES users(id),
  chapter_id TEXT NOT NULL,
  qkey TEXT NOT NULL,
  v TEXT NOT NULL CHECK (v IN ('k','n')),
  at REAL NOT NULL,
  PRIMARY KEY (user_id, chapter_id, qkey)
);"""


# The mentor lets one trainee skip a task (an exam part included): it counts as done for that trainee's progress, next
# step and exam gating, and is shown as "פטור". Only the mentor adds or removes a row; the trainee may still answer.
SKIP_TABLE = """CREATE TABLE IF NOT EXISTS skips (
  user_id INTEGER NOT NULL REFERENCES users(id),
  task_id TEXT NOT NULL,
  by_user INTEGER REFERENCES users(id),
  note TEXT NOT NULL DEFAULT '',
  created_at REAL NOT NULL,
  PRIMARY KEY (user_id, task_id)
);"""


# Course changes an AI prepared, one row per edited file, until the manager approves them (drafts.py).
DRAFT_TABLE = """CREATE TABLE IF NOT EXISTS course_draft (
  path TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  base TEXT NOT NULL,
  at REAL NOT NULL
);"""


def _migrate(con):
    for table, col, decl in ADDED_COLUMNS:
        have = {r[1] for r in con.execute("PRAGMA table_info(%s)" % table)}
        if col not in have:
            con.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table, col, decl))
    con.executescript(SEEN_TABLE)
    con.executescript(EXAM_TABLE)
    con.executescript(SELF_TABLE)
    con.executescript(SKIP_TABLE)
    con.executescript(DRAFT_TABLE)


def _connect():
    con = sqlite3.connect(_path, timeout=30, isolation_level=None, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA busy_timeout=30000")
    return con


def conn():
    c = getattr(_local, "con", None)
    if c is None:
        c = _connect()
        _local.con = c
    return c


class tx:
    """Write transaction. Serialised in-process so SQLite never sees two writers."""

    def __enter__(self):
        _write_lock.acquire()
        try:
            self.c = conn()
            if self.c.in_transaction:  # left open by an earlier failure on this thread's connection
                self.c.execute("ROLLBACK")
            self.c.execute("BEGIN IMMEDIATE")
        except BaseException:
            _write_lock.release()  # never keep the process-wide write lock after a failed BEGIN
            raise
        return self.c

    def __exit__(self, et, ev, tb):
        try:
            if et is None:
                try:
                    self.c.execute("COMMIT")
                except BaseException:
                    if self.c.in_transaction:
                        self.c.execute("ROLLBACK")
                    raise
            elif self.c.in_transaction:
                self.c.execute("ROLLBACK")
        finally:
            _write_lock.release()
        return False


def q(sql, args=()):
    return [dict(r) for r in conn().execute(sql, args).fetchall()]


def q1(sql, args=()):
    r = conn().execute(sql, args).fetchone()
    return dict(r) if r else None


def now():
    return time.time()


def get_setting(key, default=None):
    r = q1("SELECT value FROM settings WHERE key=?", (key,))
    return json.loads(r["value"]) if r else default


def set_setting(c, key, value):
    c.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
              (key, json.dumps(value, ensure_ascii=False)))


def audit(c, user, action, detail=None, ip=None):
    c.execute("INSERT INTO audit_log(at,user_id,username,action,detail,ip) VALUES(?,?,?,?,?,?)",
              (now(), user["id"] if user else None, user["username"] if user else None, action,
               json.dumps(detail or {}, ensure_ascii=False), ip))


def notify(c, user_id, kind, text, link=""):
    c.execute("INSERT INTO notifications(user_id,kind,text,link,created_at) VALUES(?,?,?,?,?)",
              (user_id, kind, text, link, now()))


def close_local():
    """Close this thread's connection (each HTTP request runs on its own thread)."""
    c = getattr(_local, "con", None)
    if c is not None:
        try:
            c.close()
        finally:
            _local.con = None
