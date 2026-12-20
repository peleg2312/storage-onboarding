import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { simModel } from "./model.mjs";

describe("fc login model", () => {
  it("healthy: 2 initiators x 2 targets = 4 paths, both fabrics", () => {
    const s = simModel({}, "healthy");
    assert.equal(s.pathCount, 4);
    assert.equal(s.pathsA, 2);
    assert.equal(s.pathsB, 2);
    assert.equal(s.fabricsWithPaths, 2);
    assert.equal(s.fcidA, "0x150040");
    assert.equal(s.B.fcid, "0x160040");
    assert.equal(s.lunVisible, true);
  });

  it("login order: nothing is skipped and paths appear only after SCSI discovery", () => {
    const at = (stage) => simModel({ stage }, "healthy");
    assert.equal(at(0).A.link, false);
    assert.equal(at(1).A.link, true);
    assert.equal(at(1).flogiA, false);
    assert.equal(at(2).flogiA, true);
    assert.equal(at(2).A.registered, false);
    assert.equal(at(3).A.registered, true);
    assert.equal(at(3).A.scr, true);
    assert.equal(at(3).targetsA, 0);
    assert.equal(at(4).targetsA, 2);
    assert.equal(at(4).plogiA, 0);
    assert.equal(at(5).plogiA, 2);
    assert.equal(at(5).prliA, 0);
    assert.equal(at(6).prliA, 2);
    assert.equal(at(6).pathCount, 0);
    assert.equal(at(7).pathCount, 4);
  });

  it("the array ports are in the FLOGI table before the host", () => {
    assert.equal(simModel({ stage: 1 }, "healthy").A.flogiCount, 2);
    assert.equal(simModel({ stage: 2 }, "healthy").A.flogiCount, 3);
  });

  it("port down on fabric A: no FLOGI there, fabric B keeps 2 paths", () => {
    const s = simModel({ linkA: 0 }, "healthy");
    assert.equal(s.flogiA, false);
    assert.equal(s.fcidA, "none");
    assert.equal(s.stopA, "link");
    assert.equal(s.pathsA, 0);
    assert.equal(s.pathsB, 2);
    assert.equal(s.pathCount, 2);
    assert.equal(s.lunVisible, true);
  });

  it("zone missing on fabric A: FLOGI and registration ok, 0 targets, no PLOGI", () => {
    const s = simModel({}, "nozone");
    assert.equal(s.flogiA, true);
    assert.equal(s.A.registered, true);
    assert.equal(s.targetsA, 0);
    assert.equal(s.plogiA, 0);
    assert.equal(s.prliA, 0);
    assert.equal(s.stopA, "zoning");
    assert.equal(s.pathCount, 2);
    const fixed = simModel({ zoneA: 1 }, "nozone");
    assert.equal(fixed.pathCount, 4);
  });

  it("no masking: targets logged in, but REPORT LUNS returns no LUN", () => {
    const s = simModel({ masking: 0 }, "healthy");
    assert.equal(s.prliA, 2);
    assert.equal(s.pathCount, 0);
    assert.equal(s.stopA, "masking");
  });

  it("is deterministic and tolerates bad input", () => {
    assert.deepEqual(simModel({ linkA: 1 }, "x"), simModel({ linkA: 1 }, "healthy"));
    const s = simModel({ stage: Number.NaN, linkA: Infinity }, "healthy");
    assert.equal(s.stage, 7);
    assert.equal(s.linkA, 1);
    assert.equal(simModel({ stage: 99 }).stage, 7);
  });
});
