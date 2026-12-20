// The trainee's lab in light 3D for CPU-only PCs. Back half: the FC world (UCS chassis with the
// ESXi blades and the Linux VM, FI-A/B in NPV, MDS-A/B, NetApp HA pair, PowerMax). Front half: the
// IP world (OpenShift workers with the SDC, two data-network switches, three PowerFlex SDS nodes).
// Logical objects of each chain sit in an HTML panel, the key command of the hop in a bar at the
// bottom. No post-processing, no shadows, pixel ratio capped, frames drawn only when something
// changes (pulses capped at 24 fps). Falls back to the 2D diagram (scene.mjs) without WebGL.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mount as mount2d } from "./scene.mjs";
import { CHAINS, ROWS, rowState, summary, commandLines } from "./content.mjs";

const ACCENT = { teal: 0x0d9488, gold: 0xd69624, ember: 0xef4444, cobalt: 0x2563eb, violet: 0x7c3aed };
const THEME = {
  light: { bg: 0xf6f5f0, body: 0xe9e7df, dark: 0x9b9991, edge: 0x6b6a64, panel: 0xffffff, ink: "#1d1d1b", sub: "#6b6a64", cable: 0xc4c2ba, floor: 0xeceae2 },
  dark: { bg: 0x111317, body: 0x2a2d33, dark: 0x4b4e54, edge: 0x8a8d93, panel: 0x1c1f24, ink: "#eceae2", sub: "#9b9991", cable: 0x3b3e44, floor: 0x16181c },
};
const hex = (n) => "#" + n.toString(16).padStart(6, "0");

// world layout: x runs consumer -> storage. FC world at the back (fabric A z=-2.5, fabric B z=-0.9),
// IP world at the front (data net 1 z=1.9, data net 2 z=3.1).
const ZA = -2.5;
const ZB = -0.9;
const ZC = -1.7; // FC centre line
const Z1 = 1.9;
const Z2 = 3.1;
const ZI = 2.5; // IP centre line

const CAMERAS = {
  overview: { pos: [-1.6, 10.2, 11.6], target: [-1.6, 0.2, 0.3] },
  fc: { pos: [-1.7, 7.8, 8.6], target: [-1.7, 0.6, -1.7] },
  ntap: { pos: [-1.9, 7.6, 8.4], target: [-1.9, 0.6, -1.7] },
  pmax: { pos: [-1.1, 7.8, 8.6], target: [-1.1, 0.6, -1.7] },
  vm: { pos: [-4.0, 5.6, 5.9], target: [-4.0, 1.0, -1.6] },
  pflex: { pos: [-1.9, 6.8, 9.8], target: [-1.9, 0.4, 1.85] },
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
    console.warn("[lab-chain-3d] falling back to 2D:", err);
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
  controls.maxDistance = 26;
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
  cmdBar.style.cssText = "position:absolute;left:16px;right:16px;bottom:30px;padding:7px 14px;border-radius:10px;font:12px/1.45 var(--mono,ui-monospace,monospace);direction:ltr;text-align:left;pointer-events:none";
  host.appendChild(cmdBar);

  const parts = new Map(); // id -> { obj, group, anchor, label, row? }
  const labels = [];
  let focusSet = null;
  let revealSet = null;
  const C = THEME[theme];

  function mat(color, opts = {}) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, transparent: true, opacity: 1, ...opts });
    m.userData.baseOpacity = opts.opacity ?? 1;
    return m;
  }
  const edgeBase = new THREE.LineBasicMaterial({ color: C.edge, transparent: true });
  function box(w, h, d, color, opts) {
    const g = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(g, mat(color, opts));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(g), edgeBase.clone());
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
    s.style.cssText = "font:500 10.5px var(--mono,ui-monospace,monospace);opacity:.85;white-space:pre;text-align:left";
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

  // ---- floor and lanes ----
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 16), new THREE.MeshBasicMaterial({ color: C.floor }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(-0.5, -0.02, 0.3);
  scene.add(floor);
  const laneDefs = [
    [ZA, "FABRIC A", -4.4, 6.0, "fabric"],
    [ZB, "FABRIC B", -4.4, 6.0, "fabric"],
    [ZI, "DATA NETWORKS · IP", -2.9, 3.4, "ipnet"],
  ];
  for (const [z, name, x, w, group] of laneDefs) {
    const stripMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.035, depthWrite: false });
    stripMat.userData.baseOpacity = 0.035;
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(w, z === ZI ? 2.0 : 0.8), stripMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(x + w / 2 - 1.4, -0.01, z);
    const L = label(name, "", "lane");
    reg("lane_" + name, strip, group, new THREE.Vector3(x - 0.9, 0.02, z + (z === ZA ? -0.45 : z === ZB ? 0.75 : 1.35)), L);
  }

  // ---- UCS chassis with ESXi blades ----
  const UX = -5.6;
  const chassis = new THREE.Group();
  const cbody = box(1.3, 1.25, 1.0, C.body);
  cbody.position.y = 0.63;
  chassis.add(cbody);
  const blades = [];
  for (let i = 0; i < 8; i++) {
    const special = i === 0 ? ACCENT.teal : i === 1 ? ACCENT.gold : C.dark;
    const slot = box(0.58, 0.12, 0.04, special, { opacity: i < 2 ? 0.95 : 0.55 });
    slot.position.set(i % 2 ? 0.31 : -0.31, 0.25 + Math.floor(i / 2) * 0.27, 0.52);
    chassis.add(slot);
    blades.push(slot);
  }
  chassis.position.set(UX, 0, ZC);
  reg("esx", chassis, "esx", new THREE.Vector3(UX - 1.3, 0.35, ZC - 0.1), label("ESXi · lab cluster", "UCS blades"));
  const trainee = new THREE.Group();
  trainee.position.set(UX, 0, ZC);
  reg("trainee", trainee, "esx", new THREE.Vector3(UX - 0.55, -0.1, ZC + 1.3), label("host החפיפה", "spare blade · no zones at start"));
  const hbaA = box(0.18, 0.18, 0.12, C.dark);
  hbaA.position.set(UX, 0.7, ZC - 0.56);
  reg("vhba_a", hbaA, "esx", new THREE.Vector3(UX + 0.75, 0.3, ZA - 0.35), label("vmhba-A", ""));
  const hbaB = box(0.18, 0.18, 0.12, C.dark);
  hbaB.position.set(UX, 0.7, ZC + 0.56);
  reg("vhba_b", hbaB, "esx", new THREE.Vector3(UX + 1.6, 0.3, ZB + 0.6), label("vmhba-B", ""));

  // ---- the Linux VM and the two datastores, floating above the chassis ----
  const vm = box(0.6, 0.34, 0.42, ACCENT.violet, { opacity: 0.85 });
  vm.position.set(UX + 0.1, 2.5, ZC - 0.3);
  const vmLabel = label("Linux VM", "", "logical");
  reg("linuxvm", vm, "vm", new THREE.Vector3(UX + 0.1, 2.75, ZC - 0.3), vmLabel);
  const dsN = box(0.8, 0.05, 0.6, C.panel, { opacity: 0.92 });
  dsN.position.set(UX - 0.35, 1.45, ZC + 0.05);
  const dsP = box(0.8, 0.05, 0.6, C.panel, { opacity: 0.92 });
  dsP.position.set(UX + 0.55, 1.45, ZC + 0.05);
  const dsLabel = label("datastores", "", "logical");
  reg("ds_ntap", dsN, "vm", new THREE.Vector3(UX + 0.1, 1.62, ZC + 0.05), dsLabel);
  parts.get("ds_ntap").anchor = new THREE.Vector3(UX - 0.35, 1.5, ZC + 0.05);
  reg("ds_pmax", dsP, "vm", new THREE.Vector3(UX + 0.55, 1.5, ZC + 0.05), null);

  // ---- Fabric Interconnects and MDS ----
  function switchBox(id, x, z, h, title, sub, group, w = 1.1) {
    const g = new THREE.Group();
    const b = box(w, h, 0.62, C.body);
    b.position.y = h / 2 + 0.2;
    g.add(b);
    const ports = box(w * 0.82, 0.04, 0.02, C.dark);
    ports.position.set(0, h / 2 + 0.2, 0.32);
    g.add(ports);
    const legs = box(w, 0.2, 0.62, C.dark, { opacity: 0.25 });
    legs.position.y = 0.1;
    g.add(legs);
    g.position.set(x, 0, z);
    const L = label(title, sub);
    reg(id, g, group, new THREE.Vector3(x, h + 0.35, z), L);
    return { g, b, L };
  }
  const FIX = -3.4;
  const MDX = -1.3;
  switchBox("fi_a", FIX, ZA, 0.16, "FI-A", "UCS · NPV", "fabric");
  switchBox("fi_b", FIX, ZB, 0.16, "FI-B", "UCS · NPV", "fabric");
  const mdsA = switchBox("mds_a", MDX, ZA, 0.3, "MDS-A", "zoning", "fabric");
  const mdsB = switchBox("mds_b", MDX, ZB, 0.3, "MDS-B", "zoning", "fabric");

  // ---- NetApp AFF HA pair ----
  const NX = 1.2;
  const shelf = box(1.3, 0.3, 1.5, C.dark, { opacity: 0.9 });
  shelf.position.set(NX, 0.15, ZC);
  scene.add(shelf);
  parts.set("ntap_shelf", { obj: shelf, group: "ntap", anchor: new THREE.Vector3(), label: null });
  const ctrl1 = box(1.3, 0.24, 1.5, C.body);
  ctrl1.position.set(NX, 0.72, ZC);
  const ctrl2 = box(1.3, 0.24, 1.5, C.body);
  ctrl2.position.set(NX, 0.44, ZC);
  reg("ntap", ctrl1, "ntap", new THREE.Vector3(NX, 1.12, ZC - 0.35), label("NetApp HA pair", "node-01 · node-02"));
  parts.set("ntap2", { obj: ctrl2, group: "ntap", anchor: new THREE.Vector3(), label: null });
  scene.add(ctrl2);
  const lifDefs = [
    { path: "n1a", y: 0.72, z: ZC - 0.42 },
    { path: "n1b", y: 0.72, z: ZC + 0.42 },
    { path: "n2a", y: 0.44, z: ZC - 0.42 },
    { path: "n2b", y: 0.44, z: ZC + 0.42 },
  ];
  const lifMesh = {};
  for (const l of lifDefs) {
    const p = box(0.07, 0.13, 0.18, C.dark);
    p.position.set(NX - 0.69, l.y, l.z);
    lifMesh[l.path] = p;
    scene.add(p);
    parts.set("lif_" + l.path, { obj: p, group: "ntap", anchor: p.position.clone(), label: null });
  }

  // ---- PowerMax ----
  const PX = 3.6;
  const pmaxBody = box(0.95, 1.55, 1.1, C.body);
  pmaxBody.position.set(PX, 0.78, ZC);
  reg("pmax", pmaxBody, "pmax", new THREE.Vector3(PX, 1.85, ZC), label("PowerMax", "lab array"));
  const faDefs = [
    { path: "d1a", y: 1.15, z: ZC - 0.32 },
    { path: "d2a", y: 0.75, z: ZC - 0.32 },
    { path: "d1b", y: 1.15, z: ZC + 0.32 },
    { path: "d2b", y: 0.75, z: ZC + 0.32 },
  ];
  const faMesh = {};
  for (const f of faDefs) {
    const p = box(0.07, 0.13, 0.18, C.dark);
    p.position.set(PX - 0.51, f.y, f.z);
    faMesh[f.path] = p;
    scene.add(p);
    parts.set("fa_" + f.path, { obj: p, group: "pmax", anchor: p.position.clone(), label: null });
  }

  // ---- OpenShift workers with SDC ----
  const WX = -5.6;
  const workers = [];
  for (let i = 0; i < 3; i++) {
    const w = box(1.2, 0.2, 0.9, i === 0 ? C.body : C.body, { opacity: i === 0 ? 1 : 0.85 });
    w.position.set(WX, 0.15 + i * 0.3, ZI);
    const sdcTag = box(0.24, 0.12, 0.03, i === 0 ? ACCENT.teal : C.dark, { opacity: 0.9 });
    sdcTag.position.set(0.38, 0, 0.47);
    w.add(sdcTag);
    workers.push({ w, sdcTag });
    scene.add(w);
    parts.set("worker" + i, { obj: w, group: "ocp", anchor: new THREE.Vector3(), label: null });
  }
  parts.get("worker0").label = label("OpenShift workers", "SDC (scini) on each");
  parts.get("worker0").anchor = new THREE.Vector3(WX - 0.9, 0.0, ZI + 1.0);
  parts.get("worker0").label.pos.copy(parts.get("worker0").anchor);
  const sdcPart = new THREE.Group();
  scene.add(sdcPart);
  const sdcLabel = label("SDC", "", "logical");
  parts.set("sdc", { obj: sdcPart, group: "ocp", anchor: new THREE.Vector3(WX + 1.05, 0.25, ZI + 0.75), label: sdcLabel });
  sdcLabel.pos.copy(parts.get("sdc").anchor);
  const pod = box(0.5, 0.3, 0.4, ACCENT.cobalt, { opacity: 0.85 });
  pod.position.set(WX + 0.1, 1.25, ZI + 0.05);
  const podLabel = label("pod lab-writer", "", "logical");
  reg("pod", pod, "ocp", new THREE.Vector3(WX + 0.75, 1.5, ZI + 0.05), podLabel);
  const midAnchor = new THREE.Group();
  reg("mid", midAnchor, "pflex", new THREE.Vector3(2.4, 1.0, 0.5), null);

  // ---- data-network switches and SDS nodes ----
  const SWX = -2.9;
  switchBox("ipsw1", SWX, Z1, 0.14, "data net 1", "IP switch", "ipnet", 0.9);
  switchBox("ipsw2", SWX, Z2, 0.14, "data net 2", "IP switch", "ipnet", 0.9);
  const sdsX = [-0.6, 0.8, 2.2];
  const sdsMesh = [];
  for (const [i, x] of sdsX.entries()) {
    const n = box(1.0, 0.42, 0.95, C.body);
    n.position.set(x, 0.3, ZI);
    const disks = box(0.8, 0.06, 0.02, C.dark);
    disks.position.set(0, 0, 0.49);
    n.add(disks);
    sdsMesh.push(n);
    scene.add(n);
    parts.set("sds" + i, { obj: n, group: "pflex", anchor: new THREE.Vector3(), label: null });
  }
  parts.get("sds1").label = label("PowerFlex · 3 SDS nodes", "MDM cluster on the 3 nodes · pd_lab / sp_lab_mg");
  parts.get("sds1").anchor = new THREE.Vector3(0.8, 0.85, ZI - 0.1);
  parts.get("sds1").label.pos.copy(parts.get("sds1").anchor);

  // ---- cables ----
  const cables = {};
  function cable(id, pts, group) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.1);
    const m = mat(C.cable);
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(16, pts.length * 10), 0.026, 6), m);
    scene.add(mesh);
    cables[id] = { mesh, curve, group, m };
    parts.set(id, { obj: mesh, group, anchor: curve.getPoint(0.5), label: null });
  }
  cable("hba_fi_a", [[UX, 0.7, ZC - 0.62], [UX + 1.2, 0.25, ZA], [FIX - 0.55, 0.28, ZA]], "fabric");
  cable("hba_fi_b", [[UX, 0.7, ZC + 0.62], [UX + 1.2, 0.25, ZB], [FIX - 0.55, 0.28, ZB]], "fabric");
  cable("fi_mds_a", [[FIX + 0.55, 0.28, ZA], [MDX - 0.55, 0.33, ZA]], "fabric");
  cable("fi_mds_b", [[FIX + 0.55, 0.28, ZB], [MDX - 0.55, 0.33, ZB]], "fabric");
  for (const l of lifDefs) {
    const z = l.path.endsWith("a") ? ZA : ZB;
    cable("nz_" + l.path, [[MDX + 0.55, 0.36, z], [MDX + 1.4, 0.3, z], [NX - 1.2, l.y, l.z + (l.path.endsWith("a") ? -0.15 : 0.15)], [NX - 0.72, l.y, l.z]], "ntap");
  }
  for (const f of faDefs) {
    const back = f.path.endsWith("a");
    const z = back ? ZA : ZB;
    const zr = back ? ZA - 0.45 : ZB + 0.5;
    const yr = f.path.startsWith("d1") ? 0.12 : 0.06;
    cable("pz_" + f.path, [[MDX + 0.55, 0.4, z], [MDX + 1.2, yr, zr], [NX, yr, zr], [PX - 1.2, yr + 0.3, zr], [PX - 0.9, f.y, f.z], [PX - 0.54, f.y, f.z]], "pmax");
  }
  for (const [i, wk] of workers.entries()) {
    if (i !== 0) continue;
    cable("w_sw1", [[WX + 0.6, 0.15, ZI - 0.2], [WX + 1.6, 0.25, Z1], [SWX - 0.45, 0.27, Z1]], "ipnet");
    cable("w_sw2", [[WX + 0.6, 0.15, ZI + 0.2], [WX + 1.6, 0.25, Z2], [SWX - 0.45, 0.27, Z2]], "ipnet");
  }
  for (const [i, x] of sdsX.entries()) {
    cable(`sw1_s${i}`, [[SWX + 0.45, 0.27, Z1], [x - 0.9, 0.22, Z1], [x - 0.2, 0.3, ZI - 0.48]], "ipnet");
    cable(`sw2_s${i}`, [[SWX + 0.45, 0.27, Z2], [x - 0.9, 0.22, Z2], [x - 0.2, 0.3, ZI + 0.48]], "ipnet");
  }
  // one I/O followed end to end, per chain
  const journeys = {
    ntap: new THREE.CatmullRomCurve3([
      [UX + 0.1, 2.35, ZC - 0.3], [UX + 0.05, 1.4, ZC - 0.45], [UX, 0.95, ZC - 0.5], [UX, 0.7, ZC - 0.62], [UX + 1.2, 0.25, ZA], [FIX, 0.4, ZA], [MDX, 0.5, ZA],
      [MDX + 1.4, 0.3, ZA], [NX - 1.2, 0.72, ZC - 0.57], [NX - 0.72, 0.72, ZC - 0.42],
    ].map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.2),
    pmax: new THREE.CatmullRomCurve3([
      [UX + 0.55, 1.42, ZC + 0.05], [UX + 0.3, 1.2, ZC - 0.3], [UX, 0.95, ZC - 0.5], [UX, 0.7, ZC - 0.62], [UX + 1.2, 0.25, ZA], [FIX, 0.4, ZA], [MDX, 0.5, ZA],
      [MDX + 1.2, 0.12, ZA - 0.45], [NX, 0.12, ZA - 0.45], [PX - 1.2, 0.42, ZA - 0.45], [PX - 0.9, 1.15, ZC - 0.32], [PX - 0.54, 1.15, ZC - 0.32],
    ].map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.2),
    pflex: new THREE.CatmullRomCurve3([
      [WX + 0.1, 1.15, ZI + 0.05], [WX + 0.3, 0.8, ZI], [WX + 0.6, 0.15, ZI - 0.2], [WX + 1.6, 0.25, Z1], [SWX, 0.35, Z1],
      [SWX + 0.45, 0.27, Z1], [0.0, 0.22, Z1], [0.7, 0.3, ZI - 0.48],
    ].map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.2),
  };
  const ioMat = new THREE.MeshBasicMaterial({ color: ACCENT.cobalt, transparent: true });
  const io = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), ioMat);
  io.visible = false;
  scene.add(io);
  const pulseGeo = new THREE.SphereGeometry(0.06, 10, 8);
  const pulses = [];
  const pulseIds = ["nz_n1a", "nz_n1b", "pz_d1a", "pz_d2a", "pz_d1b", "pz_d2b", "w_sw1", "w_sw2", "sw1_s0", "sw1_s1", "sw1_s2", "sw2_s0", "sw2_s1", "sw2_s2"];
  for (const id of pulseIds) {
    const s = new THREE.Mesh(pulseGeo, new THREE.MeshBasicMaterial({ color: ACCENT.teal, transparent: true }));
    s.visible = false;
    scene.add(s);
    pulses.push({ id, s, k: Math.random() });
  }

  // ---- logical objects panel ----
  const panel = document.createElement("div");
  panel.style.cssText = "position:absolute;right:16px;top:8px;width:322px;padding:8px 10px;border-radius:12px;direction:ltr;text-align:left;pointer-events:none;font-family:var(--sans,system-ui,sans-serif)";
  host.appendChild(panel);
  const sections = {};
  const rows = {};
  for (const ch of CHAINS) {
    const sec = document.createElement("div");
    sec.style.cssText = "margin:2px 0 6px";
    const h = document.createElement("div");
    h.style.cssText = "display:flex;justify-content:space-between;align-items:center;font:600 10.5px var(--mono,ui-monospace,monospace);letter-spacing:.06em;margin:2px 0 3px";
    const ht = document.createElement("span");
    ht.textContent = ch.head;
    const hs = document.createElement("span");
    hs.style.cssText = "font-weight:650;letter-spacing:0;padding:1px 6px;border-radius:6px";
    h.appendChild(ht);
    h.appendChild(hs);
    sec.appendChild(h);
    const body = document.createElement("div");
    sec.appendChild(body);
    const chips = document.createElement("div");
    chips.style.cssText = "display:flex;flex-wrap:wrap;gap:3px 4px;margin:1px 0 2px";
    sec.appendChild(chips);
    panel.appendChild(sec);
    sections[ch.key] = { sec, h, ht, hs, body, chips, ch };
  }
  for (const [id, chain, , title, short] of ROWS) {
    const chip = document.createElement("span");
    chip.style.cssText = "font:600 11px/1.2 var(--sans,system-ui,sans-serif);padding:3px 7px;border-radius:6px;border:1px solid transparent";
    chip.textContent = short;
    sections[chain].chips.appendChild(chip);
    const r = document.createElement("div");
    r.style.cssText = "margin:1px 0;padding:3px 8px;border-radius:7px;border:1px solid transparent;transition:opacity .2s";
    const tt = document.createElement("div");
    tt.style.cssText = "font-size:12.5px;font-weight:650;line-height:1.3";
    tt.textContent = title;
    const ss = document.createElement("div");
    ss.style.cssText = "font:500 10.5px/1.3 var(--mono,ui-monospace,monospace);opacity:.9";
    r.appendChild(tt);
    r.appendChild(ss);
    sections[chain].body.appendChild(r);
    rows[id] = { el: r, t: tt, s: ss, chip, chain, made: true, bad: false, current: false };
    parts.set(id, { obj: new THREE.Group(), group: chain, anchor: null, label: null, row: rows[id] });
  }

  // ---- state application ----
  let sim = {};
  let lastKey = "";
  let clock = 0;
  let animate = false;
  function setColor(m, hx, opacity) {
    m.color.setHex(hx);
    m.userData.baseOpacity = opacity ?? 1;
  }
  const carriesFabric = (f) => (sim.ntapPaths || []).some((p) => p.fabric === f && p.state === "AO") || (sim.pmaxPaths || []).some((p) => p.fabric === f && p.state === "active");

  function applySim(s) {
    sim = s || {};
    const T = THEME[theme];
    const st = sim.stage ?? 5;
    const view = sim.view ?? 0;
    for (const f of ["a", "b"]) {
      const F = f.toUpperCase();
      const zoned = f === "a" ? sim.zonedA : sim.zonedB;
      const carry = carriesFabric(F);
      for (const c of [`hba_fi_${f}`, `fi_mds_${f}`]) setColor(cables[c].m, carry ? ACCENT.teal : T.cable, 1);
      const L = parts.get(`mds_${f}`).label;
      L.s.textContent = st < 2 ? "no zones for this host" : zoned ? "zones active" : "zone missing";
      L.accent = st >= 2 && !zoned ? "ember" : null;
    }
    for (const p of sim.ntapPaths || []) {
      const col = p.state === "AO" ? ACCENT.teal : p.state === "ANO" ? ACCENT.gold : null;
      setColor(lifMesh[p.id].material, col ?? T.dark);
      const zoned = p.fabric === "A" ? sim.zonedA : sim.zonedB;
      setColor(cables["nz_" + p.id].m, col ?? (st >= 2 && !zoned ? ACCENT.ember : T.cable), col ? 1 : st >= 2 && !zoned ? 0.45 : 1);
    }
    for (const p of sim.pmaxPaths || []) {
      const col = p.state === "active" ? ACCENT.teal : null;
      setColor(faMesh[p.id].material, col ?? T.dark);
      const zoned = p.fabric === "A" ? sim.zonedA : sim.zonedB;
      setColor(cables["pz_" + p.id].m, col ?? (st >= 2 && !zoned ? ACCENT.ember : T.cable), col ? 1 : st >= 2 && !zoned ? 0.45 : 1);
    }
    const ntapL = parts.get("ntap").label;
    ntapL.s.textContent = st >= 4 ? `${sim.ntapAO} AO + ${sim.ntapANO} ANO paths` : "node-01 · node-02";
    ntapL.accent = st >= 3 && !sim.igroup ? "ember" : null;
    if (st >= 3 && !sim.igroup) ntapL.s.textContent = "igroup: host WWPNs missing";
    const pmaxL = parts.get("pmax").label;
    pmaxL.s.textContent = st >= 4 ? `${sim.pmaxCount} paths · all active` : st >= 1 ? "PG_LAB_XX: 4 FA ports" : "lab array";

    // datastores and VM
    const dsState = (made, ok) => (ok ? "teal" : made ? "ember" : null);
    const nAcc = dsState(sim.ntapDatastore, sim.ntapDsOK);
    const pAcc = dsState(sim.pmaxDatastore, sim.pmaxDsOK);
    const nTxt = sim.ntapDsOK ? `naa.600a0980… · ${sim.ntapCount} paths` : sim.ntapDatastore ? "no paths" : st >= 4 && sim.ntapCount ? "device seen · no datastore" : "not created yet";
    const pTxt = sim.pmaxDsOK ? `naa.60000970… · ${sim.pmaxCount} paths` : sim.pmaxDatastore ? "no paths" : st >= 4 && sim.pmaxCount ? "device seen · no datastore" : "not created yet";
    dsLabel.s.textContent = `ds_lab_ntap01     ${nTxt}\nDS_LAB_XX_<host>  ${pTxt}`;
    dsLabel.accent = nAcc === "ember" || pAcc === "ember" ? "ember" : nAcc || pAcc;
    setColor(dsN.material, nAcc ? ACCENT[nAcc] : T.panel, nAcc ? 0.6 : 0.5);
    setColor(dsP.material, pAcc ? ACCENT[pAcc] : T.panel, pAcc ? 0.6 : 0.5);
    vmLabel.s.textContent = sim.rdmDisk ? "pRDM: one disk, vendor NETAPP" : sim.ntapDatastore ? "pRDM lost · no paths" : "pRDM after the LUN is visible";
    vmLabel.accent = sim.rdmDisk ? "violet" : sim.ntapDatastore ? "ember" : null;

    // OpenShift side
    sdcLabel.t.textContent = "SDC · worker-1";
    sdcLabel.s.textContent = sim.sdcConnected ? "connected to MDM" : "disconnected";
    sdcLabel.accent = sim.sdcConnected ? "teal" : "ember";
    setColor(workers[0].sdcTag.material, sim.sdcConnected ? ACCENT.teal : ACCENT.ember, 0.95);
    podLabel.s.textContent = sim.podRunning ? "Running · PVC lab-pvc-1" : sim.podPhase === "ContainerCreating" ? "ContainerCreating" : "not created yet";
    podLabel.accent = sim.podRunning ? "cobalt" : sim.podPhase === "ContainerCreating" && st >= 4 ? "ember" : null;
    setColor(pod.material, sim.podRunning ? ACCENT.cobalt : sim.podPhase === "ContainerCreating" ? ACCENT.gold : T.panel, sim.podPhase === "none" ? 0.25 : 0.85);
    const ipLive = !!sim.podRunning;
    for (const id of Object.keys(cables)) if (cables[id].group === "ipnet") setColor(cables[id].m, ipLive ? ACCENT.teal : T.cable, 1);

    // panel
    for (const [id, r] of Object.entries(rows)) {
      const row = ROWS.find((x) => x[0] === id);
      const rs = rowState(id, sim);
      r.made = rs.made;
      r.bad = rs.bad;
      r.current = rs.current;
      r.s.textContent = rs.made ? row[5](sim) : "not created yet";
    }
    for (const sec of Object.values(sections)) {
      const sm = summary(sec.ch.key, sim);
      sec.hs.textContent = sm;
      sec.bad = ROWS.some((r) => r[1] === sec.ch.key && rowState(r[0], sim).bad);
      sec.good = !!sm && !sec.bad && !/Container/.test(sm);
      sec.expanded = view === sec.ch.view;
    }
    animate = (sim.ntapCount || 0) + (sim.pmaxCount || 0) > 0 || ipLive;

    // command bar
    cmdBar.innerHTML = "";
    for (const [i, [head, text]] of commandLines(sim).entries()) {
      const line = document.createElement("div");
      if (i > 0) line.style.color = hex(ACCENT.ember);
      const b = document.createElement("b");
      b.textContent = head + "  ";
      b.style.fontFamily = "var(--sans,system-ui)";
      line.appendChild(b);
      line.appendChild(document.createTextNode(text));
      cmdBar.appendChild(line);
    }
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
      const shown = isOn(id, p.group);
      p.obj.visible = shown;
      const f = isFocused(id, p.group) ? 1 : 0.2;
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
      const logical = L.kind === "logical";
      L.el.style.background = L.kind === "lane" ? "transparent" : theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(255,255,255,.93)";
      L.el.style.border = L.kind === "lane" ? "none" : `1px solid ${acc || (logical ? "#2563eb55" : theme === "dark" ? "#3a3d43" : "#d6d4cc")}`;
      L.el.style.color = T.ink;
      L.t.style.color = L.kind === "lane" ? T.sub : acc || T.ink;
      L.t.style.letterSpacing = L.kind === "lane" ? ".12em" : "";
      L.t.style.fontSize = L.kind === "lane" ? "10.5px" : "";
      L.s.style.color = T.sub;
      L.s.style.display = L.s.textContent ? "" : "none";
    }
    panel.style.background = theme === "dark" ? "rgba(28,31,36,.93)" : "rgba(255,255,255,.92)";
    panel.style.border = `1px solid ${theme === "dark" ? "#3a3d43" : "#d6d4cc"}`;
    panel.style.color = T.ink;
    panel.style.display = isOn("panel", "panel") ? "" : "none";
    for (const sec of Object.values(sections)) {
      const foc = isFocused("sec_" + sec.ch.key, sec.ch.group);
      sec.ht.style.color = T.sub;
      sec.hs.style.color = sec.bad ? hex(ACCENT.ember) : sec.good ? hex(ACCENT.teal) : T.sub;
      sec.hs.style.background = sec.bad ? hex(ACCENT.ember) + "18" : sec.good ? hex(ACCENT.teal) + "18" : "transparent";
      sec.sec.style.opacity = foc ? "1" : "0.55";
      sec.body.style.display = sec.expanded ? "" : "none";
      sec.chips.style.display = !sec.expanded && (sim.view ?? 0) === 0 ? "flex" : "none";
    }
    for (const r of Object.values(rows)) {
      const accN = r.bad ? ACCENT.ember : r.current ? ACCENT.cobalt : null;
      const h = accN ? hex(accN) : null;
      r.el.style.opacity = !r.made ? "0.4" : "1";
      r.el.style.borderColor = h || "transparent";
      r.el.style.background = h ? h + "14" : "transparent";
      r.t.style.color = h || T.ink;
      r.s.style.color = r.bad ? hex(ACCENT.ember) : T.sub;
      const ok = r.made && !r.bad;
      const ch = r.bad ? ACCENT.ember : r.current ? ACCENT.cobalt : ok ? ACCENT.teal : null;
      r.chip.style.opacity = r.made ? "1" : "0.45";
      r.chip.style.color = ch ? hex(ch) : T.sub;
      r.chip.style.borderColor = ch ? hex(ch) + "66" : theme === "dark" ? "#3a3d43" : "#d6d4cc";
      r.chip.style.background = ch ? hex(ch) + "12" : "transparent";
    }
    cmdBar.style.background = theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(236,234,226,.94)";
    cmdBar.style.color = T.ink;
    cmdBar.style.border = `1px solid ${theme === "dark" ? "#3a3d43" : "#d6d4cc"}`;
    cmdBar.style.display = isOn("cmd", "cmd") ? "" : "none";
    dirty = true;
  }

  // ---- camera ----
  function goTo(preset, zoom = 1) {
    const c = CAMERAS[preset] || CAMERAS.overview;
    const target = new THREE.Vector3(...c.target);
    const dir = new THREE.Vector3(...c.pos).sub(target);
    const pos = target.clone().add(dir.multiplyScalar(1 / Math.max(0.4, zoom || 1)));
    tween = { t: 0, p0: camera.position.clone(), p1: pos, q0: controls.target.clone(), q1: target };
    dirty = true;
  }
  // keep the scene left of the objects panel: shift the projection centre by a view offset
  function resize() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const shift = w > 760 ? Math.min(120, w * 0.09) : 0;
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
      L.el.style.opacity = L.dim ? "0.2" : "1";
    }
  }
  applyLook();

  let since = 0;
  return {
    engineKind: "A",
    getRegisteredIds: () => [...parts.keys(), "cmd", "panel", "sec_ntap", "sec_pmax", "sec_pflex", "esx", "vm", "fabric", "ntap", "pmax", "ocp", "ipnet", "pflex"],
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
        const shown = panel.style.display !== "none" && rr.height > 0;
        return { x: rr.left - hr.left, y: rr.top - hr.top + rr.height / 2, visible: shown };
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
      since += step;
      if (animate && since >= 1 / 24) {
        since = 0;
        const live = new Set();
        for (const p of sim.ntapPaths || []) if (p.state === "AO") live.add("nz_" + p.id);
        for (const p of sim.pmaxPaths || []) if (p.state === "active") live.add("pz_" + p.id);
        if (sim.podRunning) for (const id of Object.keys(cables)) if (cables[id].group === "ipnet") live.add(id);
        for (const q of pulses) {
          const on = live.has(q.id) && cables[q.id].mesh.visible;
          q.s.visible = on;
          if (on) q.s.position.copy(cables[q.id].curve.getPoint(0.5 - 0.5 * Math.cos(clock * 1.6 + q.k * 6)));
        }
        const view = sim.view ?? 0;
        const jk = view === 1 ? "ntap" : view === 2 ? "pmax" : view === 3 ? "pflex" : null;
        const jOK = jk === "ntap" ? sim.ntapAO > 0 && sim.zonedA : jk === "pmax" ? sim.pmaxCount > 0 && sim.zonedA : jk === "pflex" ? sim.podRunning : false;
        io.visible = !!jOK;
        if (jOK) io.position.copy(journeys[jk].getPoint((clock * 0.22) % 1));
        dirty = true;
      } else if (!animate) {
        for (const q of pulses) if (q.s.visible) { q.s.visible = false; dirty = true; }
        if (io.visible) { io.visible = false; dirty = true; }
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
