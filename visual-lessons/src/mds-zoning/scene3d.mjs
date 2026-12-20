// Cisco MDS zoning in light 3D for CPU-only PCs: the hardware path (UCS chassis with a blade
// and its two vHBAs, FI-A/FI-B in NPV, MDS-A/MDS-B cores, PowerMax and NetApp target ports)
// in low-poly 3D; the logical zoning objects (device-alias, zone, zoneset, active zoneset,
// session) in an HTML panel. No post-processing, no shadows, pixel ratio capped, frames
// drawn only when something changes. Falls back to the 2D diagram (scene.mjs) without WebGL.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mount as mount2d } from "./scene.mjs";
import { NAMES } from "./model.mjs";
import { cmdFor } from "./cmds.mjs";

const ACCENT = { teal: 0x0d9488, gold: 0xd69624, ember: 0xef4444, cobalt: 0x2563eb, violet: 0x7c3aed };
const THEME = {
  light: { bg: 0xf6f5f0, body: 0xe9e7df, dark: 0x9b9991, edge: 0x6b6a64, panel: 0xffffff, ink: "#1d1d1b", sub: "#6b6a64", cable: 0xb9b7af, floor: 0xeceae2 },
  dark: { bg: 0x111317, body: 0x2a2d33, dark: 0x4b4e54, edge: 0x8a8d93, panel: 0x1c1f24, ink: "#eceae2", sub: "#9b9991", cable: 0x4b4e54, floor: 0x16181c },
};
const hex = (n) => "#" + n.toString(16).padStart(6, "0");

// world layout: x runs host -> arrays, fabric A at z = -1.2 (back), fabric B at z = +1.2 (front)
const ZA = -1.2;
const ZB = 1.2;

const CAMERAS = {
  overview: { pos: [-0.3, 9.6, 10.4], target: [-0.3, 0.3, 0.3] },
  host: { pos: [-3.0, 7.0, 7.6], target: [-3.0, 0.3, 0.3] },
  panel: { pos: [1.5, 10.2, 11.2], target: [1.5, 0.3, 0.3] },
  mds: { pos: [1.5, 10.2, 11.2], target: [1.5, 0.3, 0.3] },
  fabricA: { pos: [1.5, 10.2, 11.2], target: [1.5, 0.3, 0.3] },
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
    console.warn("[mds-3d] falling back to 2D:", err);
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
  cmdBar.style.cssText = "position:absolute;left:16px;right:324px;bottom:8px;padding:7px 14px;border-radius:10px;font:12px/1.45 var(--mono,ui-monospace,monospace);direction:ltr;text-align:left;pointer-events:none;white-space:pre;overflow:hidden";
  host.appendChild(cmdBar);

  const parts = new Map(); // id -> { obj, group, anchor, label?, row? }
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

  // floor and the two fabric lanes
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 13), new THREE.MeshBasicMaterial({ color: C.floor }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0.3, -0.02, 0);
  scene.add(floor);
  const lanes = new THREE.Group();
  for (const [z, name] of [[ZA, "FABRIC A · VSAN 10"], [ZB, "FABRIC B · VSAN 20"]]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(15.4, 1.0), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.035 }));
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(-0.8, -0.01, z);
    lanes.add(strip);
    const L = label(name, "", "lane");
    L.pos.set(-7.5, 0.02, z < 0 ? z - 0.2 : z + 0.6);
  }
  // "no cable between A and B": a dashed red line on the floor between the lanes
  const sepPts = [];
  for (let x = -4.6; x < 1.4; x += 0.36) sepPts.push(new THREE.Vector3(x, 0.0, 0), new THREE.Vector3(x + 0.2, 0.0, 0));
  const sep = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(sepPts), new THREE.LineBasicMaterial({ color: ACCENT.ember, transparent: true }));
  sep.material.userData.baseOpacity = 0.7;
  reg("sep", sep, "fabric", new THREE.Vector3(-2.0, 0.05, 0.1), null);
  scene.add(lanes);

  // ---- UCS chassis with the blade of esx-r07-15 ----
  const HX = -5.6;
  const chassis = new THREE.Group();
  const cbody = box(1.3, 1.25, 1.0, C.body);
  cbody.position.y = 0.63;
  chassis.add(cbody);
  for (let i = 0; i < 8; i++) {
    const slot = box(0.58, 0.12, 0.04, i === 0 ? ACCENT.teal : C.dark, { opacity: i === 0 ? 0.9 : 0.6 });
    slot.position.set(i % 2 ? 0.31 : -0.31, 0.25 + Math.floor(i / 2) * 0.27, 0.52);
    chassis.add(slot);
  }
  chassis.position.set(HX, 0, 0);
  reg("esx", chassis, "host", new THREE.Vector3(HX, 2.35, -0.3), label("esx-r07-15", "UCS blade · ESXi"));
  const hbaA = box(0.2, 0.2, 0.12, C.dark);
  hbaA.position.set(HX + 0.3, 0.7, -0.56);
  const hbaALabel = label("vHBA-A", "…0a:00:1f");
  reg("vhba_a", hbaA, "host", new THREE.Vector3(HX - 0.2, 0.55, -1.3), hbaALabel);
  const hbaB = box(0.2, 0.2, 0.12, C.dark);
  hbaB.position.set(HX + 0.3, 0.7, 0.56);
  const hbaBLabel = label("vHBA-B", "…0b:00:1f");
  reg("vhba_b", hbaB, "host", new THREE.Vector3(HX + 0.25, 0.3, 1.05), hbaBLabel);

  // ---- Fabric Interconnects (NPV) and MDS cores (NPIV, zoning), one of each per fabric ----
  function switchBox(id, x, z, w, h, title, sub, group) {
    const g = new THREE.Group();
    const b = box(w, h, 0.75, C.body);
    b.position.y = h / 2 + 0.2;
    g.add(b);
    const rows = Math.max(1, Math.round(h / 0.16));
    for (let r = 0; r < rows; r++) {
      const ports = box(w * 0.8, 0.035, 0.02, C.dark);
      ports.position.set(0, 0.28 + r * (h / rows), 0.39);
      g.add(ports);
    }
    const legs = box(w, 0.2, 0.75, C.dark, { opacity: 0.25 });
    legs.position.y = 0.1;
    g.add(legs);
    g.position.set(x, 0, z);
    const L = label(title, sub);
    // fabric A (back row): label above the box; fabric B (front row): label in front, below it
    const anchor = z < 0 ? new THREE.Vector3(x, h + 0.42, z - 0.1) : new THREE.Vector3(x, -0.05, z + 0.75);
    reg(id, g, group, anchor, L);
    return { g, body: b, L };
  }
  const FIX = -3.2;
  const MX = -0.6;
  const fi = {
    a: switchBox("fi_a", FIX, ZA, 1.1, 0.16, "FI-A", `NPV · port-channel ${NAMES.A.pc}`, "fabric"),
    b: switchBox("fi_b", FIX, ZB, 1.1, 0.16, "FI-B", `NPV · port-channel ${NAMES.B.pc}`, "fabric"),
  };
  const mds = {
    a: switchBox("mds_a", MX, ZA, 1.2, 0.62, "MDS-A", "core · NPIV · zoning", "fabric"),
    b: switchBox("mds_b", MX, ZB, 1.2, 0.62, "MDS-B", "core · NPIV · zoning", "fabric"),
  };

  // ---- arrays: PowerMax (the target of this zone) and NetApp (on the fabric, not zoned) ----
  const PX = 2.6;
  const pmax = box(0.95, 1.7, 1.1, C.body);
  pmax.position.set(PX, 0.85, 0);
  for (let i = 0; i < 6; i++) {
    const s = box(0.75, 0.05, 0.02, C.dark, { opacity: 0.6 });
    s.position.set(0, -0.6 + i * 0.24, 0.56);
    pmax.add(s);
  }
  reg("pmax", pmax, "array", new THREE.Vector3(PX + 1.55, 1.95, -1.0), label("PowerMax 0786", "target of this zone"));
  const portA = box(0.08, 0.14, 0.2, C.dark);
  portA.position.set(PX - 0.5, 0.9, -0.38);
  const portALabel = label(NAMES.A.target, "fabric A");
  reg("port_a", portA, "array", new THREE.Vector3(PX - 0.55, 1.95, ZA + 0.35), portALabel);
  const portB = box(0.08, 0.14, 0.2, C.dark);
  portB.position.set(PX - 0.5, 0.9, 0.38);
  const portBLabel = label(NAMES.B.target, "fabric B");
  reg("port_b", portB, "array", new THREE.Vector3(PX - 0.5, -0.05, ZB + 0.75), portBLabel);

  const NX = 4.9;
  const netapp = new THREE.Group();
  const nbody = box(1.3, 0.55, 1.5, C.body);
  nbody.position.y = 0.48;
  netapp.add(nbody);
  const nshelf = box(1.3, 0.2, 1.5, C.dark, { opacity: 0.8 });
  nshelf.position.y = 0.1;
  netapp.add(nshelf);
  netapp.position.set(NX, 0, 0);
  const netappLabel = label("NetApp AFF", "on both fabrics · no zone with this host");
  reg("netapp", netapp, "array", new THREE.Vector3(NX, -0.05, 1.3), netappLabel);

  // ---- logical objects: an HTML panel (clear text, no 3D clutter) ----
  const panel = document.createElement("div");
  panel.style.cssText = "position:absolute;right:12px;top:6px;width:296px;padding:6px 8px;border-radius:12px;direction:ltr;text-align:left;pointer-events:none;font-family:var(--sans,system-ui,sans-serif)";
  host.appendChild(panel);
  const rows = {};
  const sections = {};
  for (const f of ["A", "B"]) {
    const n = NAMES[f];
    const sec = document.createElement("div");
    sec.style.cssText = "margin:1px 0 2px;padding-top:" + (f === "B" ? "5px" : "0");
    const h1 = document.createElement("div");
    h1.style.cssText = "font:600 10px var(--mono,ui-monospace,monospace);letter-spacing:.05em";
    h1.textContent = `FABRIC ${f} · MDS-${f} · VSAN ${n.vsan}`;
    const h2 = document.createElement("div");
    h2.style.cssText = "font:500 9.5px var(--mono,ui-monospace,monospace);margin-top:1px";
    sec.appendChild(h1);
    sec.appendChild(h2);
    panel.appendChild(sec);
    sections[f] = { el: sec, h1, h2 };
    const defs = [
      ["flogi", 0, `FLOGI · port-channel ${n.pc}`, `${n.wwpn} · via FI-${f}`],
      ["alias", 0, `device-alias ${n.alias}`, `pwwn ${n.wwpn}`],
      ["zone", 0, `zone ${n.zone}`, `${n.alias} + ${n.target}`],
      ["zs", 1, `zoneset ${n.zoneset} (full)`, `member ${n.zone.slice(0, 20)}…`],
      ["active", 1, `active zoneset ${n.zoneset}`, "enforced by the switch"],
    ];
    for (const [k, indent, t, sub] of defs) {
      const id = `${k}_${f.toLowerCase()}`;
      const r = document.createElement("div");
      r.style.cssText = `margin:1px 0 1px ${indent * 12}px;padding:2px 7px;border-radius:7px;border:1px solid transparent;transition:opacity .2s`;
      const tt = document.createElement("div");
      tt.style.cssText = "font-size:11.5px;line-height:1.3;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
      tt.textContent = (indent ? "└ " : "") + t;
      const ss = document.createElement("div");
      ss.style.cssText = "font:500 9.5px/1.3 var(--mono,ui-monospace,monospace);opacity:.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
      ss.textContent = sub;
      r.appendChild(tt);
      r.appendChild(ss);
      panel.appendChild(r);
      rows[id] = { el: r, t: tt, s: ss, base: sub, exists: true, accent: null, current: false };
      parts.set(id, { obj: new THREE.Group(), group: "zoning", anchor: null, label: null, row: rows[id] });
    }
  }

  // ---- cables ----
  const cables = {};
  function cable(id, pts, group, r = 0.028) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.1);
    const m = mat(C.cable);
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(16, pts.length * 10), r, 6), m);
    scene.add(mesh);
    cables[id] = { mesh, curve, group, m };
    parts.set(id, { obj: mesh, group, anchor: curve.getPoint(0.5), label: null });
    return cables[id];
  }
  for (const f of ["a", "b"]) {
    const z = f === "a" ? ZA : ZB;
    const hz = f === "a" ? -0.62 : 0.62;
    cable(`hba_fi_${f}`, [[HX + 0.3, 0.7, hz], [HX + 1.2, 0.3, z], [FIX - 0.55, 0.28, z]], "fabric");
    // SAN port-channel FI -> MDS: two member links
    cable(`pc_${f}`, [[FIX + 0.55, 0.3, z - 0.08], [MX - 0.6, 0.36, z - 0.08]], "fabric");
    cable(`pc2_${f}`, [[FIX + 0.55, 0.3, z + 0.08], [MX - 0.6, 0.36, z + 0.08]], "fabric");
    const pz = f === "a" ? -0.38 : 0.38;
    cable(`mds_pmax_${f}`, [[MX + 0.6, 0.5, z], [1.6, 0.55, z], [PX - 0.9, 0.9, pz * 1.6], [PX - 0.54, 0.9, pz]], "array");
    const nz = f === "a" ? -2.0 : 2.0;
    cable(`mds_na_${f}`, [[MX + 0.6, 0.3, z], [1.4, 0.15, nz], [NX - 0.3, 0.15, nz], [NX - 0.2, 0.45, f === "a" ? -0.76 : 0.76]], "array", 0.022);
  }
  // login pulses along the whole path of each fabric (vHBA -> FI -> MDS -> PowerMax port)
  const pulseGeo = new THREE.SphereGeometry(0.075, 10, 8);
  const pulses = [];
  for (const f of ["a", "b"]) {
    const s = new THREE.Mesh(pulseGeo, new THREE.MeshBasicMaterial({ color: ACCENT.teal, transparent: true }));
    s.visible = false;
    scene.add(s);
    pulses.push({ f, s, k: f === "a" ? 0 : 0.37 });
  }
  const pathSegs = (f) => [cables[`hba_fi_${f}`].curve, cables[`pc_${f}`].curve, cables[`mds_pmax_${f}`].curve];

  // ---- state application ----
  let lastKey = "";
  let sim = {};
  let clock = 0;
  let animate = false;

  function setColor(m, hx, opacity) {
    m.color.setHex(hx);
    m.userData.baseOpacity = opacity ?? 1;
  }

  function applySim(s) {
    sim = s || {};
    const T = THEME[theme];
    const ex = Number.isFinite(sim.exposed) ? sim.exposed : 7;
    for (const f of ["A", "B"]) {
      const st = sim[f] || {};
      const lf = f.toLowerCase();
      const n = NAMES[f];
      const curStage = f === "A" ? (ex <= 6 ? ex : -1) : ex === 7 ? 99 : -1;
      const sec = sections[f];
      sec.h2.textContent = st.session === "locked"
        ? "zone session: locked by you (until zone commit)"
        : `session: none · zones full ${st.fullZones} / active ${st.activeZones}`;
      sec.h2.style.color = st.session === "locked" ? hex(ACCENT.gold) : st.fullZones !== st.activeZones ? hex(ACCENT.ember) : T.sub;

      const r = (k) => rows[`${k}_${lf}`];
      // FLOGI row
      r("flogi").exists = true;
      r("flogi").s.textContent = st.up === false ? "no FLOGI · fabric down" : r("flogi").base;
      r("flogi").accent = st.up === false ? "ember" : null;
      // device-alias
      r("alias").exists = !!st.alias;
      r("alias").s.textContent = st.alias ? `pwwn ${st.aliasWwpn}` : "not created yet";
      r("alias").accent = st.alias && !st.wwpnOk ? "ember" : null;
      // zone
      r("zone").exists = !!st.zoneDefined;
      r("zone").s.textContent = st.zoneDefined ? r("zone").base : "not created yet";
      r("zone").accent = null;
      // zoneset (full)
      r("zs").exists = !!st.inZoneset;
      r("zs").s.textContent = !st.inZoneset ? "zone not in the zoneset yet" : st.committed ? r("zs").base : "in your session · not committed";
      r("zs").accent = null;
      // active zoneset
      r("active").exists = !!st.committed;
      let act = "not activated yet";
      let actAcc = null;
      if (st.active) {
        if (st.login) { act = "zone active · both members *"; actAcc = "teal"; }
        else if (!st.up) { act = "zone active · members without *"; actAcc = "ember"; }
        else { act = `zone active · ${n.alias} without *`; actAcc = "ember"; }
      } else if (st.committed) { act = "zone missing: zoneset not activated"; actAcc = "ember"; }
      r("active").s.textContent = act;
      r("active").accent = actAcc;
      // current row for the exposure step
      const cur = { 1: "flogi", 2: "alias", 3: "zone", 4: "zs", 5: "active", 6: "active", 99: "active" }[curStage];
      for (const k of ["flogi", "alias", "zone", "zs", "active"]) r(k).current = k === cur;

      // 3D: vHBA, cables, MDS and port colours
      const up = st.up !== false;
      const login = !!st.login;
      const col = !up ? ACCENT.ember : login ? ACCENT.teal : null;
      for (const c of [`hba_fi_${lf}`, `pc_${lf}`, `pc2_${lf}`]) setColor(cables[c].m, col ?? T.cable, up ? 1 : 0.35);
      setColor(cables[`mds_pmax_${lf}`].m, !up ? ACCENT.ember : login ? ACCENT.teal : st.active ? ACCENT.gold : T.cable, up ? 1 : 0.35);
      setColor(cables[`mds_na_${lf}`].m, T.cable, up ? 0.6 : 0.25);
      setColor((f === "A" ? hbaA : hbaB).material, login ? ACCENT.teal : !up ? ACCENT.ember : T.dark);
      setColor((f === "A" ? portA : portB).material, login ? ACCENT.teal : T.dark);
      const mL = mds[lf].L;
      mL.s.textContent = !up ? "fabric down" : st.active ? `VSAN ${n.vsan} · zone active` : st.session === "locked" ? `VSAN ${n.vsan} · session open` : `core · NPIV · VSAN ${n.vsan}`;
      mL.accent = !up ? "ember" : login ? "teal" : st.active ? "ember" : st.session === "locked" ? "gold" : null;
      setColor(mds[lf].body.material, !up ? ACCENT.ember : T.body, up ? 1 : 0.45);
      setColor(fi[lf].body.material, !up ? ACCENT.ember : T.body, up ? 1 : 0.45);
      fi[lf].L.s.textContent = !up ? "fabric down" : `NPV · port-channel ${n.pc}`;
      fi[lf].L.accent = !up ? "ember" : null;
      const hL = f === "A" ? hbaALabel : hbaBLabel;
      hL.s.textContent = !up ? "no fabric" : login ? `logged in to ${n.target.slice(9)}` : `…${n.wwpn.slice(-8)}`;
      hL.accent = login ? "teal" : !up ? "ember" : null;
      const pL = f === "A" ? portALabel : portBLabel;
      pL.s.textContent = login ? "esx-r07-15 logged in" : `fabric ${f}`;
      pL.accent = login ? "teal" : null;
    }
    animate = (sim.pathCount ?? 0) > 0;

    // command bar
    const c = cmdFor(sim);
    cmdBar.textContent = "";
    const b = document.createElement("div");
    b.textContent = c.title;
    b.style.cssText = `font:650 11.5px var(--sans,system-ui);margin-bottom:2px;color:${c.warn ? hex(ACCENT.ember) : "inherit"}`;
    cmdBar.appendChild(b);
    cmdBar.appendChild(document.createTextNode(c.lines.join("\n")));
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
      const lane = L.kind === "lane";
      const warn = L.kind === "warn";
      L.el.style.background = lane ? "transparent" : theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(255,255,255,.92)";
      L.el.style.border = lane ? "none" : `1px solid ${warn ? hex(ACCENT.ember) + "88" : acc || (theme === "dark" ? "#3a3d43" : "#d6d4cc")}`;
      L.el.style.color = T.ink;
      L.t.style.color = lane ? T.sub : warn ? hex(ACCENT.ember) : acc || T.ink;
      L.t.style.letterSpacing = lane ? ".12em" : "";
      L.t.style.fontSize = lane || warn ? "10.5px" : "";
      L.s.style.color = T.sub;
      L.s.style.display = L.s.textContent ? "" : "none";
    }
    panel.style.background = theme === "dark" ? "rgba(28,31,36,.94)" : "rgba(255,255,255,.93)";
    panel.style.border = `1px solid ${theme === "dark" ? "#3a3d43" : "#d6d4cc"}`;
    panel.style.color = T.ink;
    panel.style.display = isOn("zoning", "zoning") ? "" : "none";
    for (const f of ["A", "B"]) sections[f].h1.style.color = T.sub;
    for (const [id, r] of Object.entries(rows)) {
      const foc = isFocused(id, "zoning");
      const acc = r.accent ? ACCENT[r.accent] : r.current ? ACCENT.cobalt : null;
      const hx = acc ? hex(acc) : null;
      r.el.style.opacity = !r.exists ? "0.4" : foc ? "1" : "0.5";
      r.el.style.borderColor = hx || "transparent";
      r.el.style.background = hx ? hx + "14" : "transparent";
      r.t.style.color = hx || T.ink;
      r.s.style.color = T.sub;
    }
    cmdBar.style.background = theme === "dark" ? "rgba(28,31,36,.92)" : "rgba(236,234,226,.95)";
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
  // lane labels are not registered parts: always visible
  applyLook();

  let since = 0;
  return {
    engineKind: "A",
    getRegisteredIds: () => [...parts.keys(), "cmd", "zoning"],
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
      // pulses: about 24 frames a second, only while a fabric has a login to the array
      since += step;
      if (animate && since >= 1 / 24) {
        since = 0;
        for (const q of pulses) {
          const st = sim[q.f.toUpperCase()] || {};
          const on = !!st.login && isOn(`mds_pmax_${q.f}`, "array");
          q.s.visible = on;
          if (on) {
            const t = (clock * 0.28 + q.k) % 1;
            const segs = pathSegs(q.f);
            const u = t * segs.length;
            const i = Math.min(segs.length - 1, Math.floor(u));
            q.s.position.copy(segs[i].getPoint(u - i));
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
