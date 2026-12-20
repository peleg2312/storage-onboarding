// Shared copy for the 3D and 2D scenes: the logical objects of each chain (HTML panel rows)
// and the key command or UI path for each hop (command bar). Names follow the course labs:
// NetApp 7 (svm_lab_fc, vol_lab_ds01, lun_ds01, ig_lab_<host>, LUN ID 10, ds_lab_ntap01),
// PowerMax 6 (PG_LAB_XX, IG/SG/MV_LAB_XX_<host>), OpenShift 7 (csi-lab, pflex-lab-xfs, lab-pvc-1,
// lab-writer) and PowerFlex 7 (pd_lab, sp_lab_mg).

export const CHAINS = [
  { key: "ntap", view: 1, head: "NETAPP ONTAP → ESXi", group: "ntap" },
  { key: "pmax", view: 2, head: "POWERMAX → ESXi", group: "pmax" },
  { key: "pflex", view: 3, head: "POWERFLEX → OPENSHIFT (CSI)", group: "pflex" },
];

// [id, chain, stage it is created at, title, short chip label, subtitle(sim)]
export const ROWS = [
  ["r_n_svm", "ntap", 1, "svm_lab_fc · 4 FC LIFs", "SVM + 4 LIFs", () => "lif_fc_<node>_A/B · one LIF per node per fabric"],
  ["r_n_lun", "ntap", 1, "vol_lab_ds01 / lun_ds01", "vol + LUN", () => "thin LUN · ostype vmware"],
  ["r_n_zone", "ntap", 2, "zones on MDS-A and MDS-B", "zones A/B", (s) => (s.zoneA ? "vmhba + the 2 LIF WWPNs of its fabric" : "fabric A zone not active · only B")],
  ["r_n_ig", "ntap", 3, "igroup ig_lab_<host>", "igroup", (s) => (s.igroup ? "fcp · vmware · WWPNs of vmhba-A + vmhba-B" : "host WWPNs missing")],
  ["r_n_map", "ntap", 3, "lun map · LUN ID 10", "lun map", () => "reporting nodes: node-01, node-02"],
  ["r_n_naa", "ntap", 4, "Rescan → naa.600a0980…", "rescan · naa", (s) => (s.ntapCount ? `${s.ntapCount} paths · ${s.ntapAO} AO + ${s.ntapANO} ANO` : "0 paths · no device")],
  ["r_n_ds", "ntap", 5, "ds_lab_ntap01 + Linux VM pRDM", "datastore + pRDM", (s) => (s.ntapDsOK ? "VMFS 6 · the VM sees one NETAPP disk" : "no paths · datastore and RDM lost")],
  ["r_p_pg", "pmax", 1, "PG_LAB_XX", "PG", () => "4 FA ports · 2 directors · 2 fabrics"],
  ["r_p_zone", "pmax", 2, "zones on MDS-A and MDS-B", "zones A/B", (s) => (s.zoneA ? "one zone per vmhba + PG port · 2 per fabric" : "fabric A zones not active · only B")],
  ["r_p_ig", "pmax", 3, "IG_LAB_XX_<host>", "IG", () => "the 2 host WWPNs"],
  ["r_p_sg", "pmax", 3, "SG_LAB_XX_<host> + TDEV", "SG + TDEV", () => "Diamond · 10GB device"],
  ["r_p_mv", "pmax", 3, "MV_LAB_XX_<host>", "masking view", () => "masking view = IG + PG + SG"],
  ["r_p_naa", "pmax", 4, "Rescan → naa.60000970…", "rescan · naa", (s) => (s.pmaxCount ? `${s.pmaxCount} paths · all Active (I/O)` : "0 paths · no device")],
  ["r_p_ds", "pmax", 5, "DS_LAB_XX_<host>", "datastore", (s) => (s.pmaxDsOK ? "VMFS 6" : "no paths")],
  ["r_f_sc", "pflex", 1, "StorageClass pflex-lab-xfs", "StorageClass", () => "pd_lab / sp_lab_mg · WaitForFirstConsumer · xfs"],
  ["r_f_sdc", "pflex", 2, "SDC (scini) on the worker", "SDC", (s) => (s.sdcConnected ? "GUID registered · connected to the MDM" : "Disconnected from the MDM")],
  ["r_f_pvc", "pflex", 3, "PVC lab-pvc-1 → PV", "PVC → PV", () => "5Gi · Bound after pod lab-writer is scheduled"],
  ["r_f_va", "pflex", 4, "VolumeAttachment", "VolumeAttachment", (s) => (s.vaAttached ? "attached: true · volume mapped to the SDC" : "attached: false · map to SDC failed")],
  ["r_f_pod", "pflex", 5, "pod lab-writer", "pod", (s) => (s.podRunning ? "xfs mounted · Running" : "ContainerCreating · no volume on node")],
];

export function summary(chain, s) {
  if (chain === "ntap") return s.stage < 4 ? "" : s.ntapCount ? `${s.ntapCount} paths` : "0 paths";
  if (chain === "pmax") return s.stage < 4 ? "" : s.pmaxCount ? `${s.pmaxCount} paths` : "0 paths";
  if (s.stage < 3) return "";
  return s.podRunning ? "pod Running" : "pod ContainerCreating";
}

export function rowState(id, s) {
  const r = ROWS.find((x) => x[0] === id);
  const made = s.stage >= r[2];
  let bad = false;
  if (made) {
    if (id === "r_n_zone" || id === "r_p_zone") bad = !s.zoneA;
    if (id === "r_n_ig") bad = !s.igroup;
    if (id === "r_n_naa" || id === "r_n_ds") bad = s.ntapCount === 0;
    if (id === "r_p_naa" || id === "r_p_ds") bad = s.pmaxCount === 0;
    if (id === "r_f_sdc" || id === "r_f_va" || id === "r_f_pod") bad = !s.sdcConnected;
  }
  return { made, bad, current: made && r[2] === s.stage };
}

const CMD = {
  1: [
    "",
    "lun create -vserver svm_lab_fc -path /vol/vol_lab_ds01/lun_ds01 -size 500GB -ostype vmware -space-reserve disabled",
    "MDS-A, then B: zone name <z> vsan <A> · member device-alias <host_hba_A> · member device-alias <lif_A> → zoneset activate · zone commit",
    "igroup create -vserver svm_lab_fc -igroup ig_lab_<host> -protocol fcp -ostype vmware -initiator <wwpn_A>,<wwpn_B>  ·  lun map … -lun-id 10",
    "vCenter: Rescan Storage → Storage Devices: naa.600a0980… → Paths tab: 4 paths, Active (I/O) through node-01",
    "vCenter: New Datastore → VMFS 6 → ds_lab_ntap01  ·  Linux VM → Edit Settings → Add New Device → RDM Disk → Physical",
  ],
  2: [
    "",
    "PG_LAB_XX already exists: 4 FA ports, 2 directors, 2 fabrics (symaccess -sid <LAB_SID> show PG_LAB_XX -type port)",
    "MDS-A, then B: one zone per vmhba + PG port of the same fabric → zoneset activate · zone commit",
    "symaccess -sid <LAB_SID> create view -name MV_LAB_XX_<host> -sg SG_LAB_XX_<host> -pg PG_LAB_XX -ig IG_LAB_XX_<host>",
    "vCenter: Rescan Storage → naa.60000970… → Paths tab: 4 paths, all Active (I/O)",
    "vCenter: New Datastore → VMFS 6 → DS_LAB_XX_<host>",
  ],
  3: [
    "",
    "StorageClass pflex-lab-xfs: provisioner csi-vxflexos.dellemc.com · volumeBindingMode: WaitForFirstConsumer · fstype xfs",
    "scli --query_all_sdc  (worker SDC connected?)  ·  on the node: drv_cfg --query_mdms",
    "oc apply -n csi-lab -f pvc.yaml -f pod.yaml  →  oc get pvc lab-pvc-1  (Bound once the pod is scheduled)",
    "oc get volumeattachment -o wide | grep <pv>  ·  scli --query_volume --volume_id <id>  (mapped to which SDC?)",
    "oc get pod lab-writer -n csi-lab -o wide  ·  on the node: findmnt | grep scini",
  ],
  0: [
    "",
    "objects: NetApp SVM + LIFs + LUN · PowerMax PG · OpenShift StorageClass",
    "reachability: zones on MDS-A and MDS-B for each array · SDC on the worker connected to the MDM",
    "authorization: igroup + lun map · IG + SG + MV · PVC + pod → PV",
    "the host sees it: Rescan → naa.600a0980… / naa.60000970… · VolumeAttachment → map to the SDC",
    "in use: ds_lab_ntap01 + Linux VM pRDM · DS_LAB_XX_<host> · pod lab-writer Running",
  ],
};

export function commandLines(s) {
  const view = s.view ?? 0;
  const st = s.stage ?? 5;
  const lines = [];
  const head = view === 0 ? `all chains · stage ${st} of 5` : `${["", "NetApp", "PowerMax", "PowerFlex CSI"][view]} · stage ${st} of 5`;
  lines.push([head, st === 0 ? "nothing exposed yet: the hardware, the fabrics and the PowerFlex system are ready" : CMD[view][st]]);
  if (st >= 2 && !s.zoneA && view !== 3) lines.push(["where it shows", "MDS-A: show zoneset active vsan <A> → no zone with vmhba-A  ·  vCenter Paths: only fabric B"]);
  if (st >= 3 && !s.igroup && (view === 0 || view === 1)) lines.push(["where it shows", "ONTAP: vserver fcp initiator show → WWPNs logged in  ·  igroup show -igroup ig_lab_<host> → WWPNs missing"]);
  if (st >= 2 && !s.sdcConnected && (view === 0 || view === 3)) lines.push(["where it shows", "scli --query_all_sdc → SDC disconnected  ·  oc describe pod lab-writer → AttachVolume.Attach failed"]);
  return lines;
}
