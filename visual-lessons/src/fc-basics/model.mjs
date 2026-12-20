// Fibre Channel basics: how one host HBA port logs in to a fabric and reaches a LUN.
// Setup (fixed, illustrative names): server01 with one HBA, port 1 on fabric A (MDS-A,
// VSAN 10, domain 0x15) and port 2 on fabric B (MDS-B, VSAN 20, domain 0x16). array01 has
// one target port per controller per fabric (ctrlA-p1 / ctrlB-p1 on A, ctrlA-p2 / ctrlB-p2
// on B). Each host port is zoned with the two target ports of its fabric. LUN 5.
// Login stages follow the course (FC 3): 0 cabled, 1 link up, 2 FLOGI (FCID),
// 3 name server registration + SCR, 4 name server query, 5 PLOGI, 6 PRLI, 7 SCSI discovery + I/O.

export const VARIANTS = {
  healthy: { label: "מצב תקין", stage: 7, linkA: 1, zoneA: 1, masking: 1 },
  nozone: { label: "zone חסר ב-fabric A", stage: 7, linkA: 1, zoneA: 0, masking: 1 },
};

export const BASE_VARIANT = "healthy";

export const FABRICS = {
  A: { switch: "MDS-A", vsan: 10, domain: "15", hostPort: "port 1", hostFcid: "0x150040", targets: [["ctrlA-p1", "0x150000"], ["ctrlB-p1", "0x150020"]] },
  B: { switch: "MDS-B", vsan: 20, domain: "16", hostPort: "port 2", hostFcid: "0x160040", targets: [["ctrlA-p2", "0x160000"], ["ctrlB-p2", "0x160020"]] },
};

function bit(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return n >= 0.5 ? 1 : 0;
}

function fabricState(f, stage, linkUpAllowed, zoned, masking) {
  const spec = FABRICS[f];
  const link = stage >= 1 && linkUpAllowed;
  const flogi = link && stage >= 2;
  const registered = flogi && stage >= 3;
  const queried = registered && stage >= 4;
  const targetsSeen = queried ? (zoned ? spec.targets.length : 0) : 0;
  const plogi = stage >= 5 ? targetsSeen : 0;
  const prli = stage >= 6 ? plogi : 0;
  const discovered = stage >= 7 && prli > 0;
  const lunPaths = discovered && masking ? prli : 0;
  // Where the login stops for this host port, read bottom-up as in the course's table.
  let stop = "ok";
  if (stage >= 1 && !link) stop = "link";
  else if (stage >= 4 && targetsSeen === 0) stop = "zoning";
  else if (discovered && !masking) stop = "masking";
  else if (stage < 7) stop = "in-progress";
  return {
    fabric: f,
    switchName: spec.switch,
    vsan: spec.vsan,
    link,
    flogi,
    fcid: flogi ? spec.hostFcid : "",
    registered,
    scr: registered,
    queried,
    zoned,
    targetsSeen,
    plogi,
    prli,
    discovered,
    lunPaths,
    // the array's own target ports logged in before the host; the host adds one FLOGI
    flogiCount: spec.targets.length + (flogi ? 1 : 0),
    stop,
  };
}

/**
 * @param {{ stage?: number, linkA?: number, zoneA?: number, masking?: number }} [params]
 * @param {string} [variant]
 */
export function simModel(params = {}, variant = BASE_VARIANT) {
  const v = variant in VARIANTS ? variant : BASE_VARIANT;
  const spec = VARIANTS[v];
  const st = Number(params.stage ?? spec.stage);
  const stage = Number.isFinite(st) ? Math.max(0, Math.min(7, Math.round(st))) : 7;
  const linkA = bit(params.linkA ?? spec.linkA, 1);
  const zoneA = bit(params.zoneA ?? spec.zoneA, 1);
  const masking = bit(params.masking ?? spec.masking, 1);

  const A = fabricState("A", stage, linkA === 1, zoneA === 1, masking === 1);
  const B = fabricState("B", stage, true, true, masking === 1);
  const pathCount = A.lunPaths + B.lunPaths;
  const fabricsWithPaths = (A.lunPaths > 0 ? 1 : 0) + (B.lunPaths > 0 ? 1 : 0);

  return {
    variant: v,
    stage,
    linkA,
    zoneA,
    masking,
    A,
    B,
    flogiA: A.flogi,
    fcidA: A.fcid || "none",
    targetsA: A.targetsSeen,
    plogiA: A.plogi,
    prliA: A.prli,
    stopA: A.stop,
    flogiB: B.flogi,
    pathsA: A.lunPaths,
    pathsB: B.lunPaths,
    pathCount,
    fabricsWithPaths,
    lunVisible: pathCount > 0,
    lunId: 5,
  };
}
