import { createEditorialStage } from "../../../ext/visualize/repo/src/studio/engine-c.ts";
import { CMDS } from "./cmds.mjs";

// PowerMax masking (2D fallback): two ESXi hosts -> UCS FI -> MDS -> FA ports of directors 1D/2D.
// Fabric A runs along the top row, fabric B along the bottom row. Logical objects (SRP, SG,
// TDEV, IG, PG, masking view) are drawn as nodes under the array.

const W = 1120;
const H = 704;

const CAMERA_PRESETS = {
  overview: { x: 560, y: 352, zoom: 1.0 },
  expose: { x: 560, y: 352, zoom: 1.0 },
  array: { x: 824, y: 320, zoom: 1.4 },
  fabric: { x: 400, y: 320, zoom: 1.12 },
  tryout: { x: 560, y: 352, zoom: 1.0 },
};

const ROW_A = 112;
const ROW_B = 432;

const PORTS = [
  { key: "p1d4", id: "1D:4", dir: "1D", x: 576, y: ROW_A, f: "A" },
  { key: "p2d4", id: "2D:4", dir: "2D", x: 848, y: ROW_A, f: "A" },
  { key: "p1d5", id: "1D:5", dir: "1D", x: 576, y: ROW_B, f: "B" },
  { key: "p2d5", id: "2D:5", dir: "2D", x: 848, y: ROW_B, f: "B" },
];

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
    const paths = Array.isArray(sim.paths) ? sim.paths : [];
    const live = paths.filter((p) => p.state !== "dead");
    const ex = sim.exposed ?? 7;
    const w2 = sim.esx02Wwpns ?? 2;
    const pgDirs = sim.pgDirs ?? 2;
    const dirDown = sim.dir1Down === 1;
    const pgPorts = sim.pgPorts || [];
    const e1 = sim.esx01Paths ?? 0;
    const e2 = sim.esx02Paths ?? 0;
    const ids = new Set();
    const add = (id) => ids.add(id);

    // ---- hosts: esx01 and esx02, each with vmhba-A (top) and vmhba-B (bottom) ----
    stage.upsertZone("esx", { x: 16, y: 48, w: 176, h: 496, title: "ESXi cluster", subtitle: "UCS blades", group: "hosts" });
    add("esx");
    const hbas = [
      { id: "hba_esx01_a", host: "esx01", f: "A", y: ROW_A - 32 },
      { id: "hba_esx02_a", host: "esx02", f: "A", y: ROW_A + 32 },
      { id: "hba_esx01_b", host: "esx01", f: "B", y: ROW_B - 32 },
      { id: "hba_esx02_b", host: "esx02", f: "B", y: ROW_B + 32 },
    ];
    for (const h of hbas) {
      const masked = ex >= 1 && h.host === "esx02" && ((h.f === "B" && w2 < 2) || (h.f === "A" && w2 < 1));
      const carries = live.some((p) => p.host === h.host && p.fabric === h.f);
      stage.upsertNode(h.id, {
        x: 32, y: h.y, w: 144, h: 48, title: `${h.host} · vmhba-${h.f}`,
        subtitle: masked ? "WWPN not in IG" : `fabric ${h.f}`,
        accent: masked ? "ember" : carries ? "teal" : null, group: "hosts",
      });
      add(h.id);
    }
    const pc = live.length;
    const dsTitle = sim.datastore ? "DS_CL01_01" : pc > 0 ? "naa.60000970…" : ex >= 6 ? "no device" : "no device yet";
    stage.upsertNode("datastore", {
      x: 32, y: 240, w: 144, h: 96, title: dsTitle,
      subtitle: ex >= 6 ? `esx01 ${e1} · esx02 ${e2} paths` : "before rescan",
      value: String(pc),
      accent: ex >= 6 ? (pc === 8 ? "teal" : pc > 0 ? "gold" : "ember") : null, group: "hosts",
    });
    add("datastore");

    // ---- fabric: UCS Fabric Interconnects (NPV) and MDS ----
    for (const f of ["a", "b"]) {
      const y = f === "a" ? ROW_A : ROW_B;
      stage.upsertNode(`fi_${f}`, { x: 224, y, w: 128, h: 56, title: `FI-${f.toUpperCase()}`, subtitle: "UCS · NPV", group: "fabric" });
      stage.upsertNode(`mds_${f}`, { x: 384, y, w: 128, h: 56, title: `MDS-${f.toUpperCase()}`, subtitle: "zoning", group: "fabric" });
      add(`fi_${f}`); add(`mds_${f}`);
    }

    // ---- PowerMax: engine 1 = directors 1D and 2D, FA ports on top/bottom rows ----
    stage.upsertZone("frame", { x: 544, y: 32, w: 560, h: 480, title: "PowerMax 8000 · SID 0786", subtitle: "engine 1", group: "array" });
    stage.upsertZone("dir1", {
      x: 560, y: 72, w: 256, h: 432, title: "director 1D", subtitle: dirDown ? "down" : "FA emulation",
      accent: dirDown ? "ember" : null, group: "array",
    });
    stage.upsertZone("dir2", { x: 832, y: 72, w: 256, h: 432, title: "director 2D", subtitle: "FA emulation", group: "array" });
    add("frame"); add("dir1"); add("dir2");
    for (const p of PORTS) {
      const down = dirDown && p.dir === "1D";
      const inPg = ex >= 2 && pgPorts.includes(p.id);
      const carries = live.some((q) => q.port === p.id);
      stage.upsertNode(p.key, {
        x: p.x, y: p.y, w: 224, h: 56, title: `FA ${p.id}`,
        subtitle: down ? "director down" : inPg ? `fabric ${p.f} · in PG_CL01` : ex >= 2 ? `fabric ${p.f} · not in PG` : `fabric ${p.f} · 2 logins`,
        value: carries ? "I/O" : "",
        accent: down ? "ember" : carries ? "teal" : inPg ? "cobalt" : null, dimmed: down, group: "ports",
      });
      add(p.key);
    }
    stage.upsertZone("srp", { x: 576, y: 192, w: 496, h: 208, title: "SRP_1", subtitle: "DAE drives · RAID · thin pool", group: "srp" });
    stage.upsertZone("sg", {
      x: 592, y: 240, w: 464, h: 144, title: "SG_ESX_CL01", subtitle: "service level Diamond", group: "sg", visible: ex >= 3,
    });
    stage.upsertNode("tdev", {
      x: 608, y: 288, w: 208, h: 72, title: "TDEV 001FD", subtitle: ex >= 5 ? "2TB · thin · HLU auto" : "2TB · thin",
      accent: "cobalt", group: "sg", visible: ex >= 4,
    });
    add("srp"); add("sg"); add("tdev");

    // ---- masking objects under the array ----
    stage.upsertNode("ig", {
      x: 560, y: 520, w: 168, h: 64, title: "IG_CL01",
      subtitle: w2 === 2 ? "IG_esx01 + IG_esx02" : "esx02: WWPN missing",
      accent: w2 === 2 ? "cobalt" : "ember", group: "ig", visible: ex >= 1,
    });
    stage.upsertNode("pg", {
      x: 744, y: 520, w: 168, h: 64, title: "PG_CL01",
      subtitle: pgDirs === 2 ? "1D + 2D · A + B" : "director 1D only",
      accent: pgDirs === 2 ? "cobalt" : "ember", group: "pg", visible: ex >= 2,
    });
    stage.upsertNode("mv", {
      x: 928, y: 520, w: 176, h: 64, title: "MV_CL01", subtitle: "IG + PG + SG",
      accent: "cobalt", group: "mv", visible: ex >= 5,
    });
    add("ig"); add("pg"); add("mv");
    stage.upsertConnector("mv_sg", {
      from: "mv", to: "sg", fromSide: "top", toSide: "bottom", label: "masking view", accent: "cobalt",
      active: pc > 0, group: "mv", visible: ex >= 5,
    });
    add("mv_sg");

    const lines = CMDS[ex] || [];
    stage.upsertNode("cmd", {
      x: 16, y: 600, w: 1088, h: 64, title: `exposure step ${ex} of 7 · ${lines[0] || ""}`, subtitle: lines[1] || "", group: "cmd", tone: "clayMid",
    });
    add("cmd");

    // ---- cabling and paths ----
    for (const h of hbas) {
      const f = h.f.toLowerCase();
      const carries = live.some((p) => p.host === h.host && p.fabric === h.f);
      stage.upsertConnector(`c_${h.id}`, { from: h.id, to: `fi_${f}`, fromSide: "right", toSide: "left", active: carries, accent: carries ? "teal" : null, group: "fabric" });
      add(`c_${h.id}`);
    }
    for (const f of ["a", "b"]) {
      const carries = live.some((p) => p.fabric === f.toUpperCase());
      stage.upsertConnector(`fi_mds_${f}`, { from: `fi_${f}`, to: `mds_${f}`, fromSide: "right", toSide: "left", active: carries, accent: carries ? "teal" : null, group: "fabric" });
      add(`fi_mds_${f}`);
    }
    for (const p of PORTS) {
      const far = p.dir === "2D";
      const isA = p.f === "A";
      const down = dirDown && p.dir === "1D";
      const carries = live.some((q) => q.port === p.id);
      stage.upsertConnector(`c_${p.key}`, {
        from: `mds_${p.f.toLowerCase()}`,
        to: p.key,
        fromSide: far ? (isA ? "top" : "bottom") : "right",
        toSide: far ? (isA ? "top" : "bottom") : "left",
        bendOffset: far ? (isA ? -40 : 40) : 0,
        dashed: down,
        active: carries,
        accent: carries ? "teal" : null,
        group: "paths",
      });
      add(`c_${p.key}`);
      if (carries) {
        const t = 0.5 - 0.5 * Math.cos(clock * 1.6 + (far ? 1.1 : 0));
        stage.upsertPacket(`io_${p.key}`, { connectorId: `c_${p.key}`, progress: t, accent: "teal", group: "paths" });
        add(`io_${p.key}`);
      }
    }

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
