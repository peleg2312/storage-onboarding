"""Game day against an in-memory fake lab: every scenario, every guard, drills, audit."""
import contextlib
import io
import json
import os
import threading
import time
import unittest

import helpers

DATA = helpers.fresh_data_dir()

import fakelab  # noqa: E402
from onboarding import db  # noqa: E402
from onboarding.gameday import runner, scenarios  # noqa: E402

S = None

TARGETS = {
    "lab-mds-a": ("mds", "lab-mds-a", {}, ["vsan=20", "zone=z_esx0*", "member=esx01_*", "member=pmax_*", "member=lab_*",
                                            "member=21:00:00:24:ff:4c:aa:0?", "interface=fc1/5", "interface=fc1/1",
                                            "interface=fc1/9"]),
    "lab-vc": ("vcenter", "5a7e1f1e-0b1c-4f3e-9d7a-1c2b3d4e5f60", {}, ["vm=gd-lab-vm*", "disk=Hard disk *",
                                                                       "snapshot=gd-*"]),
    "lab-ontap": ("ontap", "lab-cluster1", {}, ["vserver=lab_svm1", "lif=lab_fc_lif1", "volume=lab_vol*", "volume=vol0",
                                                "subsystem=lab_sub1", "host_nqn=nqn.2014-08.org.nvmexpress:uuid:*"]),
    "lab-pflex": ("pflex", "4a54d0d4c1f2a10f", {"auth": "pfmp"}, ["volume=lab_vol1", "sdc_ip=10.0.0.41"]),
    "lab-ocp": ("ocp", "0b9d1c8e-4f7a-4e1b-9a3c-2d5e6f708192", {}, ["namespace=gd-*", "namespace=apps-prod", "pvc=gd-*"]),
    "lab-mds-b": ("mds", "lab-mds-b", {}, ["interface=fc1/5"]),
    "lab-pmax": ("pmax", "000197900123", {"sid": "000197900123"}, ["storage_group=gd_lab_*"]),
}
NQN = "nqn.2014-08.org.nvmexpress:uuid:4c4c4544-0031-3910-8031-b4c04f4a3333"


def _mds(lab):
    return lab.systems["lab-mds-a"]


def _gd_pvcs(lab, key):
    return [k for k, b in lab.systems["lab-ocp"].claims.items() if b["metadata"].get("labels", {}).get("gameday-scenario") == key]


def _trainee_pvc(lab, name, sc, mode):
    """The trainee deletes the broken PVC and creates a good one from their own YAML (no game day labels)."""
    ocp = lab.systems["lab-ocp"]
    ocp.claims[("gd-lab", name)] = {"metadata": {"name": name, "namespace": "gd-lab"},
                                    "spec": {"storageClassName": sc, "accessModes": [mode]}}


# key -> target, break params, confirm, broken(lab), restored(lab), trainee_fix(lab)
CASES = {
    "01-mds-zone-member": dict(
        target="lab-mds-a", confirm="esx01_hba1",
        params={"vsan": "20", "zone": "z_esx01_pmax", "member_type": "device-alias", "member": "esx01_hba1"},
        broken=lambda L: not _mds(L).has_member("20", "z_esx01_pmax", "device-alias", "esx01_hba1")
        and not _mds(L).has_member("20", "z_esx01_pmax", "device-alias", "esx01_hba1", active=True)
        and any(c[0] == "commit" for c in _mds(L).changes),
        restored=lambda L: _mds(L).has_member("20", "z_esx01_pmax", "device-alias", "esx01_hba1")
        and _mds(L).has_member("20", "z_esx01_pmax", "device-alias", "esx01_hba1", active=True),
        fix=lambda L: (_mds(L).zones[("20", "z_esx01_pmax")].append(("device-alias", "esx01_hba1")), _mds(L)._activate("20"))),
    "02-mds-port-shut": dict(
        target="lab-mds-a", confirm="fc1/5", params={"interface": "fc1/5"},
        broken=lambda L: _mds(L).interfaces["fc1/5"]["admin_down"] is True,
        restored=lambda L: _mds(L).interfaces["fc1/5"]["admin_down"] is False,
        fix=lambda L: _mds(L).interfaces["fc1/5"].update(admin_down=False)),
    "03-ontap-fc-lif-down": dict(
        target="lab-ontap", confirm="lab_fc_lif1", params={"vserver": "lab_svm1", "lif": "lab_fc_lif1"},
        broken=lambda L: L.systems["lab-ontap"].lif()["enabled"] is False,
        restored=lambda L: L.systems["lab-ontap"].lif()["enabled"] is True,
        fix=lambda L: L.systems["lab-ontap"].lif().update(enabled=True)),
    "04-ontap-qos-throttle": dict(
        target="lab-ontap", confirm="lab_vol1", params={"vserver": "lab_svm1", "volume": "lab_vol1", "iops": "100"},
        broken=lambda L: L.systems["lab-ontap"].vol()["qos"] == "gd_throttle"
        and [p["iops"] for p in L.systems["lab-ontap"].policies] == [100],
        restored=lambda L: L.systems["lab-ontap"].vol()["qos"] is None and L.systems["lab-ontap"].policies == [],
        fix=lambda L: (L.systems["lab-ontap"].vol().update(qos=None), L.systems["lab-ontap"].policies.clear())),
    "05-ontap-nvme-hostnqn": dict(
        target="lab-ontap", confirm="lab_sub1", params={"vserver": "lab_svm1", "subsystem": "lab_sub1", "host_nqn": NQN},
        broken=lambda L: NQN not in L.systems["lab-ontap"].hosts() and scenarios.wrong_nqn(NQN) in L.systems["lab-ontap"].hosts(),
        restored=lambda L: NQN in L.systems["lab-ontap"].hosts() and scenarios.wrong_nqn(NQN) not in L.systems["lab-ontap"].hosts(),
        fix=lambda L: L.systems["lab-ontap"].subsystems[0].update(
            hosts=[h for h in L.systems["lab-ontap"].hosts() if h != scenarios.wrong_nqn(NQN)] + [NQN])),
    "06-pflex-sdc-iops-limit": dict(
        target="lab-pflex", confirm="lab_vol1", params={"volume": "lab_vol1", "sdc_ip": "10.0.0.41", "iops": "50"},
        broken=lambda L: L.systems["lab-pflex"].limit() == 50 and L.systems["lab-pflex"].limit("10.0.0.42") == 0,
        restored=lambda L: L.systems["lab-pflex"].limit() == 0,
        fix=lambda L: L.systems["lab-pflex"].vols["lab_vol1"]["mapped"][0].update(limitIops=0)),
    "07-ocp-pvc-wrong-sc": dict(
        target="lab-ocp", confirm="gd-app-data",
        params={"namespace": "gd-lab", "storageclass": "gd-powerflex-immediate", "pvc": "gd-app-data"},
        broken=lambda L: (L.systems["lab-ocp"].pvc("gd-app-data") or {}).get("spec", {}).get("storageClassName")
        == scenarios.misspell("gd-powerflex-immediate"),
        restored=lambda L: not _gd_pvcs(L, "07-ocp-pvc-wrong-sc"),
        fix=lambda L: _trainee_pvc(L, "gd-app-data", "gd-powerflex-immediate", "ReadWriteOnce")),
    "08-ocp-pvc-access-mode": dict(
        target="lab-ocp", confirm="gd-shared-data",
        params={"namespace": "gd-lab", "storageclass": "gd-powerflex-immediate", "pvc": "gd-shared-data",
                "access_mode": "ReadWriteMany"},
        broken=lambda L: (L.systems["lab-ocp"].pvc("gd-shared-data") or {}).get("spec", {}).get("accessModes")
        == ["ReadWriteMany"],
        restored=lambda L: not _gd_pvcs(L, "08-ocp-pvc-access-mode"),
        fix=lambda L: _trainee_pvc(L, "gd-shared-data", "gd-powerflex-immediate", "ReadWriteOnce")),
    "09-vc-vm-disk-iops-limit": dict(
        target="lab-vc", confirm="gd-lab-vm01", params={"vm": "gd-lab-vm01", "disk": "Hard disk 2", "iops": "50"},
        broken=lambda L: L.systems["lab-vc"].disk()["limit"] == 50 and L.systems["lab-vc"].disk("Hard disk 1")["limit"] == -1,
        restored=lambda L: L.systems["lab-vc"].disk()["limit"] == -1,
        fix=lambda L: L.systems["lab-vc"].disk().update(limit=-1)),
    "10-vc-vm-leftover-snapshot": dict(
        target="lab-vc", confirm="gd-lab-vm01", params={"vm": "gd-lab-vm01", "snapshot": "gd-before-patch"},
        broken=lambda L: [x["name"] for x in L.systems["lab-vc"].vms["vm-101"]["snapshots"]] == ["gd-before-patch"],
        restored=lambda L: L.systems["lab-vc"].vms["vm-101"]["snapshots"] == [],
        fix=lambda L: L.systems["lab-vc"].vms["vm-101"]["snapshots"].clear()),
    "11-pmax-sg-host-io-limit": dict(
        target="lab-pmax", confirm="gd_lab_sg1", params={"storage_group": "gd_lab_sg1", "iops": "300"},
        broken=lambda L: L.systems["lab-pmax"].limit() == ("300", "NOLIMIT") and L.systems["lab-pmax"].limit("gd_lab_sg2")
        == ("5000", "NOLIMIT"),
        restored=lambda L: L.systems["lab-pmax"].limit() is None,
        fix=lambda L: L.systems["lab-pmax"].sgs["gd_lab_sg1"].pop("hostIOLimit", None)),
}


def setUpModule():
    global S
    S = helpers.Server(DATA)


def tearDownModule():
    runner.driver_factory = runner.make_driver
    os.environ.pop("GAMEDAY_APPLY_ENABLED", None)
    S.stop()


class GameDayBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.admin = helpers.admin_client(S.base)
        cls.tid = {}
        st, items = cls.admin.get("/api/admin/targets")
        have = {t["name"]: t["id"] for t in items["items"]}
        for name, (kind, ident, opts, allowed) in TARGETS.items():
            if name in have:
                cls.tid[name] = have[name]
                continue
            st, b = cls.admin.post("/api/admin/targets", {
                "name": name, "kind": kind, "base_url": "https://%s.lab.local" % name, "identity": ident,
                "secret_ref": "gd-" + name, "options": opts, "allowed_objects": "\n".join(allowed)})
            assert st == 200, (st, b)
            cls.tid[name] = b["id"]
        cls.m1 = cls.admin  # the manager, the one חופף
        cls.m2 = cls.second_manager()

    @classmethod
    def second_manager(cls):
        """A second admin account, as a database from an older version may hold (the app no longer makes one).
        The runner's guards are per person, so they still have to hold between two such accounts."""
        name = "gd.admin2"
        if not db.q1("SELECT 1 FROM users WHERE username=?", (name,)):
            from onboarding import security
            with db.tx() as c:
                c.execute("""INSERT INTO users(username,display_name,role,pw_hash,must_change,created_at)
                             VALUES(?,?,'admin',?,0,?)""", (name, "Admin2", security.hash_password(helpers.NEW_PW % name), time.time()))
        return helpers.login(S.base, name, helpers.NEW_PW % name)

    @classmethod
    def user(cls, name, role="trainee", **kw):
        assert role == "trainee"
        st, u = cls.admin.get("/api/users")
        if any(x["username"] == name for x in u["items"]):
            return helpers.login(S.base, name, helpers.NEW_PW % name)
        uid, pw = helpers.create_user(cls.admin, name, **kw)
        c = helpers.activate(S.base, name, pw)
        c.uid = uid
        return c

    def setUp(self):
        self.lab = fakelab.Lab()
        for name, (kind, ident, opts, allowed) in TARGETS.items():
            self.lab.add(name, fakelab.FAKES[kind](ident))
        runner.driver_factory = self.lab.factory
        os.environ["GAMEDAY_APPLY_ENABLED"] = "true"
        os.environ.pop("GAMEDAY_DENY", None)
        self._ttl = runner.DRY_RUN_TTL

    def tearDown(self):
        runner.DRY_RUN_TTL = self._ttl
        os.environ.pop("GAMEDAY_DENY", None)
        # never leave a fault behind for the next test (a failing test may stop half way)
        with db.tx() as c:
            c.execute("DELETE FROM faults")
            db.set_setting(c, "deny_list", [])

    # -- helpers
    def plan(self, key, action, target, params=None, who=None, drill=None):
        b = {"scenario": key, "action": action, "target_id": self.tid[target], "params": params or {}}
        if drill is not None:
            b["drill_id"] = drill
        return (who or self.m1).post("/api/gameday/plan", b)

    def apply(self, run_id, confirm, who=None):
        return (who or self.m1).post("/api/gameday/apply", {"dry_run_id": run_id, "confirm": confirm})

    def go(self, key, action, target, params, confirm, who=None, drill=None, expect="ok"):
        st, dr = self.plan(key, action, target, params, who, drill)
        self.assertEqual(st, 200, dr)
        self.assertEqual(dr["status"], "ok", dr["output"])
        self.assertEqual(dr["mode"], "dry_run")
        self.assertEqual(dr["confirm_value"], confirm)
        st, ap = self.apply(dr["id"], confirm, who)
        self.assertEqual(st, 200, ap)
        self.assertIn(ap["status"], ("running", expect))  # the fake may finish before the response is built
        self.assertEqual(ap["mode"], "apply")
        self.assertEqual(ap["dry_run_id"], dr["id"])
        res = helpers.wait_run(who or self.m1, ap["id"])
        self.assertEqual(res["status"], expect, json.dumps(res["output"], ensure_ascii=False, indent=1))
        return res

    def faults(self):
        st, g = self.m1.get("/api/gameday")
        self.assertEqual(st, 200)
        return {(f["scenario"], f["target"]): f for f in g["faults"]}

    @staticmethod
    def kinds(run):
        return [x["k"] for x in run["output"]]


class ScenarioTest(GameDayBase):
    """For each scenario: break -> fault -> restore -> state back, and restore after the trainee fixed it."""

    def check_round_trip(self, key):
        case = CASES[key]
        lab, tname = self.lab, case["target"]
        fake = lab.systems[tname]
        self.assertTrue(case["restored"](lab), "fake starts healthy")
        self.assertEqual(self.faults(), {})
        brk = self.go(key, "break", tname, case["params"], case["confirm"])
        self.assertIn("change", self.kinds(brk))
        self.assertEqual(brk["output"][1]["t"], "זהות המערכת")
        self.assertTrue(case["broken"](lab), "fake state after break")
        f = self.faults()
        self.assertIn((key, tname), f)
        self.assertEqual(f[(key, tname)]["id"], brk["id"])
        self.assertEqual(f[(key, tname)]["object_key"], scenarios.BY_KEY[key].object_key(brk["params"]))
        n_changes = len(fake.changes)
        # restore takes its values from the fault, not from the form
        st, dr = self.plan(key, "restore", tname, {"anything": "ignored"})
        self.assertEqual(dr["status"], "ok", dr["output"])
        self.assertEqual(dr["params"], brk["params"])
        self.assertEqual(len(fake.changes), n_changes, "a dry run changes nothing")
        st, ap = self.apply(dr["id"], case["confirm"])
        self.assertEqual(st, 200, ap)
        res = helpers.wait_run(self.m1, ap["id"])
        self.assertEqual(res["status"], "ok", json.dumps(res["output"], ensure_ascii=False, indent=1))
        self.assertIn("change", self.kinds(res))
        self.assertTrue(case["restored"](lab), "fake state after restore")
        self.assertEqual(self.faults(), {})
        st, saved = self.m1.get("/api/gameday/runs/%d" % brk["id"])
        self.assertEqual(saved["status"], "ok")

        # round 2: the trainee fixes it by hand, restore notices and changes nothing
        self.go(key, "break", tname, case["params"], case["confirm"])
        self.assertTrue(case["broken"](lab))
        case["fix"](lab)
        self.assertTrue(case["restored"](lab))
        n_changes = len(fake.changes)
        res = self.go(key, "restore", tname, None, case["confirm"])
        self.assertNotIn("change", self.kinds(res), json.dumps(res["output"], ensure_ascii=False, indent=1))
        self.assertEqual(len(fake.changes), n_changes, fake.changes[n_changes:])
        self.assertTrue(case["restored"](lab))
        self.assertEqual(self.faults(), {})
        return fake


def _make(key):
    def t(self):
        fake = self.check_round_trip(key)
        if key.startswith(("09", "10")):
            self.assertGreaterEqual(fake.logouts, 4, "vCenter session is closed after every run")
        if key.startswith("08"):
            st, runs = self.m1.get("/api/gameday/runs")
            brk = next(r for r in runs["items"] if r["scenario"] == key and r["action"] == "break" and r["mode"] == "apply")
            st, full = self.m1.get("/api/gameday/runs/%d" % brk["id"])
            self.assertIn("warn", self.kinds(full), "the CSI driver's access modes cannot be read: warn")
    t.__name__ = "test_%s" % key.replace("-", "_")
    return t


for _k in CASES:
    setattr(ScenarioTest, "test_%s" % _k.replace("-", "_"), _make(_k))


class ScenarioGuardsTest(GameDayBase):
    """The scenarios' own guards, checked against the fake before any change."""

    def refused_apply(self, key, target, params, confirm):
        fake = self.lab.systems[target]
        res = self.go(key, "break", target, params, confirm, expect="refused")
        self.assertEqual(fake.changes, [])
        self.assertEqual(self.faults(), {}, "a refused break releases the fault")
        return res

    def test_mds_port_not_f_or_in_port_channel(self):
        self.refused_apply("02-mds-port-shut", "lab-mds-a", {"interface": "fc1/1"}, "fc1/1")
        self.refused_apply("02-mds-port-shut", "lab-mds-a", {"interface": "fc1/9"}, "fc1/9")

    def test_mds_open_zoning_session(self):
        self.lab.systems["lab-mds-a"].session["20"] = "cli [admin]"
        self.refused_apply("01-mds-zone-member", "lab-mds-a", CASES["01-mds-zone-member"]["params"], "esx01_hba1")

    def test_mds_member_absent(self):
        self.refused_apply("01-mds-zone-member", "lab-mds-a",
                           {"vsan": "20", "zone": "z_esx01_pmax", "member_type": "device-alias", "member": "esx01_hba9"},
                           "esx01_hba9")

    def test_mds_pwwn_member_basic_mode(self):
        mds = self.lab.systems["lab-mds-a"]
        mds.mode["20"] = "basic"
        p = {"vsan": "20", "zone": "z_esx02_pmax", "member_type": "pwwn", "member": "21:00:00:24:FF:4C:AA:02"}
        res = self.go("01-mds-zone-member", "break", "lab-mds-a", p, "21:00:00:24:ff:4c:aa:02")
        self.assertFalse(mds.has_member("20", "z_esx02_pmax", "pwwn", "21:00:00:24:ff:4c:aa:02"))
        self.assertFalse(any(c[0] == "commit" for c in mds.changes), "no commit in basic mode")
        self.go("01-mds-zone-member", "restore", "lab-mds-a", None, "21:00:00:24:ff:4c:aa:02")
        self.assertTrue(mds.has_member("20", "z_esx02_pmax", "pwwn", "21:00:00:24:ff:4c:aa:02", active=True))

    def _fcalias_round(self, member, role, other):
        """Smart zoning (the team's way): zone z_esx03_pmax holds two fcaliases, one init and one target."""
        mds = self.lab.systems["lab-mds-a"]
        p = {"vsan": "20", "zone": "z_esx03_pmax", "member_type": "fcalias", "member": member}
        # dry run: the plan names the fcalias and changes nothing
        n = len(mds.changes)
        st, dr = self.plan("01-mds-zone-member", "break", "lab-mds-a", p)
        self.assertEqual((st, dr["status"]), (200, "ok"), dr)
        text = "\n".join(x["t"] for x in dr["output"])
        self.assertIn("no member fcalias %s" % member, text)
        self.assertEqual(mds.changes[n:], [], "a dry run changes nothing")
        # break: removed by name, zoneset activated and committed
        n = len(mds.calls)
        res = self.go("01-mds-zone-member", "break", "lab-mds-a", p, member)
        conf = [c for c in mds.calls[n:] if c[0] == "conf"]
        self.assertEqual(conf, [("conf", ["zone name z_esx03_pmax vsan 20", "no member fcalias %s" % member, "exit",
                                          "zoneset activate name ZS_FAB_B vsan 20", "zone commit vsan 20"])])
        self.assertFalse(mds.has_member("20", "z_esx03_pmax", "fcalias", member))
        self.assertFalse(mds.has_member("20", "z_esx03_pmax", "fcalias", member, active=True))
        self.assertTrue(mds.has_member("20", "z_esx03_pmax", "fcalias", other, active=True), "the other member stays")
        self.assertIn(role, "\n".join(x["t"] for x in res["output"]))
        # restore: the dry run names the fcalias and changes nothing, then put back with the same role
        n = len(mds.changes)
        st, dr = self.plan("01-mds-zone-member", "restore", "lab-mds-a", None)
        self.assertEqual((st, dr["status"]), (200, "ok"), dr)
        self.assertIn("member fcalias %s" % member, "\n".join(x["t"] for x in dr["output"]))
        self.assertEqual(mds.changes[n:], [])
        n = len(mds.calls)
        self.go("01-mds-zone-member", "restore", "lab-mds-a", None, member)
        conf = [c for c in mds.calls[n:] if c[0] == "conf"]
        self.assertEqual(conf[0][1][:2], ["zone name z_esx03_pmax vsan 20", "member fcalias %s %s" % (member, role)])
        self.assertTrue(mds.has_member("20", "z_esx03_pmax", "fcalias", member, role=role))
        self.assertTrue(mds.has_member("20", "z_esx03_pmax", "fcalias", member, active=True, role=role))
        self.assertEqual(self.faults(), {})
        # the trainee fixed it (added with the role and activated): restore changes nothing
        self.go("01-mds-zone-member", "break", "lab-mds-a", p, member)
        mds.zones[("20", "z_esx03_pmax")].append(("fcalias", member, role))
        mds._activate("20")
        n = len(mds.changes)
        self.go("01-mds-zone-member", "restore", "lab-mds-a", None, member)
        self.assertEqual(mds.changes[n:], [])
        self.assertEqual(self.faults(), {})

    def test_mds_fcalias_init_member(self):
        self._fcalias_round("lab_esx03_hba1", "init", "lab_pmax_1d5")

    def test_mds_fcalias_target_member(self):
        self._fcalias_round("lab_pmax_1d5", "target", "lab_esx03_hba1")

    def test_mds_fcalias_without_role(self):
        # a zone without smart zoning roles: "fcalias name <a> vsan <n>"; restore adds it back with no role
        mds = self.lab.systems["lab-mds-a"]
        mds.zones[("20", "z_esx03_pmax")] = [("fcalias", "lab_esx03_hba1"), ("fcalias", "lab_pmax_1d5")]
        mds._activate("20")
        p = {"vsan": "20", "zone": "z_esx03_pmax", "member_type": "fcalias", "member": "lab_esx03_hba1"}
        self.go("01-mds-zone-member", "break", "lab-mds-a", p, "lab_esx03_hba1")
        self.assertFalse(mds.has_member("20", "z_esx03_pmax", "fcalias", "lab_esx03_hba1", active=True))
        n = len(mds.calls)
        self.go("01-mds-zone-member", "restore", "lab-mds-a", None, "lab_esx03_hba1")
        conf = [c for c in mds.calls[n:] if c[0] == "conf"]
        self.assertIn("member fcalias lab_esx03_hba1", conf[0][1])
        self.assertTrue(mds.has_member("20", "z_esx03_pmax", "fcalias", "lab_esx03_hba1", active=True, role=None))

    def test_mds_fcalias_restore_activates_when_trainee_did_not(self):
        mds = self.lab.systems["lab-mds-a"]
        p = {"vsan": "20", "zone": "z_esx03_pmax", "member_type": "fcalias", "member": "lab_esx03_hba1"}
        self.go("01-mds-zone-member", "break", "lab-mds-a", p, "lab_esx03_hba1")
        mds.zones[("20", "z_esx03_pmax")].append(("fcalias", "lab_esx03_hba1", "init"))
        n = len(mds.calls)
        self.go("01-mds-zone-member", "restore", "lab-mds-a", None, "lab_esx03_hba1")
        conf = [c for c in mds.calls[n:] if c[0] == "conf"]
        self.assertEqual(conf, [("conf", ["zoneset activate name ZS_FAB_B vsan 20", "zone commit vsan 20"])])
        self.assertTrue(mds.has_member("20", "z_esx03_pmax", "fcalias", "lab_esx03_hba1", active=True, role="init"))

    def test_mds_fcalias_absent(self):
        self.refused_apply("01-mds-zone-member", "lab-mds-a",
                           {"vsan": "20", "zone": "z_esx03_pmax", "member_type": "fcalias", "member": "lab_esx03_hba9"},
                           "lab_esx03_hba9")

    def test_mds_device_alias_member_in_basic_device_alias_mode(self):
        # the MDS default: the zone keeps the alias's pwwn and show prints "pwwn <wwn> [alias]"
        mds, case = self.lab.systems["lab-mds-a"], CASES["01-mds-zone-member"]
        mds.da_mode = "basic"
        mds.zones[("20", "z_esx01_pmax")] = [("pwwn", "21:00:00:24:ff:4c:aa:01"), ("pwwn", "50:00:09:73:00:12:34:05")]
        mds._activate("20")
        self.go("01-mds-zone-member", "break", "lab-mds-a", case["params"], case["confirm"])
        self.assertFalse(mds.has_member("20", "z_esx01_pmax", "pwwn", "21:00:00:24:ff:4c:aa:01", active=True))
        self.go("01-mds-zone-member", "restore", "lab-mds-a", None, case["confirm"])
        self.assertTrue(mds.has_member("20", "z_esx01_pmax", "pwwn", "21:00:00:24:ff:4c:aa:01", active=True))
        # restore after the trainee put it back and activated: nothing to change
        self.go("01-mds-zone-member", "break", "lab-mds-a", case["params"], case["confirm"])
        mds.zones[("20", "z_esx01_pmax")].append(("pwwn", "21:00:00:24:ff:4c:aa:01"))
        mds._activate("20")
        n = len(mds.changes)
        self.go("01-mds-zone-member", "restore", "lab-mds-a", None, case["confirm"])
        self.assertEqual(mds.changes[n:], [])

    def test_mds_device_alias_shown_on_a_pwwn_member_in_enhanced_device_alias_mode(self):
        # enhanced device-alias mode, but the host was zoned by pwwn: show prints "pwwn <wwn> [esx01_hba1]", and
        # "no member device-alias esx01_hba1" would fail on the switch. The scenario must act on the pwwn it saw.
        mds, case = self.lab.systems["lab-mds-a"], CASES["01-mds-zone-member"]
        mds.zones[("20", "z_esx01_pmax")] = [("pwwn", "21:00:00:24:ff:4c:aa:01"), ("device-alias", "pmax_1d4")]
        mds._activate("20")
        self.go("01-mds-zone-member", "break", "lab-mds-a", case["params"], case["confirm"])
        self.assertEqual(mds.zones[("20", "z_esx01_pmax")], [("device-alias", "pmax_1d4")])
        self.assertFalse(mds.has_member("20", "z_esx01_pmax", "pwwn", "21:00:00:24:ff:4c:aa:01", active=True))
        self.go("01-mds-zone-member", "restore", "lab-mds-a", None, case["confirm"])
        self.assertTrue(mds.has_member("20", "z_esx01_pmax", "pwwn", "21:00:00:24:ff:4c:aa:01", active=True))
        self.assertFalse(mds.has_member("20", "z_esx01_pmax", "device-alias", "esx01_hba1"), "put back as it was")
        self.assertEqual(self.faults(), {})

    def test_mds_restore_activates_when_trainee_did_not(self):
        # the trainee added the member back to the zone but never ran zoneset activate: the host still has no path
        mds, case = self.lab.systems["lab-mds-a"], CASES["01-mds-zone-member"]
        self.go("01-mds-zone-member", "break", "lab-mds-a", case["params"], case["confirm"])
        mds.zones[("20", "z_esx01_pmax")].append(("device-alias", "esx01_hba1"))
        n = len(mds.calls)
        self.go("01-mds-zone-member", "restore", "lab-mds-a", None, case["confirm"])
        self.assertTrue(case["restored"](self.lab), "the active zoneset has the member again")
        conf = [c for c in mds.calls[n:] if c[0] == "conf"]
        self.assertEqual(conf, [("conf", ["zoneset activate name ZS_FAB_B vsan 20", "zone commit vsan 20"])],
                         "only activates, the zone itself is left as the trainee fixed it")
        self.assertEqual(self.faults(), {})

    def test_mds_failed_enhanced_change_releases_the_zoning_lock(self):
        mds, case = self.lab.systems["lab-mds-a"], CASES["01-mds-zone-member"]
        mds.zoneset["20"] = ("ZS_GONE", ["z_esx01_pmax", "z_esx02_pmax"])  # activation will fail on the switch
        real_show = mds.show
        mds.show = lambda cmd: real_show(cmd).replace("ZS_GONE", "ZS_FAB_B")
        self.go("01-mds-zone-member", "break", "lab-mds-a", case["params"], case["confirm"], expect="failed")
        self.assertIn(("abort", "no zone commit vsan 20"), mds.changes)
        self.assertIn(("01-mds-zone-member", "lab-mds-a"), self.faults(), "a failed break keeps its fault for restore")

    def test_vcenter_vm_guards(self):
        vc, case = self.lab.systems["lab-vc"], CASES["09-vc-vm-disk-iops-limit"]
        vc.disk()["limit"] = 200  # a limit already set: restore could not put back "no limit"
        self.refused_apply("09-vc-vm-disk-iops-limit", "lab-vc", case["params"], "gd-lab-vm01")
        vc.disk()["limit"] = -1
        self.refused_apply("09-vc-vm-disk-iops-limit", "lab-vc", dict(case["params"], disk="Hard disk 3"), "gd-lab-vm01")  # RDM
        self.refused_apply("09-vc-vm-disk-iops-limit", "lab-vc", dict(case["params"], vm="gd-lab-vm02"), "gd-lab-vm02")  # off
        vc.vms["vm-103"] = dict(vc.vms["vm-101"])  # two VMs with the same name
        self.refused_apply("09-vc-vm-disk-iops-limit", "lab-vc", case["params"], "gd-lab-vm01")
        del vc.vms["vm-103"]
        snap = CASES["10-vc-vm-leftover-snapshot"]
        vc.vms["vm-101"]["snapshots"].append({"mo": "snapshot-1", "name": "base", "parent": ""})
        self.refused_apply("10-vc-vm-leftover-snapshot", "lab-vc", snap["params"], "gd-lab-vm01")
        vc.vms["vm-101"]["snapshots"].clear()
        vc.vms["vm-101"]["datastores"][0]["free"] = 100 * 2 ** 30  # 10% free
        self.refused_apply("10-vc-vm-leftover-snapshot", "lab-vc", snap["params"], "gd-lab-vm01")
        vc.vms["vm-101"]["datastores"][0]["free"] = 400 * 2 ** 30
        vc.vms["vm-101"]["consolidation"] = True
        self.refused_apply("10-vc-vm-leftover-snapshot", "lab-vc", snap["params"], "gd-lab-vm01")
        self.assertGreaterEqual(vc.logouts, 6, "the session is closed after a refused run too")

    def test_vcenter_restore_leaves_a_hand_set_limit(self):
        vc, case = self.lab.systems["lab-vc"], CASES["09-vc-vm-disk-iops-limit"]
        self.go("09-vc-vm-disk-iops-limit", "break", "lab-vc", case["params"], case["confirm"])
        vc.disk()["limit"] = 300  # someone set another value by hand
        n = len(vc.changes)
        self.go("09-vc-vm-disk-iops-limit", "restore", "lab-vc", None, case["confirm"], expect="refused")
        self.assertEqual(len(vc.changes), n)
        self.assertEqual(vc.disk()["limit"], 300)

    def test_vcenter_snapshot_restore_guards(self):
        vc, case = self.lab.systems["lab-vc"], CASES["10-vc-vm-leftover-snapshot"]
        self.go("10-vc-vm-leftover-snapshot", "break", "lab-vc", case["params"], case["confirm"])
        mine = vc.vms["vm-101"]["snapshots"][0]["mo"]
        vc.vms["vm-101"]["snapshots"].append({"mo": "snapshot-77", "name": "later", "parent": mine})
        n = len(vc.changes)
        self.go("10-vc-vm-leftover-snapshot", "restore", "lab-vc", None, case["confirm"], expect="refused")
        self.assertEqual(len(vc.changes), n, "a snapshot taken after ours: restore does not touch the tree")
        vc.vms["vm-101"]["snapshots"].pop()
        vc.vms["vm-101"]["snapshots"][0]["mo"] = "snapshot-other"  # same name, not the one the break made
        self.go("10-vc-vm-leftover-snapshot", "restore", "lab-vc", None, case["confirm"], expect="refused")
        self.assertEqual(len(vc.changes), n)
        vc.vms["vm-101"]["snapshots"][0]["mo"] = mine
        self.go("10-vc-vm-leftover-snapshot", "restore", "lab-vc", None, case["confirm"])
        self.assertTrue(case["restored"](self.lab))

    def test_ontap_guards(self):
        o = self.lab.systems["lab-ontap"]
        qos = CASES["04-ontap-qos-throttle"]
        o.volumes[0]["qos"] = "vol_policy"
        self.refused_apply("04-ontap-qos-throttle", "lab-ontap", qos["params"], "lab_vol1")
        o.volumes[0]["qos"] = None
        o.policies.append({"uuid": "qos-uuid-0", "name": "lun_policy", "svm": "lab_svm1", "iops": 1000})
        o.luns[0]["qos"] = "lun_policy"
        self.refused_apply("04-ontap-qos-throttle", "lab-ontap", qos["params"], "lab_vol1")
        o.luns[0]["qos"] = None
        o.policies.clear()
        o.policies.append({"uuid": "qos-uuid-9", "name": "gd_throttle", "svm": "lab_svm1", "iops": 100})
        self.refused_apply("04-ontap-qos-throttle", "lab-ontap", qos["params"], "lab_vol1")
        o.policies.clear()
        o.volumes.append({"uuid": "vol-uuid-0", "name": "vol0", "svm": "lab_svm1", "qos": None})
        self.refused_apply("04-ontap-qos-throttle", "lab-ontap", dict(qos["params"], volume="vol0"), "vol0")
        o.lif()["enabled"] = False
        self.refused_apply("03-ontap-fc-lif-down", "lab-ontap", CASES["03-ontap-fc-lif-down"]["params"], "lab_fc_lif1")
        o.subsystems[0]["hosts"].append(scenarios.wrong_nqn(NQN))
        self.refused_apply("05-ontap-nvme-hostnqn", "lab-ontap", CASES["05-ontap-nvme-hostnqn"]["params"], "lab_sub1")

    def test_pmax_guards(self):
        for sg, iops in (("gd_lab_sg2", "300"), ("gd_lab_parent", "300"), ("gd_lab_empty", "300"),
                         ("gd_lab_sg1", "350"), ("gd_lab_nosuch", "300")):
            self.refused_apply("11-pmax-sg-host-io-limit", "lab-pmax", {"storage_group": sg, "iops": iops}, sg)
        self.assertEqual(self.lab.systems["lab-pmax"].limit("gd_lab_sg2"), ("5000", "NOLIMIT"))

    def test_pmax_production_guard_masking_view(self):
        """The PowerMax is production: the GameDay SG (with its parent) must be in exactly one masking
        view, and the masking view and the parent SG must match the storage_group allow list."""
        for sg in ("gd_lab_two_mv", "gd_lab_prod_mv", "gd_lab_no_mv", "gd_lab_prod_child"):
            res = self.refused_apply("11-pmax-sg-host-io-limit", "lab-pmax", {"storage_group": sg, "iops": "300"}, sg)
            self.assertIn("masking view" if sg != "gd_lab_prod_child" else "parent SG",
                          json.dumps(res["output"], ensure_ascii=False))
        pm = self.lab.systems["lab-pmax"]
        self.assertIsNone(pm.limit("gd_lab_prod_mv"))
        # a child SG seen through its lab parent's one masking view is allowed; only the child changes
        self.go("11-pmax-sg-host-io-limit", "break", "lab-pmax", {"storage_group": "gd_lab_c1", "iops": "300"}, "gd_lab_c1")
        self.assertEqual(pm.limit("gd_lab_c1"), ("300", "NOLIMIT"))
        self.assertIsNone(pm.limit("gd_lab_parent"))
        self.go("11-pmax-sg-host-io-limit", "restore", "lab-pmax", None, "gd_lab_c1")
        self.assertIsNone(pm.limit("gd_lab_c1"))

    def test_pmax_guard_without_name_check_refuses(self):
        pm = self.lab.systems["lab-pmax"]
        log = runner.Log()
        with self.assertRaises(scenarios.Refused):
            scenarios.BY_KEY["11-pmax-sg-host-io-limit"].run_break(pm, {"storage_group": "gd_lab_sg1", "iops": "300"}, log)
        self.assertEqual(pm.changes, [])

    def test_pmax_restore_leaves_a_hand_set_limit(self):
        pm, case = self.lab.systems["lab-pmax"], CASES["11-pmax-sg-host-io-limit"]
        self.go("11-pmax-sg-host-io-limit", "break", "lab-pmax", case["params"], case["confirm"])
        pm.sgs["gd_lab_sg1"]["hostIOLimit"]["host_io_limit_io_sec"] = "800"  # someone set another value by hand
        n = len(pm.changes)
        self.go("11-pmax-sg-host-io-limit", "restore", "lab-pmax", None, case["confirm"], expect="refused")
        self.assertEqual(len(pm.changes), n)
        self.assertEqual(pm.limit(), ("800", "NOLIMIT"))

    def test_ocp_guards(self):
        ocp, case = self.lab.systems["lab-ocp"], CASES["07-ocp-pvc-wrong-sc"]
        for ns in ("gd-nolabel", "apps-prod"):
            self.refused_apply("07-ocp-pvc-wrong-sc", "lab-ocp", dict(case["params"], namespace=ns), "gd-app-data")
        self.refused_apply("07-ocp-pvc-wrong-sc", "lab-ocp", dict(case["params"], storageclass="gd-missing-class"), "gd-app-data")
        ocp.scs[scenarios.misspell("gd-powerflex-immediate")] = {"provisioner": "x", "volumeBindingMode": "Immediate"}
        self.refused_apply("07-ocp-pvc-wrong-sc", "lab-ocp", case["params"], "gd-app-data")  # the typo is a real class
        del ocp.scs[scenarios.misspell("gd-powerflex-immediate")]
        ocp.claims[("gd-lab", "gd-app-data")] = {"metadata": {"name": "gd-app-data"}, "spec": {}}
        self.refused_apply("07-ocp-pvc-wrong-sc", "lab-ocp", case["params"], "gd-app-data")  # name taken
        ocp.claims.clear()
        am = CASES["08-ocp-pvc-access-mode"]
        self.refused_apply("08-ocp-pvc-access-mode", "lab-ocp", dict(am["params"], storageclass="ontap-san"), "gd-shared-data")

    def test_ocp_restore_deletes_only_labeled_pvcs(self):
        ocp, case = self.lab.systems["lab-ocp"], CASES["07-ocp-pvc-wrong-sc"]
        ocp.claims[("gd-lab", "gd-other")] = {"metadata": {"name": "gd-other", "labels": {"app": "x"}}, "spec": {}}
        self.go("07-ocp-pvc-wrong-sc", "break", "lab-ocp", case["params"], case["confirm"])
        res = self.go("07-ocp-pvc-wrong-sc", "restore", "lab-ocp", None, case["confirm"])
        self.assertIn(("gd-lab", "gd-other"), ocp.claims)
        self.assertEqual([c for c in ocp.changes if c[0] == "pvc.delete"], [("pvc.delete", "gd-lab", "gd-app-data")])
        self.assertTrue(any("gd-other" in (x.get("t") or "") for x in res["output"]), "names the PVC it left")

    def test_misspell(self):
        self.assertEqual(scenarios.misspell("gd-powerflex-immediate"), "gd-powerflxe-immediate")
        self.assertEqual(scenarios.misspell("abba"), "aba")
        for name in ("ontap-san", "thin", "gd-powerflex-immediate", "a-b-c-d"):
            w = scenarios.misspell(name)
            self.assertNotEqual(w, name)

    def test_failed_break_after_a_change_keeps_the_fault(self):
        o = self.lab.systems["lab-ontap"]
        real_change = o.change

        def failing(method, path, body, what):
            if method == "PATCH" and "/volumes/" in path:
                raise fakelab.LabError("%s נכשל (HTTP 500)" % what)
            return real_change(method, path, body, what)
        o.change = failing
        key, case = "04-ontap-qos-throttle", CASES["04-ontap-qos-throttle"]
        res = self.go(key, "break", "lab-ontap", case["params"], case["confirm"], expect="failed")
        self.assertIn("change", self.kinds(res))
        self.assertIn((key, "lab-ontap"), self.faults(), "partly broken: the fault stays open for restore")
        self.assertEqual(len(o.policies), 1)
        o.change = real_change
        self.go(key, "restore", "lab-ontap", None, case["confirm"])
        self.assertTrue(case["restored"](self.lab))
        self.assertEqual(self.faults(), {})

    def test_guard_after_a_change_keeps_the_fault(self):
        # the LIF is gone on the verify read: the scenario's guard says no, but the LIF was already taken down
        o = self.lab.systems["lab-ontap"]
        real_records, real_change = o.records, o.change
        hidden = []

        def records(path, what):
            return [] if hidden and "/fc/interfaces" in path else real_records(path, what)

        def change(method, path, body, what):
            r = real_change(method, path, body, what)
            hidden.append(1)
            return r
        o.records, o.change = records, change
        key, case = "03-ontap-fc-lif-down", CASES["03-ontap-fc-lif-down"]
        res = self.go(key, "break", "lab-ontap", case["params"], case["confirm"], expect="failed")
        self.assertIn("change", self.kinds(res))
        self.assertTrue(case["broken"](self.lab))
        self.assertIn((key, "lab-ontap"), self.faults(), "the lab is broken: the fault stays open for restore")
        o.records, o.change = real_records, real_change
        self.go(key, "restore", "lab-ontap", None, case["confirm"])
        self.assertTrue(case["restored"](self.lab))
        self.assertEqual(self.faults(), {})

    def test_pwwn_member_checked_after_trimming_member_type(self):
        sc = scenarios.BY_KEY["01-mds-zone-member"]
        p = scenarios.validate(sc, "break", {"vsan": "20", "zone": "z_esx02_pmax", "member_type": " pwwn ",
                                             "member": "21:00:00:24:FF:4C:AA:02"})
        self.assertEqual(p["member"], "21:00:00:24:ff:4c:aa:02")
        with self.assertRaises(scenarios.Refused):
            scenarios.validate(sc, "break", {"vsan": "20", "zone": "z", "member_type": "pwwn ", "member": "esx01_hba1"})

    def test_failed_break_before_any_change_releases_the_fault(self):
        del self.lab.systems["lab-ocp"]  # cannot connect
        res = self.go("07-ocp-pvc-wrong-sc", "break", "lab-ocp", CASES["07-ocp-pvc-wrong-sc"]["params"],
                       "gd-app-data", expect="failed")
        self.assertEqual(self.faults(), {})
        self.assertNotIn("change", self.kinds(res))


class GuardTest(GameDayBase):
    KEY = "02-mds-port-shut"
    P = {"interface": "fc1/5"}

    def mds(self):
        return self.lab.systems["lab-mds-a"]

    def good_dry_run(self, who=None, key=None, params=None, target="lab-mds-a"):
        st, dr = self.plan(key or self.KEY, "break", target, params or self.P, who)
        self.assertEqual((st, dr["status"]), (200, "ok"), dr)
        return dr

    def assert_refused(self, st, body, word=None):
        self.assertEqual(st, 400, body)
        if word:
            self.assertIn(word, body["error"])
        self.assertEqual(self.mds().changes, [])

    def test_apply_needs_a_dry_run(self):
        self.assert_refused(*self.apply(0, "fc1/5"))
        self.assert_refused(*self.apply(999999, "fc1/5"))
        st, dr = self.plan(self.KEY, "break", "lab-mds-a", {"interface": "eth1/1"})  # bad value: refused dry run
        self.assertEqual(dr["status"], "refused")
        self.assert_refused(*self.apply(dr["id"], "eth1/1"))

    def test_someone_elses_dry_run(self):
        dr = self.good_dry_run(self.m1)
        self.assert_refused(*self.apply(dr["id"], "fc1/5", self.m2), word="מישהו אחר")

    def test_expired_dry_run(self):
        dr = self.good_dry_run()
        runner.DRY_RUN_TTL = -1
        self.assert_refused(*self.apply(dr["id"], "fc1/5"), word="15")
        runner.DRY_RUN_TTL = self._ttl
        # and by age in the database, with the real TTL
        dr = self.good_dry_run()
        with db.tx() as c:
            c.execute("UPDATE gameday_runs SET created_at=created_at-? WHERE id=?", (runner.DRY_RUN_TTL + 5, dr["id"]))
        self.assert_refused(*self.apply(dr["id"], "fc1/5"), word="15")

    def test_dry_run_used_once(self):
        dr = self.good_dry_run()
        st, ap = self.apply(dr["id"], "fc1/5")
        self.assertEqual(st, 200)
        helpers.wait_run(self.m1, ap["id"])
        n = len(self.mds().changes)
        st, b = self.apply(dr["id"], "fc1/5")
        self.assertEqual(st, 400)
        self.assertIn("כבר שימש", b["error"])
        self.assertEqual(len(self.mds().changes), n)
        self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5")

    def test_wrong_confirm(self):
        dr = self.good_dry_run()
        for bad in ("", "fc1/6", "FC1/5", "yes"):
            self.assert_refused(*self.apply(dr["id"], bad), word="fc1/5")
        st, runs = self.m1.get("/api/gameday/runs")
        self.assertFalse(any(r["dry_run_id"] == dr["id"] for r in runs["items"]), "no apply run created")
        # the dry run is still usable with the right text
        st, ap = self.apply(dr["id"], " fc1/5 ")
        self.assertEqual(st, 200)
        helpers.wait_run(self.m1, ap["id"])
        self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5")

    def test_object_not_in_allow_list(self):
        st, dr = self.plan(self.KEY, "break", "lab-mds-a", {"interface": "fc1/7"})
        self.assertEqual(dr["status"], "refused")
        self.assertIn("allow list", dr["output"][-1]["t"])
        st, dr = self.plan(self.KEY, "break", "lab-mds-b", {"interface": "fc1/5"})
        self.assertEqual(dr["status"], "ok")
        st, dr2 = self.plan("01-mds-zone-member", "break", "lab-mds-b", CASES["01-mds-zone-member"]["params"])
        self.assertEqual(dr2["status"], "refused", "no allow line for vsan/zone/member on this target")
        # the admin narrows the allow list after the dry run: apply re-checks it
        st, _ = self.admin.patch("/api/admin/targets/%d" % self.tid["lab-mds-b"], {"allowed_objects": "interface=fc1/6"})
        self.assertEqual(st, 200)
        try:
            self.assert_refused(*self.apply(dr["id"], "fc1/5"), word="allow list")
            self.assertEqual(self.lab.systems["lab-mds-b"].changes, [])
        finally:
            self.admin.patch("/api/admin/targets/%d" % self.tid["lab-mds-b"], {"allowed_objects": "interface=fc1/5"})

    def test_allow_list_wildcards_rejected_by_api(self):
        base = {"name": "lab-wild", "kind": "mds", "base_url": "https://wild.lab.local", "identity": "wild",
                "secret_ref": "gd-wild"}
        for bad in ("interface=*", "interface=**", "interface=", "interface", "zone=fc1/5\ninterface=*",
                    "interface=?*", "interface=*?*", "interface=[a-z]*", "interface= * ", "=fc1/5",
                    "interface=[!]a]*", "interface=[!]]*", "interface=[]a]*"):
            st, b = self.admin.post("/api/admin/targets", dict(base, allowed_objects=bad))
            self.assertEqual(st, 400, bad)
        st, b = self.admin.patch("/api/admin/targets/%d" % self.tid["lab-mds-b"], {"allowed_objects": ["interface=*"]})
        self.assertEqual(st, 400)
        for field, value in (("base_url", "http://wild.lab.local"), ("kind", "nope"), ("secret_ref", "../etc"),
                             ("name", "bad name"), ("identity", "")):
            st, b = self.admin.post("/api/admin/targets", dict(base, allowed_objects="interface=fc1/5", **{field: value}))
            self.assertEqual(st, 400, field)
        st, b = self.admin.get("/api/admin/targets")
        self.assertNotIn("lab-wild", [t["name"] for t in b["items"]])

    def test_allow_list_literal_follows_fnmatch(self):
        import fnmatch
        from onboarding import api
        # "[!]a]" is one class (anything but "]" or "a"): no literal "a" in it, and it matches nearly every value
        self.assertTrue(fnmatch.fnmatchcase("fc1/7", "[!]a]*") and fnmatch.fnmatchcase("esx01_x", "[!]a]*"))
        for pat, lit in (("[!]a]*", ""), ("[!]]*", ""), ("[]]", ""), ("fc1/[5]", "fc1/"), ("[fc1/5", "[fc1/5"), ("z_esx0*", "z_esx0"),
                         ("*a?[b-c]d", "ad"), ("[!", "[!")):
            self.assertEqual(api._glob_literal(pat), lit, pat)

    def test_one_enabled_target_per_system(self):
        # a second target for the same system would get its own lock and fault slot: two breaks on one object
        base = {"name": "lab-mds-a2", "kind": "mds", "base_url": "https://mds-a2.lab.local", "identity": "LAB-MDS-A",
                "secret_ref": "gd-lab-mds-a", "allowed_objects": "interface=fc1/5"}
        st, b = self.admin.post("/api/admin/targets", base)
        self.assertEqual(st, 400, b)
        self.assertIn("lab-mds-a", b["error"])
        st, b = self.admin.post("/api/admin/targets", dict(base, enabled=False))
        self.assertEqual(st, 200, b)
        try:
            self.assertEqual(self.admin.patch("/api/admin/targets/%d" % b["id"], {"enabled": True})[0], 400)
            st, other = self.admin.patch("/api/admin/targets/%d" % self.tid["lab-mds-b"], {"identity": "lab-mds-a"})
            self.assertEqual(st, 400, other)
            # the same name of another kind is another system
            self.assertEqual(self.admin.patch("/api/admin/targets/%d" % b["id"], {"enabled": True, "kind": "ocp",
                                                                                  "allowed_objects": ["namespace=x"]})[0], 200)
        finally:
            self.admin.delete("/api/admin/targets/%d" % b["id"])

    def test_deny_list_setting(self):
        dr = self.good_dry_run()
        st, _ = self.admin.put("/api/admin/deny", {"items": "prod-\nlab-mds-a"})
        self.assertEqual(st, 200)
        self.assert_refused(*self.apply(dr["id"], "fc1/5"), word="lab-mds-a")
        st, dr = self.plan(self.KEY, "break", "lab-mds-a", self.P)
        self.assertEqual(dr["status"], "refused")
        # a value in the params can match too
        st, _ = self.admin.put("/api/admin/deny", {"items": ["lab_vol1"]})
        st, dr = self.plan("06-pflex-sdc-iops-limit", "break", "lab-pflex", {"volume": "lab_vol1", "sdc_ip": "10.0.0.41", "iops": "50"})
        self.assertEqual(dr["status"], "refused")
        st, _ = self.admin.put("/api/admin/deny", {"items": []})
        self.good_dry_run(key="06-pflex-sdc-iops-limit", params={"volume": "lab_vol1", "sdc_ip": "10.0.0.41", "iops": "50"},
                          target="lab-pflex")

    def test_deny_list_env(self):
        os.environ["GAMEDAY_DENY"] = "foo,4a54d0d4c1f2a10f"
        st, dr = self.plan("06-pflex-sdc-iops-limit", "break", "lab-pflex", {"volume": "lab_vol1", "sdc_ip": "10.0.0.41", "iops": "50"})
        self.assertEqual(dr["status"], "refused")
        self.assertIn("4a54d0d4c1f2a10f", dr["output"][-1]["t"])
        st, t = self.admin.get("/api/admin/targets")
        self.assertEqual(t["deny_env"], ["foo", "4a54d0d4c1f2a10f"])
        os.environ["GAMEDAY_DENY"] = "LAB.LOCAL"  # hostname, case-insensitive
        st, dr = self.plan(self.KEY, "break", "lab-mds-a", self.P)
        self.assertEqual(dr["status"], "refused")
        os.environ.pop("GAMEDAY_DENY")
        self.good_dry_run()

    def test_wrong_target_kind(self):
        st, dr = self.plan(self.KEY, "break", "lab-pflex", self.P)
        self.assertEqual(dr["status"], "refused")
        self.assertIn("mds", dr["output"][-1]["t"])
        self.assertEqual(self.lab.opened, [])

    def test_unknown_target_or_scenario(self):
        st, b = self.m1.post("/api/gameday/plan", {"scenario": self.KEY, "action": "break", "target_id": 987654,
                                                   "params": self.P})
        self.assertEqual(st, 400, b)
        st, b = self.m1.post("/api/gameday/plan", {"scenario": "99-nope", "action": "break",
                                                   "target_id": self.tid["lab-mds-a"], "params": {}})
        self.assertEqual(st, 400)
        st, b = self.m1.post("/api/gameday/plan", {"scenario": self.KEY, "action": "explode",
                                                   "target_id": self.tid["lab-mds-a"], "params": self.P})
        self.assertEqual(st, 400)
        st, b = self.m1.post("/api/gameday/plan", {"scenario": self.KEY, "action": "break", "params": self.P})
        self.assertEqual(st, 400)
        st, dr = self.plan(self.KEY, "break", "lab-mds-a", {"interface": "fc1/5", "extra": "x"})
        self.assertEqual(dr["status"], "refused")
        st, dr = self.plan(self.KEY, "break", "lab-mds-a", {"interface": "fc1/5; reload"})
        self.assertEqual(dr["status"], "refused")

    def test_disabled_target(self):
        dr = self.good_dry_run(target="lab-mds-b")
        self.admin.patch("/api/admin/targets/%d" % self.tid["lab-mds-b"], {"enabled": False})
        try:
            self.assert_refused(*self.apply(dr["id"], "fc1/5"))
            st, dr = self.plan(self.KEY, "break", "lab-mds-b", self.P)
            self.assertEqual(dr["status"], "refused")
        finally:
            self.admin.patch("/api/admin/targets/%d" % self.tid["lab-mds-b"], {"enabled": True})

    def test_identity_mismatch(self):
        self.mds().ident = "prod-mds-core-1"
        res = self.go(self.KEY, "break", "lab-mds-a", self.P, "fc1/5", expect="refused")
        self.assertIn("prod-mds-core-1", res["output"][-1]["t"])
        self.assertEqual(self.mds().changes, [])
        self.assertEqual(self.mds().calls, [("identity",)], "only the identity was read")
        self.assertEqual(self.faults(), {}, "fault released")
        # the target is free again: with the right identity the same break works
        self.mds().ident = "lab-mds-a"
        self.go(self.KEY, "break", "lab-mds-a", self.P, "fc1/5")
        self.mds().ident = "someone-else"
        res = self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5", expect="refused")
        self.assertIn((self.KEY, "lab-mds-a"), self.faults(), "a refused restore keeps the fault")
        self.mds().ident = "lab-mds-a"
        self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5")

    def test_identity_probe(self):
        st, r = self.admin.post("/api/admin/targets/%d/probe" % self.tid["lab-vc"])
        self.assertEqual(r, {"ok": True, "identity": TARGETS["lab-vc"][1], "match": True})
        self.lab.systems["lab-vc"].ident = "x"
        st, r = self.admin.post("/api/admin/targets/%d/probe" % self.tid["lab-vc"])
        self.assertFalse(r["match"])

    def test_second_break_while_fault_open(self):
        dr1 = self.good_dry_run()
        dr2 = self.good_dry_run()  # both planned before any fault exists
        st, ap = self.apply(dr1["id"], "fc1/5")
        helpers.wait_run(self.m1, ap["id"])
        n = len(self.mds().changes)
        st, b = self.apply(dr2["id"], "fc1/5")
        self.assertEqual(st, 400)
        self.assertIn("כבר פעילה", b["error"])
        st, dr3 = self.plan(self.KEY, "break", "lab-mds-a", self.P)
        self.assertEqual(dr3["status"], "refused")
        self.assertEqual(len(self.mds().changes), n)
        # restore without a fault is refused too
        self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5")
        st, dr = self.plan(self.KEY, "restore", "lab-mds-a")
        self.assertEqual(dr["status"], "refused")

    def test_one_run_at_a_time_per_target(self):
        gate = threading.Event()
        mds = self.mds()
        real = mds.identity

        def slow_identity():
            gate.wait(10)
            return real()
        mds.identity = slow_identity
        dr1 = self.good_dry_run()
        dr2 = self.good_dry_run(key="01-mds-zone-member", params=CASES["01-mds-zone-member"]["params"])
        st, ap1 = self.apply(dr1["id"], "fc1/5")
        self.assertEqual(st, 200)
        st, b = self.apply(dr2["id"], "esx01_hba1")
        self.assertEqual(st, 400)
        self.assertIn("כבר רצה", b["error"])
        gate.set()
        self.assertEqual(helpers.wait_run(self.m1, ap1["id"])["status"], "ok")
        st, ap2 = self.apply(dr2["id"], "esx01_hba1")  # the lock is free again and dr2 was not used
        self.assertEqual(st, 200, ap2)
        helpers.wait_run(self.m1, ap2["id"])
        mds.identity = real
        self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5")
        self.go("01-mds-zone-member", "restore", "lab-mds-a", None, "esx01_hba1")
        self.assertTrue(CASES["01-mds-zone-member"]["restored"](self.lab))

    def test_stale_restore_dry_run_after_fault_changed(self):
        """A restore dry run read for one fault must not restore a newer fault with other values."""
        key = "01-mds-zone-member"
        pa = CASES[key]["params"]
        pb = dict(pa, member="pmax_1d4")
        self.go(key, "break", "lab-mds-a", pa, "esx01_hba1")
        st, stale = self.plan(key, "restore", "lab-mds-a")  # read for fault A, not used
        self.assertEqual(stale["status"], "ok")
        self.go(key, "restore", "lab-mds-a", None, "esx01_hba1", who=self.m1)
        self.go(key, "break", "lab-mds-a", pb, "pmax_1d4")  # a new fault, other member
        mds = self.mds()
        n = len(mds.changes)
        st, b = self.apply(stale["id"], "esx01_hba1")
        if st == 200:
            helpers.wait_run(self.m1, b["id"])
        self.assertEqual(st, 400, "stale restore dry run was accepted: %s" % b)
        self.assertEqual(len(mds.changes), n)
        self.assertIn((key, "lab-mds-a"), self.faults(), "fault B still open")
        self.assertFalse(mds.has_member("20", "z_esx01_pmax", "device-alias", "pmax_1d4"))
        self.go(key, "restore", "lab-mds-a", None, "pmax_1d4")
        self.assertTrue(mds.has_member("20", "z_esx01_pmax", "device-alias", "pmax_1d4", active=True))

    def test_apply_disabled_by_default(self):
        os.environ.pop("GAMEDAY_APPLY_ENABLED")
        st, me = self.m1.get("/api/me")
        self.assertFalse(me["gameday_apply"])
        st, dr = self.plan(self.KEY, "break", "lab-mds-a", self.P)
        self.assertEqual(dr["status"], "ok")
        self.assertIn("warn", self.kinds(dr))
        self.assert_refused(*self.apply(dr["id"], "fc1/5"), word="GAMEDAY_APPLY_ENABLED")
        os.environ["GAMEDAY_APPLY_ENABLED"] = "TRUE"
        self.assertTrue(self.m1.get("/api/me")[1]["gameday_apply"])
        os.environ["GAMEDAY_APPLY_ENABLED"] = "yes"
        self.assert_refused(*self.apply(dr["id"], "fc1/5"))
        self.assertEqual(self.lab.opened, [])

    def test_trainee_has_no_gameday_access(self):
        t = self.user("gd.trainee.x", "trainee")
        dr = self.good_dry_run()
        for st, b in (t.get("/api/gameday"), t.get("/api/gameday/runs"), t.get("/api/gameday/runs/%d" % dr["id"]),
                      t.post("/api/gameday/plan", {"scenario": self.KEY, "action": "break",
                                                    "target_id": self.tid["lab-mds-a"], "params": self.P}),
                      t.post("/api/gameday/apply", {"dry_run_id": dr["id"], "confirm": "fc1/5"}),
                      t.get("/api/admin/targets"), t.post("/api/drills/1/state", {"state": "closed"}),
                      t.post("/api/drills/1/end", {"result": "solved"}),
                      t.post("/api/drills", {"trainee_id": t.uid if hasattr(t, "uid") else 1, "task_id": "gameday-2",
                                             "target_id": self.tid["lab-mds-a"]})):
            self.assertEqual(st, 403, b)
        self.assertEqual(self.mds().changes, [])

    def test_target_with_history_is_disabled_not_deleted(self):
        st, b = self.admin.post("/api/admin/targets", {"name": "lab-temp", "kind": "ocp", "base_url": "https://t.lab.local",
                                                       "identity": "x", "secret_ref": "gd-t",
                                                       "allowed_objects": ["namespace=gd-*", "pvc=gd-*"]})
        self.assertEqual(st, 200)
        tid = b["id"]
        self.m1.post("/api/gameday/plan", {"scenario": "07-ocp-pvc-wrong-sc", "action": "break", "target_id": tid,
                                           "params": CASES["07-ocp-pvc-wrong-sc"]["params"]})
        st, b = self.admin.delete("/api/admin/targets/%d" % tid)
        self.assertEqual((st, b.get("disabled_instead")), (200, True))
        st, b = self.admin.post("/api/admin/targets", {"name": "lab-temp2", "kind": "ocp", "base_url": "https://t.lab.local",
                                                       "identity": "x", "secret_ref": "gd-t", "allowed_objects": []})
        st, b = self.admin.delete("/api/admin/targets/%d" % b["id"])
        self.assertEqual(b, {"ok": True})

    def test_target_with_open_fault_cannot_change_kind_or_be_deleted(self):
        self.go(self.KEY, "break", "lab-mds-b", self.P, "fc1/5")
        self.assertEqual(self.admin.delete("/api/admin/targets/%d" % self.tid["lab-mds-b"])[0], 400)
        self.assertEqual(self.admin.patch("/api/admin/targets/%d" % self.tid["lab-mds-b"],
                                          {"kind": "ocp", "allowed_objects": ["namespace=x"]})[0], 400)
        self.go(self.KEY, "restore", "lab-mds-b", None, "fc1/5")

    def test_audit_log(self):
        dr = self.good_dry_run()
        self.apply(dr["id"], "nope")
        self.go(self.KEY, "break", "lab-mds-a", self.P, "fc1/5")
        self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5")
        st, a = self.admin.get("/api/admin/audit?action=gameday")
        self.assertEqual(st, 200)
        actions = [x["action"] for x in a["items"]]
        for want in ("gameday.dry_run", "gameday.apply.start", "gameday.apply.end", "gameday.apply.refused"):
            self.assertIn(want, actions)
        end = next(x for x in a["items"] if x["action"] == "gameday.apply.end")
        self.assertEqual(end["detail"]["status"], "ok")
        self.assertEqual(end["username"], "admin")
        start = next(x for x in a["items"] if x["action"] == "gameday.apply.start")
        self.assertEqual(start["detail"]["params"], self.P)
        st, a = self.admin.get("/api/admin/audit?action=target.")
        self.assertTrue(any(x["action"] == "target.create" for x in a["items"]))


class DrillTest(GameDayBase):
    KEY = "02-mds-port-shut"
    P = {"interface": "fc1/5"}

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.t1 = cls.user("drill.t1", "trainee")
        cls.t2 = cls.user("drill.t2", "trainee")
        cls.t3 = cls.user("drill.t3", "trainee")  # for the one-click tests: the others count t1's and t2's drills
        st, u = cls.admin.get("/api/users")
        cls.uid = {x["username"]: x["id"] for x in u["items"]}

    def create(self, task_id, target=None, trainee="drill.t1"):
        b = {"trainee_id": self.uid[trainee], "task_id": task_id}
        if target:
            b["target_id"] = self.tid[target]
        return self.m1.post("/api/drills", b)

    def test_create_validation(self):
        self.assertEqual(self.create("gameday-2")[0], 400, "scripted drill needs a target")
        self.assertEqual(self.create("gameday-2", "lab-pflex")[0], 400, "target kind must match")
        self.assertEqual(self.create("performance-1")[0], 400, "not a game day task")
        self.assertEqual(self.m1.post("/api/drills", {"trainee_id": self.m2_id(), "task_id": "gameday-11"})[0], 404, "not a trainee")
        st, b = self.create("gameday-11")
        self.assertEqual(st, 400, "SANset practice is never a drill: the trainee opens it alone")
        self.assertIn("SANset", b["error"])

    def m2_id(self):
        return self.uid["admin"]

    def test_scripted_drill_lifecycle(self):
        st, b = self.create("gameday-2", "lab-mds-a")
        self.assertEqual(st, 200, b)
        did = b["id"]
        # planned: invisible to the trainee
        self.assertEqual(self.t1.get("/api/drills/%d" % did)[0], 404)
        self.assertEqual([d["id"] for d in self.t1.get("/api/drills")[1]["items"] if d["id"] == did], [])
        st, b = self.m1.post("/api/drills/%d/state" % did, {"state": "live"})
        self.assertEqual(st, 400, "a scripted drill goes live only by its break")
        # the break with drill_id makes it live and tells the trainee
        brk = self.go(self.KEY, "break", "lab-mds-a", self.P, "fc1/5", drill=did)
        self.assertEqual(brk["drill_id"], did)
        st, d = self.m1.get("/api/drills/%d" % did)
        self.assertEqual(d["state"], "live")
        self.assertTrue(d["fault_open"])
        self.assertEqual(d["target"], "lab-mds-a")
        st, n = self.t1.get("/api/notifications")
        self.assertTrue(any(x["kind"] == "drill" and x["link"] == "#/drill/%d" % did for x in n["items"]))
        st, n2 = self.t2.get("/api/notifications")
        self.assertFalse(any(x["kind"] == "drill" for x in n2["items"]))
        # the trainee sees the drill, never its params, target or mentor notes
        st, hdrs, raw = self.t1.raw("GET", "/api/drills/%d" % did)
        self.assertEqual(st, 200)
        d = json.loads(raw)
        self.assertEqual(d["state"], "live")
        for k in ("params", "target", "target_id", "outcome", "runs", "fault_open"):
            self.assertNotIn(k, d)
        text = raw.decode("utf-8")
        mentor_html = db.q1("SELECT mentor_html FROM tasks WHERE id='gameday-2'")["mentor_html"]
        self.assertTrue(mentor_html)
        self.assertNotIn(json.dumps(mentor_html, ensure_ascii=False)[1:-1], text)
        self.assertNotIn("lab-mds-a", text)
        self.assertNotIn("lab.local", text)
        st, lst = self.t1.get("/api/drills")
        self.assertEqual([x["id"] for x in lst["items"]], [did])
        self.assertNotIn("lab-mds-a", json.dumps(lst))
        self.assertEqual([x["id"] for x in self.t1.get("/api/my")[1]["drills"]], [did])
        self.assertEqual(self.t2.get("/api/drills/%d" % did)[0], 404)
        self.assertEqual(self.t2.get("/api/drills")[1]["items"], [])
        st, ov = self.m1.get("/api/manager/overview")
        self.assertEqual(next(x for x in ov["trainees"] if x["user"]["username"] == "drill.t1")["live_drills"], 1)
        self.assertEqual(ov["faults"], 1)
        # the trainee answers, the manager marks it solved; closing waits for the restore
        st, sub = self.t1.post("/api/submissions", {"task_id": "gameday-2", "body": "fc1/5 was shut"})
        self.assertEqual(self.m1.get("/api/drills/%d" % did)[1]["submission"]["id"], sub["id"])
        self.assertEqual(self.m1.post("/api/drills/%d/state" % did, {"state": "solved", "outcome": "found it in 10 min"})[0], 200)
        st, b = self.m1.post("/api/drills/%d/state" % did, {"state": "closed"})
        self.assertEqual(st, 400)
        self.assertIn("restore", b["error"])
        self.assertNotIn("found it", json.dumps(self.t1.get("/api/drills/%d" % did)[1], ensure_ascii=False))
        self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5", drill=did)
        st, d = self.m1.get("/api/drills/%d" % did)
        self.assertEqual(d["state"], "restored")
        self.assertFalse(d["fault_open"])
        self.assertEqual(len(d["runs"]), 4)
        self.assertEqual(self.m1.post("/api/drills/%d/state" % did, {"state": "live"})[0], 400)
        self.assertEqual(self.m1.post("/api/drills/%d/state" % did, {"state": "closed"})[0], 200)
        self.assertEqual(self.m1.get("/api/drills/%d" % did)[1]["state"], "closed")
        st, b = self.plan(self.KEY, "break", "lab-mds-a", self.P, drill=did)
        self.assertEqual(st, 400, "a closed drill takes no more runs")
        self.assertEqual(self.t1.post("/api/drills/%d/state" % did, {"state": "live"})[0], 403)

    def test_close_planned_scripted_drill(self):
        st, b = self.create("gameday-3", "lab-ontap")
        self.assertEqual(self.m1.post("/api/drills/%d/state" % b["id"], {"state": "closed"})[0], 200)

    def test_z_dry_run_only_server_lets_manager_start_scripted_drill_by_hand(self):
        st, b = self.create("gameday-3", "lab-ontap")
        os.environ.pop("GAMEDAY_APPLY_ENABLED", None)
        try:
            self.assertEqual(self.t1.post("/api/drills/%d/state" % b["id"], {"state": "live"})[0], 403)
            st, r = self.m1.post("/api/drills/%d/state" % b["id"], {"state": "live"})
            self.assertEqual(st, 200, r)
        finally:
            os.environ["GAMEDAY_APPLY_ENABLED"] = "true"
        self.assertEqual(self.m1.post("/api/drills/%d/state" % b["id"], {"state": "closed"})[0], 200)

    def test_drill_runs_only_its_own_scenario_and_target(self):
        st, b = self.create("gameday-2", "lab-mds-a")
        did = b["id"]
        # another scenario, or the right scenario on another target, must not use this drill
        st, r = self.plan("01-mds-zone-member", "break", "lab-mds-a", CASES["01-mds-zone-member"]["params"], drill=did)
        self.assertTrue(st == 400 or r["status"] == "refused", r)
        st, r = self.plan(self.KEY, "break", "lab-mds-b", self.P, drill=did)
        self.assertTrue(st == 400 or r["status"] == "refused", r)
        self.assertEqual(self.m1.get("/api/drills/%d" % did)[1]["state"], "planned")

    def test_sanset_practice_needs_no_drill(self):
        """gameday_theory tasks are ordinary tasks: the trainee opens, reads and submits them with no drill."""
        self.assertEqual([t["id"] for t in self.m1.get("/api/gameday")[1]["tasks"] if t["kind"] != "gameday_hands"], [],
                         "the drill dialog offers lab drills only")
        st, t = self.t2.get("/api/task/gameday-12")
        self.assertEqual(st, 200, t)
        self.assertEqual((t["kind"], t["mode"]), ("gameday_theory", "sanset"))
        self.assertTrue(t["body_html"])
        st, sub = self.t2.post("/api/submissions", {"task_id": "gameday-12", "body": "Case 03: the cause was ..."})
        self.assertEqual(st, 200, sub)
        st, q = self.m1.get("/api/manager/queue")
        self.assertTrue(any(x.get("task_id") == "gameday-12" for x in q["items"]), "the answer reaches the review queue")
        self.assertEqual(self.t2.get("/api/drills")[1]["items"], [])
        # the trainee still can't start anything
        self.assertEqual(self.t2.post("/api/drills", {"trainee_id": self.uid["drill.t2"], "task_id": "gameday-12"})[0], 403)

    def test_next_step_offers_sanset_practice_and_skips_lab_drills(self):
        """With everything else done, the next step is the SANset practice, never a lab drill (the mentor starts those)."""
        t = self.user("drill.next", "trainee")
        uid = db.q1("SELECT id FROM users WHERE username='drill.next'")["id"]
        now = time.time()
        with db.tx() as c:
            for r in db.q("SELECT id FROM chapters"):
                c.execute("INSERT OR IGNORE INTO chapter_reads(user_id,chapter_id,read_at) VALUES(?,?,?)", (uid, r["id"], now))
            for r in db.q("SELECT id FROM tasks WHERE kind NOT IN ('gameday_hands','gameday_theory')"):
                c.execute("INSERT OR IGNORE INTO task_status(user_id,task_id,status,updated_at) VALUES(?,?,?,?)", (uid, r["id"], "approved", now))
        st, my = t.get("/api/my")
        self.assertEqual(st, 200)
        self.assertEqual((my["next"]["task"]["id"], my["next"]["task"]["kind"]), ("gameday-11", "gameday_theory"))

    def test_lab_drill_on_one_page_and_one_click_end(self):
        """The drill page has what it needs to break (the scenario's fields, the last values), and ending is one click:
        with the fault still open it waits for the restore, which then closes it."""
        st, b = self.create("gameday-2", "lab-mds-a", trainee="drill.t3")
        did = b["id"]
        st, d = self.m1.get("/api/drills/%d" % did)
        self.assertEqual((d["sc"]["key"], d["apply_enabled"]), (self.KEY, True))
        self.assertEqual([p["name"] for p in d["sc"]["params"]][:1], ["interface"])
        self.assertIsInstance(d["last_params"], dict)  # the last break's values on this target, if any
        self.assertEqual(self.m1.post("/api/drills/%d/end" % did, {"result": "solved"})[0], 400, "not started yet")
        # dry run is still required before the break
        st, r = self.m1.post("/api/gameday/apply", {"dry_run_id": 0, "confirm": "fc1/5"})
        self.assertEqual(st, 400)
        self.go(self.KEY, "break", "lab-mds-a", self.P, "fc1/5", drill=did)
        st, d = self.m1.get("/api/drills/%d" % did)
        self.assertEqual((d["state"], d["fault_open"], d["last_params"]["interface"]), ("live", True, "fc1/5"))
        st, td = self.t3.get("/api/drills/%d" % did)
        self.assertEqual(st, 200)
        for k in ("last_params", "sc", "result", "apply_enabled"):
            self.assertNotIn(k, td, "the trainee never gets the values or the scenario")
        self.assertEqual(self.m1.post("/api/drills/%d/end" % did, {"result": "maybe"})[0], 400)
        st, r = self.m1.post("/api/drills/%d/end" % did, {"result": "solved", "outcome": "fast"})
        self.assertEqual((st, r["state"]), (200, "solved"), "the lab is still broken: the drill waits for the restore")
        st, b2 = self.m1.post("/api/drills/%d/state" % did, {"state": "closed"})
        self.assertEqual(st, 400, "still no closing with the fault open")
        self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5", drill=did)
        st, d = self.m1.get("/api/drills/%d" % did)
        self.assertEqual((d["state"], d["result"], d["outcome"], d["fault_open"]), ("closed", "solved", "fast", False))
        self.assertEqual(self.m1.post("/api/drills/%d/end" % did, {"result": "solved"})[0], 400, "already closed")
        st, a = self.m1.get("/api/admin/audit?action=drill.")
        self.assertTrue(any(x["action"] == "drill.end" for x in a["items"]))

    def test_restored_drill_ends_and_closes_in_one_click(self):
        st, b = self.create("gameday-2", "lab-mds-a", trainee="drill.t3")
        did = b["id"]
        self.go(self.KEY, "break", "lab-mds-a", self.P, "fc1/5", drill=did)
        self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5", drill=did)
        self.assertEqual(self.m1.get("/api/drills/%d" % did)[1]["state"], "restored")
        st, r = self.m1.post("/api/drills/%d/end" % did, {"result": "unsolved"})
        self.assertEqual((st, r["state"]), (200, "closed"))
        self.assertEqual(self.m1.get("/api/drills/%d" % did)[1]["result"], "unsolved")


class FaultDismissTest(GameDayBase):
    """POST /api/gameday/faults/:rid/dismiss: the mentor restored by hand, close the fault without running anything."""
    KEY = "02-mds-port-shut"
    P = {"interface": "fc1/5"}

    def tearDown(self):
        lk = runner.target_lock(self.tid["lab-mds-a"])
        if lk.locked():
            try:
                lk.release()
            except RuntimeError:
                pass
        super().tearDown()

    def mds(self):
        return self.lab.systems["lab-mds-a"]

    def dismiss(self, rid, note="שחזרתי ידנית לפי הלוג", who=None, **kw):
        return (who or self.m1).post("/api/gameday/faults/%s/dismiss" % rid, {"note": note} if note is not None else {}, **kw)

    def test_dismiss_closes_fault_drill_and_audits(self):
        st, uid = self.admin.get("/api/users")
        trainee = next((x for x in uid["items"] if x["username"] == "dismiss.t1"), None)
        if not trainee:
            self.user("dismiss.t1", "trainee")
            trainee = next(x for x in self.admin.get("/api/users")[1]["items"] if x["username"] == "dismiss.t1")
        st, d = self.m1.post("/api/drills", {"trainee_id": trainee["id"], "task_id": "gameday-2",
                                             "target_id": self.tid["lab-mds-a"]})
        self.assertEqual(st, 200, d)
        brk = self.go(self.KEY, "break", "lab-mds-a", self.P, "fc1/5", drill=d["id"])
        self.assertEqual(self.m1.get("/api/drills/%d" % d["id"])[1]["state"], "live")
        n = len(self.mds().changes)
        # who may dismiss, and what it needs
        t = self.user("dismiss.t2", "trainee")
        self.assertEqual(self.dismiss(brk["id"], who=t)[0], 403)
        self.assertEqual(helpers.Client(S.base).post("/api/gameday/faults/%d/dismiss" % brk["id"], {"note": "x"})[0], 401)
        self.assertEqual(self.dismiss(brk["id"], csrf=False)[0], 403)
        self.assertEqual(self.dismiss(brk["id"], note=None)[0], 400)
        self.assertEqual(self.dismiss(brk["id"], note="   ")[0], 400)
        self.assertEqual(self.dismiss(999999)[0], 404)
        self.assertIn((self.KEY, "lab-mds-a"), self.faults())
        # another manager account may close it (whoever fixed the lab by hand)
        st, b = self.dismiss(brk["id"], who=self.m2)
        self.assertEqual((st, b), (200, {"ok": True}))
        self.assertEqual(self.faults(), {})
        self.assertEqual(len(self.mds().changes), n, "dismiss connects to nothing")
        self.assertEqual(self.lab.opened.count("lab-mds-a"), 1, "only the break opened a connection")
        st, dd = self.m1.get("/api/drills/%d" % d["id"])
        self.assertEqual(dd["state"], "restored")
        self.assertFalse(dd["fault_open"])
        self.assertTrue(dd["ended_at"])
        self.assertEqual(self.m1.post("/api/drills/%d/state" % d["id"], {"state": "closed"})[0], 200)
        st, a = self.admin.get("/api/admin/audit?action=gameday.fault.dismiss")
        e = a["items"][0]
        self.assertEqual(e["username"], "gd.admin2")
        self.assertEqual(e["detail"]["run"], brk["id"])
        self.assertEqual(e["detail"]["scenario"], self.KEY)
        self.assertEqual(e["detail"]["note"], "שחזרתי ידנית לפי הלוג")
        # gone: a second dismiss is 404, a restore has nothing to restore, a new break may run
        self.assertEqual(self.dismiss(brk["id"])[0], 404)
        st, dr = self.plan(self.KEY, "restore", "lab-mds-a")
        self.assertEqual(dr["status"], "refused")
        self.mds().interfaces["fc1/5"]["admin_down"] = False  # the lab really is fixed
        self.go(self.KEY, "break", "lab-mds-a", self.P, "fc1/5")
        self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5")

    def test_dismiss_refused_while_a_run_holds_the_target(self):
        brk = self.go(self.KEY, "break", "lab-mds-a", self.P, "fc1/5")
        lk = runner.target_lock(self.tid["lab-mds-a"])
        self.assertTrue(lk.acquire(blocking=False))
        try:
            st, b = self.dismiss(brk["id"])
            self.assertEqual(st, 409, b)
        finally:
            lk.release()
        with db.tx() as c:
            c.execute("UPDATE gameday_runs SET status='running' WHERE id=?", (brk["id"],))
        try:
            st, b = self.dismiss(brk["id"])
            self.assertEqual(st, 409, b)
        finally:
            with db.tx() as c:
                c.execute("UPDATE gameday_runs SET status='ok' WHERE id=?", (brk["id"],))
        self.assertIn((self.KEY, "lab-mds-a"), self.faults())
        self.assertFalse(lk.locked(), "dismiss releases the target lock")
        self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5")

    def test_restore_after_half_failed_break_then_dismiss(self):
        key, case = "09-vc-vm-disk-iops-limit", CASES["09-vc-vm-disk-iops-limit"]
        vc = self.lab.systems["lab-vc"]
        real = vc.set_disk_limit

        def failing(mo, key_, limit):
            raise fakelab.LabError("ReconfigVM_Task נכשל ב-vCenter")
        vc.set_disk_limit = failing
        brk = self.go(key, "break", "lab-vc", case["params"], case["confirm"], expect="failed")
        self.assertIn("change", self.kinds(brk))
        self.assertIn((key, "lab-vc"), self.faults(), "maybe partly broken: the fault stays open")
        vc.set_disk_limit = real
        res = self.go(key, "restore", "lab-vc", None, case["confirm"], expect="failed")
        err = [x["t"] for x in res["output"] if x["k"] == "error"]
        self.assertTrue(any("ידנית" in x for x in err), res["output"])
        self.assertFalse(any(x.get("t") == "trace" for x in res["output"]), "a clear message, not a stack trace")
        self.assertIn((key, "lab-vc"), self.faults())
        self.assertEqual(self.dismiss(brk["id"])[0], 200)
        self.assertEqual(self.faults(), {})


class OrphanedRunTest(GameDayBase):
    def test_run_left_running_by_a_restart_is_failed_and_its_fault_can_be_dismissed(self):
        from onboarding import __main__ as main
        tid = self.tid["lab-ocp"]
        key = "07-ocp-pvc-wrong-sc"
        params = json.dumps(CASES[key]["params"])
        with db.tx() as c:
            rid = c.execute("""INSERT INTO gameday_runs(scenario,action,mode,target_id,params,params_digest,status,user_id,created_at)
                               VALUES(?,?,?,?,?,?,?,?,?)""", (key, "break", "apply", tid, params, "x", "running", 1, 1.0)).lastrowid
            c.execute("INSERT INTO faults(scenario,target_id,break_run_id,object_key,created_at) VALUES(?,?,?,?,?)",
                      (key, tid, rid, "x", 1.0))
        st, b = self.m1.post("/api/gameday/faults/%d/dismiss" % rid, {"note": "fixed by hand"})
        self.assertEqual(st, 409, "before the fix-up the run looks alive")
        with contextlib.redirect_stdout(io.StringIO()):
            main.close_orphaned_runs()
        st, r = self.m1.get("/api/gameday/runs/%d" % rid)
        self.assertEqual(r["status"], "failed")
        self.assertEqual(r["output"][-1]["k"], "error")
        self.assertIn((key, "lab-ocp"), self.faults(), "nobody knows what changed: the fault stays open")
        st, b = self.m1.post("/api/gameday/faults/%d/dismiss" % rid, {"note": "fixed by hand"})
        self.assertEqual(st, 200, b)
        self.assertEqual(self.faults(), {})
        main.close_orphaned_runs()  # nothing left to do


class ApplyRaceTest(GameDayBase):
    KEY = "02-mds-port-shut"
    P = {"interface": "fc1/5"}

    def test_same_dry_run_applied_concurrently_runs_once(self):
        for _ in range(3):
            st, dr = self.plan(self.KEY, "break", "lab-mds-a", self.P)
            self.assertEqual(dr["status"], "ok")
            barrier = threading.Barrier(6)
            results = []

            def go():
                barrier.wait()
                results.append(self.apply(dr["id"], "fc1/5"))
            ths = [threading.Thread(target=go) for _ in range(6)]
            for t in ths:
                t.start()
            for t in ths:
                t.join()
            ok = [b for st, b in results if st == 200]
            self.assertEqual(len(ok), 1, results)
            helpers.wait_run(self.m1, ok[0]["id"])
            n = db.q1("SELECT COUNT(*) n FROM gameday_runs WHERE dry_run_id=?", (dr["id"],))["n"]
            self.assertEqual(n, 1)
            self.go(self.KEY, "restore", "lab-mds-a", None, "fc1/5")

    def test_trace_reaches_the_manager(self):
        def boom(t):
            raise RuntimeError("internal detail /srv/secret/path")
        runner.driver_factory = boom
        st, dr = self.plan(self.KEY, "break", "lab-mds-a", self.P)
        st, ap = self.apply(dr["id"], "fc1/5")
        self.assertEqual(st, 200, ap)
        run = helpers.wait_run(self.m1, ap["id"])
        self.assertEqual(run["status"], "failed")
        self.assertTrue(any(x.get("t") == "trace" for x in run["output"]), "the manager is the admin: he gets the trace")
        self.assertEqual(self.faults(), {}, "nothing changed, the fault is released")


class WideEffectTest(GameDayBase):
    """Round 3: break and restore stay on the one object, and restore puts back exactly what break changed."""

    def refused(self, key, target, params, confirm, word):
        fake = self.lab.systems[target]
        n = len(fake.changes)
        res = self.go(key, "break", target, params, confirm, expect="refused")
        self.assertEqual(fake.changes[n:], [])
        self.assertIn(word, json.dumps(res["output"], ensure_ascii=False))
        self.assertEqual(self.faults(), {})
        return res

    def test_mds_restore_never_activates_another_zoneset(self):
        mds, case = self.lab.systems["lab-mds-a"], CASES["01-mds-zone-member"]
        self.go("01-mds-zone-member", "break", "lab-mds-a", case["params"], case["confirm"])
        # someone activated another zoneset since: activating the saved one would replace the whole VSAN's zoning
        mds.zoneset["20"] = ("ZS_OTHER", ["z_esx01_pmax", "z_esx02_pmax"])
        mds._activate("20")
        n = len(mds.changes)
        res = self.go("01-mds-zone-member", "restore", "lab-mds-a", None, case["confirm"], expect="refused")
        self.assertEqual(mds.changes[n:], [])
        self.assertIn("ZS_OTHER", json.dumps(res["output"], ensure_ascii=False))
        self.assertIn(("01-mds-zone-member", "lab-mds-a"), self.faults(), "nothing restored: the fault stays open")

    def test_mds_zone_activation_is_shown_as_vsan_wide(self):
        st, dr = self.plan("01-mds-zone-member", "break", "lab-mds-a", CASES["01-mds-zone-member"]["params"])
        self.assertEqual(dr["status"], "ok")
        self.assertTrue(any(x["k"] == "warn" and "full zoning database" in x["t"] for x in dr["output"]), dr["output"])

    def test_mds_last_member_of_a_zone(self):
        mds = self.lab.systems["lab-mds-a"]
        mds.zones[("20", "z_esx01_pmax")] = [("device-alias", "esx01_hba1")]
        mds._activate("20")
        self.refused("01-mds-zone-member", "lab-mds-a", CASES["01-mds-zone-member"]["params"], "esx01_hba1", "היחיד")

    def test_mds_npiv_port_is_not_shut(self):
        self.lab.systems["lab-mds-a"].flogi["fc1/5"].append("21:00:00:24:ff:4c:aa:77")
        self.refused("02-mds-port-shut", "lab-mds-a", {"interface": "fc1/5"}, "fc1/5", "NPV")

    def test_mds_storage_port_is_not_shut(self):
        self.lab.systems["lab-mds-a"].fc4["21:00:00:24:ff:4c:aa:01"] = "scsi-fcp:target"
        self.refused("02-mds-port-shut", "lab-mds-a", {"interface": "fc1/5"}, "fc1/5", "initiator")
        self.lab.systems["lab-mds-a"].fc4["21:00:00:24:ff:4c:aa:01"] = "scsi-fcp:both"
        self.refused("02-mds-port-shut", "lab-mds-a", {"interface": "fc1/5"}, "fc1/5", "initiator")

    def test_mds_array_port(self):
        """port_type=array: a lab storage port with its LIFs is shut, anything with an initiator is not."""
        mds = self.lab.systems["lab-mds-a"]
        P = {"interface": "fc1/5", "port_type": "array"}
        self.refused("02-mds-port-shut", "lab-mds-a", P, "fc1/5", "initiator")
        mds.flogi["fc1/5"].append("20:0a:00:a0:98:aa:bb:01")
        mds.fc4["21:00:00:24:ff:4c:aa:01"] = ""                      # the physical port: no FC4 feature
        self.refused("02-mds-port-shut", "lab-mds-a", P, "fc1/5", "initiator")
        mds.fc4["20:0a:00:a0:98:aa:bb:01"] = ""
        self.refused("02-mds-port-shut", "lab-mds-a", P, "fc1/5", "target")
        mds.fc4["20:0a:00:a0:98:aa:bb:01"] = "scsi-fcp:target"
        self.go("02-mds-port-shut", "break", "lab-mds-a", P, "fc1/5")
        self.assertTrue(mds.interfaces["fc1/5"]["admin_down"])

    def test_dot_segments_and_ranges_refused(self):
        for key, params in (("06-pflex-sdc-iops-limit", {"volume": "..", "sdc_ip": "10.0.0.41", "iops": "50"}),
                            ("06-pflex-sdc-iops-limit", {"volume": ".", "sdc_ip": "10.0.0.41", "iops": "50"}),
                            ("03-ontap-fc-lif-down", {"vserver": "lab_svm1", "lif": "lab_fc_lif1..lab_fc_lif9"}),
                            ("04-ontap-qos-throttle", {"vserver": "lab_svm1", "volume": "lab_vol1..lab_vol9", "iops": "100"}),
                            ("09-vc-vm-disk-iops-limit", {"vm": "gd-lab-vm01", "disk": "Hard disk 2; x", "iops": "50"}),
                            ("10-vc-vm-leftover-snapshot", {"vm": "gd-lab-vm01", "snapshot": "base"}),
                            ("07-ocp-pvc-wrong-sc", {"namespace": "gd-lab", "storageclass": "Thin", "pvc": "gd-a"})):
            with self.assertRaises(scenarios.Refused, msg=params):
                scenarios.validate(scenarios.BY_KEY[key], "break", params)

    def test_ontap_acts_only_on_the_record_with_the_exact_name(self):
        o = self.lab.systems["lab-ontap"]
        real = o.records

        def pattern_query(path, what):  # the system treated the name as a pattern and found another LIF
            recs = real(path.replace("name=lab_fc_lif1", "name=lab_fc_lif2"), what)
            return recs
        o.records = pattern_query
        self.refused("03-ontap-fc-lif-down", "lab-ontap", CASES["03-ontap-fc-lif-down"]["params"], "lab_fc_lif1", "לא נמצא")
        self.assertTrue(o.lif("lab_fc_lif2")["enabled"])

    def test_nvme_wrong_nqn_that_is_a_real_host_elsewhere(self):
        o = self.lab.systems["lab-ontap"]
        o.subsystems.append({"uuid": "sub-uuid-2", "name": "lab_sub2", "svm": "lab_svm1", "hosts": [scenarios.wrong_nqn(NQN)]})
        self.refused("05-ontap-nvme-hostnqn", "lab-ontap", CASES["05-ontap-nvme-hostnqn"]["params"], "lab_sub1", "host אמיתי")

    def test_nvme_host_with_authentication_is_refused(self):
        self.lab.systems["lab-ontap"].host_detail[NQN] = {"dh_hmac_chap": {"mode": "bidirectional"}}
        self.refused("05-ontap-nvme-hostnqn", "lab-ontap", CASES["05-ontap-nvme-hostnqn"]["params"], "lab_sub1", "DH-HMAC-CHAP")

    def test_nvme_restore_puts_back_host_priority(self):
        o, case = self.lab.systems["lab-ontap"], CASES["05-ontap-nvme-hostnqn"]
        o.host_detail[NQN] = {"priority": "high"}
        self.go("05-ontap-nvme-hostnqn", "break", "lab-ontap", case["params"], case["confirm"])
        self.assertTrue(case["broken"](self.lab))
        self.go("05-ontap-nvme-hostnqn", "restore", "lab-ontap", None, case["confirm"])
        self.assertTrue(case["restored"](self.lab))
        self.assertEqual(o.host_detail[NQN].get("priority"), "high")

    def test_no_psp_runner_and_one_powermax_runner(self):
        self.assertEqual(scenarios.BY_KEY["09-vc-vm-disk-iops-limit"].kind, "vcenter")
        self.assertEqual([s.key for s in scenarios.ALL if s.kind == "pmax"], ["11-pmax-sg-host-io-limit"])
        self.assertFalse([s.key for s in scenarios.ALL if "psp" in s.key])

if __name__ == "__main__":
    unittest.main()


class DenyMatchTest(unittest.TestCase):
    def test_plain_word_matches_inside_value_and_globs_match_whole_value(self):
        from onboarding.gameday import runner
        orig = runner.deny_list
        try:
            runner.deny_list = lambda: ["prod", "*.corp.local", "esx-p??"]
            self.assertEqual(runner._denied(["lab-PROD-01"]), "prod")
            self.assertEqual(runner._denied(["vc1.corp.local"]), "*.corp.local")
            self.assertIsNone(runner._denied(["vc1.corp.local.lab"]))
            self.assertEqual(runner._denied(["esx-p01"]), "esx-p??")
            self.assertIsNone(runner._denied(["esx-p001"]))
            self.assertIsNone(runner._denied(["lab-mds-a", "", None]))
        finally:
            runner.deny_list = orig

