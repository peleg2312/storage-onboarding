import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { simModel, hostPaths, LUNS } from "./model.mjs";

describe("vmware storage model (vCenter view)", () => {
  it("healthy: every host sees the device with 4 paths, 2 Active (I/O) and 2 Active", () => {
    const s = simModel({}, "healthy");
    assert.equal(s.hostsSeeing, 3);
    for (const h of s.hosts) {
      assert.equal(h.pathCount, 4);
      assert.equal(h.ioPaths, 2);
      assert.equal(h.deadPaths, 0);
    }
    assert.equal(s.activePaths, 2);
    assert.equal(s.datastoreHosts, 3);
    assert.equal(s.vmsRunning, 3);
    assert.equal(s.rdmVm, "lnx-lab01");
  });

  it("runtime names follow vmhbaN:C0:Tn:Ln and Active (I/O) goes to node-01", () => {
    const p = hostPaths(12, 1);
    assert.deepEqual(p.map((x) => x.runtime), ["vmhba1:C0:T0:L12", "vmhba1:C0:T1:L12", "vmhba2:C0:T0:L12", "vmhba2:C0:T1:L12"]);
    assert.deepEqual(p.filter((x) => x.status === "Active (I/O)").map((x) => x.node), ["node-01", "node-01"]);
  });

  it("no rescan: no host sees anything even though the array mapped the LUNs", () => {
    const s = simModel({ stage: 0 }, "healthy");
    assert.equal(s.hostsSeeing, 0);
    assert.equal(s.pathCount, 0);
    assert.equal(s.datastore, false);
  });

  it("rescan of one host only: the other hosts do not see the device", () => {
    const s = simModel({ stage: 1 }, "partial");
    assert.equal(s.stage, 1);
    assert.equal(s.hostsSeeing, 1);
    assert.equal(s.hosts[0].pathCount, 4);
    assert.equal(s.hosts[1].pathCount, 0);
    assert.equal(s.hosts[2].devices, 0);
    const fixed = simModel({ stage: 1, rescanAll: 1 }, "partial");
    assert.equal(fixed.hostsSeeing, 3);
    assert.equal(fixed.deviceVisibleAll, true);
  });

  it("fabric A down: vmhba1 paths Dead, 2 paths left, VMs keep running", () => {
    const s = simModel({ fabricA: 0 }, "healthy");
    assert.equal(s.pathCount, 4);
    assert.equal(s.deadPaths, 2);
    assert.equal(s.alivePaths, 2);
    assert.equal(s.ioPaths, 1);
    assert.ok(s.hosts[0].paths.filter((p) => p.status === "Dead").every((p) => p.hba === "vmhba1"));
    assert.equal(s.vmsRunning, 3);
    assert.equal(s.datastoreHosts, 3);
  });

  it("NAA is 600a0980 plus the serial in ASCII hex", () => {
    for (const l of LUNS) {
      assert.equal(l.naa, "naa.600a0980" + Buffer.from(l.serial, "ascii").toString("hex"));
      assert.equal(l.naa.length - 4, 32);
    }
  });

  it("stage order: datastore before VMs before the pRDM", () => {
    assert.equal(simModel({ stage: 1 }).datastore, false);
    assert.equal(simModel({ stage: 2 }).datastoreHosts, 3);
    assert.equal(simModel({ stage: 2 }).vmsRunning, 0);
    assert.equal(simModel({ stage: 3 }).vmsRunning, 3);
    assert.equal(simModel({ stage: 3 }).rdm, false);
    assert.equal(simModel({ stage: 4 }).rdm, true);
  });

  it("is deterministic and tolerates bad input", () => {
    assert.deepEqual(simModel({ fabricA: 1 }, "x"), simModel({ fabricA: 1 }, "healthy"));
    const s = simModel({ fabricA: Number.NaN, stage: Infinity, rescanAll: "z" }, "healthy");
    assert.equal(s.fabricA, 1);
    assert.equal(s.rescanAll, 1);
  });
});
