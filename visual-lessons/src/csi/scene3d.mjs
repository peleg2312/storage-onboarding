// CSI on OpenShift in light 3D for CPU-only PCs. The physical parts (control plane, workers,
// the CSI pods on them, worker07's SDC, the data network, PowerFlex SDS nodes, PFMP, and the
// production-only ONTAP) are low-poly boxes; the Kubernetes and PowerFlex objects live in an
// HTML panel. No post-processing, no shadows, pixel ratio capped, frames drawn only when
// something changes. Falls back to the 2D diagram (scene.mjs) when WebGL is not available.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mount as mount2d } from "./scene.mjs";
import { stageCmd } from "./cmds.mjs";

const ACCENT = { teal: 0x0d9488, gold: 0xd69624, ember: 0xef4444, cobalt: 0x2563eb, orange: 0xe05a1e, violet: 0x7c3aed };
const THEME = {
  light: { bg: 0xf6f5f0, body: 0xe9e7df, dark: 0x9b9991, edge: 0x6b6a64, panel: 0xffffff, ink: "#1d1d1b", sub: "#6b6a64", cable: 0xb9b7af, floor: 0xeceae2 },
  dark: { bg: 0x111317, body: 0x2a2d33, dark: 0x4b4e54, edge: 0x8a8d93, panel: 0x1c1f24, ink: "#eceae2", sub: "#9b9991", cable: 0x4b4e54, floor: 0x16181c },
};
const hex = (n) => "#" + n.toString(16).padStart(6, "0");

// world: OpenShift cluster on the left (control plane at the back, workers in front),
// data network in the middle, storage on the right (PFMP at the back, SDS nodes in front).
const ZW = 0.8; // worker / storage row
const ZC = -2.5; // control plane / management row

const CAMERAS = {
  overview: { pos: [-0.3, 8.0, 12.6], target: [-0.3, 0.1, -0.5] },
  cluster: { pos: [-2.4, 5.0, 8.2], target: [-2.6, 0.3, -0.4] },
  worker: { pos: [0.5, 5.8, 10.0], target: [0.5, 0.3, -0.2] },
  storage: { pos: [2.2, 5.6, 9.2], target: [2.4, 0.3, -0.3] },
};

function webglOK() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

export function mount(canvas, ctx = {}) {
  if (!webglOK()) return mount2d(canvas, ctx);
  try {
    return mount3d(canvas, ctx);
  } catch (err) {
    console.warn("[csi-3d] falling back to 2D:", err);
    return mount2d(canvas, ctx);
  }
}

function mount3d(canvas, ctx) {
  let theme = ctx.theme === "dark" ? "dark" : "light";
  const host = canvas.parentElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power", alpha: false });
  renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(...CAMERAS.overview.pos);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(...CAMERAS.overview.target);
  controls.enableDamping = false;
  controls.minDistance = 3;
  controls.maxDistance = 22;
  controls.maxPolarAngle = Math.PI * 0.48;
  let dirty = true;
  let tween = null;
  controls.addEventListener("change", () => { dirty = true; });
  controls.addEventListener("start", () => { tween = null; });

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8880, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(-4, 8, 6);
  scene.add(sun);

  // ---- HTML layers: labels, objects panel, command bar ----
  const labelLayer = document.createElement("div");
  labelLayer.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden;font-family:var(--sans,system-ui,sans-serif)";
  host.appendChild(labelLayer);
  const cmdBar = document.createElement("div");
  cmdBar.style.cssText = "position:absolute;left:16px;right:16px;bottom:8px;padding:7px 14px;border-radius:10px;font:12px/1.45 var(--mono,ui-monospace,monospace);direction:ltr;text-align:left;pointer-events:none";
  const cmdLine = document.createElement("div");
  const outLine = document.createElement("div");
  outLine.style.opacity = "0.78";
  cmdBar.appendChild(cmdLine);
  cmdBar.appendChild(outLine);
  host.appendChild(cmdBar);

  const parts = new Map(); // id -> { obj, group, anchor, label, row? }
  const mats = [];
  const labels = [];
  let focusSet = null;
  let revealSet = null;

  function mat(color, opts = {}) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, transparent: true, opacity: 1, ...opts });
    m.userData.baseOpacity = opts.opacity ?? 1;
    mats.push(m);
    return m;
  }
  const edgeMat = new THREE.LineBasicMaterial({ color: THEME[theme].edge, transparent: true });
  function box(w, h, d, color, opts) {
    const g = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(g, mat(color, opts));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(g), edgeMat.clone());
    edges.material.userData.baseOpacity = 0.55;
    mesh.add(edges);
    return mesh;
  }
  function label(text, sub = "", kind = "part") {
    const el = document.createElement("div");
    el.style.cssText = "position:absolute;transform:translate(-50%,-100%);white-space:nowrap;padding:3px 8px;border-radius:7px;font-size:12px;line-height:1.25;direction:ltr;text-align:center;transition:opacity .2s";
    const t = document.createElement("div");
    t.style.fontWeight = "650";
    t.textContent = text;
    const s = document.createElement("div");
    s.style.cssText = "font:500 10.5px var(--mono,ui-monospace,monospace);opacity:.85";
    s.textContent = sub;
    el.appendChild(t);
    el.appendChild(s);
    labelLayer.appendChild(el);
    const L = { el, t, s, kind, pos: new THREE.Vector3(), visible: true, accent: null, dim: false };
    labels.push(L);
    return L;
  }
  function reg(id, obj, group, anchor, lbl) {
    parts.set(id, { obj, group, anchor: anchor || new THREE.Vector3(), label: lbl || null });
    if (lbl) lbl.pos.copy(anchor);
    scene.add(obj);
  }

  const C = THEME[theme];
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(26, 12), new THREE.MeshBasicMaterial({ color: C.floor }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.02, 0);
  scene.add(floor);
  const laneLabels = [];
  // a faint pad under the OpenShift cluster and one under the storage
  for (const [x, w, name] of [[-4.1, 5.6, "OPENSHIFT CLUSTER · LAB"], [3.9, 4.6, "STORAGE"]]) {
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(w, 5.0), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.035 }));
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(x, -0.01, -0.55);
    scene.add(pad);
    const L = label(name, "", "lane");
    L.pos.set(x - w / 2 + 1.4, 0.02, 2.25);
    laneLabels.push(L);
  }

  // ---- control plane: 3 nodes ----
  const cpGroup = new THREE.Group();
  for (const x of [-6.0, -4.8, -3.6]) {
    const b = box(1.0, 0.34, 0.8, C.body);
    b.position.set(x, 0.2, ZC);
    cpGroup.add(b);
  }
  reg("cp", cpGroup, "cluster", new THREE.Vector3(-4.8, 0.62, ZC - 0.2), label("control plane ×3", "API server · etcd · scheduler · controller-manager"));

  // ---- workers ----
  const WX = { worker05: -5.9, worker06: -4.1, worker07: -2.2 };
  const workerMesh = {};
  for (const [name, x] of Object.entries(WX)) {
    const g = new THREE.Group();
    const b = box(1.4, 0.42, 1.2, C.body);
    b.position.y = 0.23;
    g.add(b);
    const bezel = box(1.2, 0.08, 0.02, C.dark, { opacity: 0.7 });
    bezel.position.set(0, 0.23, 0.61);
    g.add(bezel);
    g.position.set(x, 0, ZW);
    workerMesh[name] = b;
    const isMain = name === "worker07";
    reg(name, g, isMain ? "node" : "cluster", new THREE.Vector3(isMain ? x - 0.45 : x, -0.05, ZW + 1.0), label(name, isMain ? "RHCOS · kubelet" : "worker", isMain ? "part" : "small"));
  }
  // node plugin pod (DaemonSet) on every worker
  const npMesh = {};
  for (const [name, x] of Object.entries(WX)) {
    const p = box(0.28, 0.28, 0.28, ACCENT.violet, { opacity: 0.9 });
    p.position.set(x - 0.42, 0.6, ZW - 0.15);
    npMesh[name] = p;
    if (name === "worker07") reg("nodeplugin", p, "node", new THREE.Vector3(x - 1.05, 1.0, ZW - 0.2), label("vxflexos-node", "node plugin · DaemonSet"));
    else reg(`np_${name}`, p, "cluster", new THREE.Vector3(x, 0, ZW), null);
  }
  // controller plugin pod (Deployment) on worker05
  const ctrlPod = box(0.42, 0.36, 0.36, ACCENT.orange, { opacity: 0.95 });
  ctrlPod.position.set(WX.worker05 + 0.25, 0.64, ZW - 0.1);
  reg("ctrl", ctrlPod, "ctrl", new THREE.Vector3(WX.worker05 + 0.1, 1.15, ZW - 0.1), label("vxflexos-controller", "provisioner · attacher · driver"));
  // application pod db-0 on worker07 (appears when the scheduler picks the node)
  const appPod = box(0.3, 0.3, 0.3, ACCENT.gold, { opacity: 0.95 });
  appPod.position.set(WX.worker07 + 0.32, 0.61, ZW - 0.15);
  reg("pod3d", appPod, "node", new THREE.Vector3(WX.worker07 + 0.95, 1.0, ZW - 0.15), label("pod db-0", ""));
  // SDC on worker07: a chip on the front face
  const sdcChip = box(0.42, 0.18, 0.06, ACCENT.teal, { opacity: 0.95 });
  sdcChip.position.set(WX.worker07 + 0.35, 0.24, ZW + 0.63);
  reg("sdc", sdcChip, "node", new THREE.Vector3(WX.worker07 + 1.3, 0.12, ZW + 0.95), label("SDC · scini", ""));

  // ---- data network ----
  const sw = box(1.1, 0.2, 0.6, C.body);
  sw.position.set(0.7, 0.12, ZW);
  reg("net", sw, "net", new THREE.Vector3(0.7, 0.38, ZW - 0.2), label("data network", "IP · SDC ↔ SDS"));

  // ---- PowerFlex: SDS nodes and PFMP ----
  const sdsGroup = new THREE.Group();
  const SDSX = [2.3, 3.3, 4.3, 5.3];
  const sdsDisk = [];
  for (const x of SDSX) {
    const b = box(0.85, 0.42, 1.1, C.body);
    b.position.set(x, 0.23, ZW);
    sdsGroup.add(b);
    for (let i = 0; i < 3; i++) {
      const d = box(0.2, 0.08, 0.02, C.dark, { opacity: 0.75 });
      d.position.set(x - 0.24 + i * 0.24, 0.24, ZW + 0.56);
      sdsGroup.add(d);
      sdsDisk.push(d);
    }
  }
  reg("sds", sdsGroup, "pflex", new THREE.Vector3(3.8, 0.62, ZW - 0.25), label("PowerFlex · SDS ×4", "pd1 / sp1"));
  const pfmp = box(1.5, 0.36, 0.8, C.body);
  pfmp.position.set(3.8, 0.2, ZC);
  reg("pfmp", pfmp, "pflex", new THREE.Vector3(3.8, 0.55, ZC), label("PFMP + MDM", "REST · management"));

  // ---- ONTAP (production only, Trident step) ----
  const ontap = new THREE.Group();
  const oc1 = box(2.4, 0.26, 1.1, C.body);
  oc1.position.set(3.8, 0.5, ZW);
  const oc2 = box(2.4, 0.26, 1.1, C.body);
  oc2.position.set(3.8, 0.2, ZW);
  const oshelf = box(2.4, 0.3, 1.1, C.dark, { opacity: 0.9 });
  oshelf.position.set(3.8, 0.8, ZW);
  ontap.add(oc1, oc2, oshelf);
  reg("ontap", ontap, "ontap", new THREE.Vector3(3.8, 1.05, ZW - 0.2), label("ONTAP · svm_ocp", "production · NVMe/TCP LIFs"));

  // ---- cables ----
  const cables = {};
  function cable(id, pts, group, r = 0.026) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.2);
    const m = mat(C.cable);
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(20, pts.length * 12), r, 6), m);
    scene.add(mesh);
    cables[id] = { mesh, curve, group, m };
    parts.set(id, { obj: mesh, group, anchor: curve.getPoint(0.5), label: null });
  }
  for (const [name, x] of Object.entries(WX)) {
    cable(`w_${name}`, [[x + 0.7, 0.18, ZW + 0.3], [x + 1.4, 0.06, ZW + 0.42], [0.15, 0.12, ZW + 0.1]], name === "worker07" ? "node" : "net");
  }
  SDSX.forEach((x, i) => cable(`s_${i}`, [[1.25, 0.12, ZW], [x - 0.3, 0.06, ZW - 0.45], [x, 0.2, ZW - 0.56]], "pflex"));
  cable("s_ontap", [[1.25, 0.12, ZW], [2.0, 0.1, ZW], [2.6, 0.35, ZW]], "ontap");
  // control-plane watch: the controller pod watches PVCs and VolumeAttachments through the API server
  cable("api", [[WX.worker05 + 0.25, 0.82, ZW - 0.1], [-5.2, 1.4, -0.6], [-4.8, 0.38, ZC + 0.2]], "ctrl", 0.02);
  // REST from the controller's driver container to PFMP (management network)
  cable("rest", [[WX.worker05 + 0.45, 0.82, ZW - 0.1], [-2.0, 2.3, -1.4], [2.0, 1.7, ZC], [3.05, 0.3, ZC]], "ctrl", 0.022);
  // kubelet on worker07 to its node plugin (NodeStage / NodePublish)
  cable("kubelet", [[WX.worker07 + 0.32, 0.6, ZW - 0.15], [WX.worker07, 0.95, ZW - 0.3], [WX.worker07 - 0.42, 0.6, ZW - 0.15]], "node", 0.018);

  // pulses: REST on the management arc, I/O on worker07's data path
  const pulseGeo = new THREE.SphereGeometry(0.07, 10, 8);
  const pulses = [];
  for (const [path, k, col] of [["rest", 0, ACCENT.orange], ["rest", 0.5, ACCENT.orange], ["io", 0, ACCENT.teal], ["io", 0.33, ACCENT.teal], ["io", 0.66, ACCENT.teal]]) {
    const s = new THREE.Mesh(pulseGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true }));
    s.visible = false;
    scene.add(s);
    pulses.push({ path, k, s });
  }
  // the I/O path: worker07 → switch → SDS (two hops joined into one curve)
  const ioCurve = new THREE.CatmullRomCurve3(
    [[WX.worker07 + 0.7, 0.18, ZW + 0.3], [-0.6, 0.06, ZW + 0.42], [0.7, 0.18, ZW], [2.0, 0.06, ZW - 0.45], [3.3, 0.2, ZW - 0.56]].map((p) => new THREE.Vector3(...p)),
    false, "catmullrom", 0.2,
  );

  // ---- objects panel (HTML) ----
  const panel = document.createElement("div");
  panel.style.cssText = "position:absolute;right:16px;top:8px;width:318px;padding:9px 11px;border-radius:12px;direction:ltr;text-align:left;pointer-events:none;font-family:var(--sans,system-ui,sans-serif)";
  host.appendChild(panel);
  const rows = {};
  const heads = {};
  function head(id, text) {
    const h = document.createElement("div");
    h.style.cssText = "font:600 10.5px var(--mono,ui-monospace,monospace);letter-spacing:.08em;margin:4px 0 3px";
    h.textContent = text;
    panel.appendChild(h);
    heads[id] = h;
  }
  function row(id, group, title) {
    const r = document.createElement("div");
    r.style.cssText = "margin:2px 0;padding:4px 9px;border-radius:8px;border:1px solid transparent;transition:opacity .2s";
    const tt = document.createElement("div");
    tt.style.cssText = "font-size:12.5px;font-weight:650";
    tt.textContent = title;
    const ss = document.createElement("div");
    ss.style.cssText = "font:500 10.5px var(--mono,ui-monospace,monospace);opacity:.85";
    r.appendChild(tt);
    r.appendChild(ss);
    panel.appendChild(r);
    rows[id] = { el: r, t: tt, s: ss, exists: true, current: false, accent: null };
    parts.set(id, { obj: new THREE.Group(), group, anchor: null, label: null, row: rows[id] });
  }
  head("k8s", "KUBERNETES OBJECTS");
  row("sc", "k8s", "StorageClass");
  row("pvc", "k8s", "PVC data · app1");
  row("pod", "k8s", "Pod db-0");
  row("pv", "k8s", "PV");
  row("va", "k8s", "VolumeAttachment");
  row("csinode", "k8s", "CSINode worker07");
  head("arr", "POWERFLEX OBJECTS");
  row("avol", "array", "volume");
  row("amap", "array", "SDC mapping");
  row("asdc", "array", "SDC of worker07");

  // ---- state ----
  let lastKey = "";
  let sim = {};
  let clock = 0;
  let animRest = false;
  let animIO = false;

  function setColor(m, h, opacity) {
    m.color.setHex(h);
    if (opacity != null) m.userData.baseOpacity = opacity;
  }
  function setRow(id, exists, sub, opts = {}) {
    const r = rows[id];
    r.exists = exists;
    r.s.textContent = exists ? sub : opts.notYet || "not created yet";
    r.accent = opts.accent || null;
    if (opts.title) r.t.textContent = opts.title;
  }

  function applySim(s) {
    sim = s || {};
    const T = THEME[theme];
    const st = sim.stage ?? 8;
    const tri = !!sim.trident;
    const fail = !!sim.attachFailed;

    // --- panel rows, in the order they come to exist ---
    setRow("sc", true, `${sim.driverName} · WaitForFirstConsumer`, { title: `StorageClass ${sim.storageClass}` });
    setRow("pvc", !!sim.pvcExists, `${sim.volumeMode} · RWO · ${sim.pvcStatus}`, { title: tri ? "PVC <pvc>" : "PVC data · app1", accent: sim.pvcExists && !sim.pvExists ? "gold" : null });
    const podSub = st < 2 ? "" : st < 5 ? "Pending · node picked: worker07" : `${sim.podStatus} · worker07`;
    setRow("pod", st >= 2, podSub, { title: tri ? "Pod <pod>" : "Pod db-0", accent: fail ? "ember" : st >= 2 && !sim.running ? "gold" : null });
    setRow("pv", !!sim.pvExists, tri ? "Bound · csi.trident.netapp.io" : "Bound · volumeHandle <systemID>-<volumeID>", { title: "PV pvc-<uid>" });
    setRow("va", !!sim.vaExists, `worker07 · attached=${sim.vaAttached}`, { accent: fail ? "ember" : sim.vaExists && !sim.attached ? "gold" : null });
    setRow("csinode", true, tri ? "driver csi.trident.netapp.io registered" : "nodeID = SDC GUID of worker07");
    heads.arr.textContent = tri ? "ONTAP OBJECTS · svm_ocp" : "POWERFLEX OBJECTS · pd1 / sp1";
    if (tri) {
      setRow("avol", !!sim.arrayVolume, "one namespace inside", { title: "FlexVol trident_pvc_<uuid>" });
      setRow("amap", !!sim.mapped, "host NQN of worker07 · namespace mapped", { title: "subsystem" });
      setRow("asdc", true, "nvme_tcp · /etc/nvme/hostnqn", { title: "worker07 · NVMe/TCP host" });
    } else {
      setRow("avol", !!sim.arrayVolume, sim.mapped ? "thin · mapped" : "thin · not mapped yet", { title: "volume (from CreateVolume)" });
      setRow("amap", !!sim.mapped, "volume → SDC of worker07 (by GUID)", { title: "SDC mapping", accent: fail ? "ember" : null });
      if (fail) { rows.amap.exists = true; rows.amap.s.textContent = "map failed: SDC not connected"; }
      setRow("asdc", true, sim.sdcConnected ? "connected to MDM · approved" : "NOT connected to MDM", { title: "SDC of worker07", accent: sim.sdcConnected ? null : "ember" });
    }
    const current = ["sc", "pvc", "pod", "avol", "pv", "va", "amap", "asdc", "pod"][st];
    for (const [id, r] of Object.entries(rows)) r.current = id === current;

    // --- 3D: who exists and who is working ---
    const lbl = (id) => parts.get(id).label;
    parts.get("pod3d").obj.userData.hiddenBySim = st < 2;
    setColor(appPod.material, sim.running ? ACCENT.teal : fail ? ACCENT.ember : ACCENT.gold, st < 5 ? 0.4 : 0.95);
    lbl("pod3d").t.textContent = tri ? "pod" : "pod db-0";
    lbl("pod3d").s.textContent = st < 5 ? "Pending · node picked" : sim.podStatus;
    lbl("pod3d").accent = sim.running ? "teal" : fail ? "ember" : "gold";

    setColor(sdcChip.material, tri ? ACCENT.cobalt : sim.sdcConnected ? ACCENT.teal : ACCENT.ember, 0.95);
    lbl("sdc").t.textContent = tri ? "NVMe/TCP host" : "SDC · scini";
    lbl("sdc").s.textContent = tri ? "nvme_tcp · hostnqn" : !sim.sdcConnected ? "not connected to MDM" : sim.staged ? (sim.block ? "raw device · no mkfs" : `${sim.device} · xfs`) : sim.mapped ? "volume mapped" : "GUID = CSINode nodeID";
    lbl("sdc").accent = tri ? null : sim.sdcConnected ? (sim.mapped ? "teal" : null) : "ember";

    lbl("nodeplugin").t.textContent = tri ? "trident-node-linux" : "vxflexos-node";
    lbl("nodeplugin").s.textContent = st >= 7 && sim.attached ? (st === 7 ? "NodeStageVolume" : "NodePublishVolume") : "node plugin · DaemonSet";
    lbl("nodeplugin").accent = st >= 7 && sim.attached ? "teal" : null;
    lbl("ctrl").t.textContent = tri ? "trident-controller" : "vxflexos-controller";
    const ctrlWork = fail ? "ControllerPublish failed · retrying" : { 1: "provisioner: waits for node", 2: "provisioner: waits for node", 3: "CreateVolume", 4: "PV created", 5: "attacher sees the VA", 6: "ControllerPublishVolume" }[st];
    lbl("ctrl").s.textContent = ctrlWork || "provisioner · attacher · driver";
    lbl("ctrl").accent = fail ? "ember" : st >= 3 && st <= 6 ? "orange" : null;
    lbl("cp").s.textContent = st === 2 ? "scheduler picks worker07" : st === 5 ? "attach/detach controller → VolumeAttachment" : "API server · etcd · scheduler · controller-manager";
    lbl("cp").accent = st === 2 || st === 5 ? "gold" : null;
    lbl("pfmp").s.textContent = st === 3 ? "REST: create volume" : st === 6 ? (fail ? "REST: map failed" : "REST: map to SDC") : "REST · management";
    lbl("pfmp").accent = st === 3 || st === 6 ? (fail && st === 6 ? "ember" : "orange") : null;
    laneLabels[0].t.textContent = tri ? "OPENSHIFT CLUSTER · PRODUCTION" : "OPENSHIFT CLUSTER · LAB";
    lbl("net").s.textContent = tri ? "IP · NVMe/TCP · port 4420" : "IP · SDC ↔ SDS";
    parts.get("rest").obj.userData.hiddenBySim = tri;
    lbl("sds").s.textContent = sim.arrayVolume ? "pd1 / sp1 · volume spread on all SDSs" : "pd1 / sp1";
    lbl("worker07").accent = "cobalt";

    for (const d of sdsDisk) setColor(d.material, sim.arrayVolume ? ACCENT.teal : T.dark, sim.arrayVolume ? 0.85 : 0.75);
    setColor(cables.api.m, [1, 2, 3, 5, 6].includes(st) ? ACCENT.gold : T.cable, 1);
    setColor(cables.rest.m, st === 3 || st === 6 ? (fail ? ACCENT.ember : ACCENT.orange) : T.cable, 1);
    setColor(cables.kubelet.m, st >= 7 && sim.attached ? ACCENT.violet : T.cable, 1);
    const io = !!sim.running;
    setColor(cables.w_worker07.m, io ? ACCENT.teal : !tri && !sim.sdcConnected ? ACCENT.ember : T.cable, 1);
    for (let i = 0; i < SDSX.length; i++) setColor(cables[`s_${i}`].m, io ? ACCENT.teal : T.cable, 1);
    setColor(cables.s_ontap.m, io ? ACCENT.teal : T.cable, 1);
    setColor(workerMesh.worker07.material, T.body, 1);
    animRest = !tri && (st === 3 || (st === 6 && !fail));
    animIO = io;

    // --- command bar ---
    const c = stageCmd(sim) || { cmd: "", out: "" };
    cmdLine.innerHTML = "";
    const b = document.createElement("b");
    b.textContent = `stage ${st}/8 · ${sim.actor || ""}  ›  `;
    b.style.fontFamily = "var(--sans,system-ui)";
    cmdLine.appendChild(b);
    cmdLine.appendChild(document.createTextNode("$ " + c.cmd));
    outLine.textContent = "→ " + c.out;
    applyLook();
  }

  function isOn(id, group) {
    return !revealSet || revealSet.has(id) || (group && revealSet.has(group));
  }
  function isFocused(id, group) {
    return !focusSet || focusSet.has(id) || (group && focusSet.has(group));
  }

  function applyLook() {
    const T = THEME[theme];
    scene.background = new THREE.Color(T.bg);
    floor.material.color.setHex(T.floor);
    for (const [id, p] of parts) {
      if (p.row) continue;
      const shown = isOn(id, p.group) && !p.obj.userData.hiddenBySim;
      p.obj.visible = shown;
      const f = isFocused(id, p.group) ? 1 : 0.22;
      p.obj.traverse((o) => {
        if (o.material) {
          const base = o.material.userData.baseOpacity ?? 1;
          o.material.opacity = base * f;
          o.material.depthWrite = base * f > 0.9;
        }
      });
      if (p.label) {
        p.label.visible = shown;
        p.label.dim = f < 1;
      }
    }
    for (const L of labels) {
      const acc = L.accent ? hex(ACCENT[L.accent]) : null;
      const lane = L.kind === "lane";
      L.el.style.background = lane ? "transparent" : theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(255,255,255,.92)";
      L.el.style.border = lane ? "none" : `1px solid ${acc || (theme === "dark" ? "#3a3d43" : "#d6d4cc")}`;
      L.el.style.color = T.ink;
      L.t.style.color = lane ? T.sub : acc || T.ink;
      L.t.style.letterSpacing = lane ? ".12em" : "";
      L.t.style.fontSize = lane ? "10.5px" : L.kind === "small" ? "11px" : "";
      L.el.style.padding = L.kind === "small" ? "1px 6px" : "3px 8px";
      L.s.style.color = T.sub;
      L.s.style.display = L.s.textContent && L.kind !== "small" ? "" : "none";
    }
    const dark = theme === "dark";
    panel.style.background = dark ? "rgba(28,31,36,.92)" : "rgba(255,255,255,.9)";
    panel.style.border = `1px solid ${dark ? "#3a3d43" : "#d6d4cc"}`;
    panel.style.color = T.ink;
    for (const h of Object.values(heads)) h.style.color = T.sub;
    panel.style.display = isOn("sc", "k8s") || isOn("avol", "array") ? "" : "none";
    const arrOn = isOn("avol", "array");
    heads.arr.style.display = arrOn ? "" : "none";
    for (const [id, r] of Object.entries(rows)) {
      const p = parts.get(id);
      const on = isOn(id, p.group);
      r.el.style.display = on ? "" : "none";
      const foc = isFocused(id, p.group);
      const acc = r.accent ? ACCENT[r.accent] : r.current ? ACCENT.cobalt : null;
      const h = acc ? hex(acc) : null;
      r.el.style.opacity = !r.exists ? "0.4" : foc ? "1" : "0.55";
      r.el.style.borderColor = h || "transparent";
      r.el.style.background = h ? h + "14" : "transparent";
      r.t.style.color = h || T.ink;
      r.s.style.color = T.sub;
    }
    cmdBar.style.background = dark ? "rgba(28,31,36,.9)" : "rgba(236,234,226,.94)";
    cmdBar.style.color = T.ink;
    cmdBar.style.border = `1px solid ${dark ? "#3a3d43" : "#d6d4cc"}`;
    cmdBar.style.display = isOn("cmd", "cmd") ? "" : "none";
    dirty = true;
  }

  // ---- camera tween ----
  function goTo(preset, zoom = 1) {
    const c = CAMERAS[preset] || CAMERAS.overview;
    const target = new THREE.Vector3(...c.target);
    const dir = new THREE.Vector3(...c.pos).sub(target);
    const pos = target.clone().add(dir.multiplyScalar(1 / Math.max(0.4, zoom || 1)));
    tween = { t: 0, p0: camera.position.clone(), p1: pos, q0: controls.target.clone(), q1: target };
    dirty = true;
  }

  // keep the scene left of the objects panel: shift the projection by half the panel width
  function resize() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const shift = Math.min(150, w * 0.11);
    camera.setViewOffset(w, h, shift, 0, w, h);
    camera.updateProjectionMatrix();
    dirty = true;
  }
  resize();
  window.addEventListener("resize", resize);

  const v = new THREE.Vector3();
  function project(vec) {
    v.copy(vec).project(camera);
    const w = host.clientWidth;
    const h = host.clientHeight;
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, visible: v.z < 1 };
  }
  function placeLabels() {
    for (const L of labels) {
      if (!L.visible) { L.el.style.display = "none"; continue; }
      const p = project(L.pos);
      L.el.style.display = p.visible ? "" : "none";
      L.el.style.left = p.x.toFixed(1) + "px";
      L.el.style.top = p.y.toFixed(1) + "px";
      L.el.style.opacity = L.dim ? "0.35" : "1";
    }
  }
  applyLook();

  let since = 0;
  return {
    engineKind: "A",
    getRegisteredIds: () => [...parts.keys(), "cmd"],
    getCameraPresets: () => Object.keys(CAMERAS),
    setFocus(ids) { focusSet = ids && ids.length ? new Set(ids) : null; applyLook(); },
    setReveal(ids) { revealSet = ids && ids.length ? new Set(ids) : null; applyLook(); },
    setCamera(preset, zoom) { goTo(preset || "overview", zoom); },
    resetCamera() { goTo("overview", 1); },
    setTheme(t) {
      theme = t === "dark" ? "dark" : "light";
      lastKey = "";
      applyLook();
    },
    resize,
    getCalloutPos(id) {
      const p = parts.get(id);
      if (p && p.row) {
        const hr = host.getBoundingClientRect();
        const rr = p.row.el.getBoundingClientRect();
        return { x: rr.left - hr.left, y: rr.top - hr.top + rr.height / 2, visible: panel.style.display !== "none" && p.row.el.style.display !== "none" };
      }
      if (!p || !p.obj.visible) return { x: NaN, y: NaN, visible: false };
      return project(p.anchor);
    },
    update(dt, s = {}) {
      const key = JSON.stringify(s) + theme;
      if (key !== lastKey) { lastKey = key; applySim(s); }
      const step = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0.016;
      clock += step;
      if (tween) {
        tween.t = Math.min(1, tween.t + step / 0.9);
        const e = tween.t < 0.5 ? 2 * tween.t * tween.t : 1 - Math.pow(-2 * tween.t + 2, 2) / 2;
        camera.position.lerpVectors(tween.p0, tween.p1, e);
        controls.target.lerpVectors(tween.q0, tween.q1, e);
        camera.lookAt(controls.target);
        if (tween.t >= 1) tween = null;
        dirty = true;
      }
      // pulses: about 24 frames a second, only while REST or I/O is flowing
      since += step;
      const anim = animRest || animIO;
      if (anim && since >= 1 / 24) {
        since = 0;
        for (const q of pulses) {
          const on = q.path === "rest" ? animRest && isOn("rest", "ctrl") : animIO && isOn("sds", "pflex");
          q.s.visible = on;
          if (on) {
            const c = q.path === "rest" ? cables.rest.curve : ioCurve;
            const t = (clock * (q.path === "rest" ? 0.35 : 0.5) + q.k) % 1;
            q.s.position.copy(c.getPoint(t));
          }
        }
        dirty = true;
      } else if (!anim) {
        for (const q of pulses) if (q.s.visible) { q.s.visible = false; dirty = true; }
      }
      if (dirty) {
        controls.update();
        renderer.render(scene, camera);
        placeLabels();
        dirty = false;
      }
    },
  };
}

globalThis.STUDIO_SCENE = { mount };
