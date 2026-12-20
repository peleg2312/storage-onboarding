"""The demo's own exams (בחנים), for content that has none: one at the end of each main subject.

The real course has its own exam parts now, so with it nothing is added. For content without any, the demo's
copy gets one exam per subject, placed after the last chapter of the subject's part in the weekly plan, as the
importer would create it (kind "exam").
"""
import copy
import re

# (task id, word that names the subject's part, title, what the exam covers, what the חופף checks)
EXAMS = [
    ("exam-mds", "MDS", "בוחן MDS",
     "<p>בוחן בעל פה ובמעבדה עם החופף, בערך שעה וחצי. הוא מסכם את פרקי MDS ו-UCS: VSAN, zoning ב-enhanced mode, "
     "fcalias ו-device-alias, NPV ו-NPIV, congestion ו-DIRL.</p>"
     "<ul><li><strong>בעל פה:</strong> מה קורה מה-FLOGI ועד שהשרת רואה LUN, ולמה עובדים בכל fabric בנפרד.</li>"
     "<li><strong>במעבדה:</strong> חשיפת host חדש בשני ה-fabrics לפי התהליך שלנו: device-alias, zone, zoneset והפעלה, ואימות בכל שלב.</li>"
     "<li><strong>חקירה:</strong> החופף מציג פורט עם תקלה, ומסבירים מה בודקים ובאיזה סדר.</li></ul>"
     "<p>כשמוכנים, מגישים כאן הודעה קצרה: שסיימתם את הפרקים והמשימות, ומתי נוח לכם. החופף קובע מועד, ומאשר כאן אחרי הבוחן. "
     "האישור פותח את הפרקים הבאים.</p>",
     ["חשיפת host: הסדר נכון, ואימות ב-zoneset הפעיל לפני שעוברים ל-fabric B.",
      "מסביר למה enhanced mode נועל את ה-fabric, ומה עושים כשנשאר session פתוח.",
      "בחקירה: מתחיל מה-FLOGI ומה-show interface, לא מניחוש."]),
    ("exam-pmax", "PowerMax", "בוחן PowerMax",
     "<p>בוחן בעל פה ובמעבדה עם החופף, בערך שעה וחצי. הוא מסכם את פרקי PowerMax: הארכיטקטורה הלוגית, "
     "storage group, port group, initiator group ו-masking view, SnapVX ו-SRDF, וחקירת ביצועים.</p>"
     "<ul><li><strong>בעל פה:</strong> איך LUN מגיע ל-host דרך ה-masking view, ומה ההבדל בין SnapVX ל-SRDF.</li>"
     "<li><strong>במעבדה:</strong> storage group חדש עם volumes, וחשיפה ל-host ב-Unisphere.</li>"
     "<li><strong>חקירה:</strong> בגרפים של Unisphere, למצוא storage group עם response time גבוה ולהסביר למה.</li></ul>"
     "<p>כשמוכנים, מגישים כאן הודעה קצרה, והחופף קובע מועד. האישור פותח את הפרקים הבאים.</p>",
     ["masking view: יודע להסביר כל אחד מארבעת הרכיבים, ומה קורה כשאחד חסר.",
      "בגרפים: מבחין בין עומס של ה-host לבין בעיה במערך.",
      "SnapVX מול SRDF: מתי כל אחד, ומה ההשפעה על ביצועים."]),
    ("exam-netapp", "NetApp", "בוחן NetApp",
     "<p>בוחן בעל פה ובמעבדה עם החופף, בערך שעה וחצי. הוא מסכם את פרקי NetApp ONTAP: cluster, SVM, aggregate, "
     "volume ו-LUN, FC LIF, igroup ומיפוי, snapshots ו-efficiency, וחקירת ביצועים.</p>"
     "<ul><li><strong>בעל פה:</strong> מה הדרך מ-aggregate ועד LUN שה-host רואה, ולמה ה-LIF חשוב ל-ALUA.</li>"
     "<li><strong>במעבדה:</strong> SVM עם FC LIF, volume ו-LUN, igroup ומיפוי ל-host של ה-lab.</li>"
     "<li><strong>חקירה:</strong> ב-OCUM וב-Grafana, למצוא volume עם latency גבוה ולהסביר מה גורם לו.</li></ul>"
     "<p>כשמוכנים, מגישים כאן הודעה קצרה, והחופף קובע מועד. האישור פותח את הפרקים הבאים.</p>",
     ["חשיפת LUN: igroup עם ה-WWPNs הנכונים, ומיפוי שנבדק מצד ה-host.",
      "מבין למה נתיבים דרך ה-node השני הם non-optimized.",
      "בחקירה: מפריד בין latency של ה-volume לבין QoS או עומס על ה-node."]),
    ("exam-pflex", "PowerFlex", "בוחן PowerFlex",
     "<p>בוחן בעל פה ובמעבדה עם החופף, בערך שעה וחצי. הוא מסכם את פרקי PowerFlex: MDM, SDS ו-SDC, protection domain "
     "ו-storage pool, PFMP, scli ותפעול יומיומי.</p>"
     "<ul><li><strong>בעל פה:</strong> מה קורה ל-I/O כש-SDS נופל, ואיך ה-rebuild עובד.</li>"
     "<li><strong>במעבדה:</strong> volume חדש ומיפוי ל-SDC, ב-PFMP וב-scli.</li>"
     "<li><strong>חקירה:</strong> SDC שמדווח על נתיבים חסרים: מה בודקים ובאיזה סדר.</li></ul>"
     "<p>כשמוכנים, מגישים כאן הודעה קצרה, והחופף קובע מועד. האישור פותח את הפרקים הבאים.</p>",
     ["מסביר את התפקיד של MDM, SDS ו-SDC בלי לבלבל ביניהם.",
      "מיפוי volume ל-SDC, ובדיקה שה-SDC רואה אותו.",
      "בחקירה: בודק רשת ו-SDC לפני שמאשים את המערכת."]),
    ("exam-ocp", "OpenShift", "בוחן OpenShift",
     "<p>בוחן בעל פה ובמעבדה עם החופף, בערך שעה וחצי. הוא מסכם את פרקי OpenShift: PV, PVC ו-StorageClass, "
     "CSI של PowerFlex ו-Trident, VolumeAttachment, ותקלות אחסון בקלאסטר.</p>"
     "<ul><li><strong>בעל פה:</strong> מה קורה מרגע שנוצר PVC ועד שה-pod כותב לדיסק.</li>"
     "<li><strong>במעבדה:</strong> PVC ב-StorageClass של PowerFlex, ומעקב אחרי ה-volume עד המערך.</li>"
     "<li><strong>חקירה:</strong> pod שלא עולה בגלל volume (Pending או Multi-Attach): מה בודקים ובאיזה סדר.</li></ul>"
     "<p>כשמוכנים, מגישים כאן הודעה קצרה, והחופף קובע מועד. האישור מסיים את הבחנים של החפיפה.</p>",
     ["עוקב אחרי volume מה-PVC דרך ה-PV וה-VolumeAttachment עד המערך.",
      "בחקירה: קורא events ולוגים של ה-CSI driver לפני שמשנה משהו.",
      "מבין את ההבדל בין access modes, ולמה RWO נתקע ב-Multi-Attach."]),
]


def with_exams(content):
    """(content with the demo's exams, ids added). Returns the content unchanged when it has exams already."""
    if any(t.get("kind") == "exam" for t in content["tasks"]):
        return content, []
    content = copy.deepcopy(content)
    chapters = sorted(content["chapters"], key=lambda c: c["ord"])
    added = []
    for tid, word, title, body, checks in EXAMS:
        part = [c for c in chapters if c.get("week") is not None and word.lower() in c["part"].lower()]
        if not part:
            raise SystemExit("demo exams: no chapter in the weekly plan whose part names %s. Update tools/demo_exams.py." % word)
        ch = part[-1]
        assert not any(t["id"] == tid for t in content["tasks"]), "demo exams: task id %s already exists" % tid
        ords = [t["ord"] for t in content["tasks"] if t["chapter_id"] == ch["id"]]
        content["tasks"].append({
            "id": tid, "chapter_id": ch["id"], "ord": (max(ords) + 1) if ords else 0, "level": 3, "title": title, "kind": "exam",
            "body_html": body, "hints": [],
            "mentor_html": "<h4>נקודות לחופף</h4>\n<ul>\n" + "".join("<li>%s</li>\n" % x for x in checks) + "</ul>\n",
            "scenario": None})
        # the exam card goes right after the chapter's last task, like a task the importer placed
        slot = '<div data-task="%s"></div>' % tid
        last = list(re.finditer(r'<div data-task="[^"]+"></div>', ch["html"]))
        ch["html"] = (ch["html"][:last[-1].end()] + "\n" + slot + ch["html"][last[-1].end():]) if last else ch["html"] + "\n" + slot
        added.append(tid)
    stats = content.get("stats")
    if isinstance(stats, dict):
        stats["tasks"] = len(content["tasks"])
        stats["exams"] = len(added)
    return content, added
