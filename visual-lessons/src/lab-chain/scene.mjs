import { createEditorialStage } from "../../../ext/visualize/repo/src/studio/engine-c.ts";
import { commandLines } from "./content.mjs";

// 2D fallback of the lab chains. Top half: the FC world (ESXi with the Linux VM and two
// datastores, FI-A/B, MDS-A/B, NetApp HA pair, PowerMax). Bottom half: the IP world (OpenShift
// worker with the pod and the SDC, two data networks, three PowerFlex SDS nodes).

const W = 1120;
const H = 704;

const CAMERA_PRESETS = {
  overview: { x: 560, y: 352, zoom: 1.0 },
  fc: { x: 560, y: 220, zoom: 1.25 },
  ntap: { x: 560, y: 220, zoom: 1.25 },
  pmax: { x: 600, y: 220, zoom: 1.25 },
  vm: { x: 300, y: 220, zoom: 1.45 },
  pflex: { x: 560, y: 520, zoom: 1.3 },
};

const ROW_A = 64;
const ROW_B = 312;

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
    const st = sim.stage ?? 5;
    const nP = Object.fromEntries((sim.ntapPaths || []).map((p) => [p.id, p]));
    const pP = Object.fromEntries((sim.pmaxPaths || []).map((p) => [p.id, p]));

    // ---- ESXi ----
    stage.upsertZone("esx", { x: 16, y: 24, w: 208, h: 352, title: "ESXi · lab cluster", group: "esx" });
    stage.upsertNode("vhba_a", { x: 32, y: ROW_A, w: 176, h: 48, title: "vmhba-A", subtitle: "fabric A", group: "esx" });
    stage.upsertNode("linuxvm", {
      x: 32, y: 128, w: 176, h: 56, title: "Linux VM", subtitle: sim.rdmDisk ? "pRDM · one NETAPP disk" : sim.ntapDatastore ? "pRDM lost" : "no RDM yet",
      accent: sim.rdmDisk ? "orange" : sim.ntapDatastore ? "ember" : null, group: "vm",
    });
    stage.upsertNode("ds_ntap", {
      x: 32, y: 192, w: 176, h: 48, title: "ds_lab_ntap01", subtitle: sim.ntapDsOK ? `${sim.ntapCount} paths` : sim.ntapDatastore ? "no paths" : "not created yet",
      accent: sim.ntapDsOK ? "teal" : sim.ntapDatastore ? "ember" : null, group: "vm",
    });
    stage.upsertNode("ds_pmax", {
      x: 32, y: 256, w: 176, h: 48, title: "DS_LAB_XX_<host>", subtitle: sim.pmaxDsOK ? `${sim.pmaxCount} paths` : sim.pmaxDatastore ? "no paths" : "not created yet",
      accent: sim.pmaxDsOK ? "teal" : sim.pmaxDatastore ? "ember" : null, group: "vm",
    });
    stage.upsertNode("vhba_b", { x: 32, y: ROW_B, w: 176, h: 48, title: "vmhba-B", subtitle: "fabric B", group: "esx" });
    ["esx", "vhba_a", "linuxvm", "ds_ntap", "ds_pmax", "vhba_b"].forEach(add);

    // ---- fabrics ----
    for (const f of ["a", "b"]) {
      const y = f === "a" ? ROW_A : ROW_B;
      const zoned = f === "a" ? sim.zonedA : sim.zonedB;
      stage.upsertNode(`fi_${f}`, { x: 248, y, w: 120, h: 48, title: `FI-${f.toUpperCase()}`, subtitle: "UCS · NPV", group: "fabric" });
      stage.upsertNode(`mds_${f}`, {
        x: 392, y, w: 128, h: 48, title: `MDS-${f.toUpperCase()}`,
        subtitle: st < 2 ? "no zones yet" : zoned ? "zones active" : "zone missing",
        accent: st >= 2 && !zoned ? "ember" : null, group: "fabric",
      });
      add(`fi_${f}`); add(`mds_${f}`);
      const carry = (sim.ntapPaths || []).some((p) => p.fabric === f.toUpperCase() && p.state === "AO") || (sim.pmaxPaths || []).some((p) => p.fabric === f.toUpperCase() && p.state === "active");
      for (const [id, from, to] of [[`hba_fi_${f}`, `vhba_${f}`, `fi_${f}`], [`fi_mds_${f}`, `fi_${f}`, `mds_${f}`]]) {
        stage.upsertConnector(id, { from, to, fromSide: "right", toSide: "left", group: "fabric", active: carry, accent: carry ? "teal" : null });
        add(id);
      }
    }

    // ---- NetApp ----
    stage.upsertZone("ntap", { x: 560, y: 24, w: 264, h: 352, title: "NetApp HA pair", subtitle: "svm_lab_fc", group: "ntap" });
    for (const [node, y] of [[1, 72], [2, 184]]) {
      const a = nP[`n${node}a`] || {};
      const b = nP[`n${node}b`] || {};
      const live = a.state !== "dead" && a.state ? a.state : b.state !== "dead" && b.state ? b.state : "";
      stage.upsertNode(`node${node}`, {
        x: 576, y, w: 232, h: 56, title: `node-0${node}`, subtitle: `FC LIFs A + B · ${node === 1 ? "owns the LUN" : "HA partner"}`,
        value: live, accent: live === "AO" ? "teal" : live === "ANO" ? "gold" : null, group: "ntap",
      });
      add(`node${node}`);
    }
    stage.upsertNode("igroup", {
      x: 576, y: 288, w: 232, h: 64, title: st >= 3 ? "ig_lab_<host> · LUN ID 10" : "igroup: not created yet",
      subtitle: st < 3 ? "" : sim.igroup ? "lun_ds01 mapped to the host" : "host WWPNs missing",
      accent: st >= 3 && !sim.igroup ? "ember" : st >= 3 ? "cobalt" : null, group: "ntap",
    });
    add("igroup");

    // ---- PowerMax ----
    stage.upsertZone("pmax", { x: 848, y: 24, w: 256, h: 352, title: "PowerMax", subtitle: "PG_LAB_XX · 4 FA ports", group: "pmax" });
    for (const [dir, y] of [[1, 72], [2, 184]]) {
      const live = [pP[`d${dir}a`], pP[`d${dir}b`]].some((p) => p && p.state === "active");
      stage.upsertNode(`dir${dir}`, {
        x: 864, y, w: 224, h: 56, title: `director ${dir}`, subtitle: "FA port on A + on B",
        value: live ? "active" : "", accent: live ? "teal" : null, group: "pmax",
      });
      add(`dir${dir}`);
    }
    stage.upsertNode("mv", {
      x: 864, y: 288, w: 224, h: 64, title: st >= 3 ? "MV_LAB_XX_<host>" : "masking view: not yet",
      subtitle: st >= 3 ? "IG + PG + SG (TDEV)" : "", accent: st >= 3 ? "cobalt" : null, group: "pmax",
    });
    add("mv");

    // FC paths: MDS -> array target ports
    const link = (id, from, to, state, fromSide, toSide, bend, group) => {
      const accent = state === "AO" || state === "active" ? "teal" : state === "ANO" ? "gold" : null;
      stage.upsertConnector(id, { from, to, fromSide, toSide, bendOffset: bend, dashed: state === "dead", active: state !== "dead", accent, group });
      add(id);
      if (accent === "teal") {
        stage.upsertPacket("io_" + id, { connectorId: id, progress: 0.5 - 0.5 * Math.cos(clock * 1.6 + id.length), accent: "teal", group });
        add("io_" + id);
      }
    };
    link("nz_n1a", "mds_a", "node1", nP.n1a?.state ?? "dead", "right", "left", 0, "ntap");
    link("nz_n2a", "mds_a", "node2", nP.n2a?.state ?? "dead", "right", "left", 0, "ntap");
    link("nz_n1b", "mds_b", "node1", nP.n1b?.state ?? "dead", "right", "left", 0, "ntap");
    link("nz_n2b", "mds_b", "node2", nP.n2b?.state ?? "dead", "right", "left", 0, "ntap");
    link("pz_d1a", "mds_a", "dir1", pP.d1a?.state ?? "dead", "top", "top", -24, "pmax");
    link("pz_d2b", "mds_b", "dir2", pP.d2b?.state ?? "dead", "bottom", "bottom", 40, "pmax");

    // ---- OpenShift + PowerFlex ----
    stage.upsertZone("ocp", { x: 16, y: 392, w: 240, h: 192, title: "OpenShift worker-1", group: "ocp" });
    stage.upsertNode("pod", {
      x: 32, y: 424, w: 208, h: 44, title: "pod lab-writer", subtitle: sim.podRunning ? "Running" : sim.podPhase === "ContainerCreating" ? "ContainerCreating" : "not created yet",
      accent: sim.podRunning ? "cobalt" : st >= 4 && sim.podPhase === "ContainerCreating" ? "ember" : null, group: "ocp",
    });
    stage.upsertNode("pvc", {
      x: 32, y: 476, w: 208, h: 44, title: st >= 3 ? "PVC lab-pvc-1 → PV" : "PVC: not yet",
      subtitle: st >= 4 ? (sim.vaAttached ? "VolumeAttachment: attached" : "VolumeAttachment: not attached") : st >= 3 ? "Bound" : "", group: "ocp",
      accent: st >= 4 && !sim.vaAttached ? "ember" : null,
    });
    stage.upsertNode("sdc", {
      x: 32, y: 528, w: 208, h: 44, title: "SDC (scini)", subtitle: sim.sdcConnected ? "connected to the MDM" : "disconnected",
      accent: sim.sdcConnected ? "teal" : "ember", group: "ocp",
    });
    ["ocp", "pod", "pvc", "sdc"].forEach(add);
    stage.upsertNode("ipsw1", { x: 296, y: 408, w: 160, h: 48, title: "data net 1", subtitle: "IP switch", group: "ipnet" });
    stage.upsertNode("ipsw2", { x: 296, y: 528, w: 160, h: 48, title: "data net 2", subtitle: "IP switch", group: "ipnet" });
    add("ipsw1"); add("ipsw2");
    stage.upsertZone("pflex", { x: 496, y: 392, w: 608, h: 192, title: "PowerFlex · 3 SDS nodes · MDM cluster on the 3 nodes", group: "pflex" });
    add("pflex");
    const ipLive = !!sim.podRunning;
    for (const [i, x] of [[0, 512], [1, 712], [2, 912]]) {
      stage.upsertNode(`sds${i}`, { x, y: 456, w: 176, h: 64, title: `sds-${i + 1}`, subtitle: "SDS + MDM · pd_lab", group: "pflex", accent: ipLive ? "teal" : null });
      add(`sds${i}`);
      for (const n of [1, 2]) {
        const id = `sw${n}_s${i}`;
        stage.upsertConnector(id, { from: `ipsw${n}`, to: `sds${i}`, fromSide: "right", toSide: n === 1 ? "top" : "bottom", group: "ipnet", active: ipLive, accent: ipLive ? "teal" : null });
        add(id);
      }
    }
    for (const n of [1, 2]) {
      stage.upsertConnector(`w_sw${n}`, { from: "sdc", to: `ipsw${n}`, fromSide: "right", toSide: "left", group: "ipnet", active: ipLive, accent: ipLive ? "teal" : null });
      add(`w_sw${n}`);
      if (ipLive) {
        stage.upsertPacket(`io_w${n}`, { connectorId: `w_sw${n}`, progress: 0.5 - 0.5 * Math.cos(clock * 1.6 + n), accent: "teal", group: "ipnet" });
        add(`io_w${n}`);
      }
    }

    // ---- command bar ----
    const lines = commandLines(sim);
    const brk = lines.length > 1 ? lines[lines.length - 1] : null;
    stage.upsertNode("cmd", {
      x: 16, y: 600, w: 1088, h: 56, title: brk ? `${lines[0][0]} · where it shows` : lines[0][0],
      subtitle: brk ? brk[1] : lines[0][1], group: "cmd", tone: "clayMid", accent: brk ? "ember" : null,
    });
    add("cmd");
    stage.removeMissing(ids);
  }

  return {
    engineKind: "C",
    getRegisteredIds: () => [...stage.getRegisteredIds(), "panel", "vm", "fabric", "ipnet"],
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
