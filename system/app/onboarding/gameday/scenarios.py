"""The eleven scripted game day scenarios, ported from the bash scripts to the systems' APIs.

Each scenario:
  - acts on one specific object (a zone member, a switch port, a LIF, a volume, a subsystem host,
    a volume/SDC pair, a PVC in the lab namespace, a VM disk, a VM snapshot, a PowerMax storage group), never a whole system;
  - checks guards before it changes anything, and refuses when the object is not what it expects;
  - saves the old value so restore puts back exactly what was there;
  - on restore, notices when the trainee already fixed it and skips the change.
"""
import json
import re
import urllib.parse

from .transport import LabError

NAME = r"^[A-Za-z0-9_.-]{1,64}$"
WWN = r"^([0-9A-Fa-f]{2}:){7}[0-9A-Fa-f]{2}$"
IFACE = r"^fc[0-9]{1,2}/[0-9]{1,3}$"
DEVICE = r"^(naa\.[0-9a-fA-F]{16,32}|eui\.[0-9a-fA-F]{16,32})$"
HOST = r"^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$"
DIRPORT = r"^[0-9]{1,2}[A-Za-z]:[0-9]{1,3}$"
LUNPATH = r"^/vol/[A-Za-z0-9_.-]{1,64}/[A-Za-z0-9_.-]{1,64}$"
NQN = r"^nqn\.[0-9]{4}-[0-9]{2}\.[A-Za-z0-9.-]{1,100}:[A-Za-z0-9:._-]{1,150}$"
IPV4 = r"^((25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])$"
K8S = r"^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$"
INT = r"^[0-9]{1,7}$"


class Refused(Exception):
    """A guard said no. Nothing was changed."""


def exact(recs, name):
    """ONTAP query values are patterns ("a..z" is a range, and the allow list's globs cannot see that):
    keep only the records whose name is exactly the one asked for."""
    return [r for r in recs or [] if r.get("name") == name]


def P(name, label, pattern, obj=False, required=True, example="", help="", choices=None, rng=None):
    return {"name": name, "label": label, "pattern": pattern, "object": obj, "required": required,
            "example": example, "help": help, "choices": choices, "range": rng}


class Scenario:
    key = ""
    task_id = ""
    kind = ""
    title = ""
    what = ""
    params = []
    confirm = ""          # param the mentor types to confirm
    restore_params = None  # params restore takes (default: the object params)
    lab_names = ""        # object field whose allow list also checks related names (run_break gets lab_name=)

    def object_key(self, p):
        return "|".join("%s=%s" % (x["name"], p.get(x["name"], "")) for x in self.params if x["object"])

    def plan(self, action, p):
        raise NotImplementedError

    def run_break(self, d, p, log):
        raise NotImplementedError

    def run_restore(self, d, p, saved, log):
        raise NotImplementedError


# ------------------------------------------------------------------ 01 MDS zone member
class MdsZoneMember(Scenario):
    key, task_id, kind = "01-mds-zone-member", "gameday-1", "mds"
    title = "הוצאת member מ-zone ב-MDS"
    what = ("מוציא member אחד מ-zone ומפעיל מחדש את ה-zoneset הפעיל (וב-enhanced גם commit). אצלנו smart zoning: בכל zone "
            "שני fcalias, אחד init ואחד target. התפקיד נשמר, וה-restore מחזיר את ה-member עם אותו תפקיד. "
            "pwwn ו-device-alias עדיין נתמכים.")
    params = [P("vsan", "VSAN", r"^[0-9]{1,4}$", obj=True, example="20", rng=(1, 4094)),
              P("zone", "Zone", NAME, obj=True, example="z_esx01_pmax"),
              P("member_type", "סוג member", r"^(fcalias|pwwn|device-alias)$", example="fcalias",
                help="אצלנו fcalias (smart zoning: התפקיד init או target נשמר ומוחזר כמו שהיה)",
                choices=["fcalias", "pwwn", "device-alias"]),
              P("member", "Member (שם ה-fcalias, או pwwn / device-alias)",
                r"^([0-9A-Fa-f]{2}:){7}[0-9A-Fa-f]{2}$|^[A-Za-z0-9_.-]{1,64}$", obj=True, example="lab_host1_hba1"),
              P("zoneset", "Zoneset (לא חובה, ברירת מחדל: הפעיל)", NAME, required=False, example="ZS_FAB_B")]
    confirm = "member"

    def plan(self, action, p):
        v, z, t, m = p["vsan"], p["zone"], p["member_type"], p["member"]
        zs = p.get("zoneset") or "<הזונסט הפעיל>"
        add = action == "restore"
        return [
            ("identity", "show switchname, משווה לזהות שהוגדרה ל-target"),
            ("read", "show zone status vsan %s" % v),
            ("read", "show zone name %s vsan %s" % (z, v)),
            ("read", "show zoneset active vsan %s" % v),
            ("guard", "עוצר אם יש zoning session פתוח של מישהו אחר ב-VSAN"),
            ("guard", "עוצר אם ה-zone לא קיים, או ש-%s %s %s בו" % (t, m, "כבר נמצא ב-zone ובזונסט הפעיל (הנחפף כבר תיקן, מדלג; אם הוא רק ב-zone, רק מפעיל)" if add else "לא נמצא")),
            ("guard", "עוצר אם ה-zone לא בזונסט הפעיל, או ש-zoneset שנבחר אינו הפעיל"),
            ("change", "conf t ; zone name %s vsan %s ; %smember %s %s%s ; exit" % (
                z, v, "" if add else "no ", t, m, " <התפקיד שנשמר בשבירה: init / target, אם היה>" if add else "")),
            ("guard", "עוצר אם ב-zone יש רק member אחד (zone ריק לא נכנס לזונסט הפעיל, ואז אין ממה לשחזר)" if not add else
             "עוצר אם הזונסט הפעיל היום אינו זה שהיה פעיל בשבירה (הפעלה של זונסט אחר משנה את כל ה-fabric)"),
            ("change", "zoneset activate name %s vsan %s" % (zs, v)),
            ("change", "zone commit vsan %s   (רק ב-enhanced zoning)" % v),
            ("warn", "ההפעלה היא פעולה על כל ה-VSAN: היא מפיצה ל-fabric את כל ה-full zoning database של %s, כולל שינויים "
                     "שמישהו הגדיר ועוד לא הפעיל, ושולחת RSCN לכל ה-hosts ב-VSAN %s. בודקים לפני שמריצים." % (zs, v)),
            ("verify", "show zone name %s vsan %s" % (z, v)),
        ]

    def _reads(self, d, p, log):
        v, z = p["vsan"], p["zone"]
        status = d.show("show zone status vsan %s" % v)
        log.read("show zone status vsan %s" % v, status)
        mode = (re.search(r"mode:\s*(\w+)", status) or [None, "basic"])[1].lower()
        sess = re.search(r"session:\s*(\S+)", status)
        if sess and sess.group(1).lower() not in ("none", "-"):
            raise Refused("יש zoning session פתוח ב-VSAN %s (%s). מישהו אחר עורך zoning, נסו אחר כך." % (v, sess.group(1)))
        zone = d.show("show zone name %s vsan %s" % (z, v))
        log.read("show zone name %s vsan %s" % (z, v), zone)
        if ("zone name %s vsan %s" % (z, v)) not in zone:
            raise Refused("ה-zone %s לא קיים ב-VSAN %s" % (z, v))
        active = d.show("show zoneset active vsan %s" % v)
        log.read("show zoneset active vsan %s" % v, active)
        m = re.search(r"^\s*zoneset name (\S+) vsan", active, re.M)
        if not m:
            raise Refused("אין zoneset פעיל ב-VSAN %s" % v)
        azs = m.group(1)
        if p.get("zoneset") and p["zoneset"] != azs:
            raise Refused("ה-zoneset %s אינו הפעיל (%s). הפעלה של zoneset אחר תשנה הרבה יותר מהתרחיש." % (p["zoneset"], azs))
        if ("zone name %s vsan %s" % (z, v)) not in active:
            raise Refused("ה-zone %s לא נמצא בזונסט הפעיל, אז שינוי בו לא ישפיע על כלום" % z)
        if p["member_type"] == "fcalias":
            # smart zoning: "fcalias name <a> vsan <n> init" (or "[init]"); also the plain form without a role.
            # VERIFY on your NX-OS: the layout of smart-zone member lines
            alts = [r"fcalias\s+name\s+%s\s+vsan\s+\d+(\]|\s|$)" % re.escape(p["member"])]
        else:
            alts = [r"%s\s+%s(\]|\s|$)" % (re.escape(p["member_type"]), re.escape(p["member"]))]
        if p["member_type"] == "device-alias":
            # in basic device-alias mode (the MDS default), or when the host was zoned by pwwn, the zone keeps the
            # pwwn and show prints "pwwn <wwn> [alias]"; the change then acts on that pwwn (see wwn below)
            alts.append(r"pwwn\s+[0-9A-Fa-f:]+\]?\s+\[%s\](\s|$)" % re.escape(p["member"]))
        # the active zoneset prints a logged-in member as "* fcid 0x.. [pwwn <wwn>] [alias]" or "* fcid 0x.. [device-alias <a>]"
        member_re = re.compile(r"^\s*(\*\s*fcid\s+\S+\s+\[)?(%s)" % "|".join(alts), re.M | re.I)
        # a device-alias shown only as "pwwn <wwn> [alias]" (basic device-alias mode, or the host was zoned by pwwn):
        # the zone holds the pwwn, so the change acts on that pwwn ("no member device-alias" fails in enhanced mode)
        wwn = None
        if p["member_type"] == "device-alias" and not re.search(
                r"^\s*device-alias\s+%s(\s|$)" % re.escape(p["member"]), zone, re.M | re.I):
            w = re.search(r"^\s*pwwn\s+([0-9A-Fa-f:]{23})\s+\[%s\](\s|$)" % re.escape(p["member"]), zone, re.M | re.I)
            wwn = w.group(1).lower() if w else None
        lines = [ln for ln in zone.splitlines()[1:] if ln.strip() and not ln.strip().startswith("zone name")]
        # an fcalias member is followed by its own members, indented deeper: count only the zone's own members
        indent = min((len(ln) - len(ln.lstrip()) for ln in lines), default=0)
        members = [ln for ln in lines if len(ln) - len(ln.lstrip()) == indent]
        # smart zoning: the member's role (init / target / both) on its line, kept so restore puts it back the same way
        role, aliased = None, []
        for i, ln in enumerate(lines):
            if len(ln) - len(ln.lstrip()) == indent and member_re.match(ln):
                rest = member_re.sub("", ln, count=1).split()
                roles = [w.strip("[]").lower() for w in rest if w.strip("[]").lower() in ("init", "target", "both")]
                role = roles[0] if roles else None
                for sub in lines[i + 1:]:  # an fcalias's pwwns, as the active zoneset may print them
                    if len(sub) - len(sub.lstrip()) == indent:
                        break
                    w = re.search(r"pwwn\s+([0-9A-Fa-f:]{23})", sub)
                    if w:
                        aliased.append(w.group(1).lower())
                break
        # this zone's lines in the active zoneset: a member added to the full database but not activated is not fixed
        sect, inz = [], False
        for ln in active.splitlines():
            if re.match(r"^\s*zone name ", ln):
                inz = ln.split() == ["zone", "name", z, "vsan", v]
            elif inz:
                sect.append(ln)
        sect = "\n".join(sect)
        in_active = bool(member_re.search(sect))
        if p["member_type"] == "fcalias" and not in_active:
            # the active zoneset may print an fcalias expanded to its pwwns ("* fcid 0x.. [pwwn <wwn>]"). VERIFY on your NX-OS
            in_active = bool(re.search(r"^\s*fcalias\s+name\s+%s(\s|$)" % re.escape(p["member"]), sect, re.M | re.I)) or (
                bool(aliased) and all(re.search(r"pwwn\s+%s" % re.escape(w), sect, re.I) for w in aliased))
        return mode, azs, bool(member_re.search(zone)), len(members), in_active, wwn, role

    def _apply(self, d, p, zs, mode, add, log, member=True, wwn=None, role=None):
        v = p["vsan"]
        mt, mem = ("pwwn", wwn) if wwn else (p["member_type"], p["member"])
        # remove by name only, as break.sh does ("no member fcalias <a>"); add back with the saved role.
        # VERIFY on your NX-OS: "no member fcalias <a>" removes a smart-zone member without naming its role
        line = "%smember %s %s%s" % ("" if add else "no ", mt, mem, " %s" % role if add and role else "")
        cmds = ["zone name %s vsan %s" % (p["zone"], v), line, "exit"] if member else []
        cmds.append("zoneset activate name %s vsan %s" % (zs, v))
        if mode == "enhanced":
            cmds.append("zone commit vsan %s" % v)
        log.change(" ; ".join(cmds))
        try:
            d.conf(cmds)
        except LabError:
            if mode == "enhanced":
                # a failed command leaves our zoning session (and the VSAN's zoning lock) open with pending
                # changes: discard them, so the VSAN is not left locked. VERIFY on your NX-OS
                try:
                    d.conf(["no zone commit vsan %s" % v])
                    log.info("השינויים שלא נשמרו בוטלו (no zone commit vsan %s) וה-lock של ה-VSAN שוחרר." % v)
                except LabError as e:
                    log.error("לא הצלחתי לבטל את ה-session הפתוח: %s. משחררים ידנית (no zone commit vsan %s)." % (e, v))
            raise
        out = d.show("show zone name %s vsan %s" % (p["zone"], v))
        log.verify("show zone name %s vsan %s" % (p["zone"], v), out)

    def run_break(self, d, p, log):
        mode, azs, present, count, _, wwn, role = self._reads(d, p, log)
        if not present:
            raise Refused("ב-zone אין member '%s %s'" % (p["member_type"], p["member"]))
        if count < 2:
            raise Refused("ה-member הוא היחיד ב-zone. zone ריק יוצא מהזונסט הפעיל, ואז ה-restore לא ימצא אותו. בוחרים zone עם שני members לפחות.")
        log.info("מצב zoning: %s, zoneset פעיל: %s, ה-member נמצא (תפקיד ב-smart zoning: %s)" % (mode, azs, role or "אין"))
        log.warn("zoneset activate מפיץ ל-VSAN %s את כל ה-full zoning database של %s, כולל שינויים שעוד לא הופעלו." % (p["vsan"], azs))
        if wwn:
            log.info("ה-device-alias %s מופיע ב-zone כ-pwwn %s: מוציא ומחזיר לפי ה-pwwn." % (p["member"], wwn))
        self._apply(d, p, azs, mode, False, log, wwn=wwn)
        return {"mode": mode, "zoneset": azs, "pwwn": wwn, "role": role}

    def run_restore(self, d, p, saved, log):
        mode, azs, present, _, in_active, _, _ = self._reads(d, p, log)
        if present and in_active:
            log.info("ה-member כבר נמצא ב-zone ובזונסט הפעיל: הנחפף כבר תיקן. לא משנה כלום.")
            return
        if saved.get("zoneset") and saved["zoneset"] != azs:
            # activating the zoneset saved at break time would replace the whole fabric's active zoning
            raise Refused("הזונסט הפעיל עכשיו הוא %s ולא %s שהיה פעיל בשבירה. הפעלה של %s תחליף את ה-zoning של כל ה-VSAN. "
                          "משחזרים ידנית." % (azs, saved["zoneset"], saved["zoneset"]))
        if present:
            # the trainee put it back in the zone but did not activate (the usual miss): only activate
            log.info("ה-member חזר ל-zone אבל לא הופעל: מפעיל את הזונסט בלי לשנות את ה-zone.")
        self._apply(d, p, azs, mode, True, log, member=not present, wwn=saved.get("pwwn"), role=saved.get("role"))


# ------------------------------------------------------------------ 02 MDS port shut
class MdsPortShut(Scenario):
    key, task_id, kind = "02-mds-port-shut", "gameday-2", "mds"
    title = "shutdown לפורט F ב-MDS"
    what = "עושה shutdown לפורט F אחד: פורט של ה-NetApp ב-lab, או פורט של host אחד. ה-zoning לא משתנה."
    params = [P("interface", "Interface", IFACE, obj=True, example="fc1/5"),
              P("port_type", "מה מחובר לפורט", r"^[a-z]+$", required=False, example="array", choices=["array", "host"],
                help="array: פורט של מערך ב-lab, עם ה-LIFs שלו. host: פורט של host אחד")]
    confirm = "interface"

    def plan(self, action, p):
        i = p["interface"]
        if action == "break":
            return [("identity", "show switchname"), ("read", "show interface %s" % i),
                    ("guard", "עוצר אם הפורט לא במצב F (E, TE, NP), לא למעלה, או חבר ב-port-channel"),
                    ("read", "show flogi database interface %s" % i),
                    ("read", "show fcns database fcid <FCID> detail vsan <VSAN>")] + (
                   [("guard", "עוצר אם אחד ה-logins על הפורט הוא initiator, או אם אף אחד מהם לא target (צריך פורט של מערך)"),
                    ("guard", "כל ה-LIFs שעל הפורט נופלים יחד. בודקים קודם שלכל host יש עוד נתיב Active")]
                   if p.get("port_type") == "array" else
                   [("guard", "עוצר אם על הפורט יש יותר מ-FLOGI אחד (uplink של NPV או NPIV: shutdown ינתק הרבה hosts)"),
                    ("guard", "עוצר אם המכשיר על הפורט אינו initiator (פורט של מערך משרת הרבה hosts)")]) + [
                    ("change", "conf t ; interface %s ; shutdown" % i), ("verify", "show interface %s brief" % i)]
        return [("identity", "show switchname"), ("read", "show interface %s" % i),
                ("guard", "מדלג אם הפורט כבר לא administratively down (הנחפף כבר תיקן)"),
                ("change", "conf t ; interface %s ; no shutdown" % i), ("verify", "show interface %s brief" % i)]

    def run_break(self, d, p, log):
        i = p["interface"]
        out = d.show("show interface %s" % i)
        log.read("show interface %s" % i, out)
        if re.search(r"port-channel", out, re.I) and re.search(r"[Bb]elongs to", out):
            raise Refused("הפורט חבר ב-port-channel. התרחיש עובד רק על פורט F בודד.")
        mode = re.search(r"Port mode is ([A-Za-z]+)", out)  # "Port mode is F, FCID is 0x..."
        if not mode or mode.group(1).upper() != "F":
            raise Refused("הפורט לא במצב F (נמצא: %s). התרחיש לא נוגע ב-E, TE או NP." % (mode.group(1) if mode else "לא ידוע"))
        if not re.search(r"^\s*%s is up" % re.escape(i), out, re.M):
            raise Refused("הפורט לא למעלה כרגע, אין מה לשבור")
        fl = d.show("show flogi database interface %s" % i)
        log.read("show flogi database interface %s" % i, fl)
        if p.get("port_type") == "array":
            self._array_port(d, i, fl, log)
        else:
            self._host_port(d, i, fl, log)
        cmds = ["interface %s" % i, "shutdown"]
        log.change(" ; ".join(cmds))
        d.conf(cmds)
        log.verify("show interface %s brief" % i, d.show("show interface %s brief" % i))
        return {}

    def _array_port(self, d, i, fl, log):
        """A lab storage port: the physical port plus its LIFs (NPIV). Every login must be a non-initiator."""
        rows = re.findall(r"^\s*%s\s+(\d+)\s+(0x[0-9A-Fa-f]+)\s" % re.escape(i), fl, re.M)
        m = re.search(r"Total number of flogi\s*=\s*(\d+)", fl)
        if not rows or (m and int(m.group(1)) != len(rows)):
            raise Refused("לא הצלחתי לקרוא את כל ה-logins של הפורט מ-show flogi, אז אי אפשר לוודא שזה פורט של מערך.")
        targets = 0
        for vsan, fcid in rows:
            cmd = "show fcns database fcid %s detail vsan %s" % (fcid, vsan)
            ns = d.show(cmd)
            log.read(cmd, ns)
            if re.search(r":[^\s,]*(init|both)", ns, re.I):
                raise Refused("על הפורט יש login של initiator, ולכן זה לא פורט של מערך בלבד. לא נוגעים בו.")
            targets += 1 if re.search(r":[^\s,]*target", ns, re.I) else 0
        if not targets:
            raise Refused("אף login על הפורט לא רשום ב-name server כ-target, אז אי אפשר לוודא שזה פורט של מערך.")

    def _host_port(self, d, i, fl, log):
        m = re.search(r"Total number of flogi\s*=\s*(\d+)", fl)
        n = int(m.group(1)) if m else len(re.findall(r"^\s*%s\s+\d+\s+0x" % re.escape(i), fl, re.M))
        if n != 1:
            # an F port with several logins is an NPV switch uplink or NPIV: shutting it cuts many hosts
            raise Refused("על הפורט יש %s FLOGI (צריך בדיוק אחד). פורט עם כמה logins הוא uplink של NPV או NPIV, "
                          "ו-shutdown שלו מנתק הרבה hosts. התרחיש עובד רק על פורט של host אחד." % (n if (m or n) else "מספר לא ידוע של"))
        row = re.search(r"^\s*%s\s+(\d+)\s+(0x[0-9A-Fa-f]+)\s" % re.escape(i), fl, re.M)
        if not row:
            raise Refused("לא הצלחתי לקרוא את ה-FCID של הפורט מ-show flogi, אז אי אפשר לוודא שזה host ולא פורט של מערך.")
        cmd = "show fcns database fcid %s detail vsan %s" % (row.group(2), row.group(1))
        ns = d.show(cmd)
        log.read(cmd, ns)
        if re.search(r"(scsi-fcp|nvme)[^\s,]*:[^\s,]*target", ns, re.I) or not re.search(r":[^\s,]*init", ns, re.I):
            # a storage port is an F port too, and every host zoned to it would lose that path
            raise Refused("המכשיר על הפורט לא רשום ב-name server כ-initiator בלבד (אולי פורט של מערך). "
                          "shutdown שלו יפגע בכל ה-hosts שעובדים מולו. אם זה פורט של ה-NetApp ב-lab, בוחרים array.")

    def run_restore(self, d, p, saved, log):
        i = p["interface"]
        out = d.show("show interface %s" % i)
        log.read("show interface %s" % i, out)
        if not re.search(r"Administratively down", out, re.I):
            log.info("הפורט כבר לא administratively down: הנחפף כבר תיקן. לא משנה כלום.")
            return
        cmds = ["interface %s" % i, "no shutdown"]
        log.change(" ; ".join(cmds))
        d.conf(cmds)
        log.verify("show interface %s brief" % i, d.show("show interface %s brief" % i))

# ------------------------------------------------------------------ 03 ONTAP FC LIF down
class OntapLifDown(Scenario):
    key, task_id, kind = "03-ontap-fc-lif-down", "gameday-3", "ontap"
    title = "FC LIF ב-admin down ב-ONTAP"
    what = "מוריד FC LIF אחד ל-admin down. ה-hosts מאבדים את הנתיבים דרכו."
    params = [P("vserver", "SVM", NAME, obj=True, example="lab_svm1"), P("lif", "LIF", NAME, obj=True, example="lab_fc_lif1")]
    confirm = "lif"

    def _lif(self, d, p, log):
        path = "/api/network/fc/interfaces?svm.name=%s&name=%s&fields=uuid,name,svm.name,enabled,state,data_protocol" % (p["vserver"], p["lif"])
        recs = exact(d.records(path, "קריאת LIF"), p["lif"])
        log.read("GET " + path, recs)
        if len(recs) != 1:
            raise Refused("ה-LIF %s לא נמצא ב-SVM %s" % (p["lif"], p["vserver"]))
        return recs[0]

    def plan(self, action, p):
        on = action == "restore"
        return [("identity", "GET /api/cluster?fields=name"),
                ("read", "GET /api/network/fc/interfaces?svm.name=%s&name=%s" % (p["vserver"], p["lif"])),
                ("guard", "עוצר אם ה-LIF לא קיים או כבר למטה" if not on else "מדלג אם ה-LIF כבר enabled"),
                ("change", "PATCH /api/network/fc/interfaces/<uuid> {\"enabled\": %s}" % ("true" if on else "false")),
                ("verify", "GET ה-LIF שוב")]

    def run_break(self, d, p, log):
        lif = self._lif(d, p, log)
        if not lif.get("enabled", True):
            raise Refused("ה-LIF כבר admin down")
        if lif.get("data_protocol") not in (None, "fcp", "fc_nvme"):
            raise Refused("ה-LIF אינו LIF של FC")
        log.change("PATCH /api/network/fc/interfaces/%s enabled=false" % lif["uuid"])
        d.change("PATCH", "/api/network/fc/interfaces/%s" % lif["uuid"], {"enabled": False}, "הורדת ה-LIF")
        log.verify("LIF אחרי", self._lif(d, p, log).get("enabled"))
        return {"uuid": lif["uuid"]}

    def run_restore(self, d, p, saved, log):
        lif = self._lif(d, p, log)
        if lif.get("enabled"):
            log.info("ה-LIF כבר enabled: הנחפף כבר תיקן. לא משנה כלום.")
            return
        log.change("PATCH /api/network/fc/interfaces/%s enabled=true" % lif["uuid"])
        d.change("PATCH", "/api/network/fc/interfaces/%s" % lif["uuid"], {"enabled": True}, "העלאת ה-LIF")
        log.verify("LIF אחרי", self._lif(d, p, log).get("enabled"))

# ------------------------------------------------------------------ 04 ONTAP QoS throttle on a volume
class OntapQos(Scenario):
    key, task_id, kind = "04-ontap-qos-throttle", "gameday-4", "ontap"
    title = "QoS throttle על volume ב-ONTAP"
    what = ("יוצר QoS policy group בשם gd_throttle עם תקרת IOPS נמוכה ומשייך אליו volume אחד. "
            "ב-restore מחזיר את ה-volume בלי policy ומוחק את gd_throttle.")
    params = [P("vserver", "SVM", NAME, obj=True, example="lab_svm1"),
              P("volume", "Volume", NAME, obj=True, example="lab_vol1", help="שם ה-volume, לא path. לא volume של root."),
              P("iops", "IOPS", INT, example="100", rng=(10, 100000))]
    confirm = "volume"
    restore_params = ["vserver", "volume"]
    QPG = "gd_throttle"

    def plan(self, action, p):
        s, v = p["vserver"], p["volume"]
        if action == "break":
            return [("identity", "GET /api/cluster?fields=name"),
                    ("read", "GET /api/storage/volumes?svm.name=%s&name=%s&fields=uuid,name,qos" % (s, v)),
                    ("read", "GET /api/storage/luns?svm.name=%s&location.volume.name=%s&fields=uuid,name,qos_policy" % (s, v)),
                    ("read", "GET /api/storage/qos/policies?svm.name=%s&name=%s" % (s, self.QPG)),
                    ("guard", "עוצר אם ה-volume לא קיים או שהוא volume של root"),
                    ("guard", "עוצר אם ל-volume כבר יש QoS policy (רגיל או adaptive), או שלאחד ה-LUNs בו יש policy משלו"),
                    ("guard", "עוצר אם %s כבר קיים (תרגיל קודם לא נוקה)" % self.QPG),
                    ("change", "POST /api/storage/qos/policies {name: %s, fixed.max_throughput_iops: %s}" % (self.QPG, p.get("iops"))),
                    ("change", "PATCH /api/storage/volumes/<uuid> {qos.policy.name: %s}" % self.QPG),
                    ("verify", "GET ה-volume שוב")]
        return [("identity", "GET /api/cluster?fields=name"),
                ("read", "GET /api/storage/volumes?svm.name=%s&name=%s&fields=uuid,name,qos" % (s, v)),
                ("guard", "משנה את ה-volume רק אם הוא עדיין ב-%s. אם הנחפף כבר הוריד, מדלג. "
                          "אם יש עליו policy אחר, לא נוגע ומדווח." % self.QPG),
                ("change", "PATCH /api/storage/volumes/<uuid> {qos.policy.name: none}   # VERIFY"),
                ("change", "DELETE /api/storage/qos/policies/<uuid of %s>" % self.QPG),
                ("verify", "GET ה-volume שוב")]

    def _vol(self, d, p, log):
        path = "/api/storage/volumes?svm.name=%s&name=%s&fields=uuid,name,qos" % (p["vserver"], p["volume"])
        recs = exact(d.records(path, "קריאת volume"), p["volume"])
        log.read("GET " + path, recs)
        if len(recs) != 1:
            raise Refused("ה-volume %s לא נמצא ב-SVM %s" % (p["volume"], p["vserver"]))
        return recs[0]

    @staticmethod
    def _vol_policy(vol):
        return (((vol.get("qos") or {}).get("policy") or {}).get("name")) or None

    def _policy(self, d, p):
        recs = exact(d.records("/api/storage/qos/policies?svm.name=%s&name=%s&fields=uuid,name" % (p["vserver"], self.QPG),
                               "קריאת QoS"), self.QPG)
        return recs[0] if recs else None

    def run_break(self, d, p, log):
        v = p["volume"]
        if v == "vol0" or v.endswith("_root") or v.startswith("root"):
            raise Refused("ה-volume %s נראה כמו volume של root. בוחרים volume של נתונים במעבדה." % v)
        vol = self._vol(d, p, log)
        if self._vol_policy(vol):
            raise Refused("ל-volume %s כבר יש QoS policy (%s). בוחרים volume בלי policy, כדי שה-restore יחזיר בדיוק 'בלי policy'."
                          % (v, self._vol_policy(vol)))
        path = "/api/storage/luns?svm.name=%s&location.volume.name=%s&fields=uuid,name,qos_policy" % (p["vserver"], v)
        luns = d.records(path, "קריאת LUNs ב-volume")
        log.read("GET " + path, luns)
        withq = [x.get("name") for x in luns or [] if (x.get("qos_policy") or {}).get("name")]
        if withq:
            raise Refused("ל-LUN ב-volume יש QoS policy משלו (%s). ONTAP לא מרשה policy גם על ה-volume וגם על LUN בתוכו."
                          % ", ".join(withq))
        if self._policy(d, p):
            raise Refused("ה-policy %s כבר קיים. אולי תרגיל קודם לא נוקה: מריצים restore, או בודקים ידנית שאף אחד לא משתמש בו."
                          % self.QPG)
        body = {"name": self.QPG, "svm": {"name": p["vserver"]}, "fixed": {"max_throughput_iops": int(p["iops"])}}
        log.change("POST /api/storage/qos/policies %s" % json.dumps(body, ensure_ascii=False))
        d.change("POST", "/api/storage/qos/policies", body, "יצירת QoS policy")
        log.change("PATCH /api/storage/volumes/%s qos.policy=%s" % (vol["uuid"], self.QPG))
        d.change("PATCH", "/api/storage/volumes/%s" % vol["uuid"], {"qos": {"policy": {"name": self.QPG}}}, "שיוך ה-volume")
        log.verify("volume אחרי", self._vol_policy(self._vol(d, p, log)))
        return {"volume_uuid": vol["uuid"], "qos_policy": "none"}

    def run_restore(self, d, p, saved, log):
        vol = self._vol(d, p, log)
        if saved.get("volume_uuid") and vol["uuid"] != saved["volume_uuid"]:
            raise Refused("ל-volume %s יש היום uuid אחר מזה שהשבירה שינתה. לא נוגע בו, בודקים ידנית." % p["volume"])
        cur = self._vol_policy(vol)
        if cur == self.QPG:
            log.change("PATCH /api/storage/volumes/%s qos.policy=none" % vol["uuid"])
            # VERIFY on your ONTAP: "none" takes the policy off the volume
            d.change("PATCH", "/api/storage/volumes/%s" % vol["uuid"], {"qos": {"policy": {"name": "none"}}}, "ניתוק ה-volume")
        elif not cur:
            log.info("ל-volume כבר אין policy: הנחפף כבר תיקן. לא משנה את ה-volume.")
        else:
            log.warn("ה-volume משויך עכשיו ל-policy '%s', לא ל-%s. מישהו שינה אותו: לא נוגע בו, בודקים ידנית." % (cur, self.QPG))
        pol = self._policy(d, p)
        if pol:
            log.change("DELETE /api/storage/qos/policies/%s" % pol["uuid"])
            d.change("DELETE", "/api/storage/qos/policies/%s" % pol["uuid"], None, "מחיקת ה-policy")
        log.verify("volume אחרי", self._vol_policy(self._vol(d, p, log)))


# ------------------------------------------------------------------ 05 ONTAP NVMe host NQN
def wrong_nqn(nqn):
    last = nqn[-1]
    swap = {"0": "8", "1": "7", "a": "e", "e": "a"}
    return nqn[:-1] + swap.get(last.lower(), "0" if last != "0" else "1")


class OntapNvmeNqn(Scenario):
    key, task_id, kind = "05-ontap-nvme-hostnqn", "gameday-5", "ontap"
    title = "host NQN עם שגיאת כתיב ב-subsystem של ONTAP"
    what = "מחליף host NQN אחד ב-subsystem ב-NQN שהתו האחרון שלו שונה. ה-host מאבד את ה-namespaces."
    params = [P("vserver", "SVM", NAME, obj=True, example="lab_svm1"), P("subsystem", "Subsystem", NAME, obj=True, example="lab_sub1"),
              P("host_nqn", "Host NQN", NQN, obj=True, example="nqn.2014-08.org.nvmexpress:uuid:...")]
    confirm = "subsystem"

    def plan(self, action, p):
        w = wrong_nqn(p["host_nqn"])
        a, b = (p["host_nqn"], w) if action == "break" else (w, p["host_nqn"])
        return [("identity", "GET /api/cluster?fields=name"),
                ("read", "GET /api/protocols/nvme/subsystems?svm.name=%s&name=%s&fields=uuid,hosts" % (p["vserver"], p["subsystem"])),
                ("guard", "עוצר אם ה-NQN לא משויך, אם ה-NQN השגוי כבר קיים כאן או ב-subsystem אחר (host אמיתי), "
                          "או אם ל-host מוגדר DH-HMAC-CHAP או TLS (אי אפשר להחזיר את המפתחות)"
                 if action == "break" else "מדלג אם ה-NQN הנכון כבר משויך והשגוי לא"),
                ("change", "DELETE /api/protocols/nvme/subsystems/<uuid>/hosts/%s" % a),
                ("change", "POST /api/protocols/nvme/subsystems/<uuid>/hosts {nqn: %s}" % b), ("verify", "GET ה-hosts שוב")]

    def _sub(self, d, p, log):
        path = "/api/protocols/nvme/subsystems?svm.name=%s&name=%s&fields=uuid,name,hosts" % (p["vserver"], p["subsystem"])
        recs = exact(d.records(path, "קריאת subsystem"), p["subsystem"])
        log.read("GET " + path, recs)
        if len(recs) != 1:
            raise Refused("ה-subsystem %s לא נמצא" % p["subsystem"])
        s = recs[0]
        return s["uuid"], [h.get("nqn") for h in (s.get("hosts") or [])]

    @staticmethod
    def _q(nqn):
        return urllib.parse.quote(nqn, safe="")

    def _add(self, d, uuid, nqn, log, priority=""):
        body = {"nqn": nqn}
        if priority:
            body["priority"] = priority  # VERIFY: ONTAP 9.14+ host priority
        log.change("POST hosts %s" % json.dumps(body))
        d.change("POST", "/api/protocols/nvme/subsystems/%s/hosts" % uuid, body, "הוספת host")

    def run_break(self, d, p, log):
        uuid, hosts = self._sub(d, p, log)
        w = wrong_nqn(p["host_nqn"])
        if p["host_nqn"] not in hosts:
            raise Refused("ה-NQN לא משויך ל-subsystem")
        if w in hosts:
            raise Refused("ה-NQN השגוי כבר משויך. אולי תרגיל קודם לא נוקה.")
        # the "wrong" NQN must not be a real host: adding it would give that host this subsystem's namespaces
        other = d.records("/api/protocols/nvme/subsystems?hosts.nqn=%s&fields=uuid,name,svm.name" % self._q(w), "חיפוש NQN")
        other = [r for r in other if w in [h.get("nqn") for h in (r.get("hosts") or [])] or "hosts" not in r]
        log.read("subsystems שה-NQN %s משויך אליהם" % w, other)
        if other:
            raise Refused("ה-NQN %s (הגרסה השגויה) משויך ל-subsystem אחר במערכת, כלומר הוא host אמיתי. "
                          "הוספה שלו כאן הייתה נותנת לו את ה-namespaces." % w)
        host = d.get("/api/protocols/nvme/subsystems/%s/hosts/%s?fields=*" % (uuid, self._q(p["host_nqn"])), "קריאת host")
        log.read("host %s" % p["host_nqn"], host)
        host = host if isinstance(host, dict) else {}
        if ((host.get("dh_hmac_chap") or {}).get("mode") or "none") != "none" or \
                ((host.get("tls") or {}).get("key_type") or "none") != "none":
            raise Refused("ל-host מוגדר אימות (DH-HMAC-CHAP או TLS). המפתחות לא ניתנים לקריאה, אז restore לא יוכל להחזיר אותם. "
                          "בוחרים host בלי אימות.")
        priority = host.get("priority") or ""
        log.change("DELETE hosts/%s" % p["host_nqn"])
        d.change("DELETE", "/api/protocols/nvme/subsystems/%s/hosts/%s" % (uuid, self._q(p["host_nqn"])), None, "הסרת host")
        self._add(d, uuid, w, log)
        log.verify("hosts אחרי", self._sub(d, p, log)[1])
        return {"wrong": w, "priority": priority}

    def run_restore(self, d, p, saved, log):
        uuid, hosts = self._sub(d, p, log)
        w = saved.get("wrong") or wrong_nqn(p["host_nqn"])
        if p["host_nqn"] in hosts and w not in hosts:
            log.info("ה-NQN הנכון כבר משויך: הנחפף כבר תיקן. לא משנה כלום.")
            return
        if w in hosts:
            log.change("DELETE hosts/%s" % w)
            d.change("DELETE", "/api/protocols/nvme/subsystems/%s/hosts/%s" % (uuid, self._q(w)), None, "הסרת host")
        if p["host_nqn"] not in hosts:
            self._add(d, uuid, p["host_nqn"], log, saved.get("priority", ""))
        log.verify("hosts אחרי", self._sub(d, p, log)[1])

# ------------------------------------------------------------------ 06 PowerFlex SDC limit
class PflexSdcLimit(Scenario):
    key, task_id, kind = "06-pflex-sdc-iops-limit", "gameday-6", "pflex"
    title = "הגבלת IOPS ל-SDC על volume ב-PowerFlex"
    what = "מגדיר הגבלת IOPS ל-SDC אחד על volume אחד. ההגבלה הקודמת נשמרת ומוחזרת."
    params = [P("volume", "Volume", NAME, obj=True, example="lab_vol1"), P("sdc_ip", "כתובת ה-SDC", IPV4, obj=True, example="10.0.0.41"),
              P("iops", "IOPS", INT, example="50", rng=(11, 1000000))]
    confirm = "volume"
    restore_params = ["volume", "sdc_ip"]

    def plan(self, action, p):
        return [("identity", "GET /api/types/System/instances, ה-id מול הזהות"),
                ("read", "POST /api/types/Volume/instances/action/queryIdByKey {name: %s}" % p["volume"]),
                ("read", "GET /api/instances/Volume::<id> (mappedSdcInfo של %s)" % p["sdc_ip"]),
                ("guard", "עוצר אם ה-SDC לא ממופה ל-volume" if action == "break" else "מדלג אם ההגבלה כבר חזרה לערך שנשמר"),
                ("change", "POST /api/instances/Volume::<id>/action/setMappedSdcLimits iopsLimit=%s"
                 % (p.get("iops") if action == "break" else "<הערך שנשמר>")),
                ("verify", "GET ה-volume שוב")]

    def _map(self, d, p, log):
        vid = d.volume_id(p["volume"])
        v = d.volume(vid)
        for m in v.get("mappedSdcInfo") or []:
            if m.get("sdcIp") == p["sdc_ip"]:
                log.read("mapping של %s ל-%s" % (p["volume"], p["sdc_ip"]), m)
                return vid, m
        raise Refused("ה-SDC %s לא ממופה ל-volume %s" % (p["sdc_ip"], p["volume"]))

    def run_break(self, d, p, log):
        vid, m = self._map(d, p, log)
        prev_iops, prev_bw = int(m.get("limitIops") or 0), int(m.get("limitBwInMbps") or 0)
        log.change("setMappedSdcLimits sdc=%s iops=%s" % (m["sdcId"], p["iops"]))
        d.set_sdc_limits(vid, m["sdcId"], int(p["iops"]), prev_bw * 1024)
        log.verify("limit אחרי", self._map(d, p, log)[1].get("limitIops"))
        return {"iops": prev_iops, "bw_mbps": prev_bw, "sdc_id": m["sdcId"]}

    def run_restore(self, d, p, saved, log):
        vid, m = self._map(d, p, log)
        if int(m.get("limitIops") or 0) == int(saved["iops"]):
            log.info("ההגבלה כבר %s: הנחפף כבר תיקן. לא משנה כלום." % saved["iops"])
            return
        log.change("setMappedSdcLimits sdc=%s iops=%s" % (m["sdcId"], saved["iops"]))
        d.set_sdc_limits(vid, m["sdcId"], int(saved["iops"]), int(saved["bw_mbps"]) * 1024)
        log.verify("limit אחרי", self._map(d, p, log)[1].get("limitIops"))


# ------------------------------------------------------------------ 07, 08 OpenShift PVC (lab namespace only)
SIZE = r"^[0-9]{1,4}(Mi|Gi)$"


def misspell(n):
    """Swap the two letters in the middle of a name; if they are equal (or a dash), drop one."""
    i = max(1, len(n) // 2 - 1)
    a, b = n[i], n[i + 1]
    if a != b and a != "-" and b != "-":
        return n[:i] + b + a + n[i + 2:]
    return n[:i] + n[i + 1:]


class OcpPvc(Scenario):
    """Creates one labeled PVC in the GameDay lab namespace; restore deletes only PVCs with this scenario's label."""
    kind = "ocp"
    confirm = "pvc"
    restore_params = ["namespace", "pvc"]
    DEFAULT_PVC = ""

    def selector(self):
        return "gameday=true,gameday-scenario=%s" % self.key

    def _namespace(self, d, p, log):
        ns = p["namespace"]
        if ns == "default" or ns.startswith("kube-") or ns.startswith("openshift"):
            raise Refused("ה-namespace %s הוא namespace של המערכת. משתמשים ב-namespace הייעודי של ה-GameDay." % ns)
        if "prod" in ns or "prd" in ns:
            raise Refused("השם %s נראה כמו namespace של production" % ns)
        obj = d.namespace(ns)
        labels = (obj.get("metadata") or {}).get("labels") or {}
        log.read("namespace %s, labels" % ns, labels)
        if labels.get("gameday") != "true":
            raise Refused("ל-namespace %s אין label gameday=true. יוצרים namespace למעבדה ומסמנים אותו פעם אחת: "
                          "oc label namespace %s gameday=true" % (ns, ns))

    def _storageclasses(self, d, log):
        scs = {(x.get("metadata") or {}).get("name"): x for x in d.storageclasses() or []}
        log.read("StorageClasses", sorted(k for k in scs if k))
        return scs

    def _pvc_names(self, d, ns, log):
        names = [(x.get("metadata") or {}).get("name") for x in d.pvcs(ns) or []]
        log.read("PVCs ב-%s" % ns, names)
        return names

    def _body(self, p, sc, mode, volume_mode=None):
        spec = {"accessModes": [mode], "resources": {"requests": {"storage": p.get("size") or "1Gi"}}, "storageClassName": sc}
        if volume_mode:
            spec["volumeMode"] = volume_mode
        return {"apiVersion": "v1", "kind": "PersistentVolumeClaim",
                "metadata": {"name": p["pvc"], "namespace": p["namespace"],
                             "labels": {"gameday": "true", "gameday-scenario": self.key}},
                "spec": spec}

    def _create(self, d, p, body, log):
        log.change("POST /api/v1/namespaces/%s/persistentvolumeclaims\n%s" % (p["namespace"], json.dumps(body, ensure_ascii=False, indent=1)))
        d.create_pvc(p["namespace"], body)
        got = [x for x in d.pvcs(p["namespace"], self.selector()) or [] if (x.get("metadata") or {}).get("name") == p["pvc"]]
        log.verify("ה-PVC אחרי", [{"name": p["pvc"], "phase": (x.get("status") or {}).get("phase", "Pending")} for x in got])

    def plan_restore(self, p):
        return [("identity", "GET /apis/config.openshift.io/v1/clusterversions/version, spec.clusterID מול הזהות"),
                ("guard", "עוצר אם %s הוא namespace של המערכת או בלי label gameday=true" % p["namespace"]),
                ("read", "GET /api/v1/namespaces/%s/persistentvolumeclaims?labelSelector=%s" % (p["namespace"], self.selector())),
                ("change", "DELETE לכל PVC עם ה-label של התרחיש (ה-PVC שנוצר בשבירה היה %s)" % p["pvc"]),
                ("verify", "רשימת ה-PVCs ב-namespace. PVC שהנחפף יצר בלי ה-labels נשאר, ומוחקים אותו ידנית בסוף התרגיל.")]

    def run_restore(self, d, p, saved, log):
        ns = p["namespace"]
        self._namespace(d, p, log)
        mine = [(x.get("metadata") or {}).get("name") for x in d.pvcs(ns, self.selector()) or []]
        log.read("PVCs עם ה-label %s" % self.selector(), mine)
        if not mine:
            log.info("אין PVC עם ה-label של התרחיש: הנחפף כבר מחק אותו. לא משנה כלום.")
        for name in mine:
            log.change("DELETE /api/v1/namespaces/%s/persistentvolumeclaims/%s" % (ns, name))
            d.delete_pvc(ns, name)
        left = self._pvc_names(d, ns, log)
        others = [n for n in left if n not in mine]
        if others:
            log.info("נשארו ב-%s PVCs בלי ה-label של התרחיש: %s. אם הנחפף יצר אותם בתרגיל, מוחקים ידנית." % (ns, ", ".join(others)))


class OcpPvcWrongSc(OcpPvc):
    key, task_id = "07-ocp-pvc-wrong-sc", "gameday-7"
    title = "PVC עם שם StorageClass שגוי ב-OpenShift"
    what = ("יוצר PVC אחד ב-namespace של ה-GameDay, שה-storageClassName שלו הוא שם של StorageClass אמיתי עם שתי אותיות "
            "מוחלפות. לא נוצר volume, וה-PVC נשאר Pending. לא נוגע בשום דבר אחר.")
    params = [P("namespace", "Namespace", K8S, obj=True, example="gd-lab", help="עם label gameday=true"),
              P("storageclass", "StorageClass אמיתי", K8S, example="gd-powerflex-immediate",
                help="רצוי עם volumeBindingMode Immediate, כדי שה-PVC המתוקן יעבור ל-Bound מיד"),
              P("pvc", "שם ה-PVC", K8S, obj=True, example="gd-app-data"),
              P("size", "גודל (לא חובה, ברירת מחדל 1Gi)", SIZE, required=False, example="1Gi")]

    def plan(self, action, p):
        if action == "restore":
            return self.plan_restore(p)
        w = misspell(p["storageclass"])
        return [("identity", "GET /apis/config.openshift.io/v1/clusterversions/version, spec.clusterID מול הזהות"),
                ("read", "GET /api/v1/namespaces/%s" % p["namespace"]),
                ("guard", "עוצר אם זה namespace של המערכת, אם השם נראה כמו production, או שאין לו label gameday=true"),
                ("read", "GET /apis/storage.k8s.io/v1/storageclasses"),
                ("read", "GET /api/v1/namespaces/%s/persistentvolumeclaims" % p["namespace"]),
                ("guard", "עוצר אם %s לא קיים, אם StorageClass בשם %s קיים באמת, או ש-PVC בשם %s כבר קיים"
                 % (p["storageclass"], w, p["pvc"])),
                ("change", "POST PVC %s עם storageClassName: %s ו-labels gameday=true, gameday-scenario=%s" % (p["pvc"], w, self.key)),
                ("verify", "GET ה-PVC: Pending, בלי volume")]

    def run_break(self, d, p, log):
        sc, ns = p["storageclass"], p["namespace"]
        if len(sc) < 4:
            raise Refused("השם %s קצר מדי כדי לשבש אותו" % sc)
        w = misspell(sc)
        if w == sc or not re.match(K8S, w):
            raise Refused("לא הצלחתי לשבש את השם %s. בוחרים StorageClass עם שם ארוך יותר." % sc)
        self._namespace(d, p, log)
        scs = self._storageclasses(d, log)
        if sc not in scs:
            raise Refused("ה-StorageClass %s לא קיים" % sc)
        if w in scs:
            raise Refused("StorageClass בשם %s קיים באמת, אז ה-PVC ייווצר כרגיל. בוחרים StorageClass אחר." % w)
        if p["pvc"] in self._pvc_names(d, ns, log):
            raise Refused("PVC בשם %s כבר קיים ב-%s. בוחרים שם אחר." % (p["pvc"], ns))
        if scs[sc].get("volumeBindingMode") == "WaitForFirstConsumer":
            log.warn("ל-%s יש volumeBindingMode WaitForFirstConsumer: ה-PVC שהנחפף יתקן יישאר Pending עד שפוד ישתמש בו." % sc)
        self._create(d, p, self._body(p, w, "ReadWriteOnce"), log)
        return {"wrong_sc": w, "storageclass": sc}


class OcpPvcAccessMode(OcpPvc):
    key, task_id = "08-ocp-pvc-access-mode", "gameday-8"
    title = "PVC שמבקש access mode שה-StorageClass לא נותן"
    what = ("יוצר PVC אחד ב-namespace של ה-GameDay, עם volumeMode Filesystem ו-access mode שאחסון block לא נותן "
            "(ReadWriteMany או ReadOnlyMany). ה-PVC נשאר Pending עם שגיאת provisioning.")
    params = [P("namespace", "Namespace", K8S, obj=True, example="gd-lab", help="עם label gameday=true"),
              P("storageclass", "StorageClass של block", K8S, example="gd-powerflex-immediate",
                help="חייב volumeBindingMode Immediate. אחרת ה-PVC רק מחכה לפוד, בלי שגיאה למצוא."),
              P("pvc", "שם ה-PVC", K8S, obj=True, example="gd-shared-data"),
              P("access_mode", "Access mode", r"^(ReadWriteMany|ReadOnlyMany)$", example="ReadWriteMany",
                choices=["ReadWriteMany", "ReadOnlyMany"]),
              P("size", "גודל (לא חובה, ברירת מחדל 1Gi)", SIZE, required=False, example="1Gi")]

    def plan(self, action, p):
        if action == "restore":
            return self.plan_restore(p)
        return [("identity", "GET /apis/config.openshift.io/v1/clusterversions/version, spec.clusterID מול הזהות"),
                ("read", "GET /api/v1/namespaces/%s" % p["namespace"]),
                ("guard", "עוצר אם זה namespace של המערכת, אם השם נראה כמו production, או שאין לו label gameday=true"),
                ("read", "GET /apis/storage.k8s.io/v1/storageclasses"),
                ("read", "GET /api/v1/namespaces/%s/persistentvolumeclaims" % p["namespace"]),
                ("guard", "עוצר אם %s לא קיים, אם ה-volumeBindingMode שלו אינו Immediate, או ש-PVC בשם %s כבר קיים"
                 % (p["storageclass"], p["pvc"])),
                ("warn", "המערכת לא יכולה לשאול את ה-CSI driver אילו access modes הוא נותן. בודקים בתיעוד של ה-driver ש-%s "
                         "מסרב ל-%s עם volumeMode Filesystem." % (p["storageclass"], p.get("access_mode"))),
                ("change", "POST PVC %s: class %s, mode %s, volumeMode Filesystem, labels gameday=true, gameday-scenario=%s"
                 % (p["pvc"], p["storageclass"], p.get("access_mode"), self.key)),
                ("verify", "GET ה-PVC. תוך דקה צריך להופיע event של ProvisioningFailed. אם הוא עובר ל-Bound, ה-class כן נותן "
                           "את ה-mode הזה: מריצים restore ובוחרים class אחר.")]

    def run_break(self, d, p, log):
        sc, ns = p["storageclass"], p["namespace"]
        self._namespace(d, p, log)
        scs = self._storageclasses(d, log)
        if sc not in scs:
            raise Refused("ה-StorageClass %s לא קיים. יוצרים פעם אחת עותק למעבדה עם volumeBindingMode Immediate "
                          "(בדף ה-GameDay, שלב ההכנה, למשל gd-powerflex-immediate)." % sc)
        bind = scs[sc].get("volumeBindingMode") or "Immediate"
        if bind != "Immediate":
            raise Refused("ל-%s יש volumeBindingMode %s: ה-PVC רק יחכה לפוד, בלי שגיאה למצוא. משתמשים ב-class עם Immediate."
                          % (sc, bind))
        if p["pvc"] in self._pvc_names(d, ns, log):
            raise Refused("PVC בשם %s כבר קיים ב-%s. בוחרים שם אחר." % (p["pvc"], ns))
        log.info("StorageClass %s: provisioner %s, binding Immediate" % (sc, scs[sc].get("provisioner", "?")))
        log.warn("המערכת לא יכולה לשאול את ה-CSI driver אילו access modes הוא נותן. אם ה-PVC יעבור ל-Bound, מריצים restore "
                 "ובוחרים class אחר.")
        self._create(d, p, self._body(p, sc, p["access_mode"], "Filesystem"), log)
        return {"storageclass": sc, "access_mode": p["access_mode"]}


# ------------------------------------------------------------------ 09, 10 vCenter, one lab VM (vCenter API only)
VMNAME = r"^[A-Za-z0-9_.-]{1,80}$"
DISK = r"^Hard disk [0-9]{1,2}$"
SNAP = r"^gd-[A-Za-z0-9_.-]{1,60}$"


class VcVm(Scenario):
    kind = "vcenter"
    confirm = "vm"

    def _vm(self, d, p, log, need_on=False):
        found = d.find_vms(p["vm"])
        log.read("מכונות בשם %s" % p["vm"], [x["mo"] for x in found])
        if not found:
            raise Refused("אין ב-vCenter מכונה בשם %s" % p["vm"])
        if len(found) > 1:
            raise Refused("יש %d מכונות בשם %s. נותנים למכונת המעבדה שם ייחודי." % (len(found), p["vm"]))
        mo = found[0]["mo"]
        vm = d.vm(mo)
        log.read("מצב המכונה", {k: vm.get(k) for k in ("name", "power", "template", "consolidation")})
        if vm.get("template"):
            raise Refused("%s הוא template" % p["vm"])
        if need_on and vm.get("power") != "poweredOn":
            raise Refused("המכונה %s במצב %s. מדליקים אותה קודם, כדי שהנחפף יראה את ההשפעה." % (p["vm"], vm.get("power")))
        return mo, vm

    def run_break(self, d, p, log):
        try:
            return self._break(d, p, log)
        finally:
            d.logout()

    def run_restore(self, d, p, saved, log):
        try:
            mo, vm = self._vm(d, p, log)
            if mo != saved["vm_mo"]:  # KeyError: the break failed before it saved anything, the runner explains
                raise Refused("למכונה %s יש היום מזהה %s, אבל השבירה שינתה את %s. לא נוגע בה." % (p["vm"], mo, saved["vm_mo"]))
            return self._restore(d, p, saved, log, mo, vm)
        finally:
            d.logout()


class VcVmDiskIops(VcVm):
    key, task_id = "09-vc-vm-disk-iops-limit", "gameday-9"
    title = "הגבלת IOPS על דיסק של VM (דרך vCenter)"
    what = ("מגדיר הגבלת IOPS על דיסק וירטואלי אחד של VM מעבדה אחת, דרך ה-API של vCenter (ReconfigVM_Task). "
            "רק דיסק רגיל, לא RDM, ורק דיסק בלי הגבלה, כדי שה-restore יחזיר בדיוק 'ללא הגבלה'.")
    params = [P("vm", "VM", VMNAME, obj=True, example="gd-lab-vm01", help="השם המדויק ב-vCenter"),
              P("disk", "דיסק", DISK, obj=True, example="Hard disk 2", help="השם כמו ב-Edit Settings"),
              P("iops", "IOPS", INT, example="50", rng=(16, 100000))]
    restore_params = ["vm", "disk"]

    def plan(self, action, p):
        brk = action == "break"
        return [("identity", "vCenter: RetrieveServiceContent, about.instanceUuid מול הזהות שהוגדרה"),
                ("read", "חיפוש VM בשם %s (ContainerView), config.hardware.device של המכונה" % p["vm"]),
                ("guard", "עוצר אם אין בדיוק מכונה אחת בשם הזה, אם היא template או כבויה, אם ל-%s יש כבר הגבלה, "
                          "או שהוא RDM" % p["disk"] if brk else
                 "עוצר אם המזהה של המכונה השתנה. מדלג אם ההגבלה כבר חזרה ל'ללא הגבלה'. עוצר אם מישהו הגדיר ערך אחר."),
                ("change", "ReconfigVM_Task: %s, storageIOAllocation.limit = %s" % (p["disk"], p.get("iops") if brk else "-1 (ללא הגבלה)")),
                ("verify", "קריאה חוזרת של ההגבלה")]

    def _disk(self, vm, p, key=None):
        ds = [x for x in vm.get("disks") or [] if (x["key"] == key if key is not None else x["label"] == p["disk"])]
        if len(ds) != 1:
            raise Refused("למכונה %s אין דיסק אחד בשם %s" % (p["vm"], p["disk"]) if key is None else
                          "הדיסק שהשבירה שינתה (key %s) כבר לא במכונה. בודקים ידנית." % key)
        return ds[0]

    def _break(self, d, p, log):
        mo, vm = self._vm(d, p, log, need_on=True)
        disk = self._disk(vm, p)
        log.read("%s" % p["disk"], disk)
        if "RawDiskMapping" in (disk.get("backing") or ""):
            raise Refused("%s הוא RDM. מותר רק דיסק וירטואלי רגיל." % p["disk"])
        old = int(disk.get("limit") if disk.get("limit") is not None else -1)
        if old != -1:
            raise Refused("ל-%s כבר יש הגבלה (%s). בוחרים דיסק בלי הגבלה, כדי שה-restore יחזיר בדיוק 'ללא הגבלה'." % (p["disk"], old))
        log.change("ReconfigVM_Task %s: %s limit -> %s IOPS" % (p["vm"], p["disk"], p["iops"]))
        d.set_disk_limit(mo, disk["key"], int(p["iops"]))
        now = self._disk(d.vm(mo), p, disk["key"]).get("limit")
        log.verify("ההגבלה אחרי", now)
        if int(now) != int(p["iops"]):
            raise LabError("ההגבלה נקראת %s ולא %s. מריצים restore ובודקים ידנית." % (now, p["iops"]))
        return {"vm_mo": mo, "disk_key": disk["key"], "old_limit": old, "set_limit": int(p["iops"])}

    def _restore(self, d, p, saved, log, mo, vm):
        disk = self._disk(vm, p, saved["disk_key"])
        cur = int(disk.get("limit") if disk.get("limit") is not None else -1)
        log.read("ההגבלה עכשיו", cur)
        if cur == int(saved["old_limit"]):
            log.info("ההגבלה כבר חזרה ל-%s: הנחפף כבר תיקן. לא משנה כלום." % saved["old_limit"])
            return
        if cur != int(saved["set_limit"]):
            raise Refused("ההגבלה היא %s: לא הערך שנשמר ולא מה שהשבירה הגדירה. מישהו שינה אותה, אז לא נוגע. "
                          "מתקנים ידנית ב-vCenter (Edit Settings, %s, Limit - IOPs) ומריצים restore שוב." % (cur, disk["label"]))
        log.change("ReconfigVM_Task %s: %s limit -> %s" % (p["vm"], disk["label"], saved["old_limit"]))
        d.set_disk_limit(mo, disk["key"], int(saved["old_limit"]))
        log.verify("ההגבלה אחרי", self._disk(d.vm(mo), p, disk["key"]).get("limit"))


class VcVmSnapshot(VcVm):
    key, task_id = "10-vc-vm-leftover-snapshot", "gameday-10"
    title = "snapshot שנשכח על VM (דרך vCenter)"
    what = ("יוצר snapshot אחד, בלי זיכרון ובלי quiesce, על VM מעבדה אחת שאין לה snapshots. כל כתיבה של המכונה "
            "מגדילה את קובץ ה-delta וה-datastore מתמלא לאט. ה-restore מוחק את ה-snapshot הזה בלבד.")
    params = [P("vm", "VM", VMNAME, obj=True, example="gd-lab-vm01", help="השם המדויק ב-vCenter"),
              P("snapshot", "שם ה-snapshot", SNAP, obj=True, example="gd-before-patch", help="מתחיל ב-gd-")]
    restore_params = ["vm", "snapshot"]
    MIN_FREE = 15.0

    def plan(self, action, p):
        if action == "break":
            return [("identity", "vCenter: RetrieveServiceContent, about.instanceUuid מול הזהות שהוגדרה"),
                    ("read", "חיפוש VM בשם %s, ה-snapshots שלה וה-datastores שלה" % p["vm"]),
                    ("guard", "עוצר אם אין בדיוק מכונה אחת, אם היא template או כבויה, אם יש לה כבר snapshot, "
                              "אם היא צריכה consolidation, או שב-datastore שלה פחות מ-%d%% פנוי" % self.MIN_FREE),
                    ("change", "CreateSnapshot_Task(name=%s, memory=false, quiesce=false)" % p["snapshot"]),
                    ("verify", "רשימת ה-snapshots של המכונה")]
        return [("identity", "vCenter: RetrieveServiceContent, about.instanceUuid מול הזהות שהוגדרה"),
                ("read", "חיפוש VM בשם %s וה-snapshots שלה" % p["vm"]),
                ("guard", "עוצר אם המזהה של המכונה או של ה-snapshot השתנה, או שיש snapshot שנלקח אחריו. "
                          "מדלג אם ה-snapshot כבר נמחק."),
                ("change", "RemoveSnapshot_Task(%s, removeChildren=false, consolidate=true)" % p["snapshot"]),
                ("verify", "רשימת ה-snapshots ו-consolidationNeeded")]

    def _break(self, d, p, log):
        mo, vm = self._vm(d, p, log, need_on=True)
        snaps = vm.get("snapshots") or []
        if snaps:
            raise Refused("למכונה %s כבר יש %d snapshots. התרחיש צריך מכונה בלי snapshots, כדי שה-restore ימחק בדיוק אחד."
                          % (p["vm"], len(snaps)))
        if vm.get("consolidation"):
            raise Refused("המכונה %s כבר צריכה consolidation. מטפלים בזה קודם." % p["vm"])
        for ds in vm.get("datastores") or []:
            cap = float(ds.get("capacity") or 0)
            pct = round(100.0 * float(ds.get("free") or 0) / cap, 1) if cap else 0.0
            log.read("datastore %s" % ds.get("name"), "%s%% פנוי" % pct)
            if pct < self.MIN_FREE:
                raise Refused("ב-datastore %s יש רק %s%% פנוי. snapshot גדל עם כל כתיבה: בוחרים מכונה על datastore עם מקום."
                              % (ds.get("name"), pct))
        log.change("CreateSnapshot_Task %s name=%s memory=false quiesce=false" % (p["vm"], p["snapshot"]))
        snap = d.create_snapshot(mo, p["snapshot"], "GameDay 10: a snapshot left behind on purpose")
        after = d.vm(mo).get("snapshots") or []
        log.verify("snapshots אחרי", [x["name"] for x in after])
        if not any(x["mo"] == snap for x in after):
            raise LabError("ה-snapshot החדש לא מופיע. מריצים restore ובודקים ידנית.")
        return {"vm_mo": mo, "snapshot_mo": snap}

    def _restore(self, d, p, saved, log, mo, vm):
        allsn = vm.get("snapshots") or []
        mine = [x for x in allsn if x["name"] == p["snapshot"]]
        log.read("snapshots", [x["name"] for x in allsn])
        if not mine:
            log.info("ה-snapshot %s כבר לא קיים: הנחפף כבר מחק אותו. לא משנה כלום." % p["snapshot"])
        else:
            if len(mine) > 1:
                raise Refused("יש %d snapshots בשם %s. מוחקים את הנכון ידנית." % (len(mine), p["snapshot"]))
            s = mine[0]
            if saved.get("snapshot_mo") and s["mo"] != saved["snapshot_mo"]:
                raise Refused("ל-snapshot %s יש מזהה %s ולא %s שהשבירה יצרה. לא נוגע בו." % (p["snapshot"], s["mo"], saved["snapshot_mo"]))
            kids = [x["name"] for x in allsn if x.get("parent") == s["mo"]]
            if kids:
                raise Refused("אחרי %s נלקחו snapshots נוספים (%s). מטפלים בהם ידנית ומריצים restore שוב." % (p["snapshot"], ", ".join(kids)))
            log.change("RemoveSnapshot_Task %s removeChildren=false consolidate=true" % p["snapshot"])
            d.remove_snapshot(s["mo"])
        vm2 = d.vm(mo)
        log.verify("snapshots אחרי", [x["name"] for x in vm2.get("snapshots") or []])
        if any(x["name"] == p["snapshot"] for x in vm2.get("snapshots") or []):
            raise LabError("ה-snapshot %s עדיין קיים. בודקים את ה-task ב-vCenter ומנסים שוב." % p["snapshot"])
        if vm2.get("consolidation"):
            log.warn("המכונה צריכה consolidation: ב-vCenter, Actions של המכונה, Snapshots, Consolidate.")


# ------------------------------------------------------------------ 11 PowerMax host I/O limit on one storage group
def _names(v):
    """A Unisphere name list field as a list of names (it may be absent, a string or a list)."""
    if v in (None, ""):
        return []
    return [str(x.get("storageGroupId", x) if isinstance(x, dict) else x) for x in (v if isinstance(v, list) else [v])]


def _hiol(sg):
    """(iops, mbps) of the SG's host I/O limit, None when there is none. VERIFY field names on your Unisphere."""
    h = (sg or {}).get("hostIOLimit") or {}
    io, mb = str(h.get("host_io_limit_io_sec") or "NOLIMIT"), str(h.get("host_io_limit_mb_sec") or "NOLIMIT")
    return None if io.upper() == "NOLIMIT" and mb.upper() == "NOLIMIT" else (io, mb)


class PmaxSgHostIo(Scenario):
    key, task_id, kind = "11-pmax-sg-host-io-limit", "gameday-15", "pmax"
    title = "Host I/O limit על storage group ב-PowerMax"
    what = ("שם host I/O limit נמוך של IOPS על storage group אחד במערך ה-lab, בלי הגבלת MB/s. "
            "ב-restore מוריד את ההגבלה, רק אם היא עדיין הערך שהשבירה שמה.")
    params = [P("storage_group", "Storage group", NAME, obj=True, example="gd_lab_sg1",
                help="storage group רגיל עם volumes, לא parent. בלי host I/O limit קיים."),
              P("iops", "IOPS", INT, example="300", rng=(100, 2000000), help="כפולה של 100")]
    confirm = "storage_group"
    restore_params = ["storage_group"]
    lab_names = "storage_group"  # the PowerMax is production: parent SG and masking view must match it too

    def plan(self, action, p):
        g = p["storage_group"]
        steps = [("identity", "GET /univmax/restapi/<ver>/sloprovisioning/symmetrix/<sid>, symmetrixId מול הזהות"),
                 ("read", "GET .../storagegroup/%s" % g)]
        if action == "break":
            steps += [("guard", "עוצר אם ה-SG לא קיים, אם הוא parent (יש לו child SGs), אם אין בו volumes, או אם כבר יש עליו host I/O limit"),
                      ("guard", "ה-PowerMax הוא מערך ייצור: עוצר אם ה-SG (יחד עם ה-parent שלו) לא נמצא בדיוק ב-masking view אחד, "
                                "או אם שם ה-masking view או ה-parent לא תואם ל-allow list של storage_group"),
                      ("change", "PUT .../storagegroup/%s setHostIOLimitsParam {io_sec: %s, mb_sec: NOLIMIT}" % (g, p.get("iops"))),
                      ("verify", "GET ה-SG שוב")]
        else:
            steps += [("guard", "מוריד את ההגבלה רק אם היא עדיין הערך שהשבירה שמה. אם הנחפף כבר הוריד, מדלג. "
                                "אם יש ערך אחר, לא נוגע ומדווח."),
                      ("change", "PUT .../storagegroup/%s setHostIOLimitsParam {io_sec: NOLIMIT, mb_sec: NOLIMIT}   # VERIFY" % g),
                      ("verify", "GET ה-SG שוב")]
        return steps

    def _sg(self, d, p, log):
        g = p["storage_group"]
        try:
            sg = d.sg(g)
        except LabError:
            raise Refused("ה-storage group %s לא נמצא במערך" % g)
        log.read("GET storagegroup/%s" % g, sg)
        if not isinstance(sg, dict) or sg.get("storageGroupId", g) != g:
            raise Refused("התשובה על %s לא נראית כמו storage group. לא נוגע." % g)
        return sg

    def _exposure(self, d, g, sg, lab_name, log):
        """Production guard: the SG must be seen only through one masking view of the lab test cluster.
        A child SG is seen through its parent's masking view, so the parent is read too.
        VERIFY on your Unisphere: the field names maskingview and parent_storage_group."""
        if lab_name is None:
            raise Refused("אין בדיקת שמות ל-masking view. לא נוגע במערך ייצור.")

        def lab(name, what):
            why = lab_name(name) if re.match(NAME, name) else "שם לא תקין"
            if why:
                raise Refused("ה-%s '%s' של %s %s. ה-PowerMax הוא מערך ייצור: נוגעים רק ב-SG של GameDay "
                              "שרק ה-cluster של ה-lab רואה. לא נוגע." % (what, name, g, why))
        parents = _names(sg.get("parent_storage_group"))
        if len(parents) > 1:
            raise Refused("ל-%s יש יותר מ-parent SG אחד (%s). לא נוגע." % (g, ", ".join(parents)))
        mvs = set(_names(sg.get("maskingview")))
        for par in parents:
            lab(par, "parent SG")
            try:
                psg = d.sg(par)
            except LabError:
                raise Refused("לא הצלחתי לקרוא את ה-parent SG %s של %s. לא נוגע." % (par, g))
            log.read("GET storagegroup/%s" % par, psg)
            mvs.update(_names((psg or {}).get("maskingview")))
        if not mvs:
            raise Refused("%s לא נמצא באף masking view, אז אי אפשר לדעת מי רואה אותו (וגם אין סימפטום). לא נוגע." % g)
        if len(mvs) > 1:
            raise Refused("%s נמצא ב-%d masking views (%s). ב-SG של GameDay על מערך ייצור מותר רק ה-masking view של "
                          "ה-cluster של ה-lab. לא נוגע." % (g, len(mvs), ", ".join(sorted(mvs))))
        mv = mvs.pop()
        lab(mv, "masking view")
        log.info("%s נראה רק דרך ה-masking view %s" % (g, mv))

    def run_break(self, d, p, log, lab_name=None):
        g, iops = p["storage_group"], int(p["iops"])
        if iops % 100:
            raise Refused("ב-PowerMax מגבלת IOPS היא כפולה של 100. למשל 300.")
        sg = self._sg(d, p, log)
        if int(sg.get("num_of_child_sgs") or 0) or sg.get("child_storage_group"):
            raise Refused("%s הוא parent SG. בוחרים child או SG רגיל, כדי שההגבלה תשפיע על אובייקט אחד." % g)
        if not int(sg.get("num_of_vols") or 0):
            raise Refused("ב-%s אין volumes, אז הנחפף לא יראה שום סימפטום. בוחרים SG עם datastore." % g)
        self._exposure(d, g, sg, lab_name, log)
        cur = _hiol(sg)
        if cur:
            raise Refused("על %s כבר יש host I/O limit (%s IOPS, %s MB/s). בוחרים SG בלי הגבלה, כדי שה-restore יחזיר בדיוק 'בלי הגבלה'."
                          % (g, cur[0], cur[1]))
        log.change("PUT storagegroup/%s host_io_limit_io_sec=%s host_io_limit_mb_sec=NOLIMIT" % (g, iops))
        d.set_host_io_limit(g, iops, "NOLIMIT")
        log.verify("host I/O limit אחרי", _hiol(self._sg(d, p, log)))
        return {"iops": str(iops)}

    def run_restore(self, d, p, saved, log):
        g = p["storage_group"]
        cur = _hiol(self._sg(d, p, log))
        if not cur:
            log.info("על %s כבר אין host I/O limit: הנחפף כבר תיקן. לא משנה כלום." % g)
            return
        if cur[0] != str(saved.get("iops")) or cur[1].upper() != "NOLIMIT":
            raise Refused("על %s יש עכשיו %s IOPS ו-%s MB/s, לא הערך שהשבירה שמה. מישהו שינה: לא נוגע, בודקים ידנית."
                          % (g, cur[0], cur[1]))
        log.change("PUT storagegroup/%s host_io_limit_io_sec=NOLIMIT host_io_limit_mb_sec=NOLIMIT" % g)
        d.set_host_io_limit(g, "NOLIMIT", "NOLIMIT")
        after = _hiol(self._sg(d, p, log))
        log.verify("host I/O limit אחרי", after)
        if after:
            raise LabError("ההגבלה על %s לא ירדה. מורידים ב-Unisphere: Storage Groups, %s, Set Host I/O Limits." % (g, g))


ALL = [MdsZoneMember(), MdsPortShut(), OntapLifDown(), OntapQos(), OntapNvmeNqn(), PflexSdcLimit(),
       OcpPvcWrongSc(), OcpPvcAccessMode(), VcVmDiskIops(), VcVmSnapshot(), PmaxSgHostIo()]
BY_KEY = {s.key: s for s in ALL}


def validate(sc, action, raw):
    """Check every value against its pattern. Returns the clean params dict or raises Refused."""
    names = [x["name"] for x in sc.params]
    if action == "restore" and sc.restore_params:
        names = [n for n in names if n in sc.restore_params]
    out = {}
    for x in sc.params:
        if x["name"] not in names:
            continue
        v = str((raw or {}).get(x["name"], "") or "").strip()
        if not v:
            if x["required"]:
                raise Refused("חסר ערך: %s" % x["label"])
            continue
        if not re.match(x["pattern"], v) or ".." in v or not v.strip("."):
            # ".." is a path segment in REST URLs and a range in ONTAP queries: never an object name
            raise Refused("ערך לא תקין ב-%s: %s" % (x["label"], v))
        if x.get("choices") and v not in x["choices"]:
            raise Refused("ערך לא תקין ב-%s" % x["label"])
        if x.get("range"):
            lo, hi = x["range"]
            if not (lo <= int(v) <= hi):
                raise Refused("%s צריך להיות בין %s ל-%s" % (x["label"], lo, hi))
        if x["name"] == "member" and out.get("member_type") == "pwwn":  # the checked value, not the raw one
            if not re.match(WWN, v):
                raise Refused("member מסוג pwwn צריך להיות WWN מלא")
            v = v.lower()
        out[x["name"]] = v
    extra = set((raw or {}).keys()) - set(x["name"] for x in sc.params)
    if extra:
        raise Refused("פרמטרים לא מוכרים: %s" % ", ".join(sorted(extra)))
    return out


def public(sc):
    return {"key": sc.key, "task_id": sc.task_id, "kind": sc.kind, "title": sc.title, "what": sc.what,
            "params": sc.params, "confirm": sc.confirm, "restore_params": sc.restore_params}


__all__ = ["ALL", "BY_KEY", "Refused", "LabError", "validate", "public"]
