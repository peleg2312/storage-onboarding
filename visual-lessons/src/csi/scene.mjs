import { createEditorialStage } from "../../../ext/visualize/repo/src/studio/engine-c.ts";
import { stageCmd } from "./cmds.mjs";

// 2D fallback of the CSI lesson (used when WebGL is missing): the OpenShift cluster with
// worker07 on the left, PowerFlex (or ONTAP for Trident) in the middle, the Kubernetes objects
// on the right (like the 3D objects panel), and the command bar at the bottom. Same ids and groups as scene3d.mjs.

const W = 1120;
const H = 704;

const CAMERA_PRESETS = {
  overview: { x: 560, y: 352, zoom: 1.0 },
  cluster: { x: 240, y: 336, zoom: 1.15 },
  worker: { x: 560, y: 352, zoom: 1.0 },
  storage: { x: 640, y: 336, zoom: 1.2 },
};

export function mount(canvas, ctx = {}) {
  const stage = createEditorialStage(canvas, {
    width: W,
    height: H,
    grid: 16,
    theme: ctx.theme === "dark" ? "dark" : "light",
    cameraPresets: CAMERA_PRESETS,
    initialCamera: "overview",
  });
  let clock = 0;

  function sync(sim = {}) {
    const ids = new Set();
    const tri = !!sim.trident;
    const st = sim.stage ?? 8;
    const fail = !!sim.attachFailed;
    const node = (id, spec) => { stage.upsertNode(id, spec); ids.add(id); };
    const zone = (id, spec) => { stage.upsertZone(id, spec); ids.add(id); };
    const link = (id, from, to, on, opts = {}) => {
      stage.upsertConnector(id, { from, to, ...opts, label: on ? opts.label : undefined, active: on, dashed: !on, accent: on ? opts.accent || "teal" : null });
      ids.add(id);
      if (on && opts.pulse) {
        stage.upsertPacket(`p_${id}`, { connectorId: id, progress: (clock * 0.5 + (opts.k || 0)) % 1, accent: opts.accent || "teal", group: opts.group });
        ids.add(`p_${id}`);
      }
    };

    // ---- Kubernetes objects, in the order they come to exist ----
    zone("api", { x: 832, y: 32, w: 272, h: 576, title: "Kubernetes objects", group: "k8s" });
    const row = (id, i, title, sub, exists, accent) =>
      node(id, { x: 848, y: 80 + i * 84, w: 240, h: 68, anchorOffset: { x: 0, y: 34 }, title, subtitle: exists ? sub : "not created yet", accent: exists ? accent : null, dimmed: !exists, group: "k8s" });
    row("sc", 0, `StorageClass ${sim.storageClass || ""}`, "WaitForFirstConsumer", true, st === 0 ? "cobalt" : null);
    row("pvc", 1, tri ? "PVC" : "PVC data", `${sim.volumeMode || "Filesystem"} · ${sim.pvcStatus}`, !!sim.pvcExists, sim.pvExists ? "teal" : "gold");
    row("pod", 2, tri ? "Pod" : "Pod db-0", st < 5 ? "Pending · worker07 picked" : `${sim.podStatus}`, st >= 2, sim.running ? "teal" : fail ? "ember" : "gold");
    row("pv", 3, "PV pvc-<uid>", "Bound", !!sim.pvExists, "teal");
    row("va", 4, "VolumeAttachment", `worker07 · attached=${sim.vaAttached}`, !!sim.vaExists, sim.attached ? "teal" : fail ? "ember" : "gold");
    row("csinode", 5, "CSINode worker07", tri ? "csi.trident.netapp.io" : "nodeID = SDC GUID", true, null);

    // ---- OpenShift cluster ----
    zone("ocp", { x: 16, y: 32, w: 432, h: 576, title: "OpenShift cluster · lab", group: "cluster" });
    node("cp", { x: 32, y: 80, w: 192, h: 64, title: "control plane ×3", subtitle: st === 2 ? "scheduler → worker07" : st === 5 ? "A/D controller → VA" : "API · scheduler", accent: st === 2 || st === 5 ? "gold" : null, group: "cluster" });
    node("ctrl", {
      x: 240, y: 80, w: 192, h: 64, title: tri ? "trident-controller" : "vxflexos-controller",
      subtitle: fail ? "ControllerPublish failed · retrying" : st === 3 ? "CreateVolume" : st === 6 ? "ControllerPublishVolume" : "provisioner · attacher",
      accent: fail ? "ember" : st >= 3 && st <= 6 ? "orange" : null, group: "ctrl",
    });
    zone("worker07", { x: 32, y: 192, w: 400, h: 400, title: "worker07", subtitle: "RHCOS · kubelet", group: "node" });
    node("pod3d", {
      x: 48, y: 240, w: 176, h: 64, title: tri ? "pod" : "pod db-0", subtitle: st < 2 ? "not scheduled" : st < 5 ? "Pending" : sim.podStatus,
      accent: sim.running ? "teal" : fail ? "ember" : st >= 2 ? "gold" : null, dimmed: st < 2, group: "node",
    });
    node("nodeplugin", {
      x: 240, y: 240, w: 176, h: 64, title: tri ? "trident-node-linux" : "vxflexos-node",
      subtitle: st >= 7 && sim.attached ? (st === 7 ? "NodeStageVolume" : "NodePublishVolume") : "node plugin · DaemonSet",
      accent: st >= 7 && sim.attached ? "teal" : null, group: "node",
    });
    node("sdc", {
      x: 48, y: 368, w: 368, h: 72, title: tri ? "NVMe/TCP host · nvme_tcp" : "SDC · scini",
      subtitle: tri ? "host NQN in /etc/nvme/hostnqn" : !sim.sdcConnected ? "NOT connected to MDM" : sim.mapped ? "volume mapped to this SDC" : "GUID = CSINode nodeID",
      accent: tri ? "cobalt" : sim.sdcConnected ? (sim.mapped ? "teal" : null) : "ember", group: "node",
    });
    node("dev", {
      x: 48, y: 480, w: 368, h: 72, title: sim.block ? "raw device" : sim.device || "device",
      subtitle: sim.published ? (sim.block ? "bind mount to devicePath · no mkfs" : "xfs · bind mount in pod") : sim.staged ? (sim.block ? "no mkfs" : "mkfs xfs · globalmount") : "not present",
      accent: sim.published ? "teal" : sim.staged ? "cobalt" : null, dimmed: !sim.staged, group: "node",
    });
    link("kube", "pod3d", "nodeplugin", st >= 7 && !!sim.attached, { fromSide: "right", toSide: "left", group: "node", accent: "cobalt" });
    link("watch", "cp", "ctrl", [1, 2, 3, 5, 6].includes(st), { fromSide: "right", toSide: "left", group: "ctrl", accent: "gold" });

    // ---- storage ----
    zone("arr", { x: 480, y: 32, w: 320, h: 576, title: tri ? "ONTAP · svm_ocp · production" : "PowerFlex · pd1 / sp1", group: "array" });
    node("pfmp", { x: 496, y: 80, w: 288, h: 64, title: tri ? "ONTAP REST" : "PFMP + MDM", subtitle: "management REST", group: tri ? "ontap" : "pflex", accent: st === 3 || st === 6 ? (fail ? "ember" : "orange") : null });
    node("avol", {
      x: 496, y: 176, w: 288, h: 64, anchorOffset: { x: 0, y: 32 }, title: tri ? "FlexVol trident_pvc_<uuid>" : "volume (CreateVolume)",
      subtitle: tri ? "one namespace" : sim.mapped ? "thin · mapped" : "thin · not mapped", accent: sim.arrayVolume ? "teal" : null, dimmed: !sim.arrayVolume, group: "array",
    });
    node("amap", {
      x: 496, y: 272, w: 288, h: 64, anchorOffset: { x: 0, y: 32 }, title: tri ? "subsystem" : "SDC mapping",
      subtitle: tri ? "host NQN of worker07 + namespace" : fail ? "map failed: SDC not connected" : "volume → SDC of worker07",
      accent: fail ? "ember" : sim.mapped ? "teal" : null, dimmed: !sim.mapped && !fail, group: "array",
    });
    node("net", { x: 496, y: 384, w: 288, h: 56, title: "data network · IP", subtitle: tri ? "NVMe/TCP · port 4420" : "SDC ↔ SDS", group: "net", tone: "clayMid" });
    node("sds", { x: 496, y: 480, w: 288, h: 72, title: tri ? "ONTAP HA pair · NVMe/TCP LIFs" : "SDS ×4", subtitle: sim.arrayVolume ? "volume data here" : "", group: tri ? "ontap" : "pflex", tone: "clayMid" });
    link("rest", "ctrl", "pfmp", st === 3 || st === 6, { fromSide: "right", toSide: "left", group: "ctrl", accent: fail ? "ember" : "orange", label: "REST" });
    link("mk", "pfmp", "avol", !!sim.arrayVolume, { fromSide: "bottom", toSide: "top", group: "array" });
    link("mp", "avol", "amap", !!sim.mapped, { fromSide: "bottom", toSide: "top", group: "array" });
    link("io1", "sdc", "net", !!sim.running, { fromSide: "right", toSide: "left", group: "net", pulse: true, label: "I/O" });
    link("io2", "net", "sds", !!sim.running, { fromSide: "bottom", toSide: "top", group: "net", pulse: true, k: 0.5 });

    // ---- command bar ----
    const c = stageCmd(sim) || { cmd: "", out: "" };
    node("cmd", { x: 16, y: 624, w: 1088, h: 64, title: `stage ${st}/8 · $ ${c.cmd}`, subtitle: `→ ${c.out}`, group: "cmd", tone: "clayMid" });

    stage.removeMissing(ids);
  }

  return {
    engineKind: "C",
    getRegisteredIds: () => stage.getRegisteredIds(),
    getCameraPresets: () => stage.getCameraPresets(),
    setFocus: (ids, accents) => stage.setFocus(ids, accents),
    setReveal: (ids) => stage.setReveal(ids),
    setCamera: (preset, zoom) => stage.setCamera(preset || "overview", zoom),
    resetCamera: () => stage.resetCamera(),
    setTheme: (theme) => stage.setTheme(theme === "dark" ? "dark" : "light"),
    resize: () => stage.resize(),
    getCalloutPos: (id) => stage.projectAnchor(id),
    update(dt, sim = {}) {
      const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0.016;
      clock += safeDt;
      sync(sim);
      stage.render(safeDt);
    },
  };
}

globalThis.STUDIO_SCENE = { mount };
