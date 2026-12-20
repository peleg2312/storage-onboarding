"""Fill a running server with a realistic demo: the manager (the one חופף), three trainees, submissions,
a review, an exam (one passed, one waiting), a lab target, a drill and a dry run. Used by the UI smoke test.

    python3 tests/e2e_seed.py http://127.0.0.1:8099 ADMIN_PASSWORD > /tmp/e2e.json

If the content has no exam yet, the last task of an early week-1 chapter is turned into one (on this demo
server only), so the smoke test always sees locked chapters.
"""
import base64
import json
import sys
import urllib.request
from http.cookiejar import CookieJar

BASE = sys.argv[1].rstrip("/")
ADMIN_PW = sys.argv[2]


class Client:
    def __init__(self):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

    def call(self, method, path, body=None, ok=True):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(BASE + path, data=data, method=method,
                                     headers={"X-ONB": "1", "Content-Type": "application/json"})
        try:
            with self.op.open(req) as r:
                return json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            res = json.loads(e.read() or b"{}")
            if ok:
                raise SystemExit("%s %s -> %s %s" % (method, path, e.code, res))
            res["_status"] = e.code
            return res

    def login(self, user, pw):
        self.call("POST", "/api/login", {"username": user, "password": pw})
        return self


admin = Client().login("admin", ADMIN_PW)
out = {"admin": ["admin", ADMIN_PW]}

# ---- an exam in week 1, unless the content already has exams ----
content = admin.call("GET", "/api/admin/export")
ch_ord = {c["id"]: ((c.get("week") or 9999), c["ord"]) for c in content["chapters"]}  # plan order
exams = sorted((t for t in content["tasks"] if t["kind"] == "exam"), key=lambda t: (ch_ord[t["chapter_id"]], t["ord"]))
if not exams:
    week1 = [c for c in content["chapters"] if c["week"] == 1]
    with_tasks = [c for c in week1 if any(t["chapter_id"] == c["id"] and t["kind"] == "task" for t in content["tasks"])]
    exam_ch = with_tasks[min(5, len(with_tasks) - 2)]
    t = [t for t in content["tasks"] if t["chapter_id"] == exam_ch["id"] and t["kind"] == "task"][-1]
    t["kind"] = "exam"
    admin.call("POST", "/api/admin/import", {"content": content, "apply": True})
    exams = [t]
exam = exams[0]
out["exam"] = exam["id"]
out["exam_chapter"] = exam["chapter_id"]

# ---- trainees: the manager types their passwords ----
trainees = {}
for u, name in (("noam", "נועם כהן"), ("yael", "יעל ברק"), ("omer", "עומר שגיא")):
    admin.call("POST", "/api/users", {"username": u, "display_name": name, "role": "trainee",
                                      "password": "1234", "start_date": "2026-11-20"})
    trainees[u] = Client().login(u, "1234")
out["trainees"] = [[u, "1234"] for u in trainees]
ids = {x["username"]: x["id"] for x in admin.call("GET", "/api/users")["items"]}
out["ids"] = ids

outline = trainees["noam"].call("GET", "/api/outline")
ch_ids = [c["id"] for c in outline["chapters"]]
open_ids = [c for c in ch_ids if c not in outline["locked"]]
for cid in open_ids[:4]:
    trainees["noam"].call("POST", "/api/my/read/" + cid, {"read": True})
    trainees["yael"].call("POST", "/api/my/read/" + cid, {"read": True})
out["locked_chapter"] = next(c for c in ch_ids if c in outline["locked"])

# find three ordinary tasks in early (open) chapters
plain = []
for cid in open_ids:
    for t in trainees["noam"].call("GET", "/api/chapter/" + cid)["tasks"]:
        if t["kind"] == "task":
            plain.append(t["id"])
    if len(plain) >= 3:
        break
t1, t2, t3 = plain[:3]
trainees["noam"].call("POST", "/api/my/task/%s/start" % t1)
trainees["noam"].call("POST", "/api/my/task/%s/hint/0" % t1, ok=False)
s1 = trainees["noam"].call("POST", "/api/submissions", {
    "task_id": t1, "body": "בדקתי את ה-zoning ב-VSAN 20.\nיש שני initiators ו-target אחד, בדיוק כמו שצריך.",
    "files": [{"name": "show-zone.txt", "mime": "text/plain", "data": base64.b64encode(b"zone name z1 vsan 20\n  member pwwn 10:00:00:00:c9:00:00:01\n").decode()}]})
trainees["noam"].call("POST", "/api/submissions", {"task_id": t2, "body": "תשובה למשימה השנייה."})
admin.call("POST", "/api/submissions/%d/review" % s1["id"], {"decision": "approved", "comment": "מצוין, מדויק.", "score": 5})
# yael's answer: the manager marks two parts of it, sends a corrected file and returns it; yael answers one note
YAEL = "סיכום קצר של המשימה.\nה-host רואה את ה-LUN דרך שני נתיבים, ולכן הכל תקין.\nלא בדקתי את ה-ALUA."
s2 = trainees["yael"].call("POST", "/api/submissions", {"task_id": t1, "body": YAEL})


def note(sid, body, quote, text, who=admin):
    i = body.index(quote)
    return who.call("POST", "/api/submissions/%d/comments" % sid, {"body": text, "quote": quote, "start": i, "end": i + len(quote)})


n1 = note(s2["id"], YAEL, "דרך שני נתיבים, ולכן הכל תקין", "שני נתיבים לא אומרים שהכל תקין. מה מצב כל נתיב?")
note(s2["id"], YAEL, "לא בדקתי את ה-ALUA", "את זה צריך לבדוק. איזה נתיב Active/Optimized?")
admin.call("POST", "/api/submissions/%d/review" % s2["id"], {"decision": "needs_work", "comment": "חסר הסבר על ה-target ועל מצב הנתיבים.", "score": 2,
                                                             "files": [{"name": "paths-example.txt", "mime": "text/plain",
                                                                        "data": base64.b64encode("path 1: active/optimized\npath 2: active/non-optimized\n".encode()).decode()}]})
trainees["yael"].call("POST", "/api/submissions/%d/comments" % s2["id"], {"body": "הבנתי, אבדוק את מצב כל נתיב.", "parent_id": n1["id"]})
trainees["yael"].call("POST", "/api/submissions/%d/comments" % s2["id"], {"body": "מוסיפה עכשיו."})

# the exam: yael passed it (all of them), noam's is waiting for the manager, omer hasn't sent it
for ex in exams:  # yael passed every exam, so the whole course is open to her
    ey = trainees["yael"].call("POST", "/api/submissions", {"task_id": ex["id"], "body": "תשובות לבוחן."})
    admin.call("POST", "/api/submissions/%d/review" % ey["id"], {"decision": "approved", "comment": "עברת.", "score": 5})
# noam sent every part of the first exam chapter (practical, oral, ...); all wait for the manager
noam_exam = [trainees["noam"].call("POST", "/api/submissions", {"task_id": ex["id"], "body": "התשובות שלי לבוחן."})["id"]
             for ex in exams if ex["chapter_id"] == exam["chapter_id"]]
out["exam_sub"] = noam_exam[0]
out["exam_subs"] = noam_exam
out["subs"] = [s1["id"], s2["id"]]
out["tasks"] = [t1, t2, t3]
out["chapter"] = ch_ids[0]

tg = admin.call("POST", "/api/admin/targets", {"name": "lab-mds-a", "kind": "mds", "base_url": "https://lab-mds-a.lab.local",
                                               "identity": "lab-mds-a", "secret_ref": "gd-lab-mds-a", "options": {},
                                               "allowed_objects": ["vsan=20", "zone=z_esx01_*", "member=esx01_hba*", "interface=fc1/4[0-9]"]})
out["target"] = tg["id"]
g = admin.call("GET", "/api/gameday")
mds = [s for s in g["scenarios"] if s["kind"] == "mds"]
sc = mds[0]
d = admin.call("POST", "/api/drills", {"trainee_id": ids["omer"], "task_id": sc["task_id"], "target_id": tg["id"]})
params = {p["name"]: p["example"] for p in sc["params"]}
plan = admin.call("POST", "/api/gameday/plan", {"scenario": sc["key"], "action": "break", "target_id": tg["id"],
                                                "params": params, "drill_id": d["id"]}, ok=False)
out["drill"] = d["id"]
out["plan"] = plan.get("id")
out["plan_status"] = plan.get("status") or plan.get("error")
out["scenario"] = sc["key"]
json.dump(out, sys.stdout, ensure_ascii=False)
