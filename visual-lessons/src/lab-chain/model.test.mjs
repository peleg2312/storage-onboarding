import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { simModel } from "./model.mjs";

describe("lab chain model", () => {
  it("healthy: NetApp 4 paths (2 AO + 2 ANO), PowerMax 4 active, pod Running", () => {
    const s = simModel({}, "healthy");
    assert.equal(s.ntapCount, 4);
    assert.equal(s.ntapAO, 2);
    assert.equal(s.ntapANO, 2);
    assert.deepEqual(s.ntapPaths.filter((p) => p.state === "AO").map((p) => p.id), ["n1a", "n1b"]);
    assert.equal(s.pmaxCount, 4);
    assert.ok(s.pmaxPaths.every((p) => p.state === "active"));
    assert.equal(s.rdmDisk, true);
    assert.equal(s.podPhase, "Running");
    assert.equal(s.vaAttached, true);
  });

  it("zone missing on fabric A: each array keeps its 2 fabric B paths", () => {
    const s = simModel({}, "zoneMissing");
    assert.equal(s.ntapCount, 2);
    assert.equal(s.ntapAO, 1);
    assert.equal(s.pmaxCount, 2);
    assert.ok(s.ntapPaths.filter((p) => p.fabric === "A").every((p) => p.state === "dead"));
    assert.equal(s.ntapDsOK, true);
    assert.equal(s.pmaxDsOK, true);
    assert.equal(s.podRunning, true);
  });

  it("igroup without the host WWPNs: NetApp chain stops, PowerMax untouched", () => {
    const s = simModel({ igroup: 0 }, "healthy");
    assert.equal(s.ntapCount, 0);
    assert.equal(s.ntapDsOK, false);
    assert.equal(s.rdmDisk, false);
    assert.equal(s.pmaxCount, 4);
    assert.equal(s.zonedA, true);
  });

  it("SDC not connected: PVC bound, VolumeAttachment created, volume never reaches the node", () => {
    const s = simModel({}, "sdcDown");
    assert.equal(s.pvcPhase, "Bound");
    assert.equal(s.vaCreated, true);
    assert.equal(s.vaAttached, false);
    assert.equal(s.podPhase, "ContainerCreating");
    assert.equal(s.ntapCount, 4);
    assert.equal(simModel({ sdc: 1 }, "sdcDown").podPhase, "Running");
  });

  it("exposure order: no paths before rescan, no pod before the PVC", () => {
    assert.equal(simModel({ stage: 2 }, "healthy").ntapCount, 0);
    assert.equal(simModel({ stage: 3 }, "healthy").pmaxCount, 0);
    const r = simModel({ stage: 4 }, "healthy");
    assert.equal(r.ntapCount, 4);
    assert.equal(r.ntapDatastore, false);
    assert.equal(r.podPhase, "ContainerCreating");
    assert.equal(simModel({ stage: 2 }, "healthy").podPhase, "none");
    assert.equal(simModel({ stage: 0 }, "healthy").scExists, false);
  });

  it("is deterministic and tolerates bad input", () => {
    assert.deepEqual(simModel({ zoneA: 1 }, "x"), simModel({ zoneA: 1 }, "healthy"));
    const s = simModel({ zoneA: Number.NaN, stage: Infinity, view: "a" }, "healthy");
    assert.equal(s.zoneA, 1);
    assert.equal(s.stage, 5);
    assert.equal(s.view, 0);
  });
});
