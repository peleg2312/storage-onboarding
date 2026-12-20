// NetApp ONTAP FC path model: which of the 4 host paths to one LUN exist, and their ALUA state.
// Setup (fixed, as in the course): ESXi with vmhba-A / vmhba-B, FI-A/B in NPV, MDS-A/B,
// a 2-node HA pair, SVM svm_san01 with one FC LIF per node per fabric, LUN lun1 in
// vol_ds01 on aggr1_n1 (owned by node-01), SVM in classic ALUA mode (not symmetric).

export const VARIANTS = {
  healthy: { label: "מצב תקין", exposed: 6, fabricA: 1, takeover: 0, inIgroup: 1 },
  missing: { label: "WWPN חסר ב-igroup", exposed: 6, fabricA: 1, takeover: 0, inIgroup: 0 },
};

export const BASE_VARIANT = "healthy";

function bit(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return n >= 0.5 ? 1 : 0;
}

/**
 * @param {{ fabricA?: number, takeover?: number, inIgroup?: number }} [params]
 * @param {string} [variant]
 */
export function simModel(params = {}, variant = BASE_VARIANT) {
  const v = variant in VARIANTS ? variant : BASE_VARIANT;
  const spec = VARIANTS[v];
  const fabricA = bit(params.fabricA ?? spec.fabricA, 1);
  const takeover = bit(params.takeover ?? spec.takeover, 0);
  const inIgroup = bit(params.inIgroup ?? spec.inIgroup, 1);
  // exposure order: 0 zoning only, 1 volume, 2 LUN, 3 igroup, 4 lun mapping, 5 rescan, 6 datastore
  const ex = Number(params.exposed ?? spec.exposed);
  const exposed = Number.isFinite(ex) ? Math.max(0, Math.min(6, Math.round(ex))) : 6;
  const mapped = exposed >= 4;
  const rescanned = exposed >= 5;

  // After takeover node-02 serves node-01's aggregate, so it owns the LUN.
  const owner = takeover ? 2 : 1;
  const paths = [];
  for (const fabric of ["A", "B"]) {
    const fabricUp = fabric === "A" ? fabricA === 1 : true;
    for (const node of [1, 2]) {
      // FC LIFs do not move between nodes: a LIF on a node in takeover is down.
      const lifUp = node === 1 ? takeover === 0 : true;
      const id = `n${node}${fabric.toLowerCase()}`;
      let state = "dead";
      if (fabricUp && lifUp && inIgroup === 1 && mapped && rescanned) state = node === owner ? "AO" : "ANO";
      paths.push({ id, fabric, node, fabricUp, lifUp, state });
    }
  }
  const pathCount = paths.filter((p) => p.state !== "dead").length;
  const optimized = paths.filter((p) => p.state === "AO").length;
  const nonOptimized = paths.filter((p) => p.state === "ANO").length;

  return {
    variant: v,
    fabricA,
    takeover,
    inIgroup,
    owner,
    ownerName: owner === 1 ? "node-01" : "node-02",
    exposed,
    volExists: exposed >= 1,
    lunExists: exposed >= 2,
    igroupExists: exposed >= 3,
    mapped,
    rescanned,
    datastore: exposed >= 6,
    reportingNodes: mapped ? "node-01,node-02" : "",
    paths,
    pathCount,
    optimized,
    nonOptimized,
    lunVisible: pathCount > 0,
  };
}
