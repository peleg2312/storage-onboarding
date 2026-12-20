import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { simModel, LAST_STAGE } from "./model.mjs";

describe("csi object order model", () => {
  it("WFFC: PVC stays Pending through pod scheduling, Bound only once the PV exists", () => {
    assert.equal(simModel({ stage: 0 }).pvcStatus, "—");
    assert.equal(simModel({ stage: 1 }).pvcStatus, "Pending");
    assert.equal(simModel({ stage: 1 }).event, "WaitForFirstConsumer");
    const sel = simModel({ stage: 2 });
    assert.equal(sel.pvcStatus, "Pending");
    assert.equal(sel.nodeSelected, true);
    assert.equal(sel.arrayVolume, false);
    const cv = simModel({ stage: 3 });
    assert.equal(cv.arrayVolume, true);
    assert.equal(cv.pvExists, false);
    assert.equal(cv.pvcStatus, "Pending");
    assert.equal(simModel({ stage: 4 }).pvcStatus, "Bound");
  });

  it("objects appear in the real order", () => {
    const keys = ["pvcExists", "nodeSelected", "arrayVolume", "pvExists", "vaExists", "attached", "staged", "published"];
    for (let s = 0; s <= LAST_STAGE; s++) {
      const m = simModel({ stage: s });
      keys.forEach((k, i) => assert.equal(m[k], s >= i + 1, `${k} at stage ${s}`));
    }
  });

  it("VolumeAttachment exists before ControllerPublish and is attached only after it", () => {
    const va = simModel({ stage: 5 });
    assert.equal(va.vaExists, true);
    assert.equal(va.vaAttached, "false");
    assert.equal(va.mapped, false);
    assert.equal(va.podStatus, "ContainerCreating");
    const pub = simModel({ stage: 6 });
    assert.equal(pub.vaAttached, "true");
    assert.equal(pub.mapped, true);
  });

  it("healthy run ends with a running pod and an xfs mount", () => {
    const s = simModel({}, "pflex");
    assert.equal(s.podStatus, "Running");
    assert.equal(s.mkfs, true);
    assert.equal(s.driverName, "csi-vxflexos.dellemc.com");
  });

  it("raw block: staged and running, but no mkfs", () => {
    const s = simModel({ block: 1 }, "pflex");
    assert.equal(s.running, true);
    assert.equal(s.mkfs, false);
    assert.equal(s.volumeMode, "Block");
  });

  it("SDC not connected: VA exists, attach fails, pod stuck in ContainerCreating", () => {
    const s = simModel({}, "sdcdown");
    assert.equal(s.vaExists, true);
    assert.equal(s.attached, false);
    assert.equal(s.attachFailed, true);
    assert.equal(s.staged, false);
    assert.equal(s.podStatus, "ContainerCreating");
    assert.equal(s.event, "FailedAttachVolume");
    // the failure does not show before ControllerPublish
    const early = simModel({ stage: 5 }, "sdcdown");
    assert.equal(early.attachFailed, false);
    // reconnecting the SDC lets the flow finish
    assert.equal(simModel({ sdc: 1 }, "sdcdown").podStatus, "Running");
  });

  it("trident: same order, ONTAP objects, no SDC", () => {
    const s = simModel({ sdc: 0 }, "trident");
    assert.equal(s.driverName, "csi.trident.netapp.io");
    assert.equal(s.sdc, 1);
    assert.equal(s.podStatus, "Running");
    assert.match(s.publishWhat, /host NQN/);
  });

  it("is deterministic and tolerates bad input", () => {
    assert.deepEqual(simModel({ stage: 3 }, "x"), simModel({ stage: 3 }, "pflex"));
    const s = simModel({ stage: Number.NaN, sdc: Infinity, block: "y" }, "pflex");
    assert.equal(s.stage, LAST_STAGE);
    assert.equal(s.sdc, 1);
    assert.equal(s.block, 0);
  });
});
