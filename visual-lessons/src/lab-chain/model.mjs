// The three end-to-end chains of the trainee's lab, as one model.
//  FC chain 1: NetApp ONTAP HA pair -> MDS-A/B -> UCS FI-A/B (NPV) -> ESXi -> datastore + Linux VM pRDM
//  FC chain 2: PowerMax -> MDS-A/B -> UCS FI-A/B -> ESXi -> datastore
//  IP chain:   PowerFlex SDS nodes -> data networks -> SDC on an OpenShift worker -> PVC/PV/pod
// "stage" is the exposure order, the same five high-level steps for every chain:
//  1 array objects, 2 reachability (zoning / SDC connected), 3 authorization
//  (igroup + lun map / IG + SG + MV / PVC + pod -> PV), 4 the host sees it
//  (rescan -> naa / VolumeAttachment -> map to SDC), 5 in use (datastore + pRDM / mount, pod Running).
// Breaks: zoneA = the ESXi host's zones on fabric A, igroup = host WWPNs in the NetApp igroup,
// sdc = the worker's SDC connected to the MDM.

export const VARIANTS = {
  healthy: { label: "הכל תקין", stage: 5, zoneA: 1, igroup: 1, sdc: 1 },
  zoneMissing: { label: "חסר zone ב-fabric A", stage: 5, zoneA: 0, igroup: 1, sdc: 1 },
  sdcDown: { label: "SDC לא מחובר", stage: 5, zoneA: 1, igroup: 1, sdc: 0 },
};

export const BASE_VARIANT = "healthy";

function bit(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return n >= 0.5 ? 1 : 0;
}

/**
 * @param {{ stage?: number, zoneA?: number, igroup?: number, sdc?: number, view?: number }} [params]
 * @param {string} [variant]
 */
export function simModel(params = {}, variant = BASE_VARIANT) {
  const v = variant in VARIANTS ? variant : BASE_VARIANT;
  const spec = VARIANTS[v];
  const zoneA = bit(params.zoneA ?? spec.zoneA, 1);
  const igroup = bit(params.igroup ?? spec.igroup, 1);
  const sdc = bit(params.sdc ?? spec.sdc, 1);
  const st = Number(params.stage ?? spec.stage);
  const stage = Number.isFinite(st) ? Math.max(0, Math.min(5, Math.round(st))) : 5;
  const vw = Number(params.view ?? 0);
  const view = Number.isFinite(vw) ? Math.max(0, Math.min(3, Math.round(vw))) : 0;

  // ---- FC: zones per fabric (same vmhba for both arrays) ----
  const zoned = { A: stage >= 2 && zoneA === 1, B: stage >= 2 };
  const rescanned = stage >= 4;

  // NetApp: SVM in ALUA mode, LUN on node-01's aggregate, one FC LIF per node per fabric.
  const ntapAuth = stage >= 3 && igroup === 1;
  const ntapPaths = [];
  for (const f of ["A", "B"]) {
    for (const node of [1, 2]) {
      const live = zoned[f] && ntapAuth && rescanned;
      ntapPaths.push({ id: `n${node}${f.toLowerCase()}`, fabric: f, node, state: live ? (node === 1 ? "AO" : "ANO") : "dead" });
    }
  }
  const ntapCount = ntapPaths.filter((p) => p.state !== "dead").length;
  const ntapAO = ntapPaths.filter((p) => p.state === "AO").length;

  // PowerMax: PG with 4 ports on two directors, two per fabric; all paths active.
  const pmaxAuth = stage >= 3;
  const pmaxPaths = [];
  for (const f of ["A", "B"]) {
    for (const dir of [1, 2]) {
      const live = zoned[f] && pmaxAuth && rescanned;
      pmaxPaths.push({ id: `d${dir}${f.toLowerCase()}`, fabric: f, dir, state: live ? "active" : "dead" });
    }
  }
  const pmaxCount = pmaxPaths.filter((p) => p.state !== "dead").length;

  // ---- PowerFlex over IP through the CSI ----
  const scExists = stage >= 1;
  const sdcConnected = sdc === 1;
  const pvcCreated = stage >= 3;
  const pvBound = pvcCreated; // WaitForFirstConsumer: the pod exists from stage 3, so the volume is created
  const vaCreated = stage >= 4;
  const volMapped = vaCreated && sdcConnected;
  const mounted = stage >= 5 && volMapped;
  let podPhase = "none";
  if (pvcCreated) podPhase = mounted ? "Running" : "ContainerCreating";

  return {
    variant: v,
    stage,
    view,
    zoneA,
    igroup,
    sdc,
    zonedA: zoned.A,
    zonedB: zoned.B,
    // NetApp
    ntapObjects: stage >= 1,
    ntapAuth,
    ntapPaths,
    ntapCount,
    ntapAO,
    ntapANO: ntapCount - ntapAO,
    ntapDevice: ntapCount > 0,
    ntapDatastore: stage >= 5,
    ntapDsOK: stage >= 5 && ntapCount > 0,
    rdmDisk: stage >= 5 && ntapCount > 0,
    // PowerMax
    pmaxAuth,
    pmaxPaths,
    pmaxCount,
    pmaxDevice: pmaxCount > 0,
    pmaxDatastore: stage >= 5,
    pmaxDsOK: stage >= 5 && pmaxCount > 0,
    // PowerFlex / OpenShift
    scExists,
    sdcConnected,
    pvcPhase: pvcCreated ? "Bound" : "none",
    pvBound,
    vaCreated,
    vaAttached: volMapped,
    volMapped,
    mounted,
    podPhase,
    podRunning: podPhase === "Running",
  };
}
