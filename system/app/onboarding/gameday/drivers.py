"""Thin API clients for the lab systems. One class per target kind.

Every call that changes something goes through these clients; scenarios never build URLs
from raw user input (all values are validated against strict patterns first, and path
segments are URL-quoted here as well).

Lines marked VERIFY are API details to confirm on your versions during the first dry run
in the lab, the same way the original bash scripts mark vendor syntax.
"""
import json
import re
import time
import urllib.parse
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape as xesc

from .transport import LabError, basic, jbody

Q = lambda s: urllib.parse.quote(str(s), safe="")  # noqa: E731


def _check(status, body, what):
    if status >= 400:
        msg = body
        if isinstance(body, dict):
            msg = body.get("error") or body.get("message") or body
        raise LabError("%s נכשל (HTTP %s): %s" % (what, status, json.dumps(msg, ensure_ascii=False)[:600]))
    return body


class JsonApi:
    def __init__(self, t, auth_header):
        self.t, self.auth = t, auth_header

    def call(self, method, path, body=None, what=None, extra=None):
        h = {"Accept": "application/json", "Authorization": self.auth}
        if body is not None:
            h["Content-Type"] = "application/json"
        if extra:
            h.update(extra)
        st, hd, raw = self.t.request(method, path, h, json.dumps(body) if body is not None else None)
        return _check(st, jbody(raw), what or "%s %s" % (method, path))


# ---------------------------------------------------------------- Cisco MDS (NX-API)
class Mds:
    """NX-API over HTTPS (needs `feature nxapi` on the lab switch). Uses the text output of
    show commands, so parsing matches what people see on the CLI."""

    def __init__(self, t, cred, opts):
        self.t, self.auth = t, basic(cred.get("username", ""), cred["password"])

    def _ins(self, kind, cmds):
        body = {"ins_api": {"version": "1.0", "type": kind, "chunk": "0", "sid": "1",
                            "input": " ;".join(cmds), "output_format": "json"}}
        st, hd, raw = self.t.request("POST", "/ins", {"Content-Type": "application/json", "Authorization": self.auth},
                                     json.dumps(body))
        b = _check(st, jbody(raw), "NX-API")
        outs = b["ins_api"]["outputs"]["output"]
        outs = outs if isinstance(outs, list) else [outs]
        for i, o in enumerate(outs):
            if str(o.get("code")) != "200":
                raise LabError("הפקודה '%s' נכשלה: %s %s" % (cmds[min(i, len(cmds) - 1)], o.get("msg"), o.get("clierror", "")))
        return outs

    def show(self, cmd):
        o = self._ins("cli_show_ascii", [cmd])[0]
        return o.get("body", "") or ""

    def conf(self, cmds):
        self._ins("cli_conf", cmds)

    def identity(self):
        return self.show("show switchname").strip()


# ---------------------------------------------------------------- NetApp ONTAP (REST)
class Ontap:
    def __init__(self, t, cred, opts):
        self.api = JsonApi(t, basic(cred.get("username", ""), cred["password"]))

    def identity(self):
        return str(self.api.call("GET", "/api/cluster?fields=name", what="קריאת הקלאסטר").get("name", ""))

    def get(self, path, what):
        return self.api.call("GET", path, what=what)

    def records(self, path, what):
        return (self.api.call("GET", path, what=what) or {}).get("records", [])

    def change(self, method, path, body, what):
        b = self.api.call(method, path, body, what=what)
        job = (b or {}).get("job") if isinstance(b, dict) else None
        if job and job.get("uuid"):
            self.wait_job(job["uuid"], what)
        return b

    def wait_job(self, uuid, what, limit=60):
        for _ in range(limit):
            j = self.api.call("GET", "/api/cluster/jobs/%s?fields=state,message" % Q(uuid), what="מצב job")
            st = j.get("state")
            if st == "success":
                return
            if st in ("failure", "error"):
                raise LabError("%s נכשל: %s" % (what, j.get("message")))
            time.sleep(1)
        raise LabError("%s: ה-job לא הסתיים בזמן" % what)


# ---------------------------------------------------------------- PowerFlex (REST)
class PowerFlex:
    """auth=gateway (3.x: GET /api/login, then Basic user:token) or auth=pfmp (4.x:
    POST /rest/auth/login, then Bearer). VERIFY which one your lab uses."""

    def __init__(self, t, cred, opts):
        self.t = t
        mode = opts.get("auth", "pfmp")
        user, pw = cred.get("username", ""), cred["password"]
        if mode == "gateway":
            st, hd, raw = t.request("GET", "/api/login", {"Authorization": basic(user, pw), "Accept": "application/json"})
            tok = _check(st, jbody(raw), "התחברות ל-PowerFlex gateway")
            self.api = JsonApi(t, basic(user, tok if isinstance(tok, str) else str(tok)))
        else:
            st, hd, raw = t.request("POST", "/rest/auth/login", {"Content-Type": "application/json", "Accept": "application/json"},
                                    json.dumps({"username": user, "password": pw}))
            b = _check(st, jbody(raw), "התחברות ל-PFMP")
            self.api = JsonApi(t, "Bearer " + (b or {}).get("access_token", ""))

    def identity(self):
        s = self.api.call("GET", "/api/types/System/instances", what="קריאת המערכת")
        return str(s[0].get("id", "")) if isinstance(s, list) and s else ""

    def volume_id(self, name):
        v = self.api.call("POST", "/api/types/Volume/instances/action/queryIdByKey", {"name": name}, what="חיפוש volume")
        if not v:
            raise LabError("volume %s לא נמצא" % name)
        return str(v).strip('"')

    def volume(self, vid):
        return self.api.call("GET", "/api/instances/Volume::%s" % Q(vid), what="קריאת volume")

    def set_sdc_limits(self, vid, sdc_id, iops, bw_kbps):
        # VERIFY: parameter names of setMappedSdcLimits on your version
        body = {"sdcId": sdc_id, "iopsLimit": str(iops), "bandwidthLimitInKbps": str(bw_kbps)}
        return self.api.call("POST", "/api/instances/Volume::%s/action/setMappedSdcLimits" % Q(vid), body,
                             what="הגדרת הגבלת SDC")


# ---------------------------------------------------------------- PowerMax (Unisphere REST)
class PowerMax:
    """Unisphere for PowerMax REST, Basic auth. options: {"sid": "<12-digit Symmetrix ID>",
    "api_version": "100"}. VERIFY api_version against your Unisphere (100 = Unisphere 10.0)."""

    def __init__(self, t, cred, opts):
        self.api = JsonApi(t, basic(cred.get("username", ""), cred["password"]))
        self.sid = str(opts.get("sid", "")).strip()
        self.ver = str(opts.get("api_version", "100")).strip()
        if not re.match(r"^[0-9]{12}$", self.sid):
            raise LabError("ב-options של ה-target חסר sid: ה-Symmetrix ID של מערך ה-lab, 12 ספרות.")
        if not re.match(r"^[0-9]{2,3}$", self.ver):
            raise LabError("api_version ב-options לא תקין. למשל 100 ל-Unisphere 10.0.")

    def _p(self, rest=""):
        return "/univmax/restapi/%s/sloprovisioning/symmetrix/%s%s" % (Q(self.ver), Q(self.sid), rest)

    def identity(self):
        b = self.api.call("GET", self._p(), what="קריאת המערך")
        return str((b or {}).get("symmetrixId", ""))

    def sg(self, name):
        return self.api.call("GET", self._p("/storagegroup/%s" % Q(name)), what="קריאת storage group")

    def set_host_io_limit(self, name, iops, mbps):
        # VERIFY on your Unisphere: "NOLIMIT" in both fields takes the limit off
        body = {"editStorageGroupActionParam": {"setHostIOLimitsParam": {
            "host_io_limit_io_sec": str(iops), "host_io_limit_mb_sec": str(mbps), "dynamicDistribution": "Never"}}}
        return self.api.call("PUT", self._p("/storagegroup/%s" % Q(name)), body, what="הגדרת host I/O limit")


# ---------------------------------------------------------------- OpenShift (Kubernetes API)
class OpenShift:
    def __init__(self, t, cred, opts):
        if not cred.get("token"):
            raise LabError("ל-target מסוג ocp צריך token של ServiceAccount ב-secret")
        self.api = JsonApi(t, "Bearer " + cred["token"])

    def identity(self):
        b = self.api.call("GET", "/apis/config.openshift.io/v1/clusterversions/version", what="קריאת ClusterVersion")
        return str((b.get("spec") or {}).get("clusterID", ""))

    def namespace(self, ns):
        return self.api.call("GET", "/api/v1/namespaces/%s" % Q(ns), what="קריאת namespace")

    def storageclasses(self):
        b = self.api.call("GET", "/apis/storage.k8s.io/v1/storageclasses", what="קריאת StorageClasses")
        return b.get("items") or []

    def pvcs(self, ns, selector=None):
        path = "/api/v1/namespaces/%s/persistentvolumeclaims" % Q(ns)
        if selector:
            path += "?labelSelector=" + Q(selector)
        return self.api.call("GET", path, what="קריאת PVCs").get("items") or []

    def create_pvc(self, ns, body):
        return self.api.call("POST", "/api/v1/namespaces/%s/persistentvolumeclaims" % Q(ns), body, what="יצירת PVC")

    def delete_pvc(self, ns, name):
        return self.api.call("DELETE", "/api/v1/namespaces/%s/persistentvolumeclaims/%s" % (Q(ns), Q(name)), what="מחיקת PVC")


# ---------------------------------------------------------------- vCenter (vSphere Web Services, SOAP)
def _strip(tag):
    return tag.split("}", 1)[-1]


def _kids(el, name):
    return [c for c in el if _strip(c.tag) == name]


def _kid(el, name):
    k = _kids(el, name)
    return k[0] if k else None


def _ktext(el, name):
    k = _kid(el, name)
    return (k.text or "") if k is not None else ""


class VCenter:
    """Only the vCenter API: no ESXi shell, no esxcli, no direct host login.
    The vSphere Web Services (SOAP) API, because disk IO limits and snapshots by moref are simplest there."""

    ENV = ('<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" '
           'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">'
           '<soapenv:Body>%s</soapenv:Body></soapenv:Envelope>')

    def __init__(self, t, cred, opts):
        self.t = t
        self.action = "urn:vim25/%s" % opts.get("api_version", "8.0.0.0")  # VERIFY on your vCenter version
        sc = self._call("RetrieveServiceContent", '<_this type="ServiceInstance">ServiceInstance</_this>')
        rv = _kid(sc, "returnval")
        self.sm = _ktext(rv, "sessionManager")
        self.si = _ktext(rv, "searchIndex")
        self.pc = _ktext(rv, "propertyCollector")
        self.root = _ktext(rv, "rootFolder")
        self.vm_view = _ktext(rv, "viewManager")
        self.sleep = time.sleep
        self._devices = {}
        self.instance_uuid = _ktext(_kid(rv, "about"), "instanceUuid")
        self._call("Login", '<_this type="SessionManager">%s</_this><userName>%s</userName><password>%s</password>'
                   % (xesc(self.sm), xesc(cred.get("username", "")), xesc(cred["password"])))

    def _call(self, op, inner):
        body = self.ENV % ('<%s xmlns="urn:vim25">%s</%s>' % (op, inner, op))
        st, hd, raw = self.t.request("POST", "/sdk", {"Content-Type": "text/xml; charset=utf-8", "SOAPAction": self.action}, body)
        try:
            root = ET.fromstring(raw)
        except ET.ParseError:
            raise LabError("תשובה לא צפויה מ-vCenter (HTTP %s)" % st)
        bodyel = next((e for e in root.iter() if _strip(e.tag) == "Body"), None)
        fault = next((e for e in bodyel.iter() if _strip(e.tag) == "Fault"), None) if bodyel is not None else None
        if st >= 400 or fault is not None:
            msg = _ktext(fault, "faultstring") if fault is not None else "HTTP %s" % st
            raise LabError("vCenter %s נכשל: %s" % (op, msg))
        return bodyel[0]

    def identity(self):
        return self.instance_uuid

    def logout(self):
        try:
            self._call("Logout", '<_this type="SessionManager">%s</_this>' % xesc(self.sm))
        except Exception:
            pass

    # -- property collector
    def _retrieve(self, objs, typ, paths, traverse_view=False):
        """RetrievePropertiesEx for objects of one type. objs: list of (type, moref).
        Returns [(moref, {path: val element})], following the page token."""
        sel = ('<selectSet xsi:type="TraversalSpec"><name>traverseView</name><type>ContainerView</type>'
               '<path>view</path><skip>false</skip></selectSet>') if traverse_view else ""
        os_ = "".join('<objectSet><obj type="%s">%s</obj><skip>%s</skip>%s</objectSet>'
                      % (xesc(t), xesc(m), "true" if traverse_view else "false", sel) for t, m in objs)
        ps = "<propSet><type>%s</type>%s</propSet>" % (xesc(typ), "".join("<pathSet>%s</pathSet>" % xesc(x) for x in paths))
        r = self._call("RetrievePropertiesEx", '<_this type="PropertyCollector">%s</_this><specSet>%s%s</specSet><options/>'
                       % (xesc(self.pc), ps, os_))
        out = []
        for _ in range(200):
            rv = _kid(r, "returnval")
            if rv is None:
                break
            for o in _kids(rv, "objects"):
                props = {_ktext(x, "name"): _kid(x, "val") for x in _kids(o, "propSet")}
                out.append((_ktext(o, "obj"), props))
            tok = _ktext(rv, "token")
            if not tok:
                break
            r = self._call("ContinueRetrievePropertiesEx", '<_this type="PropertyCollector">%s</_this><token>%s</token>'
                           % (xesc(self.pc), xesc(tok)))
        return out

    def wait_task(self, task, what, limit=300):
        for _ in range(limit):
            got = self._retrieve([("Task", task)], "Task", ["info.state", "info.error", "info.result"])
            p = got[0][1] if got else {}
            state = (p.get("info.state").text or "") if p.get("info.state") is not None else ""
            if state == "success":
                res = p.get("info.result")
                return (res.text or "") if res is not None else ""
            if state == "error":
                err = p.get("info.error")
                msg = _ktext(err, "localizedMessage") if err is not None else ""
                raise LabError("%s נכשל ב-vCenter: %s" % (what, msg or "task error"))
            self.sleep(1)
        raise LabError("%s לא הסתיים בזמן. בודקים את ה-task ב-vCenter." % what)

    # -- virtual machines (vCenter API only)
    def find_vms(self, name):
        r = self._call("CreateContainerView", '<_this type="ViewManager">%s</_this><container type="Folder">%s</container>'
                       '<type>VirtualMachine</type><recursive>true</recursive>' % (xesc(self.vm_view), xesc(self.root)))
        view = _ktext(r, "returnval") if _kid(r, "returnval") is not None else (r.text or "")
        try:
            found = self._retrieve([("ContainerView", view)], "VirtualMachine", ["name"], traverse_view=True)
        finally:
            try:
                self._call("DestroyView", '<_this type="ContainerView">%s</_this>' % xesc(view))
            except LabError:
                pass
        return [{"mo": mo} for mo, p in found if p.get("name") is not None and (p["name"].text or "") == name]

    def vm(self, mo):
        got = self._retrieve([("VirtualMachine", mo)], "VirtualMachine",
                             ["name", "config.template", "runtime.powerState", "runtime.consolidationNeeded",
                              "config.hardware.device", "snapshot", "datastore"])
        if not got:
            raise LabError("המכונה %s לא נמצאה" % mo)
        p = got[0][1]
        txt = lambda k: (p[k].text or "") if p.get(k) is not None else ""  # noqa: E731
        out = {"mo": mo, "name": txt("name"), "template": txt("config.template") == "true",
               "power": txt("runtime.powerState"), "consolidation": txt("runtime.consolidationNeeded") == "true",
               "disks": [], "snapshots": [], "datastores": []}
        self._devices = {}
        for dev in list(p.get("config.hardware.device") if p.get("config.hardware.device") is not None else []):
            if dev.get(XSI_TYPE) != "VirtualDisk":
                continue
            key = int(_ktext(dev, "key") or 0)
            back = _kid(dev, "backing")
            sio = _kid(dev, "storageIOAllocation")
            lim = _ktext(sio, "limit") if sio is not None else ""
            out["disks"].append({"key": key, "label": _ktext(_kid(dev, "deviceInfo"), "label"),
                                 "backing": back.get(XSI_TYPE, "") if back is not None else "",
                                 "file": _ktext(back, "fileName") if back is not None else "",
                                 "limit": int(lim) if lim.lstrip("-").isdigit() else None})
            self._devices[(mo, key)] = dev

        def walk(trees, parent):
            for t in trees:
                s = _ktext(t, "snapshot")
                out["snapshots"].append({"mo": s, "name": _ktext(t, "name"), "parent": parent})
                walk(_kids(t, "childSnapshotList"), s)
        if p.get("snapshot") is not None:
            walk(_kids(p["snapshot"], "rootSnapshotList"), "")
        dss = [(x.text or "") for x in (p.get("datastore") if p.get("datastore") is not None else [])]
        if dss:
            for dmo, dp in self._retrieve([("Datastore", x) for x in dss], "Datastore",
                                          ["name", "summary.capacity", "summary.freeSpace"]):
                dt = lambda k: (dp[k].text or "0") if dp.get(k) is not None else "0"  # noqa: E731
                out["datastores"].append({"mo": dmo, "name": dt("name"), "capacity": int(dt("summary.capacity")),
                                          "free": int(dt("summary.freeSpace"))})
        return out

    def set_disk_limit(self, mo, key, limit):
        """Edit one VirtualDisk: the device as vCenter returned it, with storageIOAllocation.limit changed."""
        dev = self._devices.get((mo, key))
        if dev is None:
            self.vm(mo)
            dev = self._devices.get((mo, key))
        if dev is None:
            raise LabError("הדיסק %s לא נמצא במכונה" % key)
        sio = _kid(dev, "storageIOAllocation")
        if sio is None:
            raise LabError("לדיסק אין storageIOAllocation בתשובה של vCenter")  # VERIFY on your version
        lim = _kid(sio, "limit")
        if lim is None:
            lim = ET.Element("limit")
            sio.insert(0, lim)  # limit is the first field of StorageIOAllocationInfo
        lim.text = str(int(limit))
        spec = '<spec><deviceChange><operation>edit</operation>%s</deviceChange></spec>' % _xml(dev, "device")
        r = self._call("ReconfigVM_Task", '<_this type="VirtualMachine">%s</_this>%s' % (xesc(mo), spec))
        self.wait_task(_ktext_or_text(r), "שינוי ההגבלה של הדיסק")

    def create_snapshot(self, mo, name, desc):
        r = self._call("CreateSnapshot_Task", '<_this type="VirtualMachine">%s</_this><name>%s</name><description>%s</description>'
                       '<memory>false</memory><quiesce>false</quiesce>' % (xesc(mo), xesc(name), xesc(desc)))
        return self.wait_task(_ktext_or_text(r), "יצירת snapshot")

    def remove_snapshot(self, snap):
        r = self._call("RemoveSnapshot_Task", '<_this type="VirtualMachineSnapshot">%s</_this>'
                       '<removeChildren>false</removeChildren><consolidate>true</consolidate>' % xesc(snap))
        self.wait_task(_ktext_or_text(r), "מחיקת snapshot")


XSI_TYPE = "{http://www.w3.org/2001/XMLSchema-instance}type"


def _ktext_or_text(r):
    rv = _kid(r, "returnval")
    return (rv.text or "") if rv is not None else (r.text or "")


def _xml(el, tag=None):
    """Write an element back as vim25 XML: no namespace prefixes on tags, xsi:type kept."""
    attrs = ""
    for k, v in el.attrib.items():
        attrs += ' %s="%s"' % ("xsi:type" if k == XSI_TYPE else _strip(k), xesc(v, {'"': "&quot;"}))
    name = tag or _strip(el.tag)
    inner = xesc(el.text or "") + "".join(_xml(c) for c in el)
    return "<%s%s>%s</%s>" % (name, attrs, inner, name)


DRIVERS = {"mds": Mds, "ontap": Ontap, "pflex": PowerFlex, "pmax": PowerMax, "ocp": OpenShift, "vcenter": VCenter}
KIND_LABELS = {"mds": "Cisco MDS (NX-API)", "ontap": "NetApp ONTAP (REST)",
               "pflex": "PowerFlex (REST)", "pmax": "PowerMax (Unisphere REST)", "ocp": "OpenShift (API)", "vcenter": "vCenter (API)"}
IDENTITY_HINT = {"mds": "switchname של הסוויץ'", "ontap": "שם הקלאסטר",
                 "pflex": "ה-System ID", "pmax": "ה-Symmetrix ID, 12 ספרות", "ocp": "ה-clusterID מ-ClusterVersion", "vcenter": "ה-instanceUuid של vCenter"}
