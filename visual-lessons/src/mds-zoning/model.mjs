// Cisco MDS zoning model: exposing a new ESXi host (UCS blade) to a PowerMax port on two
// separate fabrics, in the order of the course chapter MDS 3. Each fabric: vHBA -> FI (NPV)
// -> MDS core (NPIV, zoning) -> array port. Enhanced zoning and enhanced device-alias.
// Fabric A is done first (exposure 1..6), then fabric B in one block (exposure 7).

export const VARIANTS = {
  healthy: { label: "מצב תקין", exposed: 7, fabricA: 1, activateA: 1, wwpnOk: 1 },
  notActivated: { label: "zoneset לא הופעל", exposed: 7, fabricA: 1, activateA: 0, wwpnOk: 1 },
  wrongWwpn: { label: "WWPN שגוי ב-alias", exposed: 7, fabricA: 1, activateA: 1, wwpnOk: 0 },
};

export const BASE_VARIANT = "healthy";

// Example names (from the course chapter MDS 3 where it has them).
export const NAMES = {
  A: {
    vsan: 10, zoneset: "ZS_FAB_A", hba: "vmhba2", alias: "esx-r07-15_hba2",
    wwpn: "20:00:00:25:b5:0a:00:1f", wrong: "20:00:00:25:b5:0a:00:1e",
    target: "pmax0786_fa1d4", zone: "z_esx-r07-15_hba2__pmax0786_1d4", pc: 101,
  },
  B: {
    vsan: 20, zoneset: "ZS_FAB_B", hba: "vmhba3", alias: "esx-r07-15_hba3",
    wwpn: "20:00:00:25:b5:0b:00:1f", wrong: "20:00:00:25:b5:0b:00:1e",
    target: "pmax0786_fa2d4", zone: "z_esx-r07-15_hba3__pmax0786_2d4", pc: 102,
  },
};

// zones already in the VSAN before this change (illustrative)
export const BASE_ZONES = 1838;

function bit(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return n >= 0.5 ? 1 : 0;
}

function fabricState(f, { up, stage, activated, wwpnOk }) {
  // stage per fabric: 0 nothing, 1 FLOGI checked, 2 alias+commit, 3 zone (session open),
  // 4 zone in zoneset (session open), 5 committed (activated or not), 6 verified
  const alias = stage >= 2;
  const zoneDefined = stage >= 3;
  const inZoneset = stage >= 4;
  const committed = stage >= 5;
  const active = committed && activated;
  const session = stage === 3 || stage === 4 ? "locked" : "none";
  const hostStar = active && up && wwpnOk;
  const targetStar = active && up;
  const login = hostStar && targetStar;
  return {
    fabric: f,
    up,
    flogi: up, // the vHBA FLOGI reaches the MDS through the FI uplink (FDISC on NPIV)
    stage,
    alias,
    aliasWwpn: alias ? (wwpnOk ? NAMES[f].wwpn : NAMES[f].wrong) : "",
    wwpnOk,
    zoneDefined,
    inZoneset,
    committed,
    active,
    session,
    hostStar,
    targetStar,
    login,
    fullZones: BASE_ZONES + (committed ? 1 : 0),
    activeZones: BASE_ZONES + (active ? 1 : 0),
  };
}

/**
 * @param {{ exposed?: number, fabricA?: number, activateA?: number, wwpnOk?: number }} [params]
 * @param {string} [variant]
 */
export function simModel(params = {}, variant = BASE_VARIANT) {
  const v = variant in VARIANTS ? variant : BASE_VARIANT;
  const spec = VARIANTS[v];
  const fabricA = bit(params.fabricA ?? spec.fabricA, 1);
  const activateA = bit(params.activateA ?? spec.activateA, 1);
  const wwpnOk = bit(params.wwpnOk ?? spec.wwpnOk, 1);
  const ex = Number(params.exposed ?? spec.exposed);
  const exposed = Number.isFinite(ex) ? Math.max(0, Math.min(7, Math.round(ex))) : 7;

  const A = fabricState("A", { up: fabricA === 1, stage: Math.min(6, exposed), activated: activateA === 1, wwpnOk: wwpnOk === 1 });
  const B = fabricState("B", { up: true, stage: exposed >= 7 ? 6 : 0, activated: true, wwpnOk: true });
  const pathCount = (A.login ? 1 : 0) + (B.login ? 1 : 0);

  return {
    variant: v,
    exposed,
    fabricA,
    activateA,
    wwpnOk,
    A,
    B,
    pathCount,
    loginA: A.login ? 1 : 0,
    loginB: B.login ? 1 : 0,
    activeA: A.active ? 1 : 0,
    sessionA: A.session,
    fullA: A.fullZones,
    activeZonesA: A.activeZones,
    hostStarA: A.hostStar ? 1 : 0,
    // the NetApp ports are on both fabrics but in no zone with this host: default zone deny
    netappVisible: 0,
    zoneDiffA: A.fullZones - A.activeZones,
  };
}
