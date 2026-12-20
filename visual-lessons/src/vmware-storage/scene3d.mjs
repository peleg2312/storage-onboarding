// VMware storage from the vCenter side, in light 3D for CPU-only PCs: a 3-host ESXi cluster
// (UCS blades) with vmhba1 / vmhba2, the two FC fabrics (FI + MDS each) and the lab NetApp array,
// a shared VMFS datastore floating over the hosts, VMs as small boxes on their hosts and one pRDM.
// Logical objects (devices, NAA, Paths tab, datastore, VM files, RDM) sit in an HTML panel.
// No post-processing, no shadows, pixel ratio capped, frames drawn only when something changes.
// Falls back to the 2D diagram (scene.mjs) when WebGL is missing or throws.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mount as mount2d } from "./scene.mjs";

const ACCENT = { teal: 0x0d9488, gold: 0xd69624, ember: 0xef4444, cobalt: 0x2563eb, violet: 0x7c3aed, orange: 0xe05a1e };
const THEME = {
  light: { bg: 0xf6f5f0, body: 0xe9e7df, dark: 0x9b9991, edge: 0x6b6a64, panel: 0xffffff, ink: "#1d1d1b", sub: "#6b6a64", cable: 0xb9b7af, floor: 0xeceae2 },
  dark: { bg: 0x111317, body: 0x2a2d33, dark: 0x4b4e54, edge: 0x8a8d93, panel: 0x1c1f24, ink: "#eceae2", sub: "#9b9991", cable: 0x4b4e54, floor: 0x16181c },
};
const hex = (n) => "#" + n.toString(16).padStart(6, "0");

// world layout: x runs hosts -> fabrics -> array; fabric A at the back (z < 0), fabric B in front.
const ZA = -2.5;
const ZB = 2.5;
const HOSTX = { esx01: -7.3, esx02: -5.95, esx03: -4.6 }; // hosts side by side
const HX = -5.95; // cluster centre
const FIX = -2.4;
const MDSX = -0.2;
const NX = 2.3; // array

const CAMERAS = {
  overview: { pos: [-2.4, 7.5, 11.5], target: [-2.4, 0.5, 0] },
  hosts: { pos: [-4.0, 6.2, 9.4], target: [-4.0, 0.8, 0] },
  // challenge steps: same view, scene lowered so the challenge card (top-left) hides less
  low: { pos: [-2.9, 8.2, 11.5], target: [-2.9, 1.45, 0] },
  array: { pos: [0.4, 5.6, 8.4], target: [0.2, 0.6, 0] },
};

const VIEW_CMDS = [
  "vCenter: cl-lab > Hosts → esx01 · esx02 · esx03 (UCS blades, vmhba1 = fabric A, vmhba2 = fabric B)",
  "vCenter: esx01 > Configure > Storage > Storage Adapters → vmhba1 / vmhba2 · Identifier: WWNN + WWPN",
  "SAN side (before vCenter): zone per vmhba in MDS-A/B · NetApp LUN 12 + LUN 13 mapped to the 3 hosts · vCenter: no new device yet",
  "vCenter: right-click cl-lab > Storage > Rescan Storage → ☑ Scan for new Storage Devices  ☑ Scan for new VMFS Volumes",
  "vCenter: right-click esx01 > Storage > Rescan Storage (one host only)",
  "vCenter: esx01 > Configure > Storage > Storage Devices → naa.600a0980…586d · LUN 12 · Attached · Datastore: (empty)",
  "vCenter: esx01 > Configure > Storage Devices > naa.600a0980…586d > Paths",
  "vCenter: right-click cl-lab > Storage > New Datastore > VMFS > VMFS 6 → naa.600a0980…586d → ds-lab01 · check ds-lab01 > Hosts",
  "vCenter: ds-lab01 > Files → vm-web01/ lnx-lab01/ vm-app01/ (.vmx · .vmdk · -flat.vmdk) · ds-lab01 > VMs",
  "vCenter: lnx-lab01 > Edit Settings > Add New Device > RDM Disk → naa.600a0980…586e → Compatibility Mode: Physical",
  "vCenter: ds-lab01 > Configure > Device Backing → naa.600a0980 + 3830715a4b3462547431586d = serial 80qZK4bTt1Xm (ONTAP: lun show -fields serial)",
  "vCenter: esx01 > Monitor > Events → Path redundancy degraded · Storage Devices > Paths → vmhba1 paths Dead",
];
const VIEW_RESCAN_ALL = "vCenter: right-click cl-lab > Storage > Rescan Storage (whole cluster)";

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
    console.warn("[vmware-3d] falling back to 2D:", err);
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
  controls.maxDistance = 24;
  controls.maxPolarAngle = Math.PI * 0.48;
  let dirty = true;
  let tween = null;
  controls.addEventListener("change", () => { dirty = true; });
  controls.addEventListener("start", () => { tween = null; });

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8880, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(-4, 8, 6);
  scene.add(sun);

  // ---- label layer (HTML, crisp, cheap) ----
  const labelLayer = document.createElement("div");
  labelLayer.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden;font-family:var(--sans,system-ui,sans-serif)";
  host.appendChild(labelLayer);
  const cmdBar = document.createElement("div");
  cmdBar.style.cssText = "position:absolute;left:212px;right:356px;top:8px;padding:8px 14px;border-radius:10px;font:12px/1.4 var(--mono,ui-monospace,monospace);direction:ltr;text-align:left;pointer-events:none";
  host.appendChild(cmdBar);

  const parts = new Map(); // id -> { obj, group, anchor, label, row? }
  const labels = [];
  let focusSet = null;
  let revealSet = null;

  function mat(color, opts = {}) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, transparent: true, opacity: 1, ...opts });
    m.userData.baseOpacity = opts.opacity ?? 1;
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
    s.style.cssText = "font:500 10.5px var(--mono,ui-monospace,monospace);opacity:.8";
    s.textContent = sub;
    el.appendChild(t);
    el.appendChild(s);
    labelLayer.appendChild(el);
    const L = { el, t, s, kind, pos: new THREE.Vector3(), visible: true, accent: null };
    labels.push(L);
    return L;
  }

  function reg(id, obj, group, anchor, lbl) {
    parts.set(id, { obj, group, anchor: anchor || new THREE.Vector3(), label: lbl || null });
    if (lbl) lbl.pos.copy(anchor);
    scene.add(obj);
  }

  const C = THEME[theme];

  // floor and fabric lanes
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 50), new THREE.MeshBasicMaterial({ color: C.floor }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(-1, -0.02, 0);
  scene.add(floor);
  for (const [z, name] of [[ZA, "FABRIC A"], [ZB, "FABRIC B"]]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(7.4, 0.9), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.035 }));
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(-1.2, -0.01, z);
    scene.add(strip);
    const L = label(name, "", "lane");
    L.pos.set(-1.6, 0.02, z + (z < 0 ? -0.55 : 0.85));
  }

  // ---- ESXi cluster: three UCS blades side by side, each with vmhba1 (A, back) and vmhba2 (B, front) ----
  const base = box(4.5, 0.08, 1.7, C.dark, { opacity: 0.35 });
  base.position.set(HX, 0.04, 0);
  reg("cluster", base, "cluster", new THREE.Vector3(HX, 0.1, 0.9), null);
  const hostMesh = {};
  const hbaMesh = {};
  for (const [name, x] of Object.entries(HOSTX)) {
    const b = box(1.2, 0.34, 1.0, C.body);
    b.position.set(x, 0.29, 0);
    hostMesh[name] = b;
    reg(name, b, "host", new THREE.Vector3(x, 0.05, 1.05), label(name, ""));
    for (const [f, dz] of [["a", -0.53], ["b", 0.53]]) {
      const p = box(0.18, 0.14, 0.1, C.dark);
      p.position.set(x + 0.35, 0.29, dz);
      hbaMesh[`${name}_${f}`] = p;
      const lbl = name === "esx03" ? label(f === "a" ? "vmhba1" : "vmhba2", f === "a" ? "fabric A" : "fabric B") : null;
      const anchor = name === "esx03" ? new THREE.Vector3(x + 1.3, f === "a" ? 0.35 : 0.0, f === "a" ? -1.0 : 1.05) : new THREE.Vector3(x + 0.4, 0.4, dz);
      reg(`hba_${name}_${f}`, p, "vhba", anchor, lbl);
    }
  }

  // ---- VMs: small boxes on their hosts ----
  const VMDEF = [
    { id: "vm_web01", name: "vm-web01", host: "esx01", color: ACCENT.cobalt },
    { id: "vm_lnx", name: "lnx-lab01", host: "esx02", color: ACCENT.orange },
    { id: "vm_app01", name: "vm-app01", host: "esx03", color: ACCENT.gold },
  ];
  for (const v of VMDEF) {
    const m = box(0.42, 0.26, 0.42, v.color, { opacity: 0.85 });
    m.position.set(HOSTX[v.host] - 0.15, 0.59, 0.05);
    reg(v.id, m, "vm", new THREE.Vector3(HOSTX[v.host] - 0.15, 0.78, 0.05), label(v.name, "", "vm"));
  }

  // ---- shared VMFS datastore: a translucent slab over all hosts, a mount post per host ----
  const DSY = 1.8;
  const ds = box(4.3, 0.1, 1.2, ACCENT.teal, { opacity: 0.25 });
  ds.position.set(HX, DSY, -0.2);
  const dsLabel = label("ds-lab01", "", "logical");
  reg("datastore", ds, "ds", new THREE.Vector3(HX + 1.1, DSY + 0.1, -0.5), dsLabel);
  dsLabel.pos.set(HX - 1.5, DSY + 0.12, -0.8);
  for (const [name, x] of Object.entries(HOSTX)) {
    const g = new THREE.CylinderGeometry(0.025, 0.025, DSY - 0.46, 6);
    const m = new THREE.Mesh(g, mat(ACCENT.teal, { opacity: 0.7 }));
    m.position.set(x + 0.4, (DSY + 0.46) / 2, -0.3);
    reg(`mount_${name}`, m, "ds", new THREE.Vector3(x + 0.45, 1, -0.3), null);
  }
  // VMDK tiles on the datastore, one per VM, coloured like the VM
  for (const v of VMDEF) {
    const t = box(0.34, 0.05, 0.34, v.color, { opacity: 0.9 });
    t.position.set(HOSTX[v.host] - 0.15, DSY + 0.08, -0.2);
    reg(`vmdk_${v.id}`, t, "ds", t.position.clone(), null);
  }
  // pRDM mapping file tile (in lnx-lab01's folder) and its pointer to LUN 13 on the array
  const rdmTile = box(0.22, 0.05, 0.22, ACCENT.violet, { opacity: 0.95 });
  rdmTile.position.set(HOSTX.esx02 + 0.3, DSY + 0.08, -0.2);
    reg("rdm", rdmTile, "rdm", new THREE.Vector3(HOSTX.esx02 + 0.3, DSY + 0.1, -0.2), null);

  // ---- Fabric Interconnects and MDS switches, one per fabric ----
  function switchBox(id, x, z, h, title, sub) {
    const g = new THREE.Group();
    const b = box(1.1, h, 0.75, C.body);
    b.position.y = h / 2 + 0.2;
    g.add(b);
    const ports = box(0.9, 0.04, 0.02, C.dark);
    ports.position.set(0, h / 2 + 0.2, 0.39);
    g.add(ports);
    const legs = box(1.1, 0.2, 0.75, C.dark, { opacity: 0.25 });
    legs.position.y = 0.1;
    g.add(legs);
    g.position.set(x, 0, z);
    reg(id, g, "fabric", new THREE.Vector3(x, h + 0.35, z), label(title, sub));
  }
  switchBox("fi_a", FIX, ZA, 0.16, "FI-A", "UCS · NPV");
  switchBox("fi_b", FIX, ZB, 0.16, "FI-B", "UCS · NPV");
  switchBox("mds_a", MDSX, ZA, 0.3, "MDS-A", "zoning");
  switchBox("mds_b", MDSX, ZB, 0.3, "MDS-B", "zoning");

  // ---- NetApp array of the lab: HA pair (node-01 over node-02), shelf, LUN tags ----
  const shelf = box(1.6, 0.32, 1.7, C.dark, { opacity: 0.9 });
  shelf.position.set(NX, 0.16, 0);
  const arrayGroup = new THREE.Group();
  arrayGroup.add(shelf);
  const ctrl1 = box(1.6, 0.26, 1.7, C.body);
  ctrl1.position.set(NX, 0.78, 0);
  const ctrl2 = box(1.6, 0.26, 1.7, C.body);
  ctrl2.position.set(NX, 0.48, 0);
  arrayGroup.add(ctrl1, ctrl2);
  const lun12 = box(0.5, 0.14, 0.5, ACCENT.teal, { opacity: 0.85 });
  lun12.position.set(NX - 0.35, 1.0, 0);
  const lun13 = box(0.5, 0.14, 0.5, ACCENT.violet, { opacity: 0.85 });
  lun13.position.set(NX + 0.35, 1.0, 0);
  arrayGroup.add(lun12, lun13);
  const arrayLabel = label("NetApp (lab) · svm_san01", "LUN 12 · LUN 13");
  reg("array", arrayGroup, "array", new THREE.Vector3(NX, 1.3, -0.6), arrayLabel);
  reg("node1", new THREE.Group(), "array", new THREE.Vector3(NX + 0.2, 0.62, 1.2), label("node-01 (top)", "owns LUN 12 + 13"));
  reg("node2", new THREE.Group(), "array", new THREE.Vector3(NX + 0.2, -0.05, 1.2), label("node-02", "HA partner"));

  // FC LIFs: one per node per fabric, on the -x face
  const LIFS = [
    { id: "n1a", node: "node-01", f: "A", y: 0.78, z: -0.45 },
    { id: "n2a", node: "node-02", f: "A", y: 0.48, z: -0.45 },
    { id: "n1b", node: "node-01", f: "B", y: 0.78, z: 0.45 },
    { id: "n2b", node: "node-02", f: "B", y: 0.48, z: 0.45 },
  ];
  const lifMesh = {};
  for (const l of LIFS) {
    const p = box(0.08, 0.14, 0.2, C.dark);
    p.position.set(NX - 0.84, l.y, l.z);
    lifMesh[l.id] = p;
    reg(`lif_${l.id}`, p, "array", p.position.clone(), null);
  }

  // ---- logical objects: HTML panel styled like the vCenter screens ----
  const panel = document.createElement("div");
  panel.style.cssText = "position:absolute;right:16px;top:8px;width:320px;padding:9px 11px;border-radius:12px;direction:ltr;text-align:left;pointer-events:none;font-family:var(--sans,system-ui,sans-serif)";
  host.appendChild(panel);
  const ph = document.createElement("div");
  ph.style.cssText = "font:600 10.5px var(--mono,ui-monospace,monospace);letter-spacing:.08em;margin-bottom:4px";
  ph.textContent = "vCENTER · cl-lab";
  panel.appendChild(ph);
  const rows = {};
  function row(id, indent, title, mono = false) {
    const r = document.createElement("div");
    r.style.cssText = `margin:2px 0 2px ${indent * 14}px;padding:4px 8px;border-radius:8px;border:1px solid transparent;transition:opacity .2s`;
    const tt = document.createElement("div");
    tt.style.cssText = mono ? "font:650 11px var(--mono,ui-monospace,monospace)" : "font-size:12.5px;font-weight:650";
    tt.textContent = title;
    const ss = document.createElement("div");
    ss.style.cssText = "font:500 10.5px var(--mono,ui-monospace,monospace);opacity:.85;white-space:pre-line";
    r.appendChild(tt);
    r.appendChild(ss);
    panel.appendChild(r);
    rows[id] = { el: r, t: tt, s: ss, exists: true, current: false, accent: null };
    parts.set(id, { obj: new THREE.Group(), group: "panel", anchor: null, label: null, row: rows[id] });
    return rows[id];
  }
  row("adapters", 0, "Storage Adapters (esx01)");
  row("dev12", 0, "naa.600a09803830715a4b3462547431586d", true);
  // Paths tab as a small table
  const pt = row("pathtable", 1, "Paths · LUN 12 · esx01");
  const table = document.createElement("div");
  table.style.cssText = "display:grid;grid-template-columns:1fr auto;column-gap:10px;font:500 10.5px var(--mono,ui-monospace,monospace);margin-top:2px";
  pt.el.appendChild(table);
  pt.table = table;
  row("ds", 0, "ds-lab01 · VMFS 6");
  row("vmdk", 1, "VM folders on ds-lab01");
  row("dev13", 0, "naa.600a09803830715a4b3462547431586e", true);
  row("rdmrow", 1, "pRDM · lnx-lab01 · Hard disk 2");

  // ---- cables ----
  const cables = {};
  function cable(id, pts, group, r = 0.026) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.2);
    const m = mat(C.cable);
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(16, pts.length * 10), r, 6), m);
    scene.add(mesh);
    cables[id] = { mesh, curve, group, m };
    parts.set(id, { obj: mesh, group, anchor: curve.getPoint(0.5), label: null });
  }
  for (const [name, x] of Object.entries(HOSTX)) {
    cable(`c_${name}_a`, [[x + 0.35, 0.29, -0.56], [x + 0.5, 0.12, -1.05], [-3.4, 0.15, -1.6], [FIX - 0.56, 0.28, ZA]], "fabric", 0.02);
    cable(`c_${name}_b`, [[x + 0.35, 0.29, 0.56], [x + 0.5, 0.12, 1.05], [-3.4, 0.15, 1.6], [FIX - 0.56, 0.28, ZB]], "fabric", 0.02);
  }
  cable("fi_mds_a", [[FIX + 0.55, 0.28, ZA], [MDSX - 0.55, 0.33, ZA]], "fabric");
  cable("fi_mds_b", [[FIX + 0.55, 0.28, ZB], [MDSX - 0.55, 0.33, ZB]], "fabric");
  for (const l of LIFS) {
    const z = l.f === "A" ? ZA : ZB;
    cable(`z_${l.id}`, [[MDSX + 0.55, 0.4, z], [0.6, l.y * 0.7, z * 0.75], [1.2, l.y, l.z * 1.8], [NX - 0.88, l.y, l.z]], "paths");
  }
  // logical pointer: RDM mapping file -> LUN 13 (thin arc)
  cable("rdm_arc", [[HOSTX.esx02 + 0.3, DSY + 0.12, -0.2], [-3.4, 3.2, -0.3], [0.8, 2.6, -0.1], [NX + 0.35, 1.1, 0]], "rdm", 0.014);
  // datastore -> LUN 12 pointer
  cable("ds_arc", [[HX + 2.15, DSY, -0.3], [-2.6, 2.3, -0.4], [0.4, 2.0, -0.2], [NX - 0.35, 1.1, 0]], "ds", 0.014);

  // I/O pulses on paths carrying I/O
  const pulses = [];
  const pulseGeo = new THREE.SphereGeometry(0.07, 10, 8);
  for (const l of LIFS) {
    const m = new THREE.MeshBasicMaterial({ color: ACCENT.teal, transparent: true });
    const s = new THREE.Mesh(pulseGeo, m);
    s.visible = false;
    scene.add(s);
    pulses.push({ lif: l.id, s, k: Math.random() });
  }

  // ---- state application ----
  let lastKey = "";
  let sim = {};
  let clock = 0;
  let animate = false;

  function setColor(m, col, opacity) {
    m.color.setHex(col);
    m.userData.baseOpacity = opacity ?? m.userData.baseOpacity;
  }
  function hideBySim(id, hidden) {
    const p = parts.get(id);
    if (!p) return;
    p.obj.userData.hiddenBySim = hidden;
    if (p.label) p.label.hiddenBySim = hidden;
  }

  function applySim(s) {
    sim = s || {};
    const T = THEME[theme];
    const st = sim.stage ?? 4;
    const fabricA = sim.fabricA !== 0;
    const hosts = sim.hosts || [];
    const byHost = Object.fromEntries(hosts.map((h) => [h.name, h]));
    const e1 = byHost.esx01 || { paths: [], rescanned: false };

    // hosts and vmhbas
    for (const name of Object.keys(HOSTX)) {
      const h = byHost[name] || { rescanned: false, alivePaths: 0, pathCount: 0, devices: 0 };
      const L = parts.get(name).label;
      L.s.textContent = !h.rescanned ? (st >= 1 ? "0 devices" : "") : `paths ${h.alivePaths}/${h.pathCount}`;
      L.accent = h.rescanned ? (h.deadPaths ? "gold" : "teal") : st >= 1 ? "ember" : null;
      setColor(hostMesh[name].material, h.rescanned ? T.body : st >= 1 ? ACCENT.ember : T.body, h.rescanned || st < 1 ? 1 : 0.45);
      for (const f of ["a", "b"]) {
        const down = f === "a" && !fabricA;
        setColor(hbaMesh[`${name}_${f}`].material, down ? ACCENT.ember : h.rescanned ? ACCENT.teal : T.dark);
        setColor(cables[`c_${name}_${f}`].m, down ? ACCENT.ember : h.rescanned ? ACCENT.teal : T.cable, down ? 0.35 : 1);
      }
    }
    for (const f of ["a", "b"]) {
      const down = f === "a" && !fabricA;
      for (const id of [`fi_${f}`, `mds_${f}`]) {
        const L = parts.get(id).label;
        L.s.textContent = down ? "fabric down" : id.startsWith("fi") ? "UCS · NPV" : "zoning";
        L.accent = down ? "ember" : null;
      }
      setColor(cables[`fi_mds_${f}`].m, down ? ACCENT.ember : T.cable, down ? 0.35 : 1);
    }
    const ioOn = hosts.some((h) => h.rescanned);
    for (const l of LIFS) {
      const down = l.f === "A" && !fabricA;
      const io = !down && l.node === "node-01" && ioOn;
      const act = !down && l.node === "node-02" && ioOn;
      const col = down ? ACCENT.ember : io ? ACCENT.teal : act ? ACCENT.gold : T.dark;
      setColor(lifMesh[l.id].material, col);
      setColor(cables[`z_${l.id}`].m, down ? ACCENT.ember : io ? ACCENT.teal : act ? ACCENT.gold : T.cable, down ? 0.35 : 1);
    }
    arrayLabel.s.textContent = "LUN 12 · LUN 13 → 3 hosts";

    // datastore, VMs, RDM
    const dsOn = !!sim.datastore;
    hideBySim("datastore", !dsOn);
    hideBySim("ds_arc", !dsOn);
    for (const name of Object.keys(HOSTX)) hideBySim(`mount_${name}`, !(byHost[name] && byHost[name].datastoreMounted));
    dsLabel.t.textContent = "ds-lab01 · VMFS 6";
    dsLabel.s.textContent = `on …586d · hosts ${sim.datastoreHosts ?? 0}/3`;
    const vms = sim.vms || [];
    for (const v of VMDEF) {
      const vm = vms.find((x) => x.name === v.name) || { exists: false };
      hideBySim(v.id, !vm.exists);
      hideBySim(`vmdk_${v.id}`, !vm.exists);
      parts.get(v.id).label.s.textContent = v.id === "vm_lnx" && vm.rdm ? "+ pRDM" : "";
    }
    hideBySim("rdm", !sim.rdm);
    hideBySim("rdm_arc", !sim.rdm);

    // ---- panel ----
    const seen = (name) => (byHost[name] && byHost[name].rescanned ? `${name} ✓` : `${name} ✗`);
    const seeLine = Object.keys(HOSTX).map(seen).join("  ");
    rows.adapters.s.textContent = "vmhba1 (A) · vmhba2 (B)\nWWPN 20:00:00:25:b5:…";
    rows.adapters.exists = true;
    rows.dev12.exists = st >= 1 && (sim.hostsSeeing ?? 0) > 0;
    rows.dev12.s.textContent = st < 1 ? "not seen yet: no rescan" : `LUN 12 · Attached · Datastore: ${dsOn ? "ds-lab01" : "(empty)"}\n${seeLine}`;
    rows.dev12.accent = st >= 1 && (sim.hostsSeeing ?? 0) < 3 ? "ember" : null;
    rows.pathtable.exists = e1.rescanned;
    table.innerHTML = "";
    if (!e1.rescanned) {
      rows.pathtable.s.textContent = "no paths";
    } else {
      rows.pathtable.s.textContent = "";
      for (const p of e1.paths) {
        const a = document.createElement("div");
        a.textContent = p.runtime;
        const b = document.createElement("div");
        b.textContent = p.status;
        b.style.fontWeight = "650";
        b.style.color = hex(p.status === "Dead" ? ACCENT.ember : p.status === "Active (I/O)" ? ACCENT.teal : ACCENT.gold);
        table.appendChild(a);
        table.appendChild(b);
      }
    }
    rows.ds.exists = dsOn;
    rows.ds.s.textContent = dsOn ? `device …586d · Hosts: ${sim.datastoreHosts}/3` : "not created yet";
    rows.vmdk.exists = st >= 3;
    rows.vmdk.s.textContent = st >= 3 ? "vm-web01/  lnx-lab01/  vm-app01/\n.vmx · .vmdk · -flat.vmdk" : "no VMs yet";
    rows.dev13.exists = rows.dev12.exists;
    rows.dev13.s.textContent = st < 1 ? "not seen yet: no rescan" : `LUN 13 · Attached · Datastore: (empty) · raw`;
    rows.rdmrow.exists = !!sim.rdm;
    rows.rdmrow.s.textContent = sim.rdm ? "lnx-lab01_1-rdmp.vmdk → LUN 13\nCompatibility Mode: Physical" : "not added yet";
    const cur = { 1: "adapters", 5: "dev12", 6: "pathtable", 7: "ds", 8: "vmdk", 9: "rdmrow", 10: "dev12", 11: "pathtable" }[sim.view];
    for (const [id, r] of Object.entries(rows)) r.current = id === cur;

    animate = ioOn;

    // command bar
    let cmd = VIEW_CMDS[sim.view ?? 0] || "";
    if (sim.view === 4 && sim.rescanAll === 1) cmd = VIEW_RESCAN_ALL;
    if (sim.view === 3 && sim.rescanAll === 0) cmd = VIEW_CMDS[4];
    cmdBar.innerHTML = "";
    const b = document.createElement("b");
    b.textContent = "▸ ";
    b.style.fontFamily = "var(--sans,system-ui)";
    cmdBar.appendChild(b);
    cmdBar.appendChild(document.createTextNode(cmd));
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
          const baseOp = o.material.userData.baseOpacity ?? 1;
          o.material.opacity = baseOp * f;
          o.material.depthWrite = baseOp * f > 0.9;
        }
      });
      if (p.label) {
        p.label.visible = shown && !p.label.hiddenBySim;
        p.label.dim = f < 1;
      }
    }
    for (const L of labels) {
      const acc = L.accent ? hex(ACCENT[L.accent]) : null;
      const logical = L.kind === "logical";
      const lane = L.kind === "lane";
      L.el.style.background = lane ? "transparent" : theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(255,255,255,.92)";
      L.el.style.border = lane ? "none" : `1px solid ${acc || (logical ? "#0d948866" : theme === "dark" ? "#3a3d43" : "#d6d4cc")}`;
      L.el.style.color = T.ink;
      L.el.style.padding = L.kind === "vm" ? "1px 6px" : "3px 8px";
      L.t.style.color = lane ? T.sub : acc || T.ink;
      L.t.style.letterSpacing = lane ? ".12em" : "";
      L.t.style.fontSize = lane ? "10.5px" : L.kind === "vm" ? "11px" : "";
      L.s.style.color = T.sub;
      L.s.style.display = L.s.textContent ? "" : "none";
    }
    panel.style.background = theme === "dark" ? "rgba(28,31,36,.94)" : "rgba(255,255,255,.93)";
    panel.style.border = `1px solid ${theme === "dark" ? "#3a3d43" : "#d6d4cc"}`;
    panel.style.color = T.ink;
    ph.style.color = T.sub;
    panel.style.display = isOn("panel", "panel") ? "" : "none";
    for (const [id, r] of Object.entries(rows)) {
      const foc = isFocused(id, "panel");
      const acc = r.accent ? ACCENT[r.accent] : r.current ? ACCENT.cobalt : null;
      const hx = acc ? hex(acc) : null;
      r.el.style.opacity = !r.exists ? "0.4" : foc ? "1" : "0.55";
      r.el.style.borderColor = hx || "transparent";
      r.el.style.background = hx ? hx + "14" : "transparent";
      r.t.style.color = hx || T.ink;
      r.s.style.color = T.sub;
      r.s.style.display = r.s.textContent ? "" : "none";
    }
    cmdBar.style.background = theme === "dark" ? "rgba(28,31,36,.9)" : "rgba(236,234,226,.94)";
    cmdBar.style.color = T.ink;
    cmdBar.style.border = `1px solid ${theme === "dark" ? "#3a3d43" : "#d6d4cc"}`;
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

  function resize() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // keep the scene left of the objects panel: shift the projection centre to the left
    const shift = Math.min(0.45, 340 / w);
    camera.setViewOffset(w, h, Math.round(w * shift * 0.5), 0, w, h);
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
    },
    resize,
    getCalloutPos(id) {
      const p = parts.get(id);
      if (p && p.row) {
        const hr = host.getBoundingClientRect();
        const rr = p.row.el.getBoundingClientRect();
        return { x: rr.left - hr.left, y: rr.top - hr.top + rr.height / 2, visible: panel.style.display !== "none" };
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
      // pulses: about 16 frames a second, only on paths that carry I/O (Active (I/O))
      since += step;
      if (animate && since >= 1 / 16) {
        since = 0;
        for (const q of pulses) {
          const l = LIFS.find((x) => x.id === q.lif);
          const on = l.node === "node-01" && !(l.f === "A" && sim.fabricA === 0) && isOn(`z_${q.lif}`, "paths");
          q.s.visible = on;
          if (on) {
            const c = cables[`z_${q.lif}`].curve;
            const t = 0.5 - 0.5 * Math.cos(clock * 1.6 + q.k * 6);
            q.s.position.copy(c.getPoint(t));
          }
        }
        dirty = true;
      } else if (!animate) {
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
