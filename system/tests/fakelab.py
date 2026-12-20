"""In-memory fakes of the lab systems, at the driver level (same methods as gameday/drivers.py).

Nothing here opens a socket. Each fake keeps its state in plain dicts, answers in the shapes
the real APIs use (text CLI output for NX-API, JSON records for ONTAP, and so on), and logs
every call that changes something in .changes so tests can assert "nothing was changed".
"""
import copy
import re
import threading
import urllib.parse

from onboarding.gameday.transport import LabError


class Fake:
    kind = ""

    def __init__(self, identity):
        self.ident = identity
        self.changes = []
        self.calls = []
        self.lock = threading.Lock()

    def identity(self):
        self.calls.append(("identity",))
        return self.ident

    def _changed(self, *what):
        self.changes.append(what)


# ------------------------------------------------------------------ Cisco MDS (NX-API, text output)
class FakeMds(Fake):
    kind = "mds"

    def __init__(self, identity="lab-mds-a"):
        super().__init__(identity)
        # full zone database: (vsan, zone) -> [(type, member)] or, for smart zoning, [(type, member, role)]
        self.zones = {("20", "z_esx01_pmax"): [("device-alias", "esx01_hba1"), ("device-alias", "pmax_1d4")],
                      ("20", "z_esx02_pmax"): [("pwwn", "21:00:00:24:ff:4c:aa:02"), ("device-alias", "pmax_1d4")],
                      # the team's way: smart zoning, two fcaliases per zone, one init and one target
                      ("20", "z_esx03_pmax"): [("fcalias", "lab_esx03_hba1", "init"), ("fcalias", "lab_pmax_1d5", "target")]}
        self.zoneset = {"20": ("ZS_FAB_B", ["z_esx01_pmax", "z_esx02_pmax", "z_esx03_pmax"])}
        # fcalias database: name -> pwwns
        self.fcaliases = {"lab_esx03_hba1": ["21:00:00:24:ff:4c:aa:03"], "lab_pmax_1d5": ["50:00:09:73:00:12:34:06"]}
        self.mode = {"20": "enhanced"}
        self.session = {"20": "none"}
        self.active = {}
        # device-alias database; in basic device-alias mode a zone keeps the alias's pwwn instead of the alias
        self.aliases = {"esx01_hba1": "21:00:00:24:ff:4c:aa:01", "pmax_1d4": "50:00:09:73:00:12:34:05"}
        self.da_mode = "enhanced"
        # port -> pwwns logged in (FLOGI and NPIV FDISCs)
        self.flogi = {"fc1/5": ["21:00:00:24:ff:4c:aa:01"], "fc1/9": ["21:00:00:24:ff:4c:aa:09"]}
        self.fc4 = {}  # pwwn -> fc4-types:fc4_features (default scsi-fcp:init)
        self.interfaces = {"fc1/5": {"mode": "F", "admin_down": False, "pc": None},
                           "fc1/1": {"mode": "E", "admin_down": False, "pc": None},
                           "fc1/9": {"mode": "F", "admin_down": False, "pc": "port-channel 1"}}
        self._activate("20")

    def _activate(self, vsan):
        name, zl = self.zoneset[vsan]
        self.active[vsan] = (name, {z: list(self.zones[(vsan, z)]) for z in zl})

    def show(self, cmd):
        self.calls.append(("show", cmd))
        if cmd == "show switchname":
            return self.ident + "\n"
        m = re.match(r"^show zone status vsan (\d+)$", cmd)
        if m:
            v = m.group(1)
            return ("VSAN: %s default-zone: deny distribute: full Interop: default\n"
                    "    mode: %s merge-control: allow\n    session: %s\n    hard-zoning: enabled broadcast: unsupported\n"
                    "    smart-zoning: disabled\n    rscn-format: fabric-address\n    activation overwrite control: disabled\n"
                    "Default zone:\n    qos: none broadcast: unsupported ronly: unsupported\n"
                    "Full Zoning Database :\n    DB size: 316 bytes\n    Zonesets:1  Zones:2 Aliases: 0\n"
                    "Active Zoning Database :\n    DB size: 156 bytes\n    Name: %s  Zonesets:1  Zones:2\n"
                    "Status: Activation completed at 16:22:08 UTC Dec 17 2026\n"
                    % (v, self.mode.get(v, "basic"), self.session.get(v, "none"), self.zoneset[v][0]))
        m = re.match(r"^show zone name (\S+) vsan (\d+)$", cmd)
        if m:
            z, v = m.group(1), m.group(2)
            if (v, z) not in self.zones:
                return "Zone not present\n"
            names = {w: a for a, w in self.aliases.items()}
            out = "zone name %s vsan %s\n" % (z, v)
            for e in self.zones[(v, z)]:
                t, mem, role = (tuple(e) + (None,))[:3]
                if t == "fcalias":
                    # smart zoning prints "fcalias name <a> vsan <n> init", then the alias's own members
                    out += "  fcalias name %s vsan %s%s\n" % (mem, v, " " + role if role else "")
                    out += "".join("    pwwn %s\n" % w for w in self.fcaliases.get(mem, []))
                else:
                    out += "  %s %s%s%s\n" % (t, mem, " " + role if role else "",
                                             " [%s]" % names[mem] if t == "pwwn" and mem in names else "")
            return out
        m = re.match(r"^show zoneset active vsan (\d+)$", cmd)
        if m:
            v = m.group(1)
            if v not in self.active:
                return "Zoneset not present\n"
            name, zones = self.active[v]
            names = {w: a for a, w in self.aliases.items()}
            out = "zoneset name %s vsan %s\n" % (name, v)
            for z, members in zones.items():
                out += "  zone name %s vsan %s\n" % (z, v)
                for i, e in enumerate(members):
                    t, mem = e[0], e[1]
                    if t == "fcalias":
                        # the active zoneset prints an fcalias expanded to its pwwns
                        out += "".join("  * fcid 0x0b%04x [pwwn %s]\n" % (i, w) for w in self.fcaliases.get(mem, []))
                        continue
                    out += "  * fcid 0x0a%04x [%s %s]%s\n" % (i, t, mem, " [%s]" % names[mem] if t == "pwwn" and mem in names else "")
            return out
        m = re.match(r"^show flogi database interface (fc\d+/\d+)$", cmd)
        if m:
            name = m.group(1)
            logins = [] if self.interfaces.get(name, {}).get("admin_down") else self.flogi.get(name, [])
            if not logins:
                return "No flogi sessions found.\n"
            out = ("-" * 80 + "\nINTERFACE        VSAN    FCID           PORT NAME               NODE NAME\n" + "-" * 80 + "\n")
            for i, w in enumerate(logins):
                out += "%-16s 20    0x0a%04x  %s %s\n" % (name, i, w, "20" + w[2:])
            return out + "\nTotal number of flogi = %d.\n" % len(logins)
        m = re.match(r"^show fcns database fcid 0x0a([0-9a-f]{4}) detail vsan (\d+)$", cmd)
        if m:
            for name, logins in self.flogi.items():
                idx = int(m.group(1), 16)
                if idx < len(logins):
                    feat = self.fc4.get(logins[idx], "scsi-fcp:init")
                    return ("------------------------\nVSAN:%s     FCID:0x0a%s\n------------------------\n"
                            "port-wwn (vendor)           :%s\nnode-wwn                    :20%s\nclass                       :3\n"
                            "fc4-types:fc4_features      :%s\nsymbolic-port-name          :\nport-type                   :N\n"
                            % (m.group(2), m.group(1), logins[idx], logins[idx][2:], feat))
            return "No entries found\n"
        m = re.match(r"^show interface (fc\d+/\d+)( brief)?$", cmd)
        if m:
            name, brief = m.group(1), m.group(2)
            i = self.interfaces.get(name)
            if not i:
                raise LabError("Invalid interface")
            if brief:
                return ("Interface  Vsan   Admin  Admin   Status          SFP    Oper  Oper   Port\n"
                        "                  Mode   Trunk                          Mode  Speed  Channel\n"
                        "%s      20     F      off     %s   swl    %s    16     --\n"
                        % (name, "down" if i["admin_down"] else "up", "--" if i["admin_down"] else i["mode"]))
            if i["admin_down"]:
                head = "%s is down (Administratively down)\n" % name
                mode = ""
            else:
                head = "%s is up\n" % name
                mode = "    Port mode is %s, FCID is 0x0a0000\n" % i["mode"] if i["mode"] == "F" else "    Port mode is %s\n" % i["mode"]
            out = (head + "    Hardware is Fibre Channel, SFP is short wave laser w/o OFC (SN)\n"
                   "    Port WWN is 20:05:00:2a:6a:aa:bb:cc\n    Admin port mode is %s, trunk mode is off\n"
                   "    snmp link state traps are enabled\n" % i["mode"]) + mode + "    Port vsan is 20\n"
            if i["pc"]:
                out += "    Belongs to %s\n" % i["pc"]
            return out
        raise LabError("NX-API: unknown show command in fake: %s" % cmd)

    def conf(self, cmds):
        self.calls.append(("conf", list(cmds)))
        zone = iface = None
        for c in cmds:
            m = re.match(r"^zone name (\S+) vsan (\d+)$", c)
            if m:
                zone = (m.group(2), m.group(1))
                if zone not in self.zones:
                    raise LabError("no such zone")
                continue
            m = re.match(r"^(no )?member fcalias (\S+)(?: (init|target|both))?$", c)
            if m and zone:
                if m.group(2) not in self.fcaliases:
                    raise LabError("fcalias not present")
                cur = [e for e in self.zones[zone] if e[0] == "fcalias" and e[1] == m.group(2)]
                if m.group(1):
                    if not cur:
                        raise LabError("member not present")
                    self.zones[zone].remove(cur[0])
                elif not cur:
                    self.zones[zone].append(("fcalias", m.group(2), m.group(3)) if m.group(3) else ("fcalias", m.group(2)))
                self._changed("zone", zone, c)
                continue
            m = re.match(r"^(no )?member (pwwn|device-alias) (\S+)$", c)
            if m and zone:
                mt = (m.group(2), m.group(3))
                if mt[0] == "device-alias" and self.da_mode == "basic":
                    if mt[1] not in self.aliases:
                        raise LabError("device-alias not present")
                    mt = ("pwwn", self.aliases[mt[1]])
                if m.group(1):
                    if mt not in self.zones[zone]:
                        raise LabError("member not present")
                    self.zones[zone].remove(mt)
                elif mt not in self.zones[zone]:
                    self.zones[zone].append(mt)
                self._changed("zone", zone, c)
                continue
            if c == "exit":
                zone = iface = None
                continue
            m = re.match(r"^zoneset activate name (\S+) vsan (\d+)$", c)
            if m:
                if self.zoneset[m.group(2)][0] != m.group(1):
                    raise LabError("zoneset not present")
                self._activate(m.group(2))
                self._changed("activate", c)
                continue
            m = re.match(r"^no zone commit vsan (\d+)$", c)
            if m:
                self._changed("abort", c)
                continue
            m = re.match(r"^zone commit vsan (\d+)$", c)
            if m:
                if self.mode.get(m.group(1)) != "enhanced":
                    raise LabError("commit only in enhanced mode")
                self._changed("commit", c)
                continue
            m = re.match(r"^interface (fc\d+/\d+)$", c)
            if m:
                iface = m.group(1)
                continue
            if c in ("shutdown", "no shutdown") and iface:
                self.interfaces[iface]["admin_down"] = c == "shutdown"
                self._changed("interface", iface, c)
                continue
            raise LabError("% Invalid command: " + c)

    # helpers for tests
    def has_member(self, vsan, zone, mtype, member, active=False, role=False):
        """role=False: any role; role=None: no role; else that role."""
        lst = self.active[vsan][1].get(zone, []) if active else self.zones[(vsan, zone)]
        for e in lst:
            if (e[0], e[1]) == (mtype, member) and (role is False or (e[2] if len(e) > 2 else None) == role):
                return True
        return False


# ------------------------------------------------------------------ vCenter (driver methods only)
class FakeVCenter(Fake):
    kind = "vcenter"

    def __init__(self, identity="5a7e1f1e-0b1c-4f3e-9d7a-1c2b3d4e5f60"):
        super().__init__(identity)
        self.vms = {"vm-101": {"name": "gd-lab-vm01", "template": False, "power": "poweredOn", "consolidation": False,
                               "disks": [{"key": 2000, "label": "Hard disk 1", "backing": "VirtualDiskFlatVer2BackingInfo",
                                          "file": "[gd-ds01] gd-lab-vm01/gd-lab-vm01.vmdk", "limit": -1},
                                         {"key": 2001, "label": "Hard disk 2", "backing": "VirtualDiskFlatVer2BackingInfo",
                                          "file": "[gd-ds01] gd-lab-vm01/gd-lab-vm01_1.vmdk", "limit": -1},
                                         {"key": 2002, "label": "Hard disk 3", "backing": "VirtualDiskRawDiskMappingVer1BackingInfo",
                                          "file": "[gd-ds01] gd-lab-vm01/gd-lab-vm01_2.vmdk", "limit": -1}],
                               "snapshots": [], "datastores": [{"mo": "datastore-11", "name": "gd-ds01",
                                                                "capacity": 1000 * 2 ** 30, "free": 400 * 2 ** 30}]},
                    "vm-102": {"name": "gd-lab-vm02", "template": False, "power": "poweredOff", "consolidation": False,
                               "disks": [], "snapshots": [], "datastores": []}}
        self.logouts = 0
        self._n = 0

    def find_vms(self, name):
        self.calls.append(("find_vms", name))
        return [{"mo": mo} for mo, v in sorted(self.vms.items()) if v["name"] == name]

    def vm(self, mo):
        self.calls.append(("vm", mo))
        if mo not in self.vms:
            raise LabError("המכונה %s לא נמצאה" % mo)
        return dict(copy.deepcopy(self.vms[mo]), mo=mo)

    def set_disk_limit(self, mo, key, limit):
        d = next(x for x in self.vms[mo]["disks"] if x["key"] == key)
        d["limit"] = int(limit)
        self._changed("disk.limit", mo, key, int(limit))

    def create_snapshot(self, mo, name, desc):
        self._n += 1
        snap = "snapshot-%d" % (900 + self._n)
        snaps = self.vms[mo]["snapshots"]
        snaps.append({"mo": snap, "name": name, "parent": snaps[-1]["mo"] if snaps else ""})
        self._changed("snapshot.create", mo, name)
        return snap

    def remove_snapshot(self, snap):
        for v in self.vms.values():
            for s in list(v["snapshots"]):
                if s["mo"] == snap:
                    v["snapshots"].remove(s)
                    self._changed("snapshot.remove", snap)
                    return
        raise LabError("RemoveSnapshot_Task: not found")

    def logout(self):
        self.logouts += 1

    def disk(self, label="Hard disk 2", mo="vm-101"):
        return next(x for x in self.vms[mo]["disks"] if x["label"] == label)


# ------------------------------------------------------------------ NetApp ONTAP (REST paths)
class FakeOntap(Fake):
    kind = "ontap"

    def __init__(self, identity="lab-cluster1"):
        super().__init__(identity)
        self.lifs = [{"uuid": "lif-uuid-1", "name": "lab_fc_lif1", "svm": "lab_svm1", "enabled": True, "data_protocol": "fcp"},
                     {"uuid": "lif-uuid-2", "name": "lab_fc_lif2", "svm": "lab_svm1", "enabled": True, "data_protocol": "fcp"}]
        self.luns = [{"uuid": "lun-uuid-1", "name": "/vol/lab_vol1/lab_lun1", "svm": "lab_svm1", "qos": None}]
        self.volumes = [{"uuid": "vol-uuid-1", "name": "lab_vol1", "svm": "lab_svm1", "qos": None}]
        self.policies = []
        self.subsystems = [{"uuid": "sub-uuid-1", "name": "lab_sub1", "svm": "lab_svm1",
                            "hosts": ["nqn.2014-08.org.nvmexpress:uuid:4c4c4544-0031-3910-8031-b4c04f4a3333",
                                      "nqn.2014-08.org.nvmexpress:uuid:4c4c4544-0031-3910-8031-b4c04f4a4444"]}]
        self.host_detail = {}  # nqn -> extra fields of the subsystem host (priority, dh_hmac_chap, tls)
        self._n = 0

    @staticmethod
    def _split(path):
        u = urllib.parse.urlsplit(path)
        return u.path, dict(urllib.parse.parse_qsl(u.query))

    def records(self, path, what):
        self.calls.append(("GET", path))
        p, q = self._split(path)
        svm, name = q.get("svm.name"), q.get("name")
        if p == "/api/network/fc/interfaces":
            return [{"uuid": l["uuid"], "name": l["name"], "svm": {"name": l["svm"]}, "enabled": l["enabled"],
                     "state": "up" if l["enabled"] else "down", "data_protocol": l["data_protocol"]}
                    for l in self.lifs if l["svm"] == svm and l["name"] == name]
        if p == "/api/storage/luns":
            out = []
            vol = q.get("location.volume.name")
            for l in self.luns:
                if l["svm"] == svm and (l["name"] == name if vol is None else l["name"].split("/")[2] == vol):
                    r = {"uuid": l["uuid"], "name": l["name"]}
                    if l["qos"]:
                        pol = self._pol_by_name(svm, l["qos"])
                        r["qos_policy"] = {"name": l["qos"], "uuid": pol["uuid"] if pol else ""}
                    out.append(r)
            return out
        if p == "/api/storage/volumes":
            return [{"uuid": v["uuid"], "name": v["name"], "qos": {"policy": {"name": v["qos"]}} if v["qos"] else {}}
                    for v in self.volumes if v["svm"] == svm and v["name"] == name]
        if p == "/api/storage/qos/policies":
            return [{"uuid": x["uuid"], "name": x["name"]} for x in self.policies if x["svm"] == svm and x["name"] == name]
        if p == "/api/protocols/nvme/subsystems" and "hosts.nqn" in q:
            return [{"uuid": s["uuid"], "name": s["name"], "svm": {"name": s["svm"]}}
                    for s in self.subsystems if q["hosts.nqn"] in s["hosts"]]
        if p == "/api/protocols/nvme/subsystems":
            return [{"uuid": s["uuid"], "name": s["name"], "hosts": [{"nqn": h} for h in s["hosts"]]}
                    for s in self.subsystems if s["svm"] == svm and s["name"] == name]
        raise LabError("%s נכשל (HTTP 404)" % what)

    def get(self, path, what):
        self.calls.append(("GET", path))
        p, _ = self._split(path)
        m = re.match(r"^/api/protocols/nvme/subsystems/([^/]+)/hosts/([^/]+)$", p)
        if m:
            sub = next((s for s in self.subsystems if s["uuid"] == m.group(1)), None)
            nqn = urllib.parse.unquote(m.group(2))
            if not sub or nqn not in sub["hosts"]:
                raise LabError("%s נכשל (HTTP 404)" % what)
            return dict(self.host_detail.get(nqn, {}), nqn=nqn)
        return {"records": self.records(path, what)}

    def _pol_by_name(self, svm, name):
        return next((x for x in self.policies if x["svm"] == svm and x["name"] == name), None)

    def change(self, method, path, body, what):
        self.calls.append((method, path, body))
        p, _ = self._split(path)
        m = re.match(r"^/api/network/fc/interfaces/([^/]+)$", p)
        if m and method == "PATCH":
            lif = next((l for l in self.lifs if l["uuid"] == m.group(1)), None)
            if not lif:
                raise LabError("%s נכשל (HTTP 404)" % what)
            lif["enabled"] = bool(body["enabled"])
            self._changed("lif", lif["name"], lif["enabled"])
            return {}
        if p == "/api/storage/qos/policies" and method == "POST":
            if self._pol_by_name(body["svm"]["name"], body["name"]):
                raise LabError("%s נכשל (HTTP 409): duplicate entry" % what)
            self._n += 1
            self.policies.append({"uuid": "qos-uuid-%d" % self._n, "name": body["name"], "svm": body["svm"]["name"],
                                  "iops": body["fixed"]["max_throughput_iops"]})
            self._changed("qos.create", body["name"])
            return {"job": None}
        m = re.match(r"^/api/storage/qos/policies/([^/]+)$", p)
        if m and method == "DELETE":
            pol = next((x for x in self.policies if x["uuid"] == m.group(1)), None)
            if not pol:
                raise LabError("%s נכשל (HTTP 404)" % what)
            if any(l["qos"] == pol["name"] for l in self.luns + self.volumes):
                raise LabError("%s נכשל (HTTP 400): policy group is in use" % what)
            self.policies.remove(pol)
            self._changed("qos.delete", pol["name"])
            return {}
        m = re.match(r"^/api/storage/volumes/([^/]+)$", p)
        if m and method == "PATCH":
            vol = next((v for v in self.volumes if v["uuid"] == m.group(1)), None)
            if not vol:
                raise LabError("%s נכשל (HTTP 404)" % what)
            name = body["qos"]["policy"]["name"]
            if name != "none" and not self._pol_by_name(vol["svm"], name):
                raise LabError("%s נכשל (HTTP 404): no such policy" % what)
            if name != "none" and any(l["qos"] and l["name"].split("/")[2] == vol["name"] for l in self.luns):
                raise LabError("%s נכשל (HTTP 400): a LUN in the volume has its own policy" % what)
            vol["qos"] = None if name == "none" else name
            self._changed("volume.qos", vol["name"], name)
            return {}
        m = re.match(r"^/api/storage/luns/([^/]+)$", p)
        if m and method == "PATCH":
            lun = next((l for l in self.luns if l["uuid"] == m.group(1)), None)
            name = body["qos_policy"]["name"]
            if name != "none" and not self._pol_by_name(lun["svm"], name):
                raise LabError("%s נכשל (HTTP 404): no such policy" % what)
            lun["qos"] = None if name == "none" else name
            self._changed("lun.qos", lun["name"], name)
            return {}
        m = re.match(r"^/api/protocols/nvme/subsystems/([^/]+)/hosts(?:/(.+))?$", p)
        if m:
            sub = next((s for s in self.subsystems if s["uuid"] == m.group(1)), None)
            if not sub:
                raise LabError("%s נכשל (HTTP 404)" % what)
            if method == "DELETE" and m.group(2):
                nqn = urllib.parse.unquote(m.group(2))
                if nqn not in sub["hosts"]:
                    raise LabError("%s נכשל (HTTP 404): host not found" % what)
                sub["hosts"].remove(nqn)
                self.host_detail.pop(nqn, None)
                self._changed("nvme.host.delete", nqn)
                return {}
            if method == "POST" and not m.group(2):
                if body["nqn"] in sub["hosts"]:
                    raise LabError("%s נכשל (HTTP 409)" % what)
                sub["hosts"].append(body["nqn"])
                if body.get("priority"):
                    self.host_detail.setdefault(body["nqn"], {})["priority"] = body["priority"]
                self._changed("nvme.host.add", body["nqn"])
                return {}
        raise LabError("%s נכשל (HTTP 405): %s %s" % (what, method, path))

    def lif(self, name="lab_fc_lif1"):
        return next(l for l in self.lifs if l["name"] == name)

    def lun(self):
        return self.luns[0]

    def vol(self, name="lab_vol1"):
        return next(v for v in self.volumes if v["name"] == name)

    def hosts(self):
        return list(self.subsystems[0]["hosts"])


# ------------------------------------------------------------------ PowerFlex
class FakePflex(Fake):
    kind = "pflex"

    def __init__(self, identity="4a54d0d4c1f2a10f"):
        super().__init__(identity)
        self.vols = {"lab_vol1": {"id": "e1a2b3c400000001", "mapped": [
            {"sdcId": "d6f1c2a100000001", "sdcIp": "10.0.0.41", "limitIops": 0, "limitBwInMbps": 0},
            {"sdcId": "d6f1c2a100000002", "sdcIp": "10.0.0.42", "limitIops": 0, "limitBwInMbps": 0}]}}

    def volume_id(self, name):
        self.calls.append(("volume_id", name))
        if name not in self.vols:
            raise LabError("volume %s לא נמצא" % name)
        return self.vols[name]["id"]

    def volume(self, vid):
        self.calls.append(("volume", vid))
        for name, v in self.vols.items():
            if v["id"] == vid:
                return {"id": vid, "name": name, "mappedSdcInfo": copy.deepcopy(v["mapped"])}
        raise LabError("קריאת volume נכשל (HTTP 404)")

    def set_sdc_limits(self, vid, sdc_id, iops, bw_kbps):
        for v in self.vols.values():
            if v["id"] == vid:
                for m in v["mapped"]:
                    if m["sdcId"] == sdc_id:
                        m["limitIops"] = int(iops)
                        m["limitBwInMbps"] = int(bw_kbps) // 1024
                        self._changed("sdc_limit", vid, sdc_id, iops, bw_kbps)
                        return {}
        raise LabError("הגדרת הגבלת SDC נכשל (HTTP 404)")

    def limit(self, ip="10.0.0.41"):
        return next(m["limitIops"] for m in self.vols["lab_vol1"]["mapped"] if m["sdcIp"] == ip)


# ------------------------------------------------------------------ PowerMax (Unisphere REST, storage groups)
class FakePmax(Fake):
    kind = "pmax"

    def __init__(self, identity="000197900123"):
        super().__init__(identity)
        mv = ["gd_lab_mv1"]  # the lab test cluster's masking view (the array itself is production)
        self.sgs = {"gd_lab_sg1": {"storageGroupId": "gd_lab_sg1", "num_of_vols": 2, "num_of_child_sgs": 0, "maskingview": mv},
                    "gd_lab_sg2": {"storageGroupId": "gd_lab_sg2", "num_of_vols": 1, "num_of_child_sgs": 0, "maskingview": mv,
                                   "hostIOLimit": {"host_io_limit_io_sec": "5000", "host_io_limit_mb_sec": "NOLIMIT"}},
                    "gd_lab_parent": {"storageGroupId": "gd_lab_parent", "num_of_vols": 3, "num_of_child_sgs": 2,
                                      "child_storage_group": ["gd_lab_c1", "gd_lab_c2"], "maskingview": ["gd_lab_mv2"]},
                    "gd_lab_c1": {"storageGroupId": "gd_lab_c1", "num_of_vols": 1, "num_of_child_sgs": 0,
                                  "parent_storage_group": ["gd_lab_parent"]},
                    "gd_lab_empty": {"storageGroupId": "gd_lab_empty", "num_of_vols": 0, "num_of_child_sgs": 0, "maskingview": mv},
                    # production guard cases: SGs named like GameDay SGs that a non-lab host could see
                    "gd_lab_two_mv": {"storageGroupId": "gd_lab_two_mv", "num_of_vols": 1, "num_of_child_sgs": 0,
                                      "maskingview": ["gd_lab_mv1", "esx_prod_mv"]},
                    "gd_lab_prod_mv": {"storageGroupId": "gd_lab_prod_mv", "num_of_vols": 1, "num_of_child_sgs": 0,
                                       "maskingview": ["esx_prod_mv"]},
                    "gd_lab_no_mv": {"storageGroupId": "gd_lab_no_mv", "num_of_vols": 1, "num_of_child_sgs": 0},
                    "gd_lab_prod_child": {"storageGroupId": "gd_lab_prod_child", "num_of_vols": 1, "num_of_child_sgs": 0,
                                          "parent_storage_group": ["prod_parent_sg"]},
                    "prod_parent_sg": {"storageGroupId": "prod_parent_sg", "num_of_vols": 9, "num_of_child_sgs": 1,
                                       "child_storage_group": ["gd_lab_prod_child"], "maskingview": ["gd_lab_mv1"]}}

    def sg(self, name):
        self.calls.append(("sg", name))
        if name not in self.sgs:
            raise LabError("קריאת storage group נכשל (HTTP 404)")
        return copy.deepcopy(self.sgs[name])

    def set_host_io_limit(self, name, iops, mbps):
        if name not in self.sgs:
            raise LabError("הגדרת host I/O limit נכשל (HTTP 404)")
        if str(iops).upper() == "NOLIMIT" and str(mbps).upper() == "NOLIMIT":
            self.sgs[name].pop("hostIOLimit", None)
        else:
            self.sgs[name]["hostIOLimit"] = {"host_io_limit_io_sec": str(iops), "host_io_limit_mb_sec": str(mbps),
                                             "dynamicDistribution": "Never"}
        self._changed("host_io_limit", name, str(iops), str(mbps))
        return {}

    def limit(self, name="gd_lab_sg1"):
        h = self.sgs[name].get("hostIOLimit")
        return (h["host_io_limit_io_sec"], h["host_io_limit_mb_sec"]) if h else None


# ------------------------------------------------------------------ OpenShift (PVCs in a lab namespace)
class FakeOcp(Fake):
    kind = "ocp"

    def __init__(self, identity="0b9d1c8e-4f7a-4e1b-9a3c-2d5e6f708192"):
        super().__init__(identity)
        self.namespaces = {"gd-lab": {"gameday": "true"}, "apps-prod": {}, "gd-nolabel": {}}
        self.scs = {"gd-powerflex-immediate": {"provisioner": "csi-vxflexos.dellemc.com", "volumeBindingMode": "Immediate"},
                    "ontap-san": {"provisioner": "csi.trident.netapp.io", "volumeBindingMode": "WaitForFirstConsumer"}}
        self.claims = {}  # (ns, name) -> pvc body

    def namespace(self, ns):
        self.calls.append(("namespace", ns))
        if ns not in self.namespaces:
            raise LabError("קריאת namespace נכשל (HTTP 404)")
        return {"metadata": {"name": ns, "labels": dict(self.namespaces[ns])}}

    def storageclasses(self):
        self.calls.append(("storageclasses",))
        return [dict(v, metadata={"name": k}) for k, v in self.scs.items()]

    def pvcs(self, ns, selector=None):
        self.calls.append(("pvcs", ns, selector))
        want = dict(x.split("=", 1) for x in selector.split(",")) if selector else {}
        out = []
        for (n, name), b in sorted(self.claims.items()):
            labels = b["metadata"].get("labels") or {}
            if n == ns and all(labels.get(k) == v for k, v in want.items()):
                out.append(dict(b, status={"phase": "Pending"}))
        return out

    def create_pvc(self, ns, body):
        if (ns, body["metadata"]["name"]) in self.claims:
            raise LabError("יצירת PVC נכשל (HTTP 409): already exists")
        self.claims[(ns, body["metadata"]["name"])] = copy.deepcopy(body)
        self._changed("pvc.create", ns, body["metadata"]["name"])
        return body

    def delete_pvc(self, ns, name):
        if (ns, name) not in self.claims:
            raise LabError("מחיקת PVC נכשל (HTTP 404)")
        del self.claims[(ns, name)]
        self._changed("pvc.delete", ns, name)
        return {}

    def pvc(self, name, ns="gd-lab"):
        return self.claims.get((ns, name))


FAKES = {"mds": FakeMds, "vcenter": FakeVCenter, "ontap": FakeOntap, "pflex": FakePflex, "pmax": FakePmax, "ocp": FakeOcp}


class Lab:
    """Fake systems by target name; install() makes the runner use them instead of HTTP."""

    def __init__(self):
        self.systems = {}
        self.opened = []

    def add(self, target_name, fake):
        self.systems[target_name] = fake
        return fake

    def factory(self, t):
        self.opened.append(t["name"])
        if t["name"] not in self.systems:
            raise LabError("אין חיבור ל-%s: fake lab has no such system" % t["base_url"])
        return self.systems[t["name"]]
