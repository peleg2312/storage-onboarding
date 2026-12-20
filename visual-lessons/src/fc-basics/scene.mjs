import { createEditorialStage } from "../../../ext/visualize/repo/src/studio/engine-c.ts";
import { N, commandFor } from "./content.mjs";

// FC basics, 2D fallback: server01 (2-port HBA) -> MDS-A / MDS-B -> array01 target ports.
// Fabric A runs along the top row, fabric B along the bottom row. The login checklist for
// port 1 (fabric A) is on the right.

const W = 1120;
const H = 704;

const CAMERA_PRESETS = {
  overview: { x: 560, y: 352, zoom: 1.0 },
  host: { x: 560, y: 352, zoom: 1.0 },
  fabricA: { x: 560, y: 352, zoom: 1.0 },
  login: { x: 560, y: 352, zoom: 1.0 },
  path: { x: 560, y: 352, zoom: 1.0 },
};

const ROW_A = 136;
const ROW_B = 424;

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

  function sync(sim = {}, tab = "") {
    const st = sim.stage ?? 7;
    const A = sim.A || {};
    const B = sim.B || {};
    const ids = new Set();
    const add = (id) => ids.add(id);

    // ---- server01 ----
    stage.upsertZone("server", { x: 16, y: 64, w: 208, h: 480, title: "server01", subtitle: "HBA · WWNN …b2:00", group: "host" });
    add("server");
    for (const [id, F, y, name, wwpn, fcid] of [["port1", A, ROW_A, "port 1", "…b2:01", "0x150040"], ["port2", B, ROW_B, "port 2", "…b2:02", "0x160040"]]) {
      const down = st >= 1 && !F.link;
      stage.upsertNode(id, {
        x: 32, y, w: 176, h: 64, title: name, subtitle: F.flogi ? `FCID ${fcid}` : down ? "link down" : `WWPN ${wwpn}`,
        badge: "N_Port", accent: down ? "ember" : F.flogi ? "cobalt" : null, group: "host", dimmed: down,
      });
      add(id);
    }
    stage.upsertNode("lun", {
      x: 32, y: 264, w: 176, h: 80, title: sim.pathCount > 0 ? N.naa : "LUN 5",
      subtitle: sim.pathCount > 0 ? `${sim.pathCount} paths → 1 device` : st >= 7 ? "not visible" : "not discovered yet",
      value: String(sim.pathCount ?? 0), accent: sim.pathCount > 0 ? "teal" : st >= 7 ? "ember" : null, group: "array",
    });
    add("lun");

    // ---- switches ----
    for (const [f, F, y, dom] of [["a", A, ROW_A, "15"], ["b", B, ROW_B, "16"]]) {
      const down = st >= 1 && !F.link;
      stage.upsertNode(`mds_${f}`, {
        x: 304, y, w: 176, h: 64, title: `MDS-${f.toUpperCase()}`,
        subtitle: `VSAN ${f === "a" ? 10 : 20} · domain 0x${dom} · ${F.flogiCount ?? 2} FLOGIs`,
        badge: "F_Port", group: "fabric", accent: down ? "ember" : null,
      });
      add(`mds_${f}`);
      stage.upsertNode(`fcid_${f}`, {
        x: 304, y: y + (f === "a" ? 80 : -80), w: 176, h: 56, title: `FCID 0x${dom}0040`, subtitle: `→ port ${f === "a" ? 1 : 2}`,
        accent: "cobalt", group: "fabric", visible: !!F.flogi,
      });
      add(`fcid_${f}`);
    }

    // ---- array01 ----
    stage.upsertZone("array", { x: 544, y: 64, w: 288, h: 480, title: "array01", subtitle: "target ports · type 5 WWPNs", group: "array" });
    add("array");
    const TP = [
      ["tA1", "ctrlA-p1", A, ROW_A - 40, "0x150000"],
      ["tB1", "ctrlB-p1", A, ROW_A + 40, "0x150020"],
      ["tA2", "ctrlA-p2", B, ROW_B - 40, "0x160000"],
      ["tB2", "ctrlB-p2", B, ROW_B + 40, "0x160020"],
    ];
    for (const [id, name, F, y, fcid] of TP) {
      stage.upsertNode(id, {
        x: 576, y, w: 224, h: 56, title: name, subtitle: F.plogi ? `${fcid} · host logged in` : `${fcid} · N_Port`,
        accent: F.lunPaths ? "teal" : F.plogi ? "cobalt" : null, group: "array",
      });
      add(id);
    }

    // ---- login checklist for port 1 (fabric A) ----
    const rowsDef = [
      ["r_link", "1 link", st < 1 ? null : A.link, A.link ? "up" : "down"],
      ["r_flogi", "2 FLOGI", st < 2 ? null : A.flogi, A.flogi ? "FCID 0x150040" : "no FLOGI"],
      ["r_ns", "3 name server", st < 3 ? null : A.registered, A.registered ? "scsi-fcp:init · SCR" : "not registered"],
      ["r_query", "4 query", st < 4 ? null : A.targetsSeen > 0, A.targetsSeen ? "2 targets" : "0 targets"],
      ["r_plogi", "5 PLOGI", st < 5 ? null : A.plogi > 0, A.plogi ? "2 targets" : "none"],
      ["r_prli", "6 PRLI", st < 6 ? null : A.prli > 0, A.prli ? "FCP" : "none"],
      ["r_scsi", "7 SCSI + I/O", st < 7 ? null : A.lunPaths > 0, A.lunPaths ? "LUN 5" : "no LUN"],
    ];
    stage.upsertZone("checklist", { x: 864, y: 32, w: 240, h: 512, title: "port 1 · fabric A", group: "login" });
    add("checklist");
    rowsDef.forEach(([id, title, ok, sub], i) => {
      stage.upsertNode(id, {
        x: 880, y: 76 + i * 64, w: 208, h: 52, title, subtitle: ok === null ? "not yet" : sub,
        accent: ok === null ? null : ok ? (i + 1 === st ? "cobalt" : "teal") : "ember",
        dimmed: ok === null, group: "login",
      });
      add(id);
    });

    // ---- command bar ----
    const cmd = commandFor(sim, tab);
    const rest = cmd.lines.slice(1).join("   ");
    stage.upsertNode("cmd", {
      x: 16, y: 560, w: 1088, h: 64, title: cmd.lines[0] || cmd.head,
      subtitle: rest.length > 150 ? rest.slice(0, 149) + "…" : rest, badge: `step ${st}/7`, group: "cmd", tone: "clayMid",
    });
    add("cmd");

    // ---- cables ----
    for (const [f, F] of [["a", A], ["b", B]]) {
      const down = st >= 1 && !F.link;
      const id = `c_host_${f}`;
      stage.upsertConnector(id, {
        from: `port${f === "a" ? 1 : 2}`, to: `mds_${f}`, fromSide: "right", toSide: "left",
        dashed: down || st < 1, active: !!F.flogi, accent: down ? "ember" : F.lunPaths ? "teal" : F.flogi ? "cobalt" : st >= 1 ? "gold" : null,
        group: "fabric",
      });
      add(id);
    }
    for (const [id, , F] of TP) {
      const f = id.endsWith("1") ? "a" : "b";
      stage.upsertConnector(`c_${id}`, {
        from: `mds_${f}`, to: id, fromSide: "right", toSide: "left",
        active: F.plogi > 0, accent: F.lunPaths ? "teal" : F.plogi ? "cobalt" : null, group: "paths",
      });
      add(`c_${id}`);
    }

    // ---- moving login messages ----
    const msg = (F, f) => {
      if (!F.link || st < 1) return null;
      const toSw = `c_host_${f}`;
      const toT = f === "a" ? "c_tA1" : "c_tA2";
      if (st === 1) return [toSw, "light"];
      if (st === 2) return [toSw, "FLOGI"];
      if (st === 3) return [toSw, "PLOGI FFFFFC · SCR"];
      if (st === 4 || !F.plogi) return [toSw, F.targetsSeen || st < 4 ? "GID_FT" : "0 targets"];
      if (st === 5) return [toT, "PLOGI"];
      if (st === 6) return [toT, "PRLI"];
      return [toT, F.lunPaths ? "READ" : "REPORT LUNS"];
    };
    for (const [f, F] of [["a", A], ["b", B]]) {
      const m = msg(F, f);
      if (!m) continue;
      const t = (clock * 0.6 + (f === "b" ? 0.4 : 0)) % 1;
      stage.upsertPacket(`msg_${f}`, { connectorId: m[0], progress: t, label: f === "a" ? m[1] : undefined, accent: "cobalt", group: "fabric" });
      add(`msg_${f}`);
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
    update(dt, sim = {}, _params, stepObj) {
      const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0.016;
      clock += safeDt;
      sync(sim, (stepObj && stepObj.tab) || "");
      stage.render(safeDt);
    },
  };
}

globalThis.STUDIO_SCENE = { mount };
