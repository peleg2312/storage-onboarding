"""Small HTTP layer on the standard library: routing, JSON, cookies, static files, security headers."""
import gzip
import json
import mimetypes
import os
import re
import sys
import time
import sqlite3
import traceback
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from . import config, db, security

ROUTES = []
COOKIE = "onb_session"

CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
       "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; "
       "frame-ancestors 'none'")
# A course lesson is a self-contained page with its own inline script (a 3D model). It runs sandboxed in an
# opaque origin, so it cannot reach the app's cookies or API, loads nothing from the network, and only the app
# itself may frame it.
LESSON_CSP = ("sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; "
              "style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; "
              "base-uri 'none'; form-action 'none'; frame-ancestors 'self'")
# Keys typed inside a lesson stay in its frame. Escape is how the app leaves the full-screen lesson, so each lesson
# page tells the app about it (added when served, so the lesson files stay identical to visual-lessons/).
LESSON_ESC = (b'<script>addEventListener("keydown",function(e){if(e.key==="Escape"&&parent!==window)'
              b'parent.postMessage("onb-lesson-escape","*")},true);</script>')


class HttpError(Exception):
    def __init__(self, status, message, extra=None):
        super().__init__(message)
        self.status, self.message, self.extra = status, message, extra


class Raw:
    """A non-JSON response (file download)."""

    def __init__(self, body, ctype, headers=None, status=200):
        self.body, self.ctype, self.headers, self.status = body, ctype, headers or {}, status


def route(method, pattern, auth=True, roles=None):
    rx = re.compile("^" + re.sub(r":(\w+)", r"(?P<\1>[^/]+)", pattern) + "$")

    def deco(fn):
        ROUTES.append((method, rx, fn, auth, roles))
        return fn
    return deco


class Request:
    def __init__(self, handler, method):
        self.h = handler
        self.method = method
        u = urlparse(handler.path)
        self.path = u.path
        self.query = {k: v[-1] for k, v in parse_qs(u.query).items()}
        try:
            self.cookies = SimpleCookie(handler.headers.get("Cookie", ""))
        except CookieError:  # a malformed Cookie header is no session, not a 500
            self.cookies = SimpleCookie()
        self.user = None
        self._body = None
        self.set_cookies = []
        self.ip = client_ip(handler)
        self.https = handler.headers.get("X-Forwarded-Proto", "") == "https"
        # Read the whole body now, so an unread body never bleeds into the next
        # request on a kept-alive connection (handlers that ignore the body, errors).
        self._bad_body = None
        if handler.headers.get("Transfer-Encoding"):
            # chunked bodies are not supported: we cannot know where this one ends
            handler.close_connection = True
            self._bad_body = (411, "צריך Content-Length")
            self._raw = b""
            return
        n = body_length(handler)
        if n < 0 or n > config.MAX_BODY_MB * 1024 * 1024:
            handler.close_connection = True
            self._bad_body = (413, "הבקשה גדולה מדי")
            self._raw = b""
        else:
            self._raw = handler.rfile.read(n) if n else b""

    def token(self):
        m = self.cookies.get(COOKIE)
        return m.value if m else None

    def json(self):
        if self._body is None:
            if self._bad_body:
                raise HttpError(*self._bad_body)
            raw = self._raw
            try:
                self._body = json.loads(raw.decode("utf-8")) if raw else {}
            except (ValueError, RecursionError):  # bad UTF-8, bad JSON, absurd nesting
                raise HttpError(400, "גוף הבקשה אינו JSON תקין")
            if not isinstance(self._body, dict):
                raise HttpError(400, "גוף הבקשה צריך להיות אובייקט")
        return self._body

    def cookie(self, value, max_age):
        secure = config.SECURE_COOKIES == "true" or (config.SECURE_COOKIES == "auto" and self.https)
        c = "%s=%s; Path=/; HttpOnly; SameSite=Strict; Max-Age=%d" % (COOKIE, value, max_age)
        if secure:
            c += "; Secure"
        self.set_cookies.append(c)


def body_length(handler):
    """Content-Length as an int; -1 when it is not a plain non-negative number."""
    v = (handler.headers.get("Content-Length") or "0").strip()
    return int(v) if v.isdigit() and v.isascii() and len(v) < 16 else -1


def client_ip(handler):
    """The address the login throttle and the audit log use.

    Behind the OpenShift router (ONB_TRUST_PROXY=true) the router appends the address it
    saw to X-Forwarded-For, so the right-most entry is the one a client cannot forge;
    anything to its left was sent by the client and is ignored. With more proxies in a row,
    ONB_TRUSTED_HOPS says how many entries from the right to go."""
    peer = handler.client_address[0]
    if not config.TRUST_PROXY:
        return peer
    hops = [x.strip() for x in ",".join(handler.headers.get_all("X-Forwarded-For") or []).split(",") if x.strip()]
    if not hops:
        return peer
    ip = hops[-min(config.TRUSTED_HOPS, len(hops))]
    return ip[:64]


_BUILD = []


def build_id():
    """Short hash of the static files, so browsers fetch new assets after an upgrade."""
    if not _BUILD:
        import hashlib
        h = hashlib.sha256()
        for root, _, files in sorted(os.walk(config.STATIC_DIR)):
            for name in sorted(files):
                with open(os.path.join(root, name), "rb") as f:
                    h.update(name.encode() + f.read())
        _BUILD.append(h.hexdigest()[:10])
    return _BUILD[0]


class Handler(BaseHTTPRequestHandler):
    server_version = "onboarding"
    sys_version = ""
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (time.strftime("%Y-%m-%dT%H:%M:%S"), fmt % args))

    def _headers(self, ctype, length, extra=None, cache="no-store"):
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", (extra or {}).get("X-Frame-Options", "DENY"))
        if "Content-Security-Policy" not in (extra or {}):  # a download sets its own (sandbox)
            self.send_header("Content-Security-Policy", CSP)
        for k, v in (extra or {}).items():
            if k != "X-Frame-Options":
                self.send_header(k, v)
        if self.close_connection:  # tell the client too, so it does not send its next request here
            self.send_header("Connection", "close")
        self.end_headers()

    def _send(self, status, body, ctype, extra=None, cache="no-store"):
        if "gzip" in self.headers.get("Accept-Encoding", "") and len(body) > 1400 and \
                (ctype.startswith("text/") or "json" in ctype or "javascript" in ctype):
            body = gzip.compress(body, 6)
            extra = dict(extra or {})
            extra["Content-Encoding"] = "gzip"
            extra["Vary"] = "Accept-Encoding"
        self.send_response(status)
        self._headers(ctype, len(body), extra, cache)
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status, obj, req=None):
        extra = {}
        body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        for c in (req.set_cookies if req else []):
            self.send_header("Set-Cookie", c)
        if "gzip" in self.headers.get("Accept-Encoding", "") and len(body) > 1400:
            body = gzip.compress(body, 6)
            extra["Content-Encoding"] = "gzip"
            extra["Vary"] = "Accept-Encoding"
        self._headers("application/json; charset=utf-8", len(body), extra)
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_GET(self):
        self._dispatch("GET")

    def do_HEAD(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_PATCH(self):
        self._dispatch("PATCH")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def _dispatch(self, method):
        try:
            path = urlparse(self.path).path
            if path == "/mcp":
                return self._mcp(method)
            if not path.startswith("/api/"):
                # these never read a body: close the connection rather than parse it as the next request
                if self.headers.get("Transfer-Encoding") or body_length(self) != 0:
                    self.close_connection = True
                if method != "GET":
                    self.close_connection = True
                    return self._send(405, b"method not allowed", "text/plain", {"Allow": "GET, HEAD"})
            if path in ("/healthz", "/readyz"):
                if path == "/readyz":
                    try:
                        db.q1("SELECT 1 AS ok")
                    except sqlite3.Error:
                        traceback.print_exc()
                        return self._send(503, b"database unavailable", "text/plain")
                return self._send(200, b"ok", "text/plain")
            if not path.startswith("/api/"):
                return self._static(path)
            return self._api(method)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            traceback.print_exc()
            self.close_connection = True
            try:
                self._send(500, "שגיאה בשרת".encode(), "text/plain; charset=utf-8")
            except Exception:
                pass
        finally:
            db.close_local()

    def _mcp(self, method):
        from . import mcp
        req = Request(self, method)  # reads the body in every case
        if method != "POST":
            return self._send(405, b"", "text/plain", {"Allow": "POST"})
        status, reply = mcp.http(self.headers, req.json)
        body = b"" if reply is None else json.dumps(reply, ensure_ascii=False).encode("utf-8")
        self._send(status, body, "application/json", {"WWW-Authenticate": "Bearer"} if status == 401 else None)

    def _static(self, path):
        if path in ("/", "/index.html"):
            path = "/index.html"
        elif not path.startswith("/static/"):
            return self._send(404, "לא נמצא".encode(), "text/plain; charset=utf-8")
        rel = path[len("/static/"):] if path.startswith("/static/") else "index.html"
        if not rel or "\x00" in rel or "\\" in rel:
            return self._send(404, "לא נמצא".encode(), "text/plain; charset=utf-8")
        full = os.path.realpath(os.path.join(config.STATIC_DIR, rel))
        if not full.startswith(os.path.realpath(config.STATIC_DIR) + os.sep) or not os.path.isfile(full):
            return self._send(404, "לא נמצא".encode(), "text/plain; charset=utf-8")
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype.endswith("javascript"):
            ctype += "; charset=utf-8"
        with open(full, "rb") as f:
            body = f.read()
        if rel == "index.html":
            body = body.replace(b"__BUILD__", build_id().encode())
        # index.html always fresh; assets are fetched with ?v=<build> so they may be cached
        cache = "no-cache" if rel == "index.html" else "public, max-age=86400"
        extra = None
        if re.match(r"^lessons/[a-z0-9][a-z0-9-]*\.html$", rel):
            extra = {"Content-Security-Policy": LESSON_CSP, "X-Frame-Options": "SAMEORIGIN"}
            head, sep, tail = body.rpartition(b"</body>")
            body = head + LESSON_ESC + sep + tail if sep else body + LESSON_ESC
        self._send(200, body, ctype, extra, cache=cache)

    def _api(self, method):
        req = Request(self, method)
        try:
            for m, rx, fn, auth, roles in ROUTES:
                if m != method:
                    continue
                mt = rx.match(req.path)
                if not mt:
                    continue
                if method != "GET" and self.headers.get("X-ONB") != "1":
                    raise HttpError(403, "בקשה נחסמה (חסרה כותרת אבטחה)")
                if auth:
                    req.user = security.session_user(req.token())
                    if not req.user:
                        raise HttpError(401, "צריך להתחבר")
                    if roles and req.user["role"] not in roles:
                        raise HttpError(403, "אין לך הרשאה לפעולה הזו")
                    _touch(req.user)
                res = fn(req, **mt.groupdict())
                if isinstance(res, Raw):
                    self.send_response(res.status)
                    self._headers(res.ctype, len(res.body), res.headers)
                    if self.command != "HEAD":
                        self.wfile.write(res.body)
                    return
                return self._json(200, res if res is not None else {"ok": True}, req)
            raise HttpError(404, "אין כתובת כזו")
        except HttpError as e:
            body = {"error": e.message}
            if e.extra:
                body.update(e.extra)
            return self._json(e.status, body, req)
        except (ValueError, TypeError, OverflowError) as e:  # a number or field in the wrong shape
            sys.stderr.write("400 %s %s: %s: %s\n" % (method, req.path, type(e).__name__, e))
            return self._json(400, {"error": "ערך לא תקין בבקשה"}, req)
        except sqlite3.IntegrityError as e:  # e.g. a reference to a row that does not exist
            sys.stderr.write("409 %s %s: %s\n" % (method, req.path, e))
            return self._json(409, {"error": "הבקשה מתנגשת עם נתונים קיימים"}, req)
        except Exception:
            traceback.print_exc()
            return self._json(500, {"error": "שגיאה בשרת. הפרטים נרשמו בלוג של ה-pod."}, req)


_last_touch = {}


def _touch(user):
    t = time.time()
    if t - _last_touch.get(user["id"], 0) > 60:
        _last_touch[user["id"]] = t
        with db.tx() as c:
            c.execute("UPDATE users SET last_seen=? WHERE id=?", (t, user["id"]))


def serve(bind, port):
    srv = ThreadingHTTPServer((bind, port), Handler)
    srv.daemon_threads = True
    print("listening on %s:%d" % (bind, port), flush=True)
    srv.serve_forever()
