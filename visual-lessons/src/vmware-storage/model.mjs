// VMware storage as the team sees it in vCenter: a 3-host ESXi cluster (UCS blades) gets two
// NetApp LUNs over FC (fabric A via FI-A and MDS-A, fabric B via FI-B and MDS-B).
// LUN 12 becomes the shared VMFS datastore ds-lab01, LUN 13 becomes a physical-mode RDM
// (pRDM) of the Linux VM lnx-lab01. Each host has vmhba1 (fabric A) and vmhba2 (fabric B);
// each vmhba is zoned to one FC LIF per NetApp node in its fabric, so 4 paths per device.
// NetApp SVM in ALUA mode: paths to node-01 (owns both LUNs) show "Active (I/O)" in vCenter,
// paths to node-02 show "Active". Fabric A down turns the vmhba1 paths "Dead".

export const VARIANTS = {
  healthy: { label: "מצב תקין", stage: 4, rescanAll: 1, fabricA: 1 },
  partial: { label: "סריקה של host אחד", stage: 4, rescanAll: 0, fabricA: 1 },
};

export const BASE_VARIANT = "healthy";

export const HOSTS = ["esx01", "esx02", "esx03"];
export const VMS = [
  { name: "vm-web01", host: "esx01" },
  { name: "lnx-lab01", host: "esx02" },
  { name: "vm-app01", host: "esx03" },
];
// NetApp NAA = naa.600a0980 + the 12-character LUN serial written in ASCII hex.
export const LUNS = [
  { id: 12, serial: "80qZK4bTt1Xm", naa: "naa.600a09803830715a4b3462547431586d", use: "datastore" },
  { id: 13, serial: "80qZK4bTt1Xn", naa: "naa.600a09803830715a4b3462547431586e", use: "rdm" },
];

function bit(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return n >= 0.5 ? 1 : 0;
}

/** paths of one device on one host, in the order the Paths tab lists them */
export function hostPaths(lunId, fabricA) {
  const rows = [];
  for (const [hba, fabric] of [["vmhba1", "A"], ["vmhba2", "B"]]) {
    for (const [t, node] of [[0, "node-01"], [1, "node-02"]]) {
      const lif = `lif_${node === "node-01" ? "n1" : "n2"}_${fabric.toLowerCase()}`;
      let status = node === "node-01" ? "Active (I/O)" : "Active";
      if (fabric === "A" && !fabricA) status = "Dead";
      rows.push({ runtime: `${hba}:C0:T${t}:L${lunId}`, hba, fabric, node, lif, status });
    }
  }
  return rows;
}

/**
 * @param {{ stage?: number, rescanAll?: number, fabricA?: number, view?: number }} [params]
 * @param {string} [variant]
 */
export function simModel(params = {}, variant = BASE_VARIANT) {
  const v = variant in VARIANTS ? variant : BASE_VARIANT;
  const spec = VARIANTS[v];
  const rescanAll = bit(params.rescanAll ?? spec.rescanAll, 1);
  const fabricA = bit(params.fabricA ?? spec.fabricA, 1);
  // stage: 0 LUNs mapped on the array, no rescan · 1 Rescan Storage · 2 New Datastore ds-lab01
  // on LUN 12 · 3 VMs with VMDKs on ds-lab01 · 4 pRDM of LUN 13 added to lnx-lab01
  const st = Number(params.stage ?? spec.stage);
  const stage = Number.isFinite(st) ? Math.max(0, Math.min(4, Math.round(st))) : 4;
  const vw = Number(params.view);
  const view = Number.isFinite(vw) ? Math.max(0, Math.min(11, Math.round(vw))) : 0;

  const hosts = HOSTS.map((name) => {
    const rescanned = stage >= 1 && (rescanAll === 1 || name === "esx01");
    const paths = rescanned ? hostPaths(12, fabricA) : [];
    const alive = paths.filter((p) => p.status !== "Dead").length;
    const io = paths.filter((p) => p.status === "Active (I/O)").length;
    return {
      name,
      rescanned,
      devices: rescanned ? LUNS.length : 0,
      paths,
      pathCount: paths.length,
      alivePaths: alive,
      ioPaths: io,
      deadPaths: paths.length - alive,
      datastoreMounted: stage >= 2 && rescanned,
    };
  });
  const hostsSeeing = hosts.filter((h) => h.rescanned).length;
  const esx01 = hosts[0];
  const datastore = stage >= 2;
  const datastoreHosts = hosts.filter((h) => h.datastoreMounted).length;
  const vmsOn = stage >= 3;
  const vms = VMS.map((vm) => {
    const h = hosts.find((x) => x.name === vm.host);
    return { ...vm, exists: vmsOn, running: vmsOn && h.alivePaths > 0, rdm: stage >= 4 && vm.name === "lnx-lab01" };
  });

  return {
    variant: v,
    stage,
    view,
    rescanAll,
    fabricA,
    hosts,
    hostsSeeing,
    pathCount: esx01.pathCount,
    alivePaths: esx01.alivePaths,
    ioPaths: esx01.ioPaths,
    activePaths: esx01.paths.filter((p) => p.status === "Active").length,
    deadPaths: esx01.deadPaths,
    datastore,
    datastoreHosts,
    vms,
    vmsRunning: vms.filter((x) => x.running).length,
    rdm: stage >= 4,
    rdmVm: stage >= 4 ? "lnx-lab01" : "",
    luns: LUNS,
    deviceVisibleAll: hostsSeeing === HOSTS.length,
  };
}
