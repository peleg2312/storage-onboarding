"""The vCenter (SOAP) and OpenShift (REST) drivers against a fake HTTP transport: request shapes and parsing."""
import json
import re
import unittest
import xml.etree.ElementTree as ET

import helpers  # noqa: F401  (puts the app on sys.path)

from onboarding.gameday import drivers
from onboarding.gameday.transport import LabError

ENV = ('<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" '
       'xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
       '<soapenv:Body>%s</soapenv:Body></soapenv:Envelope>')

DISKS = ('<VirtualDevice xsi:type="VirtualIDEController"><key>200</key><deviceInfo><label>IDE 0</label></deviceInfo></VirtualDevice>'
         '<VirtualDevice xsi:type="VirtualDisk"><key>2000</key><deviceInfo><label>Hard disk 1</label><summary>16 GB</summary></deviceInfo>'
         '<backing xsi:type="VirtualDiskFlatVer2BackingInfo"><fileName>[gd-ds01] vm01/vm01.vmdk</fileName>'
         '<datastore type="Datastore">datastore-11</datastore><diskMode>persistent</diskMode></backing>'
         '<controllerKey>1000</controllerKey><unitNumber>0</unitNumber><capacityInKB>16777216</capacityInKB>'
         '<storageIOAllocation><limit>-1</limit><shares><shares>1000</shares><level>normal</level></shares>'
         '<reservation>0</reservation></storageIOAllocation></VirtualDevice>'
         '<VirtualDevice xsi:type="VirtualDisk"><key>2001</key><deviceInfo><label>Hard disk 2</label><summary>4 GB</summary></deviceInfo>'
         '<backing xsi:type="VirtualDiskFlatVer2BackingInfo"><fileName>[gd-ds01] vm01/vm01_1.vmdk</fileName>'
         '<datastore type="Datastore">datastore-11</datastore><diskMode>persistent</diskMode></backing>'
         '<controllerKey>1000</controllerKey><unitNumber>1</unitNumber><capacityInKB>4194304</capacityInKB>'
         '<storageIOAllocation><shares><shares>1000</shares><level>normal</level></shares>'
         '<reservation>0</reservation></storageIOAllocation></VirtualDevice>')
SNAPS = ('<currentSnapshot type="VirtualMachineSnapshot">snapshot-902</currentSnapshot>'
         '<rootSnapshotList><snapshot type="VirtualMachineSnapshot">snapshot-901</snapshot><vm type="VirtualMachine">vm-101</vm>'
         '<name>base</name><id>1</id><state>poweredOn</state><quiesced>false</quiesced>'
         '<childSnapshotList><snapshot type="VirtualMachineSnapshot">snapshot-902</snapshot><vm type="VirtualMachine">vm-101</vm>'
         '<name>gd-before-patch</name><id>2</id></childSnapshotList></rootSnapshotList>')


def prop(name, val, xtype="xsd:string"):
    return '<propSet><name>%s</name><val xsi:type="%s">%s</val></propSet>' % (name, xtype, val)


class FakeSoap:
    def __init__(self):
        self.ops = []
        self.task_polls = 0

    def request(self, method, path, headers, body):
        assert method == "POST" and path == "/sdk", (method, path)
        root = ET.fromstring(body)
        op_el = next(e for e in root.iter() if e.tag.endswith("Body"))[0]
        op = op_el.tag.split("}")[-1]
        self.ops.append((op, body))
        return 200, {}, (ENV % self.answer(op, body)).encode()

    def answer(self, op, body):
        r = lambda inner: '<%sResponse xmlns="urn:vim25">%s</%sResponse>' % (op, inner, op)  # noqa: E731
        if op == "RetrieveServiceContent":
            return r('<returnval><rootFolder type="Folder">group-d1</rootFolder>'
                     '<propertyCollector type="PropertyCollector">propertyCollector</propertyCollector>'
                     '<viewManager type="ViewManager">ViewManager</viewManager>'
                     '<about><name>VMware vCenter Server</name><instanceUuid>uuid-1</instanceUuid></about>'
                     '<sessionManager type="SessionManager">SessionManager</sessionManager>'
                     '<searchIndex type="SearchIndex">SearchIndex</searchIndex></returnval>')
        if op in ("Login", "Logout", "DestroyView"):
            return r("")
        if op == "CreateContainerView":
            return r('<returnval type="ContainerView">session[52]view-1</returnval>')
        if op == "RetrievePropertiesEx" and "<type>VirtualMachine</type><pathSet>name</pathSet></propSet>" in body:
            objs = "".join('<objects><obj type="VirtualMachine">%s</obj>%s</objects>' % (mo, prop("name", n))
                           for mo, n in (("vm-101", "gd-lab-vm01"), ("vm-102", "other-vm")))
            return r('<returnval>%s<token>t1</token></returnval>' % objs)
        if op == "ContinueRetrievePropertiesEx":
            return r('<returnval><objects><obj type="VirtualMachine">vm-150</obj>%s</objects></returnval>'
                     % prop("name", "gd-lab-vm01"))
        if op == "RetrievePropertiesEx" and "<type>VirtualMachine</type>" in body:
            ps = (prop("name", "gd-lab-vm01") + prop("config.template", "false", "xsd:boolean")
                  + prop("runtime.powerState", "poweredOn", "VirtualMachinePowerState")
                  + prop("runtime.consolidationNeeded", "false", "xsd:boolean")
                  + prop("config.hardware.device", DISKS, "ArrayOfVirtualDevice")
                  + prop("snapshot", SNAPS, "VirtualMachineSnapshotInfo")
                  + prop("datastore", '<ManagedObjectReference type="Datastore" xsi:type="ManagedObjectReference">'
                         'datastore-11</ManagedObjectReference>', "ArrayOfManagedObjectReference"))
            return r('<returnval><objects><obj type="VirtualMachine">vm-101</obj>%s</objects></returnval>' % ps)
        if op == "RetrievePropertiesEx" and "<type>Datastore</type>" in body:
            ps = prop("name", "gd-ds01") + prop("summary.capacity", "1000", "xsd:long") + prop("summary.freeSpace", "400", "xsd:long")
            return r('<returnval><objects><obj type="Datastore">datastore-11</obj>%s</objects></returnval>' % ps)
        if op in ("ReconfigVM_Task", "CreateSnapshot_Task", "RemoveSnapshot_Task"):
            return r('<returnval type="Task">task-%d</returnval>' % len(self.ops))
        if op == "RetrievePropertiesEx" and "<type>Task</type>" in body:
            self.task_polls += 1
            if self.task_polls % 2:
                ps = prop("info.state", "running", "TaskInfoState")
            else:
                ps = prop("info.state", "success", "TaskInfoState") + (
                    '<propSet><name>info.result</name><val type="VirtualMachineSnapshot" xsi:type="ManagedObjectReference">'
                    'snapshot-903</val></propSet>')
            return r('<returnval><objects><obj type="Task">task-x</obj>%s</objects></returnval>' % ps)
        raise AssertionError("unexpected op " + op)


class VCenterDriverTest(unittest.TestCase):
    def setUp(self):
        self.t = FakeSoap()
        self.vc = drivers.VCenter(self.t, {"username": "gd-runner", "password": "p<&>"}, {})
        self.vc.sleep = lambda s: None

    def test_login_escapes_the_password(self):
        login = next(b for op, b in self.t.ops if op == "Login")
        self.assertIn("<password>p&lt;&amp;&gt;</password>", login)
        self.assertEqual(self.vc.identity(), "uuid-1")

    def test_find_vms_pages_and_destroys_the_view(self):
        self.assertEqual(self.vc.find_vms("gd-lab-vm01"), [{"mo": "vm-101"}, {"mo": "vm-150"}])
        ops = [op for op, _ in self.t.ops]
        self.assertIn("ContinueRetrievePropertiesEx", ops)
        self.assertEqual(ops[-1], "DestroyView")

    def test_vm_reads_disks_snapshots_and_datastores(self):
        vm = self.vc.vm("vm-101")
        self.assertEqual((vm["power"], vm["template"], vm["consolidation"]), ("poweredOn", False, False))
        self.assertEqual([(d["key"], d["label"], d["limit"]) for d in vm["disks"]],
                         [(2000, "Hard disk 1", -1), (2001, "Hard disk 2", None)])
        self.assertEqual(vm["disks"][0]["backing"], "VirtualDiskFlatVer2BackingInfo")
        self.assertEqual(vm["snapshots"], [{"mo": "snapshot-901", "name": "base", "parent": ""},
                                           {"mo": "snapshot-902", "name": "gd-before-patch", "parent": "snapshot-901"}])
        self.assertEqual(vm["datastores"], [{"mo": "datastore-11", "name": "gd-ds01", "capacity": 1000, "free": 400}])

    def test_set_disk_limit_sends_the_whole_device_with_the_new_limit(self):
        self.vc.vm("vm-101")
        self.vc.set_disk_limit("vm-101", 2001, 50)
        body = next(b for op, b in self.t.ops if op == "ReconfigVM_Task")
        ET.fromstring(body)  # well formed
        dev = re.search(r"<device xsi:type=\"VirtualDisk\">(.*)</device>", body).group(1)
        self.assertIn("<key>2001</key>", dev)
        self.assertIn('<backing xsi:type="VirtualDiskFlatVer2BackingInfo"><fileName>[gd-ds01] vm01/vm01_1.vmdk</fileName>', dev)
        self.assertIn('<datastore type="Datastore">datastore-11</datastore>', dev)
        self.assertIn("<storageIOAllocation><limit>50</limit><shares>", dev, "limit is inserted as the first field")
        self.assertNotIn("ns0:", body)
        self.assertIn("<operation>edit</operation>", body)
        self.assertGreaterEqual(self.t.task_polls, 2, "waits for the task")

    def test_snapshots(self):
        self.assertEqual(self.vc.create_snapshot("vm-101", "gd-x", "GameDay"), "snapshot-903")
        body = next(b for op, b in self.t.ops if op == "CreateSnapshot_Task")
        self.assertIn("<memory>false</memory><quiesce>false</quiesce>", body)
        self.vc.remove_snapshot("snapshot-903")
        body = next(b for op, b in self.t.ops if op == "RemoveSnapshot_Task")
        self.assertIn('<_this type="VirtualMachineSnapshot">snapshot-903</_this><removeChildren>false</removeChildren>', body)

    def test_task_error_is_reported(self):
        def err(op, body, orig=self.t.answer):
            if op == "RetrievePropertiesEx" and "<type>Task</type>" in body:
                return ('<RetrievePropertiesExResponse xmlns="urn:vim25"><returnval><objects><obj type="Task">t</obj>'
                        + prop("info.state", "error", "TaskInfoState")
                        + '<propSet><name>info.error</name><val xsi:type="LocalizedMethodFault"><fault xsi:type="FileLocked"/>'
                        '<localizedMessage>Unable to access file</localizedMessage></val></propSet>'
                        '</objects></returnval></RetrievePropertiesExResponse>')
            return orig(op, body)
        self.t.answer = err
        with self.assertRaises(LabError) as e:
            self.vc.create_snapshot("vm-101", "gd-x", "d")
        self.assertIn("Unable to access file", str(e.exception))

    def test_soap_fault(self):
        def fault(op, body, orig=self.t.answer):
            if op == "RemoveSnapshot_Task":
                return ('<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>The object has already been deleted'
                        '</faultstring></soapenv:Fault>')
            return orig(op, body)
        self.t.answer = fault
        with self.assertRaises(LabError) as e:
            self.vc.remove_snapshot("snapshot-1")
        self.assertIn("already been deleted", str(e.exception))


class FakeKube:
    def __init__(self):
        self.calls = []

    def request(self, method, path, headers, body):
        self.calls.append((method, path, headers, body))
        if path.startswith("/api/v1/namespaces/gd-lab/persistentvolumeclaims") and method == "GET":
            return 200, {}, json.dumps({"items": [{"metadata": {"name": "gd-app-data"}}]}).encode()
        if path == "/apis/storage.k8s.io/v1/storageclasses":
            return 200, {}, json.dumps({"items": [{"metadata": {"name": "thin"}}]}).encode()
        if method == "DELETE" and path.endswith("/missing"):
            return 404, {}, json.dumps({"message": "persistentvolumeclaims \"missing\" not found"}).encode()
        return 200, {}, json.dumps({"metadata": {"name": "x"}}).encode()


class OpenShiftDriverTest(unittest.TestCase):
    def test_requests(self):
        t = FakeKube()
        o = drivers.OpenShift(t, {"token": "sa-token"}, {})
        self.assertEqual(o.pvcs("gd-lab", "gameday=true,gameday-scenario=07-ocp-pvc-wrong-sc"), [{"metadata": {"name": "gd-app-data"}}])
        self.assertEqual(t.calls[-1][1], "/api/v1/namespaces/gd-lab/persistentvolumeclaims"
                         "?labelSelector=gameday%3Dtrue%2Cgameday-scenario%3D07-ocp-pvc-wrong-sc")
        self.assertEqual(t.calls[-1][2]["Authorization"], "Bearer sa-token")
        self.assertEqual(o.storageclasses(), [{"metadata": {"name": "thin"}}])
        o.create_pvc("gd-lab", {"metadata": {"name": "gd-a"}})
        self.assertEqual(t.calls[-1][:2], ("POST", "/api/v1/namespaces/gd-lab/persistentvolumeclaims"))
        self.assertEqual(json.loads(t.calls[-1][3]), {"metadata": {"name": "gd-a"}})
        o.delete_pvc("gd-lab", "gd-a")
        self.assertEqual(t.calls[-1][:2], ("DELETE", "/api/v1/namespaces/gd-lab/persistentvolumeclaims/gd-a"))
        o.namespace("gd-lab")
        self.assertEqual(t.calls[-1][1], "/api/v1/namespaces/gd-lab")
        with self.assertRaises(LabError):
            o.delete_pvc("gd-lab", "missing")


if __name__ == "__main__":
    unittest.main()
