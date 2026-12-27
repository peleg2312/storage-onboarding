"""Record the REAL game day output for the static demo.

Runs the real server in-process (tests/helpers.py) with GAMEDAY_APPLY_ENABLED=true and the
in-memory fake lab (tests/fakelab.py) as the driver factory, so nothing is contacted. For each of
the scenarios it records the real dry-run plans and the real break and restore apply logs,
turns them into templates (the parameter values, target name, URL and identity become ⟦tokens⟧),
checks that filling the templates with the recorded values gives back the exact real output (and,
for the scenarios in ALT, that they also give the real output for other values, run on a fresh lab),
and writes src/gameday-data.js as window.ONB_GAMEDAY.

    python3 tools/dump_gameday.py
"""
import itertools
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "src", "gameday-data.js")
SYS = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "system")
sys.path.insert(0, os.path.join(SYS, "tests"))
sys.path.insert(0, os.path.join(SYS, "app"))

import helpers  # noqa: E402

DATA = helpers.fresh_data_dir()
os.environ["GAMEDAY_APPLY_ENABLED"] = "true"

import fakelab  # noqa: E402
from onboarding.gameday import drivers, runner, scenarios  # noqa: E402

NQN = "nqn.2014-08.org.nvmexpress:uuid:4c4c4544-0031-3910-8031-b4c04f4a3333"

# The demo's lab targets (also used by the demo seed). Identities are what the fakes report.
TARGETS = [
    dict(name="lab-mds-a", kind="mds", base_url="https://mds-lab-a.example.internal", identity="mds-lab-a",
         secret_ref="gd-lab-mds-a", options={},
         allowed_objects=["vsan=20", "zone=z_esx0*", "member=esx01_*", "member=pmax_*", "member=lab_*", "member=21:00:00:24:ff:4c:aa:0?",
                          "interface=fc1/5", "interface=fc1/1", "interface=fc1/9"]),
    dict(name="lab-ontap", kind="ontap", base_url="https://ontap-lab.example.internal", identity="lab-cluster1",
         secret_ref="gd-lab-ontap", options={},
         allowed_objects=["vserver=lab_svm1", "lif=lab_fc_lif1", "volume=lab_vol1", "subsystem=lab_sub1",
                          "host_nqn=nqn.2014-08.org.nvmexpress:uuid:*"]),
    dict(name="lab-pflex", kind="pflex", base_url="https://pflex-lab.example.internal", identity="4a54d0d4c1f2a10f",
         secret_ref="gd-lab-pflex", options={"auth": "pfmp"}, allowed_objects=["volume=lab_vol1", "sdc_ip=10.0.0.41"]),
    dict(name="lab-pmax", kind="pmax", base_url="https://unisphere-lab.example.internal:8443", identity="000197900123",
         secret_ref="gd-lab-pmax", options={"sid": "000197900123", "api_version": "100"},
         allowed_objects=["storage_group=gd_lab_*"]),
    dict(name="lab-ocp", kind="ocp", base_url="https://api.ocp-lab.example.internal:6443",
         identity="0b9d1c8e-4f7a-4e1b-9a3c-2d5e6f708192", secret_ref="gd-lab-ocp", options={},
         allowed_objects=["namespace=gd-lab", "pvc=gd-*"]),
    dict(name="lab-vcenter", kind="vcenter", base_url="https://vcenter-lab.example.internal",
         identity="5a7e1f1e-0b1c-4f3e-9d7a-1c2b3d4e5f60", secret_ref="gd-lab-vcenter", options={},
         allowed_objects=["vm=gd-lab-vm*", "disk=Hard disk *", "snapshot=gd-*"]),
]
BY_KIND = {t["kind"]: t for t in TARGETS}

# realistic values that work against the fake lab (same as tests/test_gameday.py)
DEFAULTS = {
    "01-mds-zone-member": {"vsan": "20", "zone": "z_esx02_pmax", "member_type": "fcalias", "member": "lab_esx02_hba1"},
    "02-mds-port-shut": {"interface": "fc1/5", "port_type": "array"},
    "03-ontap-fc-lif-down": {"vserver": "lab_svm1", "lif": "lab_fc_lif1"},
    "04-ontap-qos-throttle": {"vserver": "lab_svm1", "volume": "lab_vol1", "iops": "100"},
    "05-ontap-nvme-hostnqn": {"vserver": "lab_svm1", "subsystem": "lab_sub1", "host_nqn": NQN},
    "06-pflex-sdc-iops-limit": {"volume": "lab_vol1", "sdc_ip": "10.0.0.41", "iops": "50"},
    "07-ocp-pvc-wrong-sc": {"namespace": "gd-lab", "storageclass": "gd-powerflex-immediate", "pvc": "gd-app-data"},
    "08-ocp-pvc-access-mode": {"namespace": "gd-lab", "storageclass": "gd-powerflex-immediate", "pvc": "gd-shared-data",
                               "access_mode": "ReadWriteMany"},
    "09-vc-vm-disk-iops-limit": {"vm": "gd-lab-vm01", "disk": "Hard disk 2", "iops": "50"},
    "10-vc-vm-leftover-snapshot": {"vm": "gd-lab-vm01", "snapshot": "gd-before-patch"},
    "11-pmax-sg-host-io-limit": {"storage_group": "gd_lab_sg1", "iops": "300"},
}
# other values the fake lab accepts: the templates filled with these must give the real output too, so the demo
# is right when the manager types something else (another IOPS, the other access mode, a size, another name)
ALT = {
    "04-ontap-qos-throttle": {"vserver": "lab_svm1", "volume": "lab_vol1", "iops": "250"},
    "06-pflex-sdc-iops-limit": {"volume": "lab_vol1", "sdc_ip": "10.0.0.41", "iops": "75"},
    "07-ocp-pvc-wrong-sc": {"namespace": "gd-lab", "storageclass": "gd-powerflex-immediate", "pvc": "gd-web-logs",
                            "size": "2Gi"},
    "08-ocp-pvc-access-mode": {"namespace": "gd-lab", "storageclass": "gd-powerflex-immediate", "pvc": "gd-ro-data",
                               "access_mode": "ReadOnlyMany", "size": "5Gi"},
    "09-vc-vm-disk-iops-limit": {"vm": "gd-lab-vm01", "disk": "Hard disk 2", "iops": "120"},
    "10-vc-vm-leftover-snapshot": {"vm": "gd-lab-vm01", "snapshot": "gd-pre-upgrade"},
    "11-pmax-sg-host-io-limit": {"storage_group": "gd_lab_sg1", "iops": "1500"},
}
# what the scenario puts in when an optional value is left empty (OcpPvc._body: size or "1Gi")
FILL_DEFAULTS = {"07-ocp-pvc-wrong-sc": {"size": "1Gi"}, "08-ocp-pvc-access-mode": {"size": "1Gi"}}
PLAN_CHOICES = {"port_type"}   # 02: an array port and a host port have different guards
# values that a name is derived from: wrong_nqn(host_nqn) and misspell(storageclass)
DERIVED = {"@wrong_nqn": ("host_nqn", scenarios.wrong_nqn), "@wrong_sc": ("storageclass", scenarios.misspell)}
# a VM's files are named after it ("gd-lab-vm01/gd-lab-vm01_1.vmdk"): replace the name there too
PLAIN = {"vm"}


def tok(name):
    return "\u27e6%s\u27e7" % name


def fill(text, values):
    for k, v in values.items():
        text = text.replace(tok(k), v)
    return text


def tokenize(text, repl):
    """repl: [(value, token, plain)]; a value is replaced only where it is not part of a longer word,
    unless plain (then everywhere)."""
    for value, t, plain in repl:
        if not value:
            continue
        if plain:
            text = text.replace(value, t)
        else:
            text = re.sub(r"(?<![A-Za-z0-9_])%s(?![A-Za-z0-9_])" % re.escape(value), lambda m: t, text)
    return text


def derived(params):
    return {k: f(params[src]) for k, (src, f) in DERIVED.items() if params.get(src)}


def all_vals(key, t, params):
    vals = dict(FILL_DEFAULTS.get(key, {}))
    vals.update(params)
    vals.update(derived(params))
    vals.update({"@target": t["name"], "@url": t["base_url"], "@identity": t["identity"],
                 "@confirm": params.get(scenarios.BY_KEY[key].confirm, "")})
    return vals


def run_real(mentor, tid, key, params):
    """Real dry run and apply of break, then of restore. Returns {action: (plan output, apply output)}."""
    sc = scenarios.BY_KEY[key]
    real = {}
    for action in ("break", "restore"):
        st, dr = mentor.post("/api/gameday/plan", {"scenario": key, "action": action, "target_id": tid[sc.kind],
                                                   "params": params if action == "break" else {}})
        assert st == 200 and dr["status"] == "ok", (key, action, dr)
        st, ap = mentor.post("/api/gameday/apply", {"dry_run_id": dr["id"], "confirm": dr["confirm_value"]})
        assert st == 200, (key, action, ap)
        ap = helpers.wait_run(mentor, ap["id"])
        assert ap["status"] == "ok", (key, action, json.dumps(ap["output"], ensure_ascii=False, indent=1))
        real[action] = (dr["output"], ap["output"])
    return real


def check(key, rec, head_tpl, tail_tpl, t, params, real):
    """The templates filled with these values give exactly the real plan and apply output."""
    sc = scenarios.BY_KEY[key]
    vals = all_vals(key, t, params)
    present = ",".join(sorted(x["name"] for x in sc.params if not x["required"] and params.get(x["name"])))
    for action in ("break", "restore"):
        want = [[x["k"], x["t"]] for x in real[action][0]]
        got = [["info", fill(head_tpl, vals)]] + [[k, fill(x, vals)] for k, x in rec["plan"][action][present]] + \
              [["info", fill(tail_tpl, vals)]]
        assert got == want, (key, action, params, got, want)
        lines, tpl = real[action][1], rec["apply"][action]
        assert len(lines) == len(tpl), (key, action, params, len(lines), len(tpl))
        for ln, x in zip(lines, tpl):
            assert x["k"] == ln["k"], (key, action, params, x["k"], ln["k"])
            assert fill(x["t"], vals) == ln["t"], (key, action, params, fill(x["t"], vals), ln["t"])
            assert fill(x.get("d", ""), vals) == ln.get("d", ""), (key, action, params, fill(x.get("d", ""), vals), ln.get("d"))


def plan_choices(sc, p):
    """Values for the choices whose plan text depends on the value (a token would match no branch)."""
    return {x["name"]: x["example"] for x in sc.params if x["name"] in PLAN_CHOICES and x["name"] in p}


def choice_changes_plan(sc, p):
    """The other values of those choices, each with a plan variant of its own."""
    return [(x["name"], c) for x in sc.params if x["name"] in PLAN_CHOICES and x["name"] in p
            for c in x["choices"] if c != x["example"]]


def new_lab():
    lab = fakelab.Lab()
    for t in TARGETS:
        lab.add(t["name"], fakelab.FAKES[t["kind"]](t["identity"]))
    # one more zone the team's way: two fcaliases, one init and one target
    mds = lab.systems[BY_KIND["mds"]["name"]]
    mds.fcaliases.update({"lab_esx02_hba1": ["21:00:00:24:ff:4c:aa:02"]})
    mds.zones[("20", "z_esx02_pmax")] = [("fcalias", "lab_esx02_hba1", "init"), ("fcalias", "lab_pmax_1d5", "target")]
    mds._activate("20")
    # fc1/5 is a NetApp port in the demo's lab, as in the real one: the physical port and one LIF
    mds.fc4[mds.flogi["fc1/5"][0]] = ""
    mds.flogi["fc1/5"] = mds.flogi["fc1/5"] + ["20:0a:00:a0:98:aa:bb:01"]
    mds.fc4["20:0a:00:a0:98:aa:bb:01"] = "scsi-fcp:target"
    runner.driver_factory = lab.factory
    return lab


def main():
    srv = helpers.Server(DATA)
    try:
        admin = helpers.admin_client(srv.base)
        mentor = admin   # the manager is the one who runs game day (the mentor role is gone)
        tid = {}
        for t in TARGETS:
            st, b = admin.post("/api/admin/targets", dict(t, allowed_objects="\n".join(t["allowed_objects"])))
            assert st == 200, (st, b)
            tid[t["kind"]] = b["id"]
        new_lab()
        st, tg = admin.get("/api/admin/targets")
        st, g = mentor.get("/api/gameday")
        assert st == 200 and g["apply_enabled"]
        kinds = {sc["kind"] for sc in g["scenarios"]}
        assert kinds == set(BY_KIND) == {k["kind"] for k in tg["kinds"]}, (kinds, set(BY_KIND), tg["kinds"])
        assert set(DEFAULTS) == set(scenarios.BY_KEY), sorted(set(DEFAULTS) ^ set(scenarios.BY_KEY))

        out = {"generated_by": "tools/dump_gameday.py", "targets": TARGETS, "kinds": tg["kinds"],
               "secrets_dir": tg["secrets_dir"], "scenarios": [], "templates": {}}
        head_tpl = tail_tpl = None
        for pub in g["scenarios"]:
            key = pub["key"]
            sc = scenarios.BY_KEY[key]
            t = BY_KIND[sc.kind]
            pub = {k: v for k, v in pub.items() if k != "task_title"}  # the demo reads task titles from the content
            out["scenarios"].append(pub)
            params = DEFAULTS[key]
            rec = {"defaults": params}
            if key in FILL_DEFAULTS:
                rec["fill_defaults"] = FILL_DEFAULTS[key]
            real = run_real(mentor, tid, key, params)
            # ---- runner's own first and last plan lines (same for every scenario)
            plan_out = real["break"][0]
            h = plan_out[0]["t"].replace(t["base_url"], tok("@url")).replace(t["name"], tok("@target"))
            tl = plan_out[-1]["t"].replace(params[sc.confirm], tok("@confirm"))
            assert head_tpl in (None, h) and tail_tpl in (None, tl), (h, tl)
            head_tpl, tail_tpl = h, tl
            # ---- the scenario's own plan lines, from sc.plan() with tokens for every value
            optional = [x["name"] for x in sc.params if not x["required"]]
            rec["plan"] = {}
            for action in ("break", "restore"):
                variants = {}
                for n in range(len(optional) + 1):
                    for present in itertools.combinations(optional, n):
                        p = {x["name"]: tok(x["name"]) for x in sc.params if x["required"] or x["name"] in present}
                        for name in choice_changes_plan(sc, p):
                            # port_type=host has its own plan text; the plain variant is the default choice's
                            p2 = dict(p, **{name[0]: name[1]})
                            variants[",".join(sorted(present)) + "|%s=%s" % name] = [[k, x] for k, x in sc.plan(action, p2)]
                        p.update(plan_choices(sc, p))
                        lines = sc.plan(action, p)
                        # a name derived from a value (wrong_nqn, misspell) was computed from the token itself
                        for dk, (src, f) in DERIVED.items():
                            if src in p:
                                w = f(tok(src))
                                lines = [(k, x.replace(w, tok(dk))) for k, x in lines]
                        variants[",".join(sorted(present))] = [[k, x] for k, x in lines]
                rec["plan"][action] = variants
            # ---- apply logs as templates
            vals = all_vals(key, t, params)
            repl = [(t["base_url"], tok("@url"), False), (t["identity"], tok("@identity"), False),
                    (t["name"], tok("@target"), False)]
            repl += [(v, tok(k), False) for k, v in derived(params).items()]
            choice = {x["name"] for x in sc.params if x.get("choices")}
            pv = sorted(dict(FILL_DEFAULTS.get(key, {}), **params).items(), key=lambda kv: -len(kv[1]))
            rec["apply"] = {}
            for action in ("break", "restore"):
                lines = real[action][1]
                tpl = []
                for ln in lines:
                    item = {"k": ln["k"], "t": tokenize(ln["t"], repl + [(v, tok(k), k in PLAIN) for k, v in pv])}
                    if "d" in ln:
                        item["d"] = tokenize(ln["d"], repl + [(v, tok(k), k in PLAIN) for k, v in pv if k not in choice])
                    tpl.append(item)
                rec["apply"][action] = tpl
            check(key, rec, head_tpl, tail_tpl, t, params, real)
            assert all(tok("@") not in fill(x["t"] + x.get("d", ""), vals) and "\u27e6" not in fill(x["t"] + x.get("d", ""), vals)
                       for a in rec["apply"].values() for x in a), key
            out["templates"][key] = rec
            print("%-28s break %2d / restore %2d apply lines, plan variants %d: ok"
                  % (key, len(rec["apply"]["break"]), len(rec["apply"]["restore"]), len(rec["plan"]["break"])))

        # ---- other values, on a fresh lab: the same templates must give the real output for them too
        new_lab()
        for key, params in ALT.items():
            sc = scenarios.BY_KEY[key]
            check(key, out["templates"][key], head_tpl, tail_tpl, BY_KIND[sc.kind], params, run_real(mentor, tid, key, params))
            print("%-28s other values %s: ok" % (key, json.dumps(params, ensure_ascii=False)))

        out["plan_head"], out["plan_tail"] = head_tpl, tail_tpl
        out["kind_labels"] = drivers.KIND_LABELS
        js = ("/* Generated by tools/dump_gameday.py from the real gameday/scenarios.py and runner.py output\n"
              "   against tests/fakelab.py. Do not edit by hand. */\nwindow.ONB_GAMEDAY = " +
              json.dumps(out, ensure_ascii=False, indent=1) + ";\n")
        with open(OUT, "w", encoding="utf-8") as f:
            f.write(js)
        print("wrote %s: %d scenarios, %d bytes" % (OUT, len(out["scenarios"]), len(js.encode())))
    finally:
        srv.stop()


if __name__ == "__main__":
    main()
