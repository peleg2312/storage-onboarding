import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { simModel } from "./model.mjs";

describe("netapp FC path model", () => {
  it("healthy: 4 paths, 2 optimized through node-01", () => {
    const s = simModel({}, "healthy");
    assert.equal(s.pathCount, 4);
    assert.equal(s.optimized, 2);
    assert.equal(s.nonOptimized, 2);
    assert.equal(s.ownerName, "node-01");
    assert.deepEqual(s.paths.filter((p) => p.state === "AO").map((p) => p.id), ["n1a", "n1b"]);
  });

  it("host WWPN missing from igroup: zoning alone shows no LUN", () => {
    const s = simModel({}, "missing");
    assert.equal(s.pathCount, 0);
    assert.equal(s.lunVisible, false);
    assert.ok(s.paths.every((p) => p.fabricUp && p.lifUp));
  });

  it("fabric A down: only fabric B paths, one optimized", () => {
    const s = simModel({ fabricA: 0 }, "healthy");
    assert.equal(s.pathCount, 2);
    assert.equal(s.optimized, 1);
  });

  it("takeover: node-01 LIFs down, node-02 owns the LUN, its paths optimized", () => {
    const s = simModel({ takeover: 1 }, "healthy");
    assert.equal(s.pathCount, 2);
    assert.equal(s.optimized, 2);
    assert.equal(s.ownerName, "node-02");
  });

  it("takeover plus fabric A down leaves a single optimized path", () => {
    const s = simModel({ takeover: 1, fabricA: 0 }, "healthy");
    assert.equal(s.pathCount, 1);
    assert.equal(s.optimized, 1);
    assert.deepEqual(s.paths.filter((p) => p.state !== "dead").map((p) => p.id), ["n2b"]);
  });

  it("exposure order: no paths before mapping and rescan", () => {
    assert.equal(simModel({ exposed: 3 }, "healthy").pathCount, 0);
    assert.equal(simModel({ exposed: 4 }, "healthy").pathCount, 0);
    const r = simModel({ exposed: 5 }, "healthy");
    assert.equal(r.pathCount, 4);
    assert.equal(r.reportingNodes, "node-01,node-02");
    assert.equal(simModel({ exposed: 6 }, "healthy").datastore, true);
  });

  it("is deterministic and tolerates bad input", () => {
    assert.deepEqual(simModel({ fabricA: 1 }, "x"), simModel({ fabricA: 1 }, "healthy"));
    const s = simModel({ fabricA: Number.NaN, takeover: Infinity }, "healthy");
    assert.equal(s.fabricA, 1);
  });
});
