// PowerMax masking in light 3D for CPU-only PCs: the hardware path (UCS chassis with two ESXi
// blades, FI-A/B, MDS-A/B, a PowerMax 8000 engine with directors 1D and 2D, their FA ports and
// two NVMe drive enclosures) in low-poly 3D. The logical objects (SRP, IG, PG, SG, TDEV,
// masking view, NAA) sit in an HTML panel. No post-processing, no shadows, pixel ratio capped,
// frames drawn only when something changes. Falls back to the 2D diagram (scene.mjs) without WebGL.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mount as mount2d } from "./scene.mjs";
import { CMDS } from "./cmds.mjs";

const ACCENT = { teal: 0x0d9488, gold: 0xd69624, ember: 0xef4444, cobalt: 0x2563eb, orange: 0xe05a1e };
const THEME = {
  light: { bg: 0xf6f5f0, body: 0xe9e7df, dark: 0x9b9991, edge: 0x6b6a64, panel: 0xffffff, ink: "#1d1d1b", sub: "#6b6a64", cable: 0xb9b7af, floor: 0xeceae2 },
  dark: { bg: 0x111317, body: 0x2a2d33, dark: 0x4b4e54, edge: 0x8a8d93, panel: 0x1c1f24, ink: "#eceae2", sub: "#9b9991", cable: 0x4b4e54, floor: 0x16181c },
};

// world layout: x runs hosts -> storage, fabric A at z = -1.1 (back), fabric B at z = +1.1 (front)
const ZA = -1.1;
const ZB = 1.1;
const PX = 3.1; // PowerMax x
const HX = -5.3; // UCS chassis x
const FIX = -3.1;
const MDSX = -0.95;

const CAMERAS = {
  overview: { pos: [-1.0, 11.0, 10.5], target: [-1.0, 0.2, 0.25] },
  expose: { pos: [-1.0, 11.0, 10.5], target: [-1.0, 0.2, 0.25] },
  array: { pos: [1.0, 6.2, 8.8], target: [2.1, 0.8, 0.1] },
  fabric: { pos: [-1.6, 10.0, 10.0], target: [-1.6, 0.3, 0.2] },
  tryout: { pos: [-2.0, 12.2, 9.9], target: [-2.0, 0.2, -1.85] },
};

// FA ports: director 1D on top, 2D below; :4 faces fabric A (back), :5 fabric B (front)
const PORT_DEFS = [
  { id: "1D:4", key: "p1d4", dir: "1D", y: 1.12, z: -0.42, fabric: "A" },
  { id: "1D:5", key: "p1d5", dir: "1D", y: 1.12, z: 0.42, fabric: "B" },
  { id: "2D:4", key: "p2d4", dir: "2D", y: 0.84, z: -0.42, fabric: "A" },
  { id: "2D:5", key: "p2d5", dir: "2D", y: 0.84, z: 0.42, fabric: "B" },
];
const HOSTS = [
  { id: "esx01", y: 0.92 },
  { id: "esx02", y: 0.5 },
];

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
    console.warn("[powermax-3d] falling back to 2D:", err);
    return mount2d(canvas, ctx);
  }
}

const hex = (n) => "#" + n.toString(16).padStart(6, "0");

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

  // ---- label layer (HTML, crisp, cheap) and command bar ----
  const labelLayer = document.createElement("div");
  labelLayer.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden;font-family:var(--sans,system-ui,sans-serif)";
  host.appendChild(labelLayer);
  const cmdBar = document.createElement("div");
  cmdBar.style.cssText = "position:absolute;left:16px;right:16px;bottom:26px;padding:7px 14px;border-radius:10px;font:11.5px/1.45 var(--mono,ui-monospace,monospace);direction:ltr;text-align:left;pointer-events:none";
  host.appendChild(cmdBar);

  const parts = new Map();
  const labels = [];
  let focusSet = null;
  let revealSet = null;

  function mat(color, opts = {}) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, transparent: true, opacity: 1, ...opts });
    m.userData.baseOpacity = opts.opacity ?? 1;
    return m;
  }
  function box(w, h, d, color, opts) {
    const g = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(g, mat(color, opts));
    const em = new THREE.LineBasicMaterial({ color: THEME[theme].edge, transparent: true });
    em.userData.baseOpacity = 0.55;
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), em));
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
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 40), new THREE.MeshBasicMaterial({ color: C.floor }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0.5, -0.02, 0);
  scene.add(floor);
  const lanes = new THREE.Group();
  for (const [z, name] of [[ZA, "FABRIC A"], [ZB, "FABRIC B"]]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(MDSX - HX + 1.4, 0.9), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.035 }));
    strip.rotation.x = -Math.PI / 2;
    strip.position.set((HX + MDSX) / 2, -0.01, z);
    lanes.add(strip);
    const L = label(name, "", "lane");
    L.pos.set((HX + FIX) / 2 + 0.1, 0.02, z + (z < 0 ? -0.55 : 0.75));
  }
  scene.add(lanes);

  // ---- UCS chassis with two ESXi blades; each blade has vmhba-A (back) and vmhba-B (front) ----
  const chassis = box(1.3, 1.25, 1.0, C.body, { opacity: 0.55 });
  chassis.position.set(HX, 0.63, 0);
  reg("chassis", chassis, "hosts", new THREE.Vector3(HX - 0.35, 0.02, 1.75), label("UCS CHASSIS", ""));
  parts.get("chassis").label.kind = "lane";
  const bladeMesh = {};
  const hbaMesh = {};
  for (const h of HOSTS) {
    const b = box(1.18, 0.3, 0.92, C.body);
    b.position.set(HX, h.y, 0);
    bladeMesh[h.id] = b;
    const sub = "vmhba-A · vmhba-B";
    reg(h.id, b, "hosts", h.id === "esx01" ? new THREE.Vector3(HX - 1.05, 1.2, -0.2) : new THREE.Vector3(HX - 1.05, 0.25, 0.75), label(h.id, sub));
    for (const f of ["a", "b"]) {
      const m = box(0.2, 0.16, 0.1, C.dark);
      m.position.set(HX + 0.45, h.y, f === "a" ? -0.5 : 0.5);
      hbaMesh[`${h.id}_${f}`] = m;
      reg(`hba_${h.id}_${f}`, m, "hosts", null, null);
    }
  }

  // datastore panel floating above the chassis
  const dsPanel = box(1.5, 0.05, 0.8, C.panel, { opacity: 0.92 });
  dsPanel.position.set(HX, 2.0, -0.2);
  const dsLabel = label("no device", "before rescan", "logical");
  reg("datastore", dsPanel, "hosts", new THREE.Vector3(HX + 0.9, 2.1, -0.4), dsLabel);
  parts.get("datastore").calloutAnchor = new THREE.Vector3(HX + 0.7, 0.75, 0.55); // callouts point at the hosts, clear of the label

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
  switchBox("fi_a", FIX, ZA, 0.16, "FI-A", "UCS · NPV", "fabric");
  switchBox("fi_b", FIX, ZB, 0.16, "FI-B", "UCS · NPV", "fabric");
  switchBox("mds_a", MDSX, ZA, 0.3, "MDS-A", "zoning", "fabric");
  switchBox("mds_b", MDSX, ZB, 0.3, "MDS-B", "zoning", "fabric");

  // ---- PowerMax 8000: one engine (directors 1D, 2D) above two NVMe drive enclosures ----
  const frame = box(1.9, 1.62, 1.9, C.dark, { opacity: 0.07 });
  frame.position.set(PX, 0.81, 0);
  reg("frame", frame, "array", new THREE.Vector3(PX + 0.85, 0.0, 1.5), label("PowerMax 8000 · SID 0786", "engine 1 · 2 DAE: NVMe drives → SRP"));
  const daeMesh = [];
  for (const [i, y] of [[1, 0.15], [2, 0.43]]) {
    const d = box(1.7, 0.24, 1.7, C.dark, { opacity: 0.9 });
    d.position.set(PX, y, 0);
    for (let k = 0; k < 10; k++) {
      const slot = box(0.11, 0.17, 0.02, C.body, { opacity: 0.85 });
      slot.position.set(-0.72 + k * 0.16, 0, 0.86);
      d.add(slot);
    }
    daeMesh.push(d);
    reg(`dae${i}`, d, "drives", null, null);
  }
  const dirMesh = {};
  for (const [d, y] of [["1D", 1.12], ["2D", 0.84]]) {
    const m = box(1.7, 0.24, 1.7, C.body);
    m.position.set(PX, y, 0);
    dirMesh[d] = m;
    reg(`dir${d[0]}`, m, "array", d === "1D" ? new THREE.Vector3(PX + 1.1, 2.0, -0.5) : new THREE.Vector3(PX + 1.6, 1.05, 0.3), label(`director ${d}`, "FA · cache · CPU"));
  }
  // FA ports face -x (toward the MDS)
  const portMesh = {};
  for (const p of PORT_DEFS) {
    const m = box(0.08, 0.14, 0.22, C.dark);
    m.position.set(PX - 0.89, p.y, p.z);
    portMesh[p.key] = m;
    const LBL = { p1d4: [PX - 1.95, 2.0, -1.0], p2d4: [PX - 1.95, 1.25, -1.0], p1d5: [PX - 1.95, 0.3, 1.55], p2d5: [PX - 1.95, -0.45, 1.55] };
    reg(p.key, m, "ports", new THREE.Vector3(...LBL[p.key]), label(`FA ${p.id}`, `fabric ${p.fabric}`));
  }

  // ---- logical objects: an HTML panel ----
  const panel = document.createElement("div");
  panel.style.cssText = "position:absolute;right:16px;top:8px;width:320px;padding:8px 12px;border-radius:12px;direction:ltr;text-align:left;pointer-events:none;font-family:var(--sans,system-ui,sans-serif)";
  host.appendChild(panel);
  const ph = document.createElement("div");
  ph.style.cssText = "font:600 10.5px var(--mono,ui-monospace,monospace);letter-spacing:.08em;margin-bottom:5px";
  ph.textContent = "POWERMAX OBJECTS · SID 0786";
  panel.appendChild(ph);
  const rows = {};
  const ROWS = [
    ["srp", 0, "SRP_1", "all drives · RAID · thin pool", "srp"],
    ["ig", 0, "IG_CL01 · Host Group", "cascaded IG: IG_esx01 + IG_esx02", "ig"],
    ["ig1", 1, "IG_esx01 · Host", "20000025b50a001f · 20000025b50b001f", "ig"],
    ["ig2", 1, "IG_esx02 · Host", "20000025b50a002f · 20000025b50b002f", "ig"],
    ["pg", 0, "PG_CL01 · Port Group", "1D:4 2D:4 (A) · 1D:5 2D:5 (B)", "pg"],
    ["sg", 0, "SG_ESX_CL01 · Storage Group", "SRP_1 · service level Diamond", "sg"],
    ["tdev", 1, "TDEV 001FD", "2TB · thin", "sg"],
    ["mv", 0, "MV_CL01 · Masking View", "IG_CL01 + PG_CL01 + SG_ESX_CL01", "mv"],
    ["naa", 0, "vCenter device", "naa.60000970000197600786533030314644", "dev"],
  ];
  for (const [id, indent, t, sub, group] of ROWS) {
    const r = document.createElement("div");
    r.style.cssText = `margin:1px 0 1px ${indent * 16}px;padding:3px 9px;border-radius:8px;border:1px solid transparent;transition:opacity .2s`;
    const tt = document.createElement("div");
    tt.style.cssText = "font-size:12.5px;font-weight:650";
    tt.textContent = (indent ? "└ " : "") + t;
    const ss = document.createElement("div");
    ss.style.cssText = "font:500 10.5px var(--mono,ui-monospace,monospace);opacity:.85";
    ss.textContent = sub;
    r.appendChild(tt);
    r.appendChild(ss);
    panel.appendChild(r);
    rows[id] = { el: r, t: tt, s: ss, base: sub, exists: true, accent: null };
    parts.set(id, { obj: new THREE.Group(), group, anchor: null, label: null, row: rows[id] });
  }

  // ---- cables ----
  const cables = {};
  function cable(id, pts, group, r = 0.026) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.1);
    const m = mat(C.cable);
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(16, pts.length * 10), r, 6), m);
    scene.add(mesh);
    cables[id] = { mesh, curve, group, m };
    parts.set(id, { obj: mesh, group, anchor: curve.getPoint(0.5), label: null });
  }
  for (const h of HOSTS) {
    cable(`c_${h.id}_a`, [[HX + 0.45, h.y, -0.56], [(HX + FIX) / 2, 0.3, ZA + (h.id === "esx01" ? -0.08 : 0.08)], [FIX - 0.55, 0.28, ZA]], "fabric", 0.02);
    cable(`c_${h.id}_b`, [[HX + 0.45, h.y, 0.56], [(HX + FIX) / 2, 0.3, ZB + (h.id === "esx01" ? -0.08 : 0.08)], [FIX - 0.55, 0.28, ZB]], "fabric", 0.02);
  }
  cable("fi_mds_a", [[FIX + 0.55, 0.28, ZA], [MDSX - 0.55, 0.33, ZA]], "fabric");
  cable("fi_mds_b", [[FIX + 0.55, 0.28, ZB], [MDSX - 0.55, 0.33, ZB]], "fabric");
  for (const p of PORT_DEFS) {
    const z = p.fabric === "A" ? ZA : ZB;
    const mid = p.dir === "1D" ? 0.42 : 0.24;
    cable(`c_${p.key}`, [[MDSX + 0.55, 0.4, z], [MDSX + (PX - MDSX) * 0.45, mid, z], [PX - 1.45, p.y, p.z * 1.7], [PX - 0.93, p.y, p.z]], "paths");
  }
  // I/O pulses on the port cables that carry live paths
  const pulses = [];
  const pulseGeo = new THREE.SphereGeometry(0.07, 10, 8);
  for (const p of PORT_DEFS) {
    const s = new THREE.Mesh(pulseGeo, new THREE.MeshBasicMaterial({ color: ACCENT.teal, transparent: true }));
    s.visible = false;
    scene.add(s);
    pulses.push({ port: p, s, k: Math.random() });
  }

  // ---- state ----
  let lastKey = "";
  let sim = {};
  let clock = 0;
  let animate = false;

  function setColor(m, hexv, opacity) {
    m.color.setHex(hexv);
    m.userData.baseOpacity = opacity ?? 1;
  }

  function applySim(s) {
    sim = s || {};
    const T = THEME[theme];
    const paths = sim.paths || [];
    const ex = sim.exposed ?? 7;
    const live = paths.filter((p) => p.state !== "dead");
    const pc = live.length;
    const e1 = sim.esx01Paths ?? 0;
    const e2 = sim.esx02Paths ?? 0;
    const w2 = sim.esx02Wwpns ?? 2;
    const pgDirs = sim.pgDirs ?? 2;
    const dirDown = sim.dir1Down === 1;
    const pgPorts = sim.pgPorts || [];

    // panel rows
    const made = { srp: true, ig: ex >= 1, ig1: ex >= 1, ig2: ex >= 1, pg: ex >= 2, sg: ex >= 3, tdev: ex >= 4, mv: ex >= 5, naa: ex >= 6 && pc > 0 };
    const current = { 1: ["ig", "ig1", "ig2"], 2: ["pg"], 3: ["sg"], 4: ["tdev"], 5: ["mv"], 6: ["naa"], 7: ["naa"] }[ex] || [];
    for (const [id, r] of Object.entries(rows)) {
      r.exists = made[id];
      r.current = current.includes(id);
      r.accent = null;
      r.s.textContent = r.exists ? r.base : "not created yet";
    }
    rows.naa.s.textContent = made.naa ? rows.naa.base : ex >= 6 ? "no device after rescan" : "before rescan";
    if (ex >= 6 && pc === 0) rows.naa.accent = "ember";
    if (ex >= 1) {
      rows.ig2.s.textContent = w2 === 2 ? rows.ig2.base : w2 === 1 ? "20000025b50a002f · vmhba-B WWPN missing" : "no WWPNs";
      if (w2 < 2) rows.ig2.accent = "ember";
    }
    if (ex >= 2) {
      rows.pg.s.textContent = pgDirs === 2 ? rows.pg.base : "1D:4 (A) · 1D:5 (B) · director 1D only";
      if (pgDirs === 1) rows.pg.accent = "ember";
    }
    rows.tdev.s.textContent = ex >= 5 ? "2TB · thin · HLU auto, same on both hosts" : ex >= 4 ? rows.tdev.base : "not created yet";

    // datastore label
    const dsTitle = sim.datastore ? "DS_CL01_01 · VMFS6" : pc > 0 ? "naa.60000970…4644" : ex >= 6 ? "no device" : "no device yet";
    dsLabel.t.textContent = dsTitle;
    dsLabel.s.textContent = pc > 0 ? `esx01: ${e1} paths · esx02: ${e2} paths` : ex >= 6 ? "0 paths after rescan" : "before rescan";
    const warn = ex >= 6 && (e1 === 0 || e2 === 0 || e1 < 4 || e2 < 4);
    setColor(dsPanel.material, pc > 0 && !warn ? ACCENT.teal : ex >= 6 ? (pc > 0 ? ACCENT.gold : ACCENT.ember) : T.panel, ex >= 6 ? 0.55 : 0.92);
    dsLabel.accent = pc > 0 && !warn ? "teal" : ex >= 6 ? (pc > 0 ? "gold" : "ember") : null;

    // hosts and vHBAs
    for (const h of HOSTS) {
      const n = h.id === "esx01" ? e1 : e2;
      const L = parts.get(h.id).label;
      const miss = ex >= 1 && h.id === "esx02" && w2 < 2 ? (w2 === 1 ? "vmhba-B not in IG" : "WWPNs not in IG") : "";
      L.s.textContent = ex >= 6 ? `${n} paths${n ? " · Active (I/O)" : ""}${miss ? " · " + miss : ""}` : miss || (ex === 5 ? "needs Rescan Storage" : "vmhba-A · vmhba-B");
      L.accent = ex >= 6 ? (n === 4 ? "teal" : n > 0 ? "gold" : "ember") : null;
      for (const f of ["a", "b"]) {
        const F = f.toUpperCase();
        const masked = ex >= 1 && h.id === "esx02" && ((F === "B" && w2 < 2) || (F === "A" && w2 < 1));
        const carries = live.some((p) => p.host === h.id && p.fabric === F);
        setColor(hbaMesh[`${h.id}_${f}`].material, masked ? ACCENT.ember : carries ? ACCENT.teal : T.dark);
        setColor(cables[`c_${h.id}_${f}`].m, carries ? ACCENT.teal : masked ? ACCENT.ember : T.cable, masked ? 0.45 : 1);
      }
    }
    for (const f of ["a", "b"]) {
      const carries = live.some((p) => p.fabric === f.toUpperCase());
      setColor(cables[`fi_mds_${f}`].m, carries ? ACCENT.teal : T.cable);
    }

    // directors and ports
    setColor(dirMesh["1D"].material, dirDown ? ACCENT.ember : T.body, dirDown ? 0.45 : 1);
    parts.get("dir1").label.s.textContent = dirDown ? "down" : "FA · cache · CPU";
    parts.get("dir1").label.accent = dirDown ? "ember" : null;
    for (const p of PORT_DEFS) {
      const down = dirDown && p.dir === "1D";
      const inPg = ex >= 2 && pgPorts.includes(p.id);
      const carries = live.some((q) => q.port === p.id);
      setColor(portMesh[p.key].material, down ? ACCENT.ember : carries ? ACCENT.teal : inPg ? ACCENT.cobalt : T.dark);
      const L = parts.get(p.key).label;
      L.s.textContent = down ? "director down" : ex >= 2 && !inPg ? `fabric ${p.fabric} · not in PG` : inPg && ex >= 5 ? `fabric ${p.fabric} · presents 001FD` : inPg ? `fabric ${p.fabric} · in PG_CL01` : `fabric ${p.fabric} · 2 logins`;
      L.accent = down ? "ember" : carries ? "teal" : inPg ? "cobalt" : null;
      setColor(cables[`c_${p.key}`].m, down ? ACCENT.ember : carries ? ACCENT.teal : T.cable, down ? 0.4 : 1);
    }
    animate = pc > 0;

    // command bar
    cmdBar.innerHTML = "";
    const lines = CMDS[ex] || [];
    lines.forEach((line, i) => {
      const d = document.createElement("div");
      d.style.cssText = "white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
      if (i === 0) {
        const b = document.createElement("b");
        b.textContent = `exposure step ${ex} of 7   `;
        b.style.fontFamily = "var(--sans,system-ui)";
        d.appendChild(b);
      }
      d.appendChild(document.createTextNode(line));
      cmdBar.appendChild(d);
    });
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
      const logical = L.kind === "logical";
      const lane = L.kind === "lane";
      L.el.style.background = lane ? "transparent" : theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(255,255,255,.92)";
      L.el.style.border = lane ? "none" : `1px solid ${acc || (logical ? "#2563eb55" : theme === "dark" ? "#3a3d43" : "#d6d4cc")}`;
      L.el.style.color = T.ink;
      L.t.style.color = lane ? T.sub : acc || T.ink;
      L.t.style.letterSpacing = lane ? ".12em" : "";
      L.t.style.fontSize = lane ? "10.5px" : "";
      L.s.style.color = T.sub;
      L.s.style.display = L.s.textContent ? "" : "none";
    }
    panel.style.background = theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(255,255,255,.9)";
    panel.style.border = `1px solid ${theme === "dark" ? "#3a3d43" : "#d6d4cc"}`;
    panel.style.color = T.ink;
    ph.style.color = T.sub;
    panel.style.display = ["srp", "ig", "pg", "sg", "mv", "dev"].some((g) => isOn(g, g)) ? "" : "none";
    for (const [id, r] of Object.entries(rows)) {
      const p = parts.get(id);
      const foc = isFocused(id, p.group);
      const acc = r.accent ? ACCENT[r.accent] : r.current ? ACCENT.cobalt : null;
      const h = acc ? hex(acc) : null;
      r.el.style.opacity = !r.exists ? "0.4" : foc ? "1" : "0.5";
      r.el.style.borderColor = h || "transparent";
      r.el.style.background = h ? h + "14" : "transparent";
      r.t.style.color = h || T.ink;
      r.s.style.color = T.sub;
    }
    cmdBar.style.background = theme === "dark" ? "rgba(28,31,36,.9)" : "rgba(236,234,226,.94)";
    cmdBar.style.color = T.ink;
    cmdBar.style.border = `1px solid ${theme === "dark" ? "#3a3d43" : "#d6d4cc"}`;
    cmdBar.style.display = isOn("cmd", "cmd") ? "" : "none";
    dirty = true;
  }

  function goTo(preset, zoom = 1) {
    const c = CAMERAS[preset] || CAMERAS.overview;
    const target = new THREE.Vector3(...c.target);
    const dir = new THREE.Vector3(...c.pos).sub(target);
    const pos = target.clone().add(dir.multiplyScalar(1 / Math.max(0.4, zoom || 1)));
    tween = { t: 0, p0: camera.position.clone(), p1: pos, q0: controls.target.clone(), q1: target };
    dirty = true;
  }

  // Shift the projection so the 3D scene centres in the area left of the panel and above the bar.
  function resize() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const panelW = w > 760 ? 340 : 0;
    camera.setViewOffset(w, h, panelW / 2, 24, w, h);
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
    setTheme(t) { theme = t === "dark" ? "dark" : "light"; lastKey = ""; applyLook(); },
    resize,
    getCalloutPos(id) {
      const p = parts.get(id);
      if (p && p.row) {
        const hr = host.getBoundingClientRect();
        const rr = p.row.el.getBoundingClientRect();
        return { x: rr.left - hr.left, y: rr.top - hr.top + rr.height / 2, visible: panel.style.display !== "none" };
      }
      if (!p || !p.obj.visible) return { x: NaN, y: NaN, visible: false };
      return project(p.calloutAnchor || p.anchor);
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
        for (const q of pulses) {
          const on = (sim.paths || []).some((p) => p.port === q.port.id && p.state !== "dead") && isOn(`c_${q.port.key}`, "paths");
          q.s.visible = on;
          if (on) {
            const c = cables[`c_${q.port.key}`].curve;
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
