import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { simModel, PLACEMENT, FAULT_SET } from "./model.mjs";

describe("powerflex gen1 model", () => {
  it("every chunk has its two copies in different fault sets", () => {
    for (const [p, s] of Object.values(PLACEMENT)) assert.notEqual(FAULT_SET[p], FAULT_SET[s]);
  });
  it("write goes to primary then secondary: 4 hops, 2 copies", () => {
    const s = simModel({ chunk: 1, op: 1 }, "normal");
    assert.deepEqual(s.writeTargets, [1, 4]);
    assert.equal(s.hops, 4);
    assert.equal(s.copies, 2);
  });
  it("read touches only the primary", () => {
    const s = simModel({ chunk: 3, op: 0 }, "normal");
    assert.equal(s.primary, 5);
    assert.equal(s.hops, 2);
  });
  it("sds-01 down: chunk 1 served by sds-04 alone, rebuilt to another fault set", () => {
    const s = simModel({ chunk: 1, op: 1 }, "sdsdown");
    assert.equal(s.primary, 4);
    assert.equal(s.copies, 1);
    assert.equal(s.rebuildTo, 1 === s.rebuildTo ? -1 : s.rebuildTo);
    assert.notEqual(FAULT_SET[s.rebuildTo], FAULT_SET[4]);
    assert.notEqual(s.rebuildTo, 1);
    assert.equal(s.rebuildTo, 2);
  });
  it("sds-03 down: chunk 2 served by sds-06, rebuilt on sds-01", () => {
    const s = simModel({ chunk: 2, op: 1, failedSds: 3 }, "normal");
    assert.equal(s.primary, 6);
    assert.equal(s.rebuildTo, 1);
    assert.equal(s.hops, 2);
  });
  it("failed SDS that holds no copy of the chunk changes nothing for it", () => {
    const s = simModel({ chunk: 1, failedSds: 6 }, "normal");
    assert.equal(s.copies, 2);
  });
  it("exposure: no I/O before the datastore exists", () => {
    assert.equal(simModel({ exposed: 2 }).ioActive, false);
    assert.equal(simModel({ exposed: 2 }).mapped, true);
    assert.equal(simModel({ exposed: 4 }).ioActive, true);
  });
  it("MDM failover keeps I/O going", () => {
    const s = simModel({ mdmFail: 1 }, "normal");
    assert.equal(s.primaryMdm, "mdm-2");
    assert.equal(s.ioContinues, true);
  });
});
