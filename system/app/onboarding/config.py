"""Settings come from environment variables (an OpenShift ConfigMap/Secret). Nothing is downloaded at runtime."""
import os


def _int(name, default):
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


DATA_DIR = os.environ.get("ONB_DATA_DIR", "/data")
BIND = os.environ.get("ONB_BIND", "0.0.0.0")
PORT = _int("ONB_PORT", 8080)
SESSION_HOURS = _int("ONB_SESSION_HOURS", 12)
# auto: Secure cookie when the route says the browser used https (X-Forwarded-Proto)
SECURE_COOKIES = os.environ.get("ONB_SECURE_COOKIES", "auto").lower()
MAX_UPLOAD_MB = _int("ONB_MAX_UPLOAD_MB", 10)
MAX_BODY_MB = _int("ONB_MAX_BODY_MB", 25)
TRUST_PROXY = os.environ.get("ONB_TRUST_PROXY", "true").lower() == "true"
# How many proxies in front of the pod append to X-Forwarded-For (the OpenShift router: 1).
# The client address is that many entries from the right; entries further left are client-supplied.
TRUSTED_HOPS = max(1, _int("ONB_TRUSTED_HOPS", 1))
ADMIN_USER = os.environ.get("ONB_ADMIN_USER", "admin")
# The one manager (the only חופף). Password: ONB_ADMIN_PASSWORD, else the file, else "123".
ADMIN_PASSWORD = os.environ.get("ONB_ADMIN_PASSWORD", "")
ADMIN_PASSWORD_FILE = os.environ.get("ONB_ADMIN_PASSWORD_FILE", "")
DEFAULT_ADMIN_PASSWORD = "123"
ADMIN_NAME = os.environ.get("ONB_ADMIN_NAME", "החופף")
APP_TITLE = os.environ.get("ONB_TITLE", "חפיפת צוות אחסון")

# An AI server inside the network that checks written answers (ai_check.py). Off while the URL or the model is empty.
AI_URL = os.environ.get("ONB_AI_URL", "").strip()      # up to and including /v1
AI_MODEL = os.environ.get("ONB_AI_MODEL", "").strip()
AI_KEY = os.environ.get("ONB_AI_KEY", "")
AI_KEY_FILE = os.environ.get("ONB_AI_KEY_FILE", "")
AI_CA = os.environ.get("ONB_AI_CA", "")                # a CA file, when the server's certificate is internal
AI_TIMEOUT = _int("ONB_AI_TIMEOUT", 180)

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(HERE, "static")
SEED_FILE = os.environ.get("ONB_SEED_FILE", os.path.join(HERE, "seed", "content.json"))


def db_path():
    return os.path.join(DATA_DIR, "onboarding.db")


def files_dir():
    return os.path.join(DATA_DIR, "files")
