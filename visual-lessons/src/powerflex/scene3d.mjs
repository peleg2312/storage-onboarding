// PowerFlex Gen1 in light 3D for CPU-only PCs: the ESXi host with its SDC, two data switches,
// six storage nodes (SDS) in three racks = three fault sets, the MDM cluster and PFMP at the
// back. Logical objects (PD, pool, volume, chunks, SDC mapping) sit in an HTML panel. Frames are
// drawn only when something changes. Falls back to the 2D diagram (scene.mjs) without WebGL.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mount as mount2d } from "./scene.mjs";

const ACCENT = { teal: 0x0d9488, gold: 0xd69624, ember: 0xef4444, cobalt: 0x2563eb, orange: 0xe05a1e };
const THEME = {
  light: { bg: 0xf6f5f0, body: 0xe9e7df, dark: 0x9b9991, edge: 0x6b6a64, ink: "#1d1d1b", sub: "#6b6a64", cable: 0xc9c7bf, floor: 0xeceae2 },
  dark: { bg: 0x111317, body: 0x2a2d33, dark: 0x4b4e54, edge: 0x8a8d93, ink: "#eceae2", sub: "#9b9991", cable: 0x3b3e44, floor: 0x16181c },
};
const RACK_X = { 1: 0.8, 2: 2.8, 3: 4.8 };
const sdsPos = (i) => new THREE.Vector3(RACK_X[Math.ceil(i / 2)], i % 2 === 1 ? 1.15 : 0.55, 0);

const CAMERAS = {
  overview: { pos: [1.2, 9.4, 10.6], target: [1.9, 0.2, -0.9] },
  expose: { pos: [1.2, 9.4, 10.6], target: [1.9, 0.2, -0.9] },
  mdm: { pos: [1.2, 8.6, 8.8], target: [1.8, 0.2, -1.8] },
  pd: { pos: [3.2, 7.0, 7.6], target: [3.4, 0.4, -0.4] },
  io: { pos: [1.2, 9.4, 10.6], target: [1.9, 0.2, -0.9] },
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
    console.warn("[powerflex-3d] falling back to 2D:", err);
    return mount2d(canvas, ctx);
  }
}

function mount3d(canvas, ctx) {
  let theme = ctx.theme === "dark" ? "dark" : "light";
  const host = canvas.parentElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(...CAMERAS.overview.pos);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(...CAMERAS.overview.target);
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

  const labelLayer = document.createElement("div");
  labelLayer.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden;font-family:var(--sans,system-ui,sans-serif)";
  host.appendChild(labelLayer);
  const cmdBar = document.createElement("div");
  cmdBar.style.cssText = "position:absolute;left:16px;right:16px;bottom:8px;padding:8px 14px;border-radius:10px;font:12px/1.4 var(--mono,ui-monospace,monospace);direction:ltr;text-align:left;pointer-events:none";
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
    el.style.cssText = "position:absolute;transform:translate(-50%,-100%);white-space:nowrap;padding:3px 8px;border-radius:7px;font-size:12px;line-height:1.25;direction:ltr;text-align:center";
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
    parts.set(id, { obj, group, anchor, label: lbl || null });
    if (lbl) lbl.pos.copy(anchor);
    scene.add(obj);
  }
  const C = THEME[theme];

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(26, 12), new THREE.MeshBasicMaterial({ color: C.floor }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0.5, -0.02, 0);
  scene.add(floor);

  // ---- ESXi host with SDC ----
  const esx = new THREE.Group();
  const eb = box(1.3, 0.5, 1.0, C.body);
  eb.position.y = 0.45;
  esx.add(eb);
  const sdcChip = box(0.4, 0.12, 0.06, ACCENT.teal, { opacity: 0.9 });
  sdcChip.position.set(0, 0.45, 0.52);
  esx.add(sdcChip);
  esx.position.set(-4.8, 0, 0);
  const sdcLabel = label("ESXi · SDC", "scini driver");
  reg("sdc1", esx, "hosts", new THREE.Vector3(-4.8, 0.95, 0.2), sdcLabel);

  // ---- two data switches ----
  const swPos = { 1: new THREE.Vector3(-2.0, 0, -0.9), 2: new THREE.Vector3(-2.0, 0, 0.9) };
  for (const n of [1, 2]) {
    const g = new THREE.Group();
    const b = box(1.0, 0.14, 0.7, C.body);
    b.position.y = 0.3;
    g.add(b);
    const legs = box(1.0, 0.23, 0.7, C.dark, { opacity: 0.25 });
    legs.position.y = 0.115;
    g.add(legs);
    g.position.copy(swPos[n]);
    reg(`net${n}`, g, "net", swPos[n].clone().add(new THREE.Vector3(0, 0.5, 0)), label(`data net ${n}`, "IP · MTU 9000"));
  }

  // ---- protection domain plate and three racks (fault sets) ----
  const pd = box(6.4, 0.04, 2.6, ACCENT.cobalt, { opacity: 0.08 });
  pd.position.set(2.8, 0.0, 0);
  reg("pd", pd, "pd", new THREE.Vector3(-0.2, 0.02, 1.6), label("protection domain pd1", "storage pool sp1 · MG", "logical"));
  const rackMeshes = {};
  for (const f of [1, 2, 3]) {
    const r = new THREE.Group();
    const frame = box(1.5, 1.7, 1.3, C.dark, { opacity: 0.06 });
    frame.position.y = 0.85;
    r.add(frame);
    r.position.set(RACK_X[f], 0, 0);
    rackMeshes[f] = r;
    reg(`fs${f}`, r, "pd", new THREE.Vector3(RACK_X[f] + 0.35, 0.02, 0.95), label(`fault set ${f}`, "", "lane"));
  }
  const sdsMesh = {};
  for (let i = 1; i <= 6; i++) {
    const p = sdsPos(i);
    const m = box(1.3, 0.42, 1.1, C.body);
    m.position.copy(p);
    sdsMesh[i] = m;
    const off = i % 2 === 1 ? 0.3 : -0.32;
    reg(`sds${i}`, m, "sds", new THREE.Vector3(p.x + 0.62, p.y + off, 0.62), label(`sds-0${i}`, ""));
  }

  // ---- MDM cluster and PFMP at the back (management, not in the data path) ----
  const MZ = -4.0;
  for (const [i, x] of [[1, -0.6], [2, 0.8], [3, 2.2]]) {
    const m = box(1.1, 0.2, 0.6, C.body);
    m.position.set(x, 0.22, MZ);
    reg(`mdm${i}`, m, "mdm", new THREE.Vector3(x, 0.5, MZ), label(`mdm-${i}`, ""));
  }
  const pfmp = box(1.4, 0.3, 0.7, C.dark, { opacity: 0.8 });
  pfmp.position.set(4.4, 0.25, MZ);
  reg("pfmp", pfmp, "mgmt", new THREE.Vector3(4.4, 0.6, MZ), label("PFMP", "PowerFlex Manager · UI · REST"));

  // ---- cabling: host and every SDS to both data switches ----
  const cableMat = mat(C.cable);
  const cableGroup = new THREE.Group();
  function tube(points, r, material) {
    const curve = new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.2);
    return { mesh: new THREE.Mesh(new THREE.TubeGeometry(curve, 24, r, 5), material), curve };
  }
  for (const n of [1, 2]) {
    const s = swPos[n];
    cableGroup.add(tube([new THREE.Vector3(-4.15, 0.45, n === 1 ? -0.3 : 0.3), new THREE.Vector3(-3.2, 0.25, s.z), new THREE.Vector3(-2.5, 0.3, s.z)], 0.018, cableMat).mesh);
    for (let i = 1; i <= 6; i++) {
      const p = sdsPos(i);
      cableGroup.add(tube([new THREE.Vector3(-1.5, 0.3, s.z), new THREE.Vector3(p.x - 1.0, 0.12, s.z * 0.8), new THREE.Vector3(p.x - 0.66, p.y, s.z * 0.4)], 0.012, cableMat).mesh);
    }
  }
  scene.add(cableGroup);
  parts.set("cables", { obj: cableGroup, group: "net", anchor: new THREE.Vector3(), label: null });

  // ---- dynamic arcs: I/O, mirror, rebuild, volume map ----
  const arcs = { io: null, mirror: null, rebuild: null, map: null };
  const arcMat = { io: mat(ACCENT.teal), mirror: mat(ACCENT.cobalt), rebuild: mat(ACCENT.orange, { opacity: 0.85 }), map: mat(ACCENT.gold, { opacity: 0.8 }) };
  const pulseGeo = new THREE.SphereGeometry(0.08, 10, 8);
  const pulses = { io: new THREE.Mesh(pulseGeo, new THREE.MeshBasicMaterial({ color: ACCENT.teal })), mirror: new THREE.Mesh(pulseGeo, new THREE.MeshBasicMaterial({ color: ACCENT.cobalt })) };
  for (const p of Object.values(pulses)) { p.visible = false; scene.add(p); }
  function setArc(key, a, b, lift) {
    if (arcs[key]) { scene.remove(arcs[key].mesh); arcs[key].mesh.geometry.dispose(); arcs[key] = null; }
    if (!a || !b) return;
    const mid = a.clone().lerp(b, 0.5);
    mid.y += lift;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.035, 6), arcMat[key]);
    scene.add(mesh);
    arcs[key] = { mesh, curve };
  }

  // ---- HTML panel with the logical objects ----
  const panel = document.createElement("div");
  panel.style.cssText = "position:absolute;right:16px;top:8px;width:320px;padding:10px 12px;border-radius:12px;direction:ltr;text-align:left;pointer-events:none";
  host.appendChild(panel);
  const ph = document.createElement("div");
  ph.style.cssText = "font:600 10.5px var(--mono,ui-monospace,monospace);letter-spacing:.08em;margin-bottom:6px";
  ph.textContent = "POWERFLEX OBJECTS";
  panel.appendChild(ph);
  const rows = {};
  const ROWS = [
    ["row_sdc", 0, "SDC esxi-01", "GUID · connected to the MDM"],
    ["row_pd", 0, "protection domain pd1", "6 SDS · 3 fault sets"],
    ["row_sp", 1, "storage pool sp1", "MG · 1MB chunks · 2 copies"],
    ["row_vol", 2, "volume vol01", "512GB · thin"],
    ["chunks", 3, "chunks C1 C2 C3 C4", "P and S on two fault sets"],
    ["row_map", 0, "mapping", "vol01 → SDC esxi-01"],
  ];
  for (const [id, indent, t, sub] of ROWS) {
    const r = document.createElement("div");
    r.style.cssText = `margin:3px 0 3px ${indent * 16}px;padding:5px 9px;border-radius:8px;border:1px solid transparent`;
    const tt = document.createElement("div");
    tt.style.cssText = "font-size:13px;font-weight:650";
    tt.textContent = (indent ? "└ " : "") + t;
    const ss = document.createElement("div");
    ss.style.cssText = "font:500 10.5px var(--mono,ui-monospace,monospace);opacity:.85";
    ss.textContent = sub;
    r.appendChild(tt);
    r.appendChild(ss);
    panel.appendChild(r);
    rows[id] = { el: r, t: tt, s: ss, base: sub, exists: true, current: false, accent: null };
    const group = id === "row_sdc" ? "hosts" : id === "row_map" || id === "row_vol" || id === "chunks" ? "vol" : "pd";
    parts.set(id, { obj: new THREE.Group(), group, anchor: null, label: null, row: rows[id] });
  }

  // ---- apply simulation ----
  let sim = {};
  let lastKey = "";
  let clock = 0;
  function setColor(m, hex, op) { m.color.setHex(hex); if (op != null) m.userData.baseOpacity = op; }

  function applySim(s) {
    sim = s || {};
    const T = THEME[theme];
    const ex = sim.exposed ?? 4;
    const failed = sim.failedSds ?? 0;
    const chunk = sim.chunk ?? 1;
    const write = sim.op === 1;
    const holds = sim.holds || {};
    for (let i = 1; i <= 6; i++) {
      const isFailed = failed === i;
      const role = i === sim.primary ? "P" : i === sim.secondary ? "S" : i === sim.rebuildTo ? "NEW" : "";
      const io = !!sim.ioActive;
      const acc = isFailed ? "ember" : !io ? null : role === "P" ? "teal" : role === "S" && write ? "cobalt" : role === "NEW" ? "orange" : null;
      setColor(sdsMesh[i].material, acc ? ACCENT[acc] : T.body, isFailed ? 0.4 : 1);
      const L = parts.get(`sds${i}`).label;
      L.s.textContent = isFailed ? "failed" : (holds[i] || []).map((h) => h.replace(" ", "")).join(" ");
      L.t.textContent = `sds-0${i}` + (io && role ? ` · C${chunk} ${role === "NEW" ? "rebuild" : role}` : "");
      L.accent = acc;
    }
    const mdmFail = sim.mdmFail === 1;
    const roles = mdmFail ? ["down", "Primary (new)", "TieBreaker"] : ["Primary", "Secondary", "TieBreaker"];
    for (const i of [1, 2, 3]) {
      const p = parts.get(`mdm${i}`);
      p.label.s.textContent = roles[i - 1];
      const acc = i === 1 && mdmFail ? "ember" : (i === 1 && !mdmFail) || (i === 2 && mdmFail) ? "gold" : null;
      p.label.accent = acc;
      setColor(p.obj.material, acc ? ACCENT[acc] : T.body, i === 1 && mdmFail ? 0.4 : 1);
    }
    sdcLabel.s.textContent = sim.ioActive ? (write ? "WRITE" : "READ") + " · scini" : sim.mapped ? "volume mapped" : "scini driver";
    // arcs
    const top = (i) => sdsPos(i).clone().add(new THREE.Vector3(0, 0.22, 0));
    const hostPt = new THREE.Vector3(-4.8, 0.75, 0);
    setArc("io", sim.ioActive ? hostPt : null, sim.ioActive ? top(sim.primary) : null, 2.2);
    setArc("mirror", sim.ioActive && write && sim.secondary ? top(sim.primary) : null, sim.ioActive && write && sim.secondary ? top(sim.secondary) : null, 1.0);
    setArc("rebuild", sim.ioActive && sim.rebuildTo ? top(sim.rebuildFrom) : null, sim.ioActive && sim.rebuildTo ? top(sim.rebuildTo) : null, 0.8);
    const mdmPt = new THREE.Vector3(mdmFail ? 0.8 : -0.6, 0.32, MZ);
    setArc("map", sim.mapped ? mdmPt : null, sim.mapped ? hostPt : null, 1.2);
    // panel
    const made = { row_sdc: true, row_pd: true, row_sp: true, row_vol: ex >= 1, chunks: ex >= 1, row_map: ex >= 2 };
    const cur = { 0: "row_sdc", 1: "row_vol", 2: "row_map" }[ex];
    for (const [id, r] of Object.entries(rows)) {
      r.exists = made[id];
      r.current = id === cur;
      r.s.textContent = r.exists ? r.base : "not created yet";
    }
    rows.chunks.t.textContent = "└ chunks: " + [1, 2, 3, 4].map((c) => (c === chunk ? `[C${c}]` : `C${c}`)).join(" ");
    rows.row_map.s.textContent = ex >= 2 ? (ex >= 3 ? "vol01 → SDC esxi-01 · rescanned" : "vol01 → SDC esxi-01 · before rescan") : "not created yet";
    const CMDS = [
      "scli --query_all_sdc   (the host's SDC: GUID, IP, connected to the MDM)",
      "scli --add_volume --protection_domain_name pd1 --storage_pool_name sp1 --size_gb 512 --volume_name vol01 --thin_provisioned",
      "scli --map_volume_to_sdc --volume_id <id> --sdc_ip <ESXi IP>   (--allow_multi_map for a cluster)",
      "vCenter: Rescan Storage → new device; match its ID with the volume in PowerFlex Manager",
      "vCenter: New Datastore → VMFS on that device",
    ];
    cmdBar.innerHTML = "";
    const b = document.createElement("b");
    b.textContent = `exposure step ${ex + 1} of 5  `;
    b.style.fontFamily = "var(--sans,system-ui)";
    cmdBar.appendChild(b);
    cmdBar.appendChild(document.createTextNode(CMDS[ex] || ""));
    applyLook();
  }

  const isOn = (id, g) => !revealSet || revealSet.has(id) || (g && revealSet.has(g));
  const isFoc = (id, g) => !focusSet || focusSet.has(id) || (g && focusSet.has(g));

  function applyLook() {
    const T = THEME[theme];
    scene.background = new THREE.Color(T.bg);
    floor.material.color.setHex(T.floor);
    cableMat.color.setHex(T.cable);
    for (const [id, p] of parts) {
      if (p.row) continue;
      const shown = isOn(id, p.group);
      p.obj.visible = shown;
      const f = isFoc(id, p.group) ? 1 : 0.22;
      p.obj.traverse((o) => {
        if (o.material && o.material.userData) {
          const base = o.material.userData.baseOpacity ?? 1;
          o.material.opacity = base * f;
          o.material.depthWrite = base * f > 0.9;
        }
      });
      if (p.label) { p.label.visible = shown; p.label.dim = f < 1; }
    }
    const ioFoc = isFoc("io", "io");
    for (const k of Object.keys(arcs)) if (arcs[k]) arcs[k].mesh.material.opacity = (arcMat[k].userData.baseOpacity ?? 1) * (k === "map" ? (isFoc("map", "mdm") ? 1 : 0.3) : ioFoc ? 1 : 0.3);
    for (const L of labels) {
      const acc = L.accent ? "#" + ACCENT[L.accent].toString(16).padStart(6, "0") : null;
      const lane = L.kind === "lane";
      L.el.style.background = lane ? "transparent" : theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(255,255,255,.92)";
      L.el.style.border = lane ? "none" : `1px solid ${acc || (L.kind === "logical" ? "#2563eb55" : theme === "dark" ? "#3a3d43" : "#d6d4cc")}`;
      L.t.style.color = lane ? T.sub : acc || T.ink;
      L.t.style.fontSize = lane ? "10.5px" : "";
      L.t.style.letterSpacing = lane ? ".1em" : "";
      L.s.style.color = T.sub;
      L.s.style.display = L.s.textContent ? "" : "none";
    }
    panel.style.background = theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(255,255,255,.9)";
    panel.style.border = `1px solid ${theme === "dark" ? "#3a3d43" : "#d6d4cc"}`;
    panel.style.color = T.ink;
    ph.style.color = T.sub;
    for (const [id, r] of Object.entries(rows)) {
      const p = parts.get(id);
      const hex = r.current ? "#2563eb" : null;
      r.el.style.opacity = !r.exists ? "0.38" : isFoc(id, p.group) ? "1" : "0.5";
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

  function goTo(preset, zoom = 1) {
    const c = CAMERAS[preset] || CAMERAS.overview;
    const target = new THREE.Vector3(...c.target);
    const dir = new THREE.Vector3(...c.pos).sub(target);
    tween = { t: 0, p0: camera.position.clone(), p1: target.clone().add(dir.multiplyScalar(1 / Math.max(0.4, zoom || 1))), q0: controls.target.clone(), q1: target };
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
    return { x: (v.x * 0.5 + 0.5) * host.clientWidth, y: (-v.y * 0.5 + 0.5) * host.clientHeight, visible: v.z < 1 };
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
    getRegisteredIds: () => [...parts.keys(), "cmd", "io"],
    getCameraPresets: () => Object.keys(CAMERAS),
    setFocus(ids) { focusSet = ids && ids.length ? new Set(ids) : null; applyLook(); },
    setReveal(ids) { revealSet = ids && ids.length ? new Set(ids) : null; applyLook(); },
    setCamera(preset, zoom) { goTo(preset || "overview", zoom); },
    resetCamera() { goTo("overview", 1); },
    setTheme(t) { theme = t === "dark" ? "dark" : "light"; lastKey = ""; },
    resize,
    getCalloutPos(id) {
      const p = parts.get(id);
      if (p && p.row) {
        const hr = host.getBoundingClientRect();
        const rr = p.row.el.getBoundingClientRect();
        return { x: rr.left - hr.left, y: rr.top - hr.top + rr.height / 2, visible: true };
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
        if (tween.t >= 1) tween = null;
        dirty = true;
      }
      since += step;
      const animate = !!sim.ioActive;
      if (animate && since >= 1 / 24) {
        since = 0;
        for (const k of ["io", "mirror"]) {
          const a = arcs[k];
          pulses[k].visible = !!a && isOn("io", "io");
          if (a) pulses[k].position.copy(a.curve.getPoint(0.5 - 0.5 * Math.cos(clock * 1.7 + (k === "mirror" ? 1.3 : 0))));
        }
        dirty = true;
      } else if (!animate && (pulses.io.visible || pulses.mirror.visible)) {
        pulses.io.visible = pulses.mirror.visible = false;
        dirty = true;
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
