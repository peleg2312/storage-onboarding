// What to run or look at for each stage of the flow, shared by the 3D scene and the 2D fallback.
// Lab (PowerFlex CSI): namespace app1, PVC data, pod db-0, worker07, driver namespace vxflexos.
// Trident: production clusters only, read-only (no Trident lab).

const PFLEX = [
  { cmd: "oc get sc pflex-sp1-xfs", out: "PROVISIONER csi-vxflexos.dellemc.com · VOLUMEBINDINGMODE WaitForFirstConsumer" },
  { cmd: "oc apply -f pvc-data.yaml ; oc describe pvc data -n app1", out: "Status: Pending · waiting for first consumer to be created before binding" },
  { cmd: "oc get pvc data -n app1 -o jsonpath='{.metadata.annotations.volume\\.kubernetes\\.io/selected-node}'", out: "worker07  (the scheduler picked the node · pod db-0 still Pending)" },
  { cmd: "oc logs -n vxflexos <controller-pod> -c provisioner --tail=50", out: "CreateVolume → driver → PFMP REST · PowerFlex Manager › Volumes: new volume in sp1, not mapped" },
  { cmd: "oc get pv ; oc get pvc data -n app1", out: "PV pvc-<uid> Bound app1/data · spec.csi.volumeHandle = <systemID>-<volumeID>" },
  { cmd: "oc get volumeattachment | grep <pv>", out: "ATTACHER csi-vxflexos.dellemc.com · NODE worker07 · ATTACHED false" },
  { cmd: "oc get csinode worker07 -o yaml  ·  scli --query_volume --volume_id <volumeID>", out: "nodeID = SDC GUID · volume mapped to the SDC of worker07 · VA ATTACHED true" },
  { cmd: "oc debug node/worker07 -- chroot /host findmnt | grep scini", out: "/dev/scinia → …/csi-vxflexos.dellemc.com/<hash>/globalmount (xfs)" },
  { cmd: "oc get pod db-0 -n app1 -o wide", out: "STATUS Running · NODE worker07 · bind mount …/pods/<pod-uid>/volumes/kubernetes.io~csi/<pv>/mount" },
];

const BLOCK = {
  7: { cmd: "oc debug node/worker07 -- chroot /host ls -l /dev/disk/by-id/ | grep emc-vol", out: "volumeMode Block: device emc-vol-<systemID>-<volumeID> · no mkfs, no file system" },
  8: { cmd: "oc get pod db-0 -n app1 -o wide", out: "STATUS Running · the pod gets the raw device at its devicePath (bind mount, no file system)" },
};

const SDC_DOWN = {
  6: { cmd: "oc describe pod db-0 -n app1  ·  scli --query_all_sdc", out: "FailedAttachVolume: AttachVolume.Attach failed · SDC of worker07 not connected to the MDM · VA ATTACHED false" },
  7: { cmd: "oc describe volumeattachment <va>", out: "attached: false · attachError from the external-attacher · NodeStage never starts" },
  8: { cmd: "oc describe pod db-0 -n app1  ·  scli --query_all_sdc", out: "ContainerCreating · FailedAttachVolume: AttachVolume.Attach failed · SDC of worker07 not connected to the MDM" },
};

const TRIDENT = [
  { cmd: "oc get sc ontap-san-nvme-xfs", out: "PROVISIONER csi.trident.netapp.io · VOLUMEBINDINGMODE WaitForFirstConsumer" },
  { cmd: "oc describe pvc <pvc> -n <ns>", out: "Status: Pending · waiting for first consumer" },
  { cmd: "oc get pvc <pvc> -n <ns> -o yaml | grep selected-node", out: "volume.kubernetes.io/selected-node: worker07" },
  { cmd: "volume show -vserver svm_ocp -volume trident_pvc_*", out: "CreateVolume → FlexVol trident_pvc_<uuid> with one namespace" },
  { cmd: "oc get pv | grep <pvc>", out: "PV Bound · driver csi.trident.netapp.io" },
  { cmd: "oc get volumeattachment | grep <pv>", out: "ATTACHER csi.trident.netapp.io · NODE worker07 · ATTACHED false" },
  { cmd: "vserver nvme subsystem host show -vserver svm_ocp ; vserver nvme subsystem map show -vserver svm_ocp", out: "host NQN of worker07 in the subsystem · namespace mapped to it · VA ATTACHED true" },
  { cmd: "oc debug node/worker07 -- chroot /host nvme list-subsys", out: "NVMe/TCP to each LIF (port 4420) · native NVMe multipath · one device /dev/nvmeXnY" },
  { cmd: "oc get pod <pod> -n <ns> -o wide  ·  vserver nvme subsystem controller show -vserver svm_ocp", out: "STATUS Running · NODE worker07 · ONTAP: one controller per LIF for the host NQN of worker07" },
];

export function stageCmd(sim = {}) {
  const st = Math.max(0, Math.min(8, sim.stage ?? 8));
  if (sim.trident) return TRIDENT[st];
  if (sim.attachFailed || (sim.sdc === 0 && st >= 6)) return SDC_DOWN[st];
  if (sim.block && BLOCK[st]) return BLOCK[st];
  return PFLEX[st];
}
