// Fibre Channel basics in light 3D for CPU-only PCs: a server with a 2-port HBA, one MDS per
// fabric and an array with a target port per controller per fabric, in low-poly 3D. Login
// messages (FLOGI, name server, PLOGI, PRLI, SCSI) travel the cables as labelled pulses. The
// logical state (WWNs, FCIDs, login steps) lives in an HTML panel. No post-processing, no
// shadows, pixel ratio capped, frames drawn only when something changes (pulses at 24 fps).
// Falls back to the 2D diagram (scene.mjs) when WebGL is not available.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mount as mount2d } from "./scene.mjs";
import { N, commandFor } from "./content.mjs";

const ACCENT = { teal: 0x0d9488, gold: 0xd69624, ember: 0xef4444, cobalt: 0x2563eb, slate: 0x64748b };
const hex = (n) => "#" + n.toString(16).padStart(6, "0");
const THEME = {
  light: { bg: 0xf6f5f0, body: 0xe9e7df, dark: 0x9b9991, edge: 0x6b6a64, panel: 0xffffff, ink: "#1d1d1b", sub: "#6b6a64", cable: 0xb9b7af, floor: 0xeceae2 },
  dark: { bg: 0x111317, body: 0x2a2d33, dark: 0x4b4e54, edge: 0x8a8d93, panel: 0x1c1f24, ink: "#eceae2", sub: "#9b9991", cable: 0x4b4e54, floor: 0x16181c },
};

// world layout: x runs host -> storage, fabric A at z = -1.15 (back), fabric B at z = +1.15 (front)
const ZA = -1.15;
const ZB = 1.15;
const HX = -4.6; // server
const SX = -1.0; // switches
const AX = 2.9; // array

const CAMERAS = {
  overview: { pos: [-0.6, 6.0, 9.0], target: [-0.6, 0.45, 0.1] },
  host: { pos: [-2.2, 5.0, 7.6], target: [-2.2, 0.45, 0.0] },
  fabricA: { pos: [-0.6, 6.4, 8.0], target: [-0.6, 0.45, -0.35] },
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
    console.warn("[fc-basics-3d] falling back to 2D:", err);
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
  cmdBar.style.cssText = "position:absolute;left:16px;right:352px;bottom:26px;padding:6px 12px;border-radius:10px;font:11.5px/1.45 var(--mono,ui-monospace,monospace);direction:ltr;text-align:left;pointer-events:none;white-space:pre;overflow:hidden";
  host.appendChild(cmdBar);

  const parts = new Map(); // id -> { obj, group, anchor, label, row }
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
    s.style.cssText = "font:500 10.5px var(--mono,ui-monospace,monospace);opacity:.85";
    s.textContent = sub;
    el.appendChild(t);
    el.appendChild(s);
    labelLayer.appendChild(el);
    const L = { el, t, s, kind, pos: new THREE.Vector3(), visible: true, accent: null, group: null, id: null };
    labels.push(L);
    return L;
  }

  function reg(id, obj, group, anchor, lbl) {
    parts.set(id, { obj, group, anchor: anchor || new THREE.Vector3(), label: lbl || null });
    if (lbl) { lbl.pos.copy(anchor); lbl.group = group; lbl.id = id; }
    scene.add(obj);
  }

  const C = THEME[theme];

  // floor and fabric lanes
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(26, 12), new THREE.MeshBasicMaterial({ color: C.floor }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.02, 0);
  scene.add(floor);
  for (const [z, name] of [[ZA, "FABRIC A · VSAN 10"], [ZB, "FABRIC B · VSAN 20"]]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(6.8, 1.0), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.035 }));
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(-1.0, -0.01, z);
    scene.add(strip);
    const L = label(name, "", "lane");
    L.pos.set(-2.75, 0.02, z + (z < 0 ? -0.55 : 0.75));
  }

  // ---- server01 with one HBA, two ports ----
  const server = new THREE.Group();
  const sbody = box(1.0, 0.5, 1.9, C.body);
  sbody.position.y = 0.62;
  server.add(sbody);
  const legs = box(1.0, 0.37, 1.9, C.dark, { opacity: 0.25 });
  legs.position.y = 0.185;
  server.add(legs);
  for (let i = 0; i < 6; i++) {
    const bay = box(0.03, 0.12, 0.22, C.dark, { opacity: 0.7 });
    bay.position.set(-0.51, 0.62, -0.7 + i * 0.28);
    server.add(bay);
  }
  const hba = box(0.04, 0.16, 1.25, 0x3f8f5a, { opacity: 0.9 });
  hba.position.set(0.52, 0.62, 0);
  server.add(hba);
  server.position.set(HX, 0, 0);
  reg("server", server, "host", new THREE.Vector3(HX - 0.2, 1.05, 0.2), label("server01", "HBA · 2 ports"));
  const port1 = box(0.12, 0.12, 0.16, C.dark);
  port1.position.set(HX + 0.58, 0.62, -0.45);
  const p1L = label("port 1", "");
  reg("port1", port1, "host", new THREE.Vector3(HX + 0.65, 0.9, -0.75), p1L);
  const port2 = box(0.12, 0.12, 0.16, C.dark);
  port2.position.set(HX + 0.58, 0.62, 0.45);
  const p2L = label("port 2", "");
  reg("port2", port2, "host", new THREE.Vector3(HX + 0.55, 0.42, 0.95), p2L);

  // ---- MDS-A / MDS-B ----
  const swParts = {};
  function mds(id, z, title) {
    const g = new THREE.Group();
    const b = box(1.3, 0.24, 0.8, C.body);
    b.position.y = 0.42;
    g.add(b);
    const st = box(1.3, 0.3, 0.8, C.dark, { opacity: 0.25 });
    st.position.y = 0.15;
    g.add(st);
    const strip = box(1.1, 0.05, 0.02, C.dark);
    strip.position.set(0, 0.42, 0.41);
    g.add(strip);
    g.position.set(SX, 0, z);
    const L = label(title, "");
    reg(id, g, "fabric", new THREE.Vector3(SX - 0.15, 0.78, z), L);
    swParts[id] = { body: b, L };
  }
  mds("mds_a", ZA, "MDS-A");
  mds("mds_b", ZB, "MDS-B");
  // FCID badge: the switch hands out the address
  const fcidA = label("FCID 0x150040 → port 1", "domain 15 · area 00 · port 40", "logical");
  reg("fcid_a", new THREE.Group(), "fabric", new THREE.Vector3(SX + 0.15, 1.42, ZA), fcidA);
  const fcidB = label("FCID 0x160040 → port 2", "domain 16 · area 00 · port 40", "logical");
  reg("fcid_b", new THREE.Group(), "fabric", new THREE.Vector3(SX + 0.1, -0.05, ZB + 1.0), fcidB);

  // ---- array01: two controllers, a target port per controller per fabric ----
  const array = new THREE.Group();
  const abody = box(1.2, 1.15, 2.4, C.body);
  abody.position.y = 0.6;
  array.add(abody);
  const ctrlA = box(0.05, 0.36, 2.2, C.dark, { opacity: 0.55 });
  ctrlA.position.set(-0.61, 0.86, 0);
  array.add(ctrlA);
  const ctrlB = box(0.05, 0.36, 2.2, C.dark, { opacity: 0.55 });
  ctrlB.position.set(-0.61, 0.4, 0);
  array.add(ctrlB);
  for (let i = 0; i < 8; i++) {
    const d = box(0.2, 0.08, 0.02, C.dark, { opacity: 0.6 });
    d.position.set(-0.42 + (i % 4) * 0.28, 0.3 + Math.floor(i / 4) * 0.5, 1.21);
    array.add(d);
  }
  array.position.set(AX, 0, 0);
  reg("array", array, "array", new THREE.Vector3(AX + 0.75, 0.1, 1.55), label("array01", "ctrlA (top) · ctrlB (bottom)"));
  const tports = {};
  const TP = [
    { id: "tA1", name: "ctrlA-p1", y: 0.86, z: -0.55, f: "A" },
    { id: "tB1", name: "ctrlB-p1", y: 0.4, z: -0.55, f: "A" },
    { id: "tA2", name: "ctrlA-p2", y: 0.86, z: 0.55, f: "B" },
    { id: "tB2", name: "ctrlB-p2", y: 0.4, z: 0.55, f: "B" },
  ];
  for (const t of TP) {
    const p = box(0.1, 0.12, 0.16, C.dark);
    p.position.set(AX - 0.66, t.y, t.z);
    tports[t.id] = p;
    reg(t.id, p, "array", new THREE.Vector3(AX - 0.66, t.y, t.z), null);
  }
  const tpaL = label("ctrlA-p1 · ctrlB-p1", "", "part");
  reg("tports_a", new THREE.Group(), "array", new THREE.Vector3(AX - 1.15, 1.35, -1.05), tpaL);
  const tpbL = label("ctrlA-p2 · ctrlB-p2", "", "part");
  reg("tports_b", new THREE.Group(), "array", new THREE.Vector3(AX - 1.55, -0.05, 1.75), tpbL);
  const lunL = label("LUN 5", "", "logical");
  reg("lun", new THREE.Group(), "array", new THREE.Vector3(AX - 0.05, 2.35, 0.1), lunL);

  // port-type labels (step "ports"): N_Port at the nodes, F_Port at the switch
  const ptypes = [
    ["pt_n1", "N_Port", "HBA port 1", new THREE.Vector3(HX + 0.65, 1.5, -0.75)],
    ["pt_f1", "F_Port", "MDS-A fc1/1", new THREE.Vector3(SX - 0.75, -0.05, ZA + 0.55)],
    ["pt_f2", "F_Port", "MDS-A fc1/2, fc1/3", new THREE.Vector3(SX + 0.85, -0.05, ZA + 0.55)],
    ["pt_n2", "N_Port", "array target ports", new THREE.Vector3(AX - 0.7, 0.05, -1.05)],
  ];
  for (const [id, t, s, pos] of ptypes) reg(id, new THREE.Group(), "ptype", pos, label(t, s, "ptype"));

  // ---- cables ----
  const cables = {};
  function cable(id, pts, group) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.1);
    const m = mat(C.cable);
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(16, pts.length * 12), 0.028, 6), m);
    scene.add(mesh);
    const samples = curve.getSpacedPoints(48);
    cables[id] = { mesh, curve, group, m, samples };
    parts.set(id, { obj: mesh, group, anchor: curve.getPoint(0.5), label: null });
  }
  cable("c_host_a", [[HX + 0.64, 0.62, -0.45], [HX + 1.5, 0.35, ZA], [SX - 0.68, 0.42, ZA]], "fabric");
  cable("c_host_b", [[HX + 0.64, 0.62, 0.45], [HX + 1.5, 0.35, ZB], [SX - 0.68, 0.42, ZB]], "fabric");
  for (const t of TP) {
    const z = t.f === "A" ? ZA : ZB;
    const off = t.id.startsWith("tA") ? -0.18 : 0.18;
    cable(`c_${t.id}`, [[SX + 0.66, 0.42, z + off], [0.9, 0.3, z + off * 0.6], [AX - 1.3, t.y, t.z * 1.5], [AX - 0.72, t.y, t.z]], "paths");
  }

  // ---- message pulses: a sphere and a small label travelling along a route ----
  const pulseGeo = new THREE.SphereGeometry(0.075, 10, 8);
  const msgs = [];
  function makeMsg(withLabel) {
    const m = new THREE.MeshBasicMaterial({ color: ACCENT.cobalt, transparent: true });
    const s = new THREE.Mesh(pulseGeo, m);
    s.visible = false;
    scene.add(s);
    const L = withLabel ? label("", "", "msg") : null;
    if (L) L.visible = false;
    return { s, m, L };
  }
  for (let i = 0; i < 2; i++) msgs.push({ ...makeMsg(true), fabric: "A" });
  for (let i = 0; i < 2; i++) msgs.push({ ...makeMsg(false), fabric: "B" });

  const route = (...legs) => {
    const pts = [];
    for (const [id, rev] of legs) {
      const s = cables[id].samples;
      const arr = rev ? [...s].reverse() : s;
      pts.push(...(pts.length ? arr.slice(1) : arr));
    }
    return pts;
  };
  function pointAt(pts, t) {
    const f = Math.max(0, Math.min(0.9999, t)) * (pts.length - 1);
    const i = Math.floor(f);
    return pts[i].clone().lerp(pts[i + 1], f - i);
  }

  // per stage, per fabric: legs of { pts, text, color }
  let script = { A: [], B: [] };
  function buildScript(s) {
    const out = { A: [], B: [] };
    const st = s.stage ?? 7;
    for (const f of ["A", "B"]) {
      const F = s[f] || {};
      const lc = f.toLowerCase();
      const up = route([`c_host_${lc}`, false]);
      const down = route([`c_host_${lc}`, true]);
      const t1 = f === "A" ? "tA1" : "tA2";
      const t2 = f === "A" ? "tB1" : "tB2";
      const fc1 = f === "A" ? "0x150000" : "0x160000";
      const fc2 = f === "A" ? "0x150020" : "0x160020";
      const fcid = f === "A" ? "0x150040" : "0x160040";
      const to = (t) => route([`c_host_${lc}`, false], [`c_${t}`, false]);
      const back = (t) => route([`c_${t}`, true], [`c_host_${lc}`, true]);
      const L = [];
      if (!F.link) { out[f] = L; continue; }
      if (st === 1) {
        L.push({ pts: up, text: "light · speed agreed", color: ACCENT.gold });
        L.push({ pts: down, text: "light · link up", color: ACCENT.gold });
      } else if (st === 2) {
        L.push({ pts: up, text: "FLOGI → FFFFFE", color: ACCENT.cobalt });
        L.push({ pts: down, text: "ACC · FCID " + fcid, color: ACCENT.teal });
      } else if (st === 3) {
        L.push({ pts: up, text: "PLOGI → FFFFFC · register", color: ACCENT.cobalt });
        L.push({ pts: down, text: "ACC", color: ACCENT.teal });
        L.push({ pts: up, text: "SCR → FFFFFD", color: ACCENT.cobalt });
        L.push({ pts: down, text: "ACC", color: ACCENT.teal });
      } else if (st === 4) {
        L.push({ pts: up, text: "GID_FT · SCSI devices?", color: ACCENT.cobalt });
        L.push({ pts: down, text: F.targetsSeen ? `${F.targetsSeen} targets` : "0 targets (no zone)", color: F.targetsSeen ? ACCENT.teal : ACCENT.ember });
      } else if (st === 5 || st === 6) {
        if (!F.plogi) {
          L.push({ pts: up, text: "GID_FT · SCSI devices?", color: ACCENT.cobalt });
          L.push({ pts: down, text: "0 targets (no zone)", color: ACCENT.ember });
        } else {
          const req = st === 5 ? "PLOGI" : "PRLI · FCP initiator";
          const acc = st === 5 ? "ACC" : "ACC · FCP target";
          L.push({ pts: to(t1), text: `${st === 5 ? "PLOGI → " + fc1 : req}`, color: ACCENT.cobalt });
          L.push({ pts: back(t1), text: acc, color: ACCENT.teal });
          L.push({ pts: to(t2), text: `${st === 5 ? "PLOGI → " + fc2 : req}`, color: ACCENT.cobalt });
          L.push({ pts: back(t2), text: acc, color: ACCENT.teal });
        }
      } else if (st >= 7) {
        if (!F.prli) {
          L.push({ pts: up, text: "GID_FT · SCSI devices?", color: ACCENT.cobalt });
          L.push({ pts: down, text: "0 targets (no zone)", color: ACCENT.ember });
        } else if (!F.lunPaths) {
          L.push({ pts: to(t1), text: "REPORT LUNS → LUN 0", color: ACCENT.cobalt });
          L.push({ pts: back(t1), text: "no LUNs (masking)", color: ACCENT.ember });
        } else {
          L.push({ pts: to(t1), text: "FCP_CMND · READ", color: ACCENT.cobalt });
          L.push({ pts: back(t1), text: "FCP_DATA", color: ACCENT.teal });
          L.push({ pts: back(t1), text: "FCP_RSP · GOOD", color: ACCENT.teal });
          L.push({ pts: to(t2), text: "FCP_CMND · READ", color: ACCENT.cobalt });
          L.push({ pts: back(t2), text: "FCP_DATA", color: ACCENT.teal });
          L.push({ pts: back(t2), text: "FCP_RSP · GOOD", color: ACCENT.teal });
        }
      }
      out[f] = L;
    }
    return out;
  }

  // ---- logical objects: HTML panel ----
  const panel = document.createElement("div");
  panel.style.cssText = "position:absolute;right:16px;top:4px;width:322px;max-height:calc(100% - 24px);overflow:hidden;padding:6px 10px;border-radius:12px;direction:ltr;text-align:left;pointer-events:none;font-family:var(--sans,system-ui,sans-serif)";
  host.appendChild(panel);
  const heads = [];
  const rows = {};
  function head(text) {
    const h = document.createElement("div");
    h.style.cssText = "font:600 10px var(--mono,ui-monospace,monospace);letter-spacing:.07em;margin:4px 0 1px";
    h.textContent = text;
    panel.appendChild(h);
    heads.push(h);
    return h;
  }
  function row(id, title, group, indent = 0) {
    const r = document.createElement("div");
    r.style.cssText = `margin:1px 0 1px ${indent * 14}px;padding:2px 8px;border-radius:7px;border:1px solid transparent;transition:opacity .2s`;
    const tt = document.createElement("div");
    tt.style.cssText = "font-size:12px;font-weight:650;line-height:1.22";
    tt.textContent = title;
    const ss = document.createElement("div");
    ss.style.cssText = "font:500 10.5px/1.22 var(--mono,ui-monospace,monospace);opacity:.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
    r.appendChild(tt);
    r.appendChild(ss);
    panel.appendChild(r);
    rows[id] = { el: r, t: tt, s: ss, state: "done", title };
    parts.set(id, { obj: new THREE.Group(), group, anchor: null, label: null, row: rows[id] });
  }
  head("NAMES (WWN) · fixed");
  row("r_hba", "server01 HBA · WWNN", "names");
  row("r_ports", "└ port 1 · port 2 · WWPN", "names");
  row("r_arr", "array01 target ports · WWPN", "names");
  const loginHead = head("LOGIN · port 1 · FABRIC A · VSAN 10");
  row("r_link", "1  link", "login");
  row("r_flogi", "2  FLOGI → FFFFFE", "login");
  row("r_ns", "3  name server → FFFFFC · SCR", "login");
  row("r_query", "4  query the name server", "login");
  row("r_plogi", "5  PLOGI to each target", "login");
  row("r_prli", "6  PRLI · FCP", "login");
  row("r_scsi", "7  SCSI discovery + I/O", "login");
  head("FABRIC B · port 2 · VSAN 20");
  row("r_fb", "port 2 on MDS-B", "fabricB");
  row("r_total", "LUN 5 on server01", "login");

  // ---- state application ----
  let lastKey = "";
  let leftReserve = 0;
  let chalCheck = 0;
  let sim = {};
  let clock = 0;
  let animate = false;

  function setColor(m, c, opacity) {
    m.color.setHex(c);
    m.userData.baseOpacity = opacity ?? 1;
  }

  function setRow(id, state, sub) {
    const r = rows[id];
    r.state = state;
    r.s.textContent = sub;
    const mark = state === "done" ? "✓ " : state === "fail" ? "✕ " : "";
    r.t.textContent = mark + r.title;
  }

  function applySim(s, tab = "") {
    sim = s || {};
    const T = THEME[theme];
    const st = sim.stage ?? 7;
    const A = sim.A || {};
    const B = sim.B || {};

    // names never change
    setRow("r_hba", "done", N.wwnn + " · type 2");
    setRow("r_ports", "done", "10:00:00:90:fa:a1:b2:01 / …:02 · type 1");
    setRow("r_arr", "done", "50:06:01:6x:… · type 5 · 4 ports");

    const cur = (n) => (st === n ? "current" : "done");
    const ns = (n) => st < n;
    // 1 link
    if (st < 1) setRow("r_link", "todo", "no light yet");
    else if (!A.link) setRow("r_link", "fail", "down · no light on fc1/1");
    else setRow("r_link", cur(1), "up · N_Port ↔ F_Port fc1/1");
    // 2 FLOGI
    if (ns(2)) setRow("r_flogi", "todo", "not yet");
    else if (!A.flogi) setRow("r_flogi", "fail", "no FLOGI (no link)");
    else setRow("r_flogi", cur(2), "ACC · FCID 0x150040 · domain 0x15");
    // 3 name server
    if (ns(3)) setRow("r_ns", "todo", "not yet");
    else if (!A.registered) setRow("r_ns", "fail", "not registered");
    else setRow("r_ns", cur(3), "scsi-fcp:init · SCR done");
    // 4 query
    if (ns(4)) setRow("r_query", "todo", "not yet");
    else if (!A.registered) setRow("r_query", "fail", "no query");
    else if (!A.targetsSeen) setRow("r_query", "fail", "0 targets · no zone with port 1");
    else setRow("r_query", cur(4), "2 targets · 0x150000, 0x150020 (zoned)");
    // 5 PLOGI
    if (ns(5)) setRow("r_plogi", "todo", "not yet");
    else if (!A.plogi) setRow("r_plogi", "fail", "none · array: port 1 not logged in");
    else setRow("r_plogi", cur(5), "ctrlA-p1, ctrlB-p1 · logged in on array");
    // 6 PRLI
    if (ns(6)) setRow("r_prli", "todo", "not yet");
    else if (!A.prli) setRow("r_prli", "fail", "none");
    else setRow("r_prli", cur(6), "FCP initiator ↔ FCP target · 2 of 2");
    // 7 SCSI
    if (ns(7)) setRow("r_scsi", "todo", "not yet");
    else if (!A.prli) setRow("r_scsi", "fail", "nothing to ask: no PRLI");
    else if (!A.lunPaths) setRow("r_scsi", "fail", "REPORT LUNS · no LUNs (masking)");
    else setRow("r_scsi", cur(7), `LUN 5 · ${N.naa} · ${A.lunPaths} paths`);
    // fabric B summary
    if (st < 1) setRow("r_fb", "todo", "no light yet");
    else {
      const bits = [];
      bits.push(B.flogi ? "FCID 0x160040" : "link up");
      if (st >= 4) bits.push(`${B.targetsSeen} targets`);
      if (st >= 6) bits.push("PLOGI+PRLI");
      if (st >= 7) bits.push(`${B.lunPaths} paths`);
      setRow("r_fb", "done", bits.join(" · "));
    }
    // total
    if (st < 7) setRow("r_total", "todo", "after SCSI discovery");
    else if (sim.pathCount > 0) setRow("r_total", sim.pathCount === 4 ? "done" : "warn", `${sim.pathCount} paths (A ${sim.pathsA} + B ${sim.pathsB}) → 1 device`);
    else setRow("r_total", "fail", "0 paths · no device");

    // ---- 3D state ----
    const linkCol = (F, onPath) => (!F.link ? (st >= 1 ? ACCENT.ember : T.cable) : onPath ? ACCENT.teal : F.flogi ? ACCENT.cobalt : ACCENT.gold);
    for (const f of ["A", "B"]) {
      const F = sim[f] || {};
      const lc = f.toLowerCase();
      const c = cables[`c_host_${lc}`];
      setColor(c.m, linkCol(F, F.lunPaths > 0), st >= 1 && !F.link ? 0.4 : 1);
      const port = f === "A" ? port1 : port2;
      setColor(port.material, !F.link && st >= 1 ? ACCENT.ember : F.flogi ? ACCENT.cobalt : F.link ? ACCENT.gold : T.dark);
      for (const t of TP.filter((x) => x.f === f)) {
        const used = F.lunPaths > 0 ? ACCENT.teal : F.plogi > 0 ? ACCENT.cobalt : ACCENT.slate;
        setColor(cables[`c_${t.id}`].m, used, F.plogi > 0 ? 1 : 0.7);
        setColor(tports[t.id].material, F.plogi > 0 ? used : ACCENT.slate);
      }
      const sw = swParts[`mds_${lc}`];
      sw.L.s.textContent = `VSAN ${f === "A" ? 10 : 20} · domain 0x${f === "A" ? "15" : "16"} · ${F.flogiCount ?? 2} FLOGIs`;
      sw.L.accent = !F.link && st >= 1 ? "ember" : null;
    }
    p1L.s.textContent = A.flogi ? "FCID 0x150040" : !A.link && st >= 1 ? "link down" : "…b2:01 · fabric A";
    p1L.accent = !A.link && st >= 1 ? "ember" : A.flogi ? "cobalt" : null;
    p2L.s.textContent = B.flogi ? "FCID 0x160040" : "…b2:02 · fabric B";
    p2L.accent = B.flogi ? "cobalt" : null;
    fcidA.hiddenBySim = !A.flogi;
    fcidB.hiddenBySim = !B.flogi;
    tpaL.s.textContent = A.plogi ? "port 1 logged in" : st >= 5 && A.link ? "port 1 not logged in" : "0x150000 · 0x150020";
    tpaL.accent = A.plogi ? "cobalt" : st >= 5 && A.flogi ? "ember" : null;
    tpbL.s.textContent = B.plogi ? "port 2 logged in" : "0x160000 · 0x160020";
    tpbL.accent = B.plogi ? "cobalt" : null;
    lunL.s.textContent = sim.pathCount > 0 ? `${N.naa} · ${sim.pathCount} paths` : st >= 7 ? "not visible" : "behind the target ports";
    lunL.accent = sim.pathCount > 0 ? "teal" : st >= 7 ? "ember" : null;

    script = buildScript(sim);
    animate = script.A.length > 0 || script.B.length > 0;

    // command bar
    const cmd = commandFor(sim, tab);
    cmdBar.innerHTML = "";
    const b = document.createElement("div");
    b.textContent = cmd.head;
    b.style.cssText = "font:650 11px var(--sans,system-ui);opacity:.8;margin-bottom:2px";
    cmdBar.appendChild(b);
    cmdBar.appendChild(document.createTextNode(cmd.lines.join("\n")));
    applyLook();
  }

  function isOn(id, group) {
    return !revealSet || revealSet.has(id) || (group && revealSet.has(group));
  }
  function isFocused(id, group) {
    return !focusSet || focusSet.has(id) || (group && focusSet.has(group));
  }

  const ROWC = { current: ACCENT.cobalt, fail: ACCENT.ember, warn: ACCENT.gold };
  function applyLook() {
    const T = THEME[theme];
    scene.background = new THREE.Color(T.bg);
    floor.material.color.setHex(T.floor);
    for (const [id, p] of parts) {
      if (p.row) continue;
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
        // fabric B's FCID badge is only shown when fabric B is in view, it sits low in the scene
        p.label.visible = shown && !p.label.hiddenBySim && !(id === "fcid_b" && focusSet && !isFocused(id, p.group));
        p.label.dim = f < 1;
      }
    }
    for (const L of labels) {
      const acc = L.accent ? hex(ACCENT[L.accent]) : null;
      const kind = L.kind;
      L.el.style.background = kind === "lane" ? "transparent" : theme === "dark" ? "rgba(28,31,36,.93)" : "rgba(255,255,255,.93)";
      L.el.style.border = kind === "lane" ? "none" : `1px solid ${acc || (kind === "logical" ? "#2563eb66" : kind === "ptype" ? "#d69624" : theme === "dark" ? "#3a3d43" : "#d6d4cc")}`;
      L.el.style.color = T.ink;
      L.t.style.color = kind === "lane" ? T.sub : kind === "ptype" ? "#a16207" : acc || T.ink;
      L.t.style.letterSpacing = kind === "lane" ? ".12em" : "";
      L.t.style.fontSize = kind === "lane" ? "10.5px" : kind === "msg" ? "11px" : "";
      L.s.style.color = T.sub;
      L.s.style.display = L.s.textContent ? "" : "none";
      if (kind === "msg") L.el.style.transform = "translate(-50%,-135%)";
    }
    panel.style.background = theme === "dark" ? "rgba(28,31,36,.93)" : "rgba(255,255,255,.92)";
    panel.style.border = `1px solid ${theme === "dark" ? "#3a3d43" : "#d6d4cc"}`;
    panel.style.color = T.ink;
    for (const h of heads) h.style.color = T.sub;
    panel.style.display = isOn("r_link", "login") || isOn("r_hba", "names") ? "" : "none";
    for (const [id, r] of Object.entries(rows)) {
      const p = parts.get(id);
      const foc = isFocused(id, p.group);
      const c = ROWC[r.state];
      const h = c ? hex(c) : null;
      r.el.style.opacity = r.state === "todo" ? "0.42" : foc ? "1" : "0.55";
      r.el.style.borderColor = h || "transparent";
      r.el.style.background = h ? h + "14" : "transparent";
      r.t.style.color = h || T.ink;
      r.s.style.color = r.state === "fail" ? hex(ACCENT.ember) : T.sub;
    }
    cmdBar.style.background = theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(236,234,226,.94)";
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

  // keep the scene left of the objects panel and above the command bar: shift the view
  function resize() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const fullW = Math.max(200, w - 350);
    const usedW = Math.max(200, fullW - leftReserve);
    const usedH = Math.max(160, h - (cmdBar.offsetHeight || 80) - 26);
    // center of the free area (between the challenge card, the panel and the command bar)
    const cx = leftReserve + usedW / 2;
    camera.setViewOffset(w, h, w / 2 - cx, (h - usedH) / 2, w, h);
    // zoom out a little when the challenge card takes the left side
    camera.zoom = leftReserve ? Math.max(0.7, Math.min(1, (usedW / fullW) * 1.15)) : 1;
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
  // with the challenge card open the scene is smaller: keep only the labels the challenge needs
  const COMPACT_HIDE = new Set(["fcid_a", "fcid_b", "array", "server", "tports_b"]);
  function placeLabels() {
    for (const L of labels) {
      const compactHidden = leftReserve > 0 && (L.kind === "lane" || COMPACT_HIDE.has(L.id));
      if (!L.visible || compactHidden) { L.el.style.display = "none"; continue; }
      const p = project(L.pos);
      L.el.style.display = p.visible ? "" : "none";
      L.el.style.left = p.x.toFixed(1) + "px";
      L.el.style.top = p.y.toFixed(1) + "px";
      L.el.style.opacity = L.dim ? "0.35" : "1";
    }
  }
  applyLook();

  const LEG = 1.25; // seconds per message leg
  function stepMessages() {
    for (const f of ["A", "B"]) {
      const legs = script[f];
      const mine = msgs.filter((m) => m.fabric === f);
      const on = legs.length > 0 && isOn(`c_host_${f.toLowerCase()}`, "fabric");
      mine.forEach((m, k) => {
        if (!on || k > 0) {
          m.s.visible = false;
          if (m.L) m.L.visible = false;
          return;
        }
        const tt = clock / LEG + (f === "B" ? 0.37 : 0);
        const idx = Math.floor(tt) % legs.length;
        const leg = legs[idx];
        const frac = tt - Math.floor(tt);
        const e = frac < 0.5 ? 2 * frac * frac : 1 - Math.pow(-2 * frac + 2, 2) / 2;
        m.s.visible = true;
        m.s.position.copy(pointAt(leg.pts, e));
        m.m.color.setHex(leg.color);
        const foc = isFocused(`c_host_${f.toLowerCase()}`, "fabric");
        m.m.opacity = foc ? 1 : 0.35;
        if (m.L) {
          m.L.visible = true;
          m.L.pos.copy(m.s.position);
          if (m.L.t.textContent !== leg.text) m.L.t.textContent = leg.text;
          const acc = leg.color === ACCENT.teal ? "teal" : leg.color === ACCENT.ember ? "ember" : leg.color === ACCENT.gold ? "gold" : "cobalt";
          if (m.L.accent !== acc) {
            m.L.accent = acc;
            m.L.t.style.color = hex(ACCENT[acc]);
            m.L.el.style.border = `1px solid ${hex(ACCENT[acc])}`;
          }
          m.L.dim = !foc;
          m.L.s.style.display = "none";
        }
      });
    }
  }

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
    update(dt, s = {}, _params, stepObj) {
      const tab = (stepObj && stepObj.tab) || "";
      const key = JSON.stringify(s) + theme + tab;
      if (key !== lastKey) {
        lastKey = key;
        applySim(s, tab);
        resize();
      }
      chalCheck -= Number.isFinite(dt) ? dt : 0.016;
      if (chalCheck <= 0) {
        chalCheck = 0.3;
        const ch = document.getElementById("sd-challenge");
        let reserve = 0;
        if (ch && !ch.hidden) {
          const r = ch.getBoundingClientRect();
          const hr = host.getBoundingClientRect();
          if (r.width > 0 && r.left - hr.left < 80) reserve = Math.max(0, r.right - hr.left + 8);
        }
        if (reserve !== leftReserve) { leftReserve = reserve; resize(); }
      }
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
        stepMessages();
        dirty = true;
      } else if (!animate) {
        for (const m of msgs) {
          if (m.s.visible) { m.s.visible = false; dirty = true; }
          if (m.L && m.L.visible) { m.L.visible = false; dirty = true; }
        }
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
