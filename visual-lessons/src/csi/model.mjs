// One PVC on OpenShift, from StorageClass to a running pod, in the real order of objects.
// Lab setup (as in the course): Dell CSI PowerFlex (csi-vxflexos.dellemc.com), StorageClass
// pflex-sp1-xfs with volumeBindingMode WaitForFirstConsumer, PVC "data" in app1, pod db-0,
// scheduled to worker07. The "trident" variant is the read-only production view: NetApp
// Trident (csi.trident.netapp.io), ontap-san with NVMe/TCP.
//
// stage (the real order):
//   0 StorageClass exists          5 pod bound to worker07, VolumeAttachment created (attached=false)
//   1 PVC created, Pending (WFFC)  6 external-attacher -> ControllerPublishVolume = map to worker07 SDC
//   2 scheduler picks worker07     7 kubelet -> NodeStageVolume (device, mkfs, globalmount)
//   3 CreateVolume: array volume   8 kubelet -> NodePublishVolume (bind mount), pod Running
//   4 PV created, PVC Bound
// sdc: 1 = the SDC on worker07 is connected to the MDM, 0 = not connected (ControllerPublish fails)
// block: 0 = volumeMode Filesystem, 1 = volumeMode Block (no mkfs, raw device to the pod)

export const VARIANTS = {
  pflex: { label: "CSI PowerFlex · lab", stage: 8, sdc: 1, block: 0 },
  sdcdown: { label: "SDC לא מחובר", stage: 8, sdc: 0, block: 0 },
  trident: { label: "Trident · ייצור · קריאה בלבד", stage: 8, sdc: 1, block: 0 },
};
export const BASE_VARIANT = "pflex";
export const LAST_STAGE = 8;

const DRIVER = {
  pflex: {
    driverName: "csi-vxflexos.dellemc.com",
    storageClass: "pflex-sp1-xfs",
    arrayName: "PowerFlex",
    arrayVolume: "volume in pd1 / sp1",
    publishWhat: "map to SDC GUID of worker07",
    nodeId: "SDC GUID",
    device: "/dev/scinia",
  },
  trident: {
    driverName: "csi.trident.netapp.io",
    storageClass: "ontap-san-nvme-xfs",
    arrayName: "ONTAP svm_ocp",
    arrayVolume: "FlexVol trident_pvc_<uuid> + namespace",
    publishWhat: "host NQN of worker07 in subsystem",
    nodeId: "host NQN",
    device: "/dev/nvmeXnY",
  },
};

function int(v, lo, hi, fb) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fb;
  return Math.max(lo, Math.min(hi, n));
}
function bit(v, fb) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fb;
  return n >= 0.5 ? 1 : 0;
}

/**
 * @param {{ stage?: number, sdc?: number, block?: number }} [params]
 * @param {string} [variant]
 */
export function simModel(params = {}, variant = BASE_VARIANT) {
  const v = variant in VARIANTS ? variant : BASE_VARIANT;
  const spec = VARIANTS[v];
  const tri = v === "trident";
  const d = DRIVER[tri ? "trident" : "pflex"];
  const stage = int(params.stage ?? spec.stage, 0, LAST_STAGE, LAST_STAGE);
  // the SDC exists only in the PowerFlex path; Trident's node side is nvme_tcp + host NQN
  const sdc = tri ? 1 : bit(params.sdc ?? spec.sdc, 1);
  const block = bit(params.block ?? spec.block, 0);

  const scExists = true;
  const pvcExists = stage >= 1;
  const nodeSelected = stage >= 2;
  const arrayVolume = stage >= 3;
  const pvExists = stage >= 4;
  const podBound = stage >= 5;
  const vaExists = stage >= 5;
  // ControllerPublish needs a connected SDC on the node; it fails and retries otherwise
  const attachFailed = stage >= 6 && sdc === 0;
  const attached = stage >= 6 && !attachFailed;
  const mapped = attached;
  const staged = stage >= 7 && attached;
  const published = stage >= 8 && attached;
  const running = published;

  const pvcStatus = pvExists ? "Bound" : pvcExists ? "Pending" : "—";
  let podStatus = "—";
  if (stage >= 2) podStatus = "Pending";
  if (podBound) podStatus = "ContainerCreating";
  if (running) podStatus = "Running";

  let event = "StorageClass ready";
  if (pvcExists) event = "WaitForFirstConsumer";
  if (nodeSelected) event = "selected-node: worker07";
  if (arrayVolume) event = "ProvisioningSucceeded";
  if (pvExists) event = "PVC Bound";
  if (vaExists) event = "VolumeAttachment created";
  if (attached) event = "attached=true";
  if (attachFailed) event = "FailedAttachVolume";
  if (staged) event = block ? "NodeStage: raw device" : "NodeStage: mkfs + globalmount";
  if (published) event = "pod Running";

  // who is doing the work at this stage
  const actor = [
    "admin",
    "application",
    "scheduler",
    "external-provisioner",
    "external-provisioner",
    "attach/detach controller",
    "external-attacher",
    "kubelet + node plugin",
    "kubelet + node plugin",
  ][stage];
  const actorNow = attachFailed ? "external-attacher (retrying)" : actor;

  return {
    variant: v,
    trident: tri,
    stage,
    sdc,
    sdcConnected: sdc === 1,
    block,
    volumeMode: block ? "Block" : "Filesystem",
    ...d,
    scExists,
    pvcExists,
    nodeSelected,
    arrayVolume,
    pvExists,
    podBound,
    vaExists,
    attached,
    attachFailed,
    mapped,
    staged,
    published,
    running,
    mkfs: staged && !block,
    pvcStatus,
    podStatus,
    vaAttached: vaExists ? String(attached) : "—",
    event,
    actor: actorNow,
  };
}
