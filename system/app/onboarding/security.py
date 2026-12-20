"""Passwords, sessions and login throttling. Standard library only."""
import base64
import hashlib
import hmac
import secrets
import threading
import time

from . import db

ITERATIONS = 260000
SESSION_COOKIE = "onb_session"


def hash_password(pw):
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), salt, ITERATIONS)
    return "pbkdf2_sha256$%d$%s$%s" % (ITERATIONS, base64.b64encode(salt).decode(), base64.b64encode(dk).decode())


def check_password(pw, stored):
    try:
        algo, it, salt, dk = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        got = hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), base64.b64decode(salt), int(it))
        return hmac.compare_digest(got, base64.b64decode(dk))
    except Exception:
        return False


MIN_PASSWORD = 3


def password_problem(pw):
    if not isinstance(pw, str) or len(pw) < MIN_PASSWORD:
        return "סיסמה צריכה להיות באורך %d תווים לפחות" % MIN_PASSWORD
    if len(pw) > 200:
        return "הסיסמה ארוכה מדי (עד 200 תווים)"
    return None


def _th(token):
    return hashlib.sha256(token.encode()).hexdigest()


def new_session(c, user_id, hours):
    token = secrets.token_urlsafe(32)
    t = time.time()
    c.execute("DELETE FROM sessions WHERE expires_at < ?", (t,))
    c.execute("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)",
              (_th(token), user_id, t, t + hours * 3600))
    return token


def session_user(token):
    if not token:
        return None
    r = db.q1("""SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
                 WHERE s.token_hash=? AND s.expires_at>? AND u.active=1""", (_th(token), time.time()))
    return r


def drop_session(c, token):
    c.execute("DELETE FROM sessions WHERE token_hash=?", (_th(token),))


def drop_user_sessions(c, user_id):
    c.execute("DELETE FROM sessions WHERE user_id=?", (user_id,))


class Throttle:
    """At most `limit` failed logins per username or address in `window` seconds."""

    def __init__(self, limit=8, window=600):
        self.limit, self.window = limit, window
        self.fails = {}
        self.lock = threading.Lock()

    MAX_KEYS = 20000  # bounds memory when someone tries many different usernames

    def blocked(self, *keys):
        t = time.time()
        with self.lock:
            for k in keys:
                lst = [x for x in self.fails.get(k, []) if t - x < self.window]
                if lst:
                    self.fails[k] = lst
                else:
                    self.fails.pop(k, None)
                if len(lst) >= self.limit:
                    return True
        return False

    def fail(self, *keys):
        t = time.time()
        with self.lock:
            if len(self.fails) > self.MAX_KEYS:
                self._prune(t)
            for k in keys:
                lst = self.fails.setdefault(k, [])
                lst.append(t)
                del lst[:-self.limit * 2]  # only the newest attempts matter

    def _prune(self, t):
        for k in [k for k, v in self.fails.items() if not v or t - v[-1] >= self.window]:
            del self.fails[k]
        if len(self.fails) > self.MAX_KEYS:  # still full of fresh keys: forget the oldest half
            for k, _ in sorted(self.fails.items(), key=lambda kv: kv[1][-1])[:len(self.fails) // 2]:
                del self.fails[k]

    def ok(self, *keys):
        with self.lock:
            for k in keys:
                self.fails.pop(k, None)


throttle = Throttle()


_DUMMY = []


def dummy_hash():
    if not _DUMMY:
        _DUMMY.append(hash_password(secrets.token_urlsafe(16)))
    return _DUMMY[0]
