import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { simModel } from "./model.mjs";

describe("powermax masking path model", () => {
  it("healthy: each host sees the device on 4 paths, all Active (I/O)", () => {
    const s = simModel({}, "healthy");
    assert.equal(s.esx01Paths, 4);
    assert.equal(s.esx02Paths, 4);
    assert.equal(s.pathCount, 8);
    assert.equal(s.activeIO, 8);
    assert.equal(s.esx01Fabrics, "A+B");
    assert.ok(s.paths.filter((p) => p.state !== "dead").every((p) => p.state === "Active (I/O)"));
    assert.equal(s.naa.startsWith("naa.60000970"), true);
  });

  it("zoning only reaches the ports of the vHBA's own fabric", () => {
    const s = simModel({}, "healthy");
    assert.equal(s.paths.length, 8);
    assert.ok(s.paths.every((p) => (p.fabric === "A" ? p.port.endsWith(":4") : p.port.endsWith(":5"))));
  });

  it("exposure order: nothing before the masking view and the rescan", () => {
    for (const ex of [0, 1, 2, 3, 4]) assert.equal(simModel({ exposed: ex }, "healthy").pathCount, 0, `ex ${ex}`);
    const mv = simModel({ exposed: 5 }, "healthy");
    assert.equal(mv.mvExists, true);
    assert.equal(mv.pathCount, 0);
    const r = simModel({ exposed: 6 }, "healthy");
    assert.equal(r.pathCount, 8);
    assert.equal(r.datastore, false);
    assert.equal(simModel({ exposed: 7 }, "healthy").datastore, true);
  });

  it("a WWPN missing from the IG: that vHBA gets no paths, the other fabric still works", () => {
    const s = simModel({}, "igMissing");
    assert.equal(s.esx01Paths, 4);
    assert.equal(s.esx02Paths, 2);
    assert.equal(s.esx02Fabrics, "A");
    // the missing vHBA is still logged in: zoning is fine, masking is not
    assert.ok(s.paths.filter((p) => p.host === "esx02" && p.fabric === "B").every((p) => p.loggedIn && !p.inIg));
    const none = simModel({ esx02Wwpns: 0 }, "igMissing");
    assert.equal(none.esx02Paths, 0);
    assert.equal(none.esx02Sees, false);
    assert.equal(simModel({ esx02Wwpns: 2 }, "igMissing").esx02Paths, 4);
  });

  it("PG on one director: losing that director loses the device", () => {
    const s = simModel({}, "oneDirector");
    assert.deepEqual(s.pgPorts, ["1D:4", "1D:5"]);
    assert.equal(s.pathCount, 0);
    assert.equal(simModel({ dir1Down: 0 }, "oneDirector").esx01Paths, 2);
    const fixed = simModel({ pgDirs: 2 }, "oneDirector");
    assert.equal(fixed.esx01Paths, 2);
    assert.equal(fixed.esx02Paths, 2);
    assert.equal(fixed.esx01Fabrics, "A+B");
    assert.equal(fixed.esx02Fabrics, "A+B");
  });

  it("is deterministic and tolerates bad input", () => {
    assert.deepEqual(simModel({ pgDirs: 2 }, "x"), simModel({ pgDirs: 2 }, "healthy"));
    const s = simModel({ exposed: Number.NaN, esx02Wwpns: Infinity, dir1Down: "x" }, "healthy");
    assert.equal(s.exposed, 7);
    assert.equal(s.esx02Wwpns, 2);
    assert.equal(s.dir1Down, 0);
  });
});
