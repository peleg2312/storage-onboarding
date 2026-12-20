// NetApp ONTAP SAN in light 3D for CPU-only PCs: the hardware path (UCS chassis, FI, MDS,
// AFF HA pair with FC ports, NVMe shelf) in low-poly 3D, the logical objects (SVM, aggregate,
// volume, LUN, igroup, mapping) as floating labelled panels. No post-processing, no shadows,
// pixel ratio capped, and frames drawn only when something changes. Falls back to the 2D
// diagram (scene.mjs) when WebGL is not available.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mount as mount2d } from "./scene.mjs";

const ACCENT = { teal: 0x0d9488, gold: 0xd69624, ember: 0xef4444, cobalt: 0x2563eb, orange: 0xe05a1e };
const THEME = {
  light: { bg: 0xf6f5f0, body: 0xe9e7df, dark: 0x9b9991, edge: 0x6b6a64, panel: 0xffffff, ink: "#1d1d1b", sub: "#6b6a64", cable: 0xb9b7af, floor: 0xeceae2 },
  dark: { bg: 0x111317, body: 0x2a2d33, dark: 0x4b4e54, edge: 0x8a8d93, panel: 0x1c1f24, ink: "#eceae2", sub: "#9b9991", cable: 0x4b4e54, floor: 0x16181c },
};

// world layout: x runs host -> storage, fabric A at z = -1.1 (back), fabric B at z = +1.1 (front)
const ZA = -1.1;
const ZB = 1.1;

const CAMERAS = {
  overview: { pos: [2.3, 7.4, 13.2], target: [2.3, 0.6, 0] },
  expose: { pos: [2.3, 7.4, 13.2], target: [2.3, 0.6, 0] },
  cluster: { pos: [5.2, 3.4, 6.2], target: [5.6, 0.6, 0] },
  storage: { pos: [5.2, 3.4, 6.2], target: [5.6, 0.6, 0] },
  zoning: { pos: [1.2, 5.4, 9.4], target: [1.4, 0.6, 0] },
  igroup: { pos: [1.5, 6.4, 11.4], target: [1.5, 0.8, 0] },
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
    console.warn("[netapp-3d] falling back to 2D:", err);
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
  cmdBar.style.cssText = "position:absolute;left:16px;right:16px;bottom:8px;padding:8px 14px;border-radius:10px;font:12px/1.4 var(--mono,ui-monospace,monospace);direction:ltr;text-align:left;pointer-events:none";
  host.appendChild(cmdBar);

  const parts = new Map(); // id -> { obj, group, mats:[], label?, anchor:Vector3 }
  const mats = [];
  const labels = [];
  let focusSet = null;
  let accents = {};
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
    el.innerHTML = "";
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

  // floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(26, 12), new THREE.MeshBasicMaterial({ color: C.floor }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0.5, -0.02, 0);
  scene.add(floor);
  const lanes = new THREE.Group();
  for (const [z, name] of [[ZA, "FABRIC A"], [ZB, "FABRIC B"]]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(9.4, 0.9), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.035 }));
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(-1.6, -0.01, z);
    lanes.add(strip);
    const L = label(name, "", "lane");
    L.pos.set(-2.0, 0.02, z + (z < 0 ? -0.5 : 0.6));
  }
  scene.add(lanes);

  // ---- ESXi on a UCS blade chassis ----
  const chassis = new THREE.Group();
  const cbody = box(1.3, 1.25, 1.0, C.body);
  cbody.position.y = 0.63;
  chassis.add(cbody);
  for (let i = 0; i < 8; i++) {
    const slot = box(0.58, 0.12, 0.04, i === 0 ? ACCENT.teal : C.dark, { opacity: i === 0 ? 0.9 : 0.6 });
    slot.position.set(i % 2 ? 0.31 : -0.31, 0.25 + Math.floor(i / 2) * 0.27, 0.52);
    chassis.add(slot);
  }
  chassis.position.set(-6, 0, 0);
  reg("esx", chassis, "host", new THREE.Vector3(-6.6, 1.3, 0.3), label("ESXi host", "UCS blade"));
  const hbaA = box(0.18, 0.18, 0.12, C.dark);
  hbaA.position.set(-6, 0.7, -0.56);
  reg("vhba_a", hbaA, "host", new THREE.Vector3(-6, 0.85, -0.6), label("vmhba-A", "vHBA · fabric A"));
  const hbaB = box(0.18, 0.18, 0.12, C.dark);
  hbaB.position.set(-6, 0.7, 0.56);
  reg("vhba_b", hbaB, "host", new THREE.Vector3(-6, 0.55, 0.75), label("vmhba-B", "vHBA · fabric B"));

  // datastore panel floating above the host
  const dsPanel = box(1.5, 0.05, 0.8, C.panel, { opacity: 0.92 });
  dsPanel.position.set(-6, 2.0, 0);
  const dsLabel = label("no device", "before rescan", "logical");
  reg("datastore", dsPanel, "host", new THREE.Vector3(-6, 2.08, 0), dsLabel);

  // ---- Fabric Interconnects and MDS switches, one per fabric ----
  function switchBox(id, x, z, h, title, sub, group) {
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
    reg(id, g, group, new THREE.Vector3(x, h + 0.35, z), label(title, sub));
  }
  switchBox("fi_a", -3.4, ZA, 0.16, "FI-A", "UCS · NPV", "fabric");
  switchBox("fi_b", -3.4, ZB, 0.16, "FI-B", "UCS · NPV", "fabric");
  switchBox("mds_a", -0.6, ZA, 0.3, "MDS-A", "zoning · NPIV", "fabric");
  switchBox("mds_b", -0.6, ZB, 0.3, "MDS-B", "zoning · NPIV", "fabric");

  // ---- NetApp AFF HA pair: two controllers stacked in one chassis, NVMe shelf below ----
  const NX = 4.6;
  const shelf = box(1.6, 0.32, 1.7, C.dark, { opacity: 0.9 });
  shelf.position.set(NX, 0.16, 0);
  reg("shelf", shelf, "cluster", new THREE.Vector3(NX + 0.4, 0.15, 1.3), label("NVMe shelf", "disks of both nodes"));
  const ctrl1 = box(1.6, 0.26, 1.7, C.body);
  ctrl1.position.set(NX, 0.78, 0);
  const ctrl2 = box(1.6, 0.26, 1.7, C.body);
  ctrl2.position.set(NX, 0.48, 0);
  reg("node1", ctrl1, "cluster", new THREE.Vector3(NX + 1.5, 0.95, 0), label("node-01", "owns aggr1_n1"));
  reg("node2", ctrl2, "cluster", new THREE.Vector3(NX + 1.5, 0.5, 0.6), label("node-02", "HA partner"));
  const haic = box(0.06, 0.32, 0.5, ACCENT.gold, { opacity: 0.8 });
  haic.position.set(NX + 0.83, 0.63, 0);
  reg("haic", haic, "cluster", new THREE.Vector3(NX + 0.9, 0.7, 0), null);

  // FC target ports (where the LIFs live): face -x, toward the MDS; fabric A at back, B at front
  const lifDefs = [
    { id: "lif_n1a", path: "n1a", y: 0.78, z: -0.45, name: "lif_n1_a" },
    { id: "lif_n1b", path: "n1b", y: 0.78, z: 0.45, name: "lif_n1_b" },
    { id: "lif_n2a", path: "n2a", y: 0.48, z: -0.45, name: "lif_n2_a" },
    { id: "lif_n2b", path: "n2b", y: 0.48, z: 0.45, name: "lif_n2_b" },
  ];
  const lifMesh = {};
  for (const l of lifDefs) {
    const p = box(0.08, 0.14, 0.2, C.dark);
    p.position.set(NX - 0.84, l.y, l.z);
    lifMesh[l.path] = p;
    const back = l.z < 0;
    const top = l.y > 0.6;
    reg(l.id, p, "lif", new THREE.Vector3(NX - (top ? 1.0 : 1.5), top ? 1.25 : 0.0, back ? -1.0 : 1.2), label(l.name, ""));
  }

  // ---- logical objects: an HTML panel (clear text, no 3D clutter) ----
  const panel = document.createElement("div");
  panel.style.cssText = "position:absolute;right:16px;top:8px;width:320px;padding:10px 12px;border-radius:12px;direction:ltr;text-align:left;pointer-events:none;font-family:var(--sans,system-ui,sans-serif)";
  host.appendChild(panel);
  const ph = document.createElement("div");
  ph.style.cssText = "font:600 10.5px var(--mono,ui-monospace,monospace);letter-spacing:.08em;margin-bottom:6px";
  ph.textContent = "ONTAP OBJECTS · svm_san01";
  panel.appendChild(ph);
  const rows = {};
  const ROWS = [
    ["svm", 0, "SVM svm_san01", "LIFs · volumes · igroups"],
    ["aggr1", 1, "aggr1_n1", "RAID-DP · owned by node-01"],
    ["vol", 2, "vol_ds01", "FlexVol · thin"],
    ["lun", 3, "lun1", "/vol/vol_ds01/lun1 · ostype vmware"],
    ["igroup", 1, "igroup ig_esx_cl01", "fcp · vmware · vmhba-A + vmhba-B WWPNs"],
    ["lunmap", 1, "lun mapping", "lun1 → ig_esx_cl01 · LUN ID 12"],
  ];
  for (const [id, indent, t, sub] of ROWS) {
    const r = document.createElement("div");
    r.style.cssText = `margin:3px 0 3px ${indent * 16}px;padding:5px 9px;border-radius:8px;border:1px solid transparent;transition:opacity .2s`;
    const tt = document.createElement("div");
    tt.style.cssText = "font-size:13px;font-weight:650";
    tt.textContent = (indent ? "└ " : "") + t;
    const ss = document.createElement("div");
    ss.style.cssText = "font:500 10.5px var(--mono,ui-monospace,monospace);opacity:.85";
    ss.textContent = sub;
    r.appendChild(tt);
    r.appendChild(ss);
    panel.appendChild(r);
    rows[id] = { el: r, t: tt, s: ss, base: sub, exists: true, accent: null };
    parts.set(id, { obj: new THREE.Group(), group: id === "svm" ? "cluster" : id === "aggr1" ? "aggr" : id === "vol" || id === "lun" ? "vol" : "igroup", anchor: null, label: null, row: rows[id] });
  }

  // ---- cables ----
  const cables = {};
  function cable(id, pts, group) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.1);
    const m = mat(C.cable);
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(16, pts.length * 10), 0.028, 6), m);
    scene.add(mesh);
    cables[id] = { mesh, curve, group, m };
    parts.set(id, { obj: mesh, group, anchor: curve.getPoint(0.5), label: null });
  }
  cable("hba_fi_a", [[-6, 0.7, -0.62], [-5.2, 0.25, ZA], [-3.95, 0.28, ZA]], "fabric");
  cable("hba_fi_b", [[-6, 0.7, 0.62], [-5.2, 0.25, ZB], [-3.95, 0.28, ZB]], "fabric");
  cable("fi_mds_a", [[-2.85, 0.28, ZA], [-1.15, 0.33, ZA]], "fabric");
  cable("fi_mds_b", [[-2.85, 0.28, ZB], [-1.15, 0.33, ZB]], "fabric");
  for (const l of lifDefs) {
    const z = l.path.endsWith("a") ? ZA : ZB;
    const mid = l.path.startsWith("n1") ? 0.35 : 0.2;
    cable(`zone_${l.path}`, [[-0.05, 0.4, z], [1.6, mid, z], [3.2, l.y, l.z * 1.6], [NX - 0.88, l.y, l.z]], "paths");
  }
  // I/O pulses on active-optimized paths
  const pulses = [];
  const pulseGeo = new THREE.SphereGeometry(0.07, 10, 8);
  for (const l of lifDefs) {
    const m = new THREE.MeshBasicMaterial({ color: ACCENT.teal, transparent: true });
    const s = new THREE.Mesh(pulseGeo, m);
    s.visible = false;
    scene.add(s);
    pulses.push({ path: l.path, s, k: Math.random() });
  }

  // ---- state application ----
  let lastKey = "";
  let sim = {};
  let clock = 0;
  let animate = false;

  function setColor(m, hex, opacity) {
    m.color.setHex(hex);
    m.userData.baseOpacity = opacity ?? m.userData.baseOpacity;
  }

  function applySim(s) {
    sim = s || {};
    const T = THEME[theme];
    const byId = Object.fromEntries((sim.paths || []).map((p) => [p.id, p]));
    const ex = sim.exposed ?? 6;
    const fabricA = sim.fabricA !== 0;
    const takeover = sim.takeover === 1;
    const inIg = sim.inIgroup !== 0;
    const pc = sim.pathCount ?? 0;

    // exposure progress in the panel
    const made = { svm: true, aggr1: true, vol: ex >= 1, lun: ex >= 2, igroup: ex >= 3, lunmap: ex >= 4 };
    const current = { 1: "vol", 2: "lun", 3: "igroup", 4: "lunmap" }[ex];
    for (const [id, r] of Object.entries(rows)) {
      r.exists = made[id];
      r.current = id === current;
      r.s.textContent = r.exists ? r.base : "not created yet";
    }
    rows.lun.s.textContent = ex >= 4 ? "/vol/vol_ds01/lun1 · LUN ID 12" : ex >= 2 ? rows.lun.base : "not created yet";
    rows.lunmap.s.textContent = ex >= 4 ? "LUN ID 12 · reporting: node-01, node-02" : "not created yet";
    rows.igroup.s.textContent = ex < 3 ? "not created yet" : inIg ? rows.igroup.base : "host WWPNs missing";
    rows.igroup.accent = ex >= 3 && !inIg ? "ember" : null;
    rows.aggr1.s.textContent = takeover ? "RAID-DP · served by node-02" : rows.aggr1.base;
    // datastore panel
    const dsTitle = sim.datastore && pc > 0 ? "ds01 · VMFS" : pc > 0 ? "naa.600a0980…" : ex >= 5 ? "LUN not visible" : "no device";
    dsLabel.t.textContent = dsTitle;
    dsLabel.s.textContent = pc > 0 ? `${sim.optimized ?? 0} AO of ${pc} paths` : ex >= 5 ? "0 paths after rescan" : "before rescan";
    setColor(dsPanel.material, pc > 0 ? ACCENT.teal : ex >= 5 ? ACCENT.ember : T.panel, pc > 0 || ex >= 5 ? 0.55 : 0.92);
    dsLabel.accent = pc > 0 ? "teal" : ex >= 5 ? "ember" : null;

    // node state
    setColor(ctrl1.material, takeover ? ACCENT.ember : T.body, takeover ? 0.45 : 1);
    parts.get("node1").label.s.textContent = takeover ? "down · taken over" : "owns aggr1_n1";
    parts.get("node2").label.s.textContent = takeover ? "serves aggr1_n1" : "HA partner";
    for (const f of ["a", "b"]) {
      const down = f === "a" && !fabricA;
      const sw = parts.get(`mds_${f}`);
      sw.label.s.textContent = down ? "fabric down" : "zoning · NPIV";
      sw.label.accent = down ? "ember" : null;
      const carries = (sim.paths || []).some((p) => p.fabric === f.toUpperCase() && p.state === "AO");
      for (const c of [`hba_fi_${f}`, `fi_mds_${f}`]) {
        setColor(cables[c].m, down ? ACCENT.ember : carries ? ACCENT.teal : T.cable, down ? 0.35 : 1);
      }
    }
    for (const l of lifDefs) {
      const p = byId[l.path] || { state: "dead", lifUp: true, fabricUp: true };
      const col = p.state === "AO" ? ACCENT.teal : p.state === "ANO" ? ACCENT.gold : !p.lifUp ? ACCENT.ember : null;
      setColor(lifMesh[l.path].material, col ?? T.dark);
      const L = parts.get(l.id).label;
      L.s.textContent = !p.lifUp ? "LIF down" : p.fabricUp === false ? "no path · fabric down" : p.state === "AO" ? "AO" : p.state === "ANO" ? "ANO" : "";
      L.accent = p.state === "AO" ? "teal" : p.state === "ANO" ? "gold" : !p.lifUp ? "ember" : null;
      const cab = cables[`zone_${l.path}`];
      setColor(cab.m, col ?? T.cable, p.fabricUp === false || !p.lifUp ? 0.35 : 1);
    }
    animate = pc > 0;

    // command bar
    const CMDS = [
      "MDS (before): zone vmhba WWPN with the LIF WWPNs of its fabric",
      "volume create -vserver svm_san01 -volume vol_ds01 -aggregate aggr1_n1 -size 1TB -space-guarantee none",
      "lun create -vserver svm_san01 -path /vol/vol_ds01/lun1 -size 800GB -ostype vmware -space-reserve disabled -space-allocation enabled",
      "igroup create -vserver svm_san01 -igroup ig_esx_cl01 -protocol fcp -ostype vmware -initiator <vmhba-A WWPN>,<vmhba-B WWPN>",
      "lun mapping create -vserver svm_san01 -path /vol/vol_ds01/lun1 -igroup ig_esx_cl01 -lun-id 12",
      "vCenter: Rescan Storage on the cluster → new device naa.600a0980… (from the LUN serial)",
      "vCenter: New Datastore → VMFS on naa.600a0980… → ds01",
    ];
    cmdBar.innerHTML = "";
    const b = document.createElement("b");
    b.textContent = `exposure step ${ex} of 6  `;
    b.style.fontFamily = "var(--sans,system-ui)";
    cmdBar.appendChild(b);
    cmdBar.appendChild(document.createTextNode(CMDS[ex] || ""));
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
        p.label.visible = shown && !p.label.hiddenBySim;
        p.label.dim = f < 1;
      }
    }
    for (const L of labels) {
      const acc = L.accent ? "#" + ACCENT[L.accent].toString(16).padStart(6, "0") : null;
      const logical = L.kind === "logical";
      L.el.style.background = L.kind === "lane" ? "transparent" : theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(255,255,255,.92)";
      L.el.style.border = L.kind === "lane" ? "none" : `1px solid ${acc || (logical ? "#2563eb55" : theme === "dark" ? "#3a3d43" : "#d6d4cc")}`;
      L.el.style.color = theme === "dark" ? T.ink : T.ink;
      L.t.style.color = L.kind === "lane" ? T.sub : acc || T.ink;
      L.t.style.letterSpacing = L.kind === "lane" ? ".12em" : "";
      L.t.style.fontSize = L.kind === "lane" ? "10.5px" : "";
      L.s.style.color = T.sub;
      L.s.style.display = L.s.textContent ? "" : "none";
    }
    panel.style.background = theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(255,255,255,.9)";
    panel.style.border = `1px solid ${theme === "dark" ? "#3a3d43" : "#d6d4cc"}`;
    panel.style.color = T.ink;
    ph.style.color = T.sub;
    panel.style.display = isOn("svm", "cluster") || isOn("vol", "vol") ? "" : "none";
    for (const [id, r] of Object.entries(rows)) {
      const p = parts.get(id);
      const foc = isFocused(id, p.group);
      const acc = r.accent ? ACCENT[r.accent] : r.current ? ACCENT.cobalt : null;
      const hex = acc ? "#" + acc.toString(16).padStart(6, "0") : null;
      r.el.style.opacity = !r.exists ? "0.38" : foc ? "1" : "0.5";
      r.el.style.borderColor = hex || "transparent";
      r.el.style.background = hex ? hex + "14" : "transparent";
      r.t.style.color = hex || T.ink;
      r.s.style.color = T.sub;
    }
    cmdBar.style.background = theme === "dark" ? "rgba(28,31,36,.9)" : "rgba(236,234,226,.92)";
    cmdBar.style.color = T.ink;
    cmdBar.style.border = `1px solid ${theme === "dark" ? "#3a3d43" : "#d6d4cc"}`;
    cmdBar.style.display = isOn("cmd", "cmd") ? "" : "none";
    dirty = true;
  }

  // ---- camera tween ----
  let tween = null;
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
  for (const L of labels) L.visible = true;
  applyLook();

  let since = 0;
  return {
    engineKind: "A",
    getRegisteredIds: () => [...parts.keys(), "cmd"],
    getCameraPresets: () => Object.keys(CAMERAS),
    setFocus(ids, acc) { focusSet = ids && ids.length ? new Set(ids) : null; accents = acc || {}; applyLook(); },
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
      // pulses: about 24 frames a second, only while a path carries I/O
      since += step;
      if (animate && since >= 1 / 24) {
        since = 0;
        for (const q of pulses) {
          const on = (sim.paths || []).some((p) => p.id === q.path && p.state === "AO") && isOn(`zone_${q.path}`, "paths");
          q.s.visible = on;
          if (on) {
            const c = cables[`zone_${q.path}`].curve;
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
