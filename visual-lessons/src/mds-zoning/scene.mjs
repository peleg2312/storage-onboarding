import { createEditorialStage } from "../../../ext/visualize/repo/src/studio/engine-c.ts";
import { NAMES } from "./model.mjs";
import { cmdFor } from "./cmds.mjs";

// Cisco MDS zoning, 2D fallback: fabric A path in the upper half, fabric B in the lower half,
// each with its row of zoning objects (FLOGI, device-alias, zone, zoneset, active zoneset).

const W = 1120;
const H = 640;

const CAMERA_PRESETS = {
  overview: { x: 560, y: 320, zoom: 1.0 },
  host: { x: 560, y: 320, zoom: 1.0 },
  mds: { x: 560, y: 320, zoom: 1.0 },
  panel: { x: 560, y: 320, zoom: 1.0 },
  fabricA: { x: 560, y: 320, zoom: 1.0 },
};

const ROW = { A: 176, B: 400 };
const ZROW = { A: 88, B: 488 };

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
    const add = (id) => ids.add(id);
    const ex = Number.isFinite(sim.exposed) ? sim.exposed : 7;

    stage.upsertZone("esx", { x: 16, y: 144, w: 176, h: 328, title: "esx-r07-15 · UCS", group: "host" });
    stage.upsertZone("pmax", { x: 880, y: 144, w: 224, h: 328, title: "PowerMax 0786", group: "array" });
    stage.upsertNode("netapp", {
      x: 896, y: 280, w: 192, h: 64, title: "NetApp AFF", subtitle: "no zone with this host", group: "array", tone: "clayMid",
    });
    stage.upsertNode("sep", {
      x: 224, y: 280, w: 320, h: 56, title: "no cable between A and B", subtitle: "two separate fabrics", group: "fabric", accent: "ember",
    });
    add("esx"); add("pmax"); add("netapp"); add("sep");

    for (const f of ["A", "B"]) {
      const lf = f.toLowerCase();
      const st = sim[f] || {};
      const n = NAMES[f];
      const y = ROW[f];
      const up = st.up !== false;
      const login = !!st.login;
      stage.upsertNode(`vhba_${lf}`, {
        x: 32, y, w: 144, h: 56, title: `vHBA-${f}`, subtitle: up ? `…${n.wwpn.slice(-8)}` : "no fabric",
        group: "host", accent: !up ? "ember" : login ? "teal" : null, dimmed: !up,
      });
      stage.upsertNode(`fi_${lf}`, {
        x: 224, y, w: 128, h: 56, title: `FI-${f}`, subtitle: up ? `NPV · pc ${n.pc}` : "fabric down", group: "fabric", dimmed: !up,
      });
      stage.upsertNode(`mds_${lf}`, {
        x: 384, y, w: 144, h: 56, title: `MDS-${f}`,
        subtitle: !up ? "fabric down" : st.active ? `VSAN ${n.vsan} · zone active` : st.session === "locked" ? "session open" : `core · NPIV · VSAN ${n.vsan}`,
        group: "fabric", dimmed: !up, accent: !up ? "ember" : st.session === "locked" ? "gold" : null,
      });
      stage.upsertNode(`port_${lf}`, {
        x: 896, y, w: 192, h: 56, title: n.target, subtitle: login ? "esx-r07-15 logged in" : `fabric ${f}`,
        group: "array", accent: login ? "teal" : null,
      });
      add(`vhba_${lf}`); add(`fi_${lf}`); add(`mds_${lf}`); add(`port_${lf}`);

      const link = (id, from, to, opts = {}) => {
        stage.upsertConnector(id, { from, to, fromSide: "right", toSide: "left", group: "fabric", ...opts });
        add(id);
      };
      const acc = login ? "teal" : null;
      link(`hba_fi_${lf}`, `vhba_${lf}`, `fi_${lf}`, { dashed: !up, active: login, accent: acc });
      link(`pc_${lf}`, `fi_${lf}`, `mds_${lf}`, { dashed: !up, active: login, accent: acc });
      link(`mds_pmax_${lf}`, `mds_${lf}`, `port_${lf}`, { dashed: !up, active: login, accent: login ? "teal" : st.active ? "gold" : null, group: "array" });
      if (login) {
        const t = 0.5 - 0.5 * Math.cos(clock * 1.6 + (f === "B" ? 1.1 : 0));
        stage.upsertPacket(`io_${lf}`, { connectorId: `mds_pmax_${lf}`, progress: t, accent: "teal", group: "array" });
        add(`io_${lf}`);
      }

      // zoning row
      const zy = ZROW[f];
      const act = st.active
        ? login ? "both members *" : `${up ? n.alias : "members"} without *`
        : st.committed ? "zoneset not activated" : "not activated yet";
      const rows = [
        ["flogi", 224, 144, `FLOGI · pc ${n.pc}`, up ? "via FI · FDISC" : "no FLOGI", !up ? "ember" : null, true],
        ["alias", 384, 160, n.alias, st.alias ? `pwwn …${(st.aliasWwpn || "").slice(-8)}` : "not created yet", st.alias && !st.wwpnOk ? "ember" : null, !!st.alias],
        ["zone", 560, 192, `zone …${n.target.slice(-6)}`, st.zoneDefined ? `${n.alias.slice(-4)} + ${n.target.slice(-6)}` : "not created yet", null, !!st.zoneDefined],
        ["zs", 768, 160, `zoneset ${n.zoneset}`, st.inZoneset ? (st.committed ? "zone is a member" : "session · not committed") : "not a member yet", st.session === "locked" ? "gold" : null, !!st.inZoneset],
        ["active", 944, 160, "active zoneset", act, st.active ? (login ? "teal" : "ember") : st.committed ? "ember" : null, !!st.committed],
      ];
      for (const [k, x, w, title, subtitle, accent, exists] of rows) {
        stage.upsertNode(`${k}_${lf}`, { x, y: zy, w, h: 56, title, subtitle, accent, group: "zoning", dimmed: !exists });
        add(`${k}_${lf}`);
      }
    }

    const c = cmdFor(sim);
    stage.upsertNode("cmd", {
      x: 16, y: 568, w: 1088, h: 56, title: c.title, subtitle: c.lines.slice(0, 2).join("   ·   "), group: "cmd", tone: "clayMid",
      accent: c.warn ? "ember" : null,
    });
    add("cmd");
    stage.removeMissing(ids);
    void ex;
  }

  return {
    engineKind: "C",
    getRegisteredIds: () => [...stage.getRegisteredIds(), "zoning", "cmd"],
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
