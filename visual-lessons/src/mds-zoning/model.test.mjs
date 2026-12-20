import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { simModel, BASE_ZONES } from "./model.mjs";

describe("MDS zoning model", () => {
  it("healthy: the host logs in to the array port on both fabrics", () => {
    const s = simModel({}, "healthy");
    assert.equal(s.pathCount, 2);
    assert.equal(s.loginA, 1);
    assert.equal(s.loginB, 1);
    assert.equal(s.A.session, "none");
    assert.equal(s.fullA, s.activeZonesA);
  });

  it("before the procedure only the FLOGI exists: no login to the array", () => {
    const s = simModel({ exposed: 0 }, "healthy");
    assert.equal(s.pathCount, 0);
    assert.equal(s.A.flogi, true);
    assert.equal(s.B.flogi, true);
    assert.equal(s.A.alias, false);
  });

  it("exposure order on fabric A: alias, zone, zoneset, then activate + commit", () => {
    assert.equal(simModel({ exposed: 2 }).A.alias, true);
    assert.equal(simModel({ exposed: 2 }).A.zoneDefined, false);
    const z = simModel({ exposed: 3 });
    assert.equal(z.A.zoneDefined, true);
    assert.equal(z.sessionA, "locked");
    const zs = simModel({ exposed: 4 });
    assert.equal(zs.A.inZoneset, true);
    assert.equal(zs.activeA, 0);
    assert.equal(zs.pathCount, 0);
    const act = simModel({ exposed: 5 });
    assert.equal(act.activeA, 1);
    assert.equal(act.sessionA, "none");
    assert.equal(act.loginA, 1);
    assert.equal(act.loginB, 0);
    assert.equal(act.activeZonesA, BASE_ZONES + 1);
  });

  it("fabric B only after fabric A is verified", () => {
    assert.equal(simModel({ exposed: 6 }).loginB, 0);
    assert.equal(simModel({ exposed: 7 }).loginB, 1);
  });

  it("zone in the zoneset but not activated: no login, full has one zone more than active", () => {
    const s = simModel({}, "notActivated");
    assert.equal(s.loginA, 0);
    assert.equal(s.loginB, 1);
    assert.equal(s.zoneDiffA, 1);
    assert.equal(s.sessionA, "none");
  });

  it("wrong WWPN in the device-alias: zone active, host member without *, no login", () => {
    const s = simModel({}, "wrongWwpn");
    assert.equal(s.activeA, 1);
    assert.equal(s.hostStarA, 0);
    assert.equal(s.A.targetStar, true);
    assert.equal(s.loginA, 0);
    assert.equal(s.A.aliasWwpn, "20:00:00:25:b5:0a:00:1e");
  });

  it("fabric A down: the host continues on fabric B only", () => {
    const s = simModel({ fabricA: 0 }, "healthy");
    assert.equal(s.pathCount, 1);
    assert.equal(s.loginB, 1);
    assert.equal(s.A.flogi, false);
  });

  it("is deterministic and tolerates bad input", () => {
    assert.deepEqual(simModel({ fabricA: 1 }, "x"), simModel({ fabricA: 1 }, "healthy"));
    const s = simModel({ fabricA: Number.NaN, exposed: Infinity }, "healthy");
    assert.equal(s.fabricA, 1);
    assert.equal(s.exposed, 7);
  });
});
