"""HTTP transport for lab systems, and where credentials come from.

Credentials are never stored in the database or the code. Each lab target names a
secret (secret_ref). The OpenShift Secret is mounted at
    $GAMEDAY_SECRETS_DIR/<secret_ref>/username
    $GAMEDAY_SECRETS_DIR/<secret_ref>/password   (or token, for OpenShift)
"""
import base64
import http.cookiejar
import json
import os
import re
import ssl
import urllib.error
import urllib.request

SECRET_REF = re.compile(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")


class LabError(Exception):
    """The lab system answered with an error, or could not be reached."""


def read_secret(ref, secrets_dir):
    if not SECRET_REF.match(ref or ""):
        raise LabError("secret_ref לא תקין")
    base = os.path.join(secrets_dir, ref)
    out = {}
    for k in ("username", "password", "token", "ca.crt"):
        p = os.path.join(base, k)
        if os.path.isfile(p):
            with open(p, encoding="utf-8") as f:
                out[k] = f.read().strip() if k != "ca.crt" else f.read()
    if not out.get("password") and not out.get("token"):
        raise LabError("לא נמצאו פרטי התחברות ב-%s (צריך username ו-password, או token)" % base)
    return out


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


class HttpTransport:
    """One instance per run. Keeps cookies (vCenter SOAP session) within the run only."""

    def __init__(self, base_url, verify=True, ca_pem=None, timeout=30):
        self.base = base_url.rstrip("/")
        if not self.base.lower().startswith("https://"):
            raise LabError("כתובת ה-target חייבת להתחיל ב-https://")
        ctx = ssl.create_default_context()
        if ca_pem:
            ctx.load_verify_locations(cadata=ca_pem)
        ca_file = os.environ.get("GAMEDAY_CA_BUNDLE")
        if ca_file and os.path.isfile(ca_file):
            ctx.load_verify_locations(cafile=ca_file)
        if not verify:
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
        self.timeout = timeout
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPSHandler(context=ctx), urllib.request.HTTPCookieProcessor(self.jar), _NoRedirect())

    def request(self, method, path, headers=None, body=None):
        url = self.base + path
        data = body if isinstance(body, (bytes, type(None))) else body.encode("utf-8")
        req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
        try:
            with self.opener.open(req, timeout=self.timeout) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers or {}), e.read() if e.fp else b""
        except Exception as e:  # DNS, TLS, timeout
            raise LabError("אין חיבור ל-%s: %s" % (self.base, e))


def basic(user, pw):
    return "Basic " + base64.b64encode(("%s:%s" % (user, pw)).encode()).decode()


def jbody(raw):
    if not raw:
        return None
    try:
        return json.loads(raw.decode("utf-8"))
    except Exception:
        return raw.decode("utf-8", "replace")
