import { createEditorialStage } from "../../../ext/visualize/repo/src/studio/engine-c.ts";

// NetApp ONTAP SAN: ESXi -> UCS FI -> MDS -> FC LIF -> SVM / FlexVol / LUN on an HA pair.
// Fabric A runs along the top row, fabric B along the bottom row.

const W = 1120;
const H = 704;

const CAMERA_PRESETS = {
  overview: { x: 560, y: 352, zoom: 1.0 },
  expose: { x: 560, y: 368, zoom: 1.0 },
  cluster: { x: 824, y: 336, zoom: 1.5 },
  storage: { x: 752, y: 352, zoom: 1.7 },
  zoning: { x: 560, y: 336, zoom: 1.12 },
  igroup: { x: 720, y: 448, zoom: 1.35 },
};

const ROW_A = 128;
const ROW_B = 448;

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
    const byId = Object.fromEntries(paths.map((p) => [p.id, p]));
    const takeover = sim.takeover === 1;
    const fabricA = sim.fabricA !== 0;
    const inIgroup = sim.inIgroup !== 0;
    const ids = new Set();
    const add = (id) => ids.add(id);

    // ---- Host side ----
    stage.upsertZone("esx", { x: 16, y: 80, w: 176, h: 448, title: "ESXi host", group: "host" });
    add("esx");
    stage.upsertNode("vhba_a", {
      x: 32, y: ROW_A, w: 144, h: 56, title: "vmhba-A", subtitle: "vHBA · fabric A",
      group: "host", accent: fabricA ? null : "ember", dimmed: !fabricA,
    });
    stage.upsertNode("vhba_b", {
      x: 32, y: ROW_B, w: 144, h: 56, title: "vmhba-B", subtitle: "vHBA · fabric B", group: "host",
    });
    const pc = sim.pathCount ?? 0;
    const ex = sim.exposed ?? 6;
    const dsTitle = sim.datastore && pc > 0 ? "ds01 · VMFS" : pc > 0 ? "naa.600a0980…" : ex >= 5 ? "rescanned" : "no device";
    stage.upsertNode("datastore", {
      x: 32, y: 272, w: 144, h: 80, title: dsTitle,
      subtitle: pc > 0 ? `${sim.optimized ?? 0} AO of ${pc}` : ex >= 5 ? "LUN not visible" : "before rescan",
      value: pc > 0 ? String(pc) : "0",
      accent: pc > 0 ? "teal" : ex >= 5 ? "ember" : null, group: "host",
    });
    add("vhba_a"); add("vhba_b"); add("datastore");

    // ---- Fabric: UCS Fabric Interconnects (NPV) and MDS cores ----
    for (const f of ["a", "b"]) {
      const y = f === "a" ? ROW_A : ROW_B;
      const down = f === "a" && !fabricA;
      stage.upsertNode(`fi_${f}`, {
        x: 224, y, w: 128, h: 56, title: `FI-${f.toUpperCase()}`, subtitle: "UCS · NPV",
        group: "fabric", dimmed: down,
      });
      stage.upsertNode(`mds_${f}`, {
        x: 384, y, w: 128, h: 56, title: `MDS-${f.toUpperCase()}`, subtitle: down ? "fabric down" : "zoning · NPIV",
        group: "fabric", dimmed: down, accent: down ? "ember" : null,
      });
      add(`fi_${f}`); add(`mds_${f}`);
    }

    // ---- ONTAP cluster (HA pair) ----
    stage.upsertZone("cluster", { x: 544, y: 32, w: 560, h: 592, title: "ONTAP cluster", subtitle: "HA pair", group: "cluster" });
    stage.upsertZone("node1", {
      x: 560, y: 80, w: 256, h: 448, title: "node-01",
      subtitle: takeover ? "down · taken over" : "owns aggr1_n1", group: "cluster",
      accent: takeover ? "ember" : null,
    });
    stage.upsertZone("node2", {
      x: 832, y: 80, w: 256, h: 448, title: "node-02",
      subtitle: takeover ? "serves aggr1_n1" : "HA partner", group: "cluster",
      accent: takeover ? "teal" : null,
    });
    add("cluster"); add("node1"); add("node2");

    stage.upsertZone("aggr1", { x: 576, y: 208, w: 224, h: 224, title: "aggr1_n1", subtitle: takeover ? "served by node-02" : "RAID-DP", group: "aggr" });
    stage.upsertZone("aggr2", { x: 848, y: 208, w: 224, h: 224, title: "aggr1_n2", subtitle: "RAID-DP", group: "aggr" });
    stage.upsertNode("vol_other", {
      x: 864, y: 288, w: 192, h: 56, title: "other volumes", subtitle: "FlexVol", group: "aggr", tone: "clayMid",
    });
    stage.upsertZone("vol", { x: 592, y: 256, w: 192, h: 160, title: "vol_ds01", subtitle: "FlexVol · thin", group: "vol", visible: !!sim.volExists });
    stage.upsertNode("lun", {
      x: 608, y: 304, w: 160, h: 80, title: "lun1", subtitle: sim.mapped ? "reporting: n01 + n02" : "ostype vmware · thin",
      value: sim.mapped ? "ID 12" : "", group: "vol", accent: "cobalt", visible: !!sim.lunExists,
    });
    add("aggr1"); add("aggr2"); add("vol_other"); add("vol"); add("lun");

    // ---- FC LIFs of svm_san01: one per node per fabric ----
    const lifs = [
      { id: "lif_n1a", path: "n1a", x: 576, y: ROW_A, name: "lif_n1_a", f: "A" },
      { id: "lif_n2a", path: "n2a", x: 848, y: ROW_A, name: "lif_n2_a", f: "A" },
      { id: "lif_n1b", path: "n1b", x: 576, y: ROW_B, name: "lif_n1_b", f: "B" },
      { id: "lif_n2b", path: "n2b", x: 848, y: ROW_B, name: "lif_n2_b", f: "B" },
    ];
    for (const l of lifs) {
      const p = byId[l.path] || { lifUp: true, state: "dead" };
      const state = p.state;
      stage.upsertNode(l.id, {
        x: l.x, y: l.y, w: 224, h: 56, title: l.name,
        subtitle: !p.lifUp ? "LIF down" : p.fabricUp === false ? `no path · fabric ${l.f} down` : `svm_san01 · FC · fabric ${l.f}`,
        value: state === "AO" ? "AO" : state === "ANO" ? "ANO" : p.lifUp ? "" : "down",
        accent: state === "AO" ? "teal" : state === "ANO" ? "gold" : p.lifUp ? null : "ember",
        dimmed: !p.lifUp, group: "lif",
      });
      add(l.id);
    }

    stage.upsertNode("igroup", {
      x: 576, y: 544, w: 496, h: 64, title: "igroup ig_esx_cl01",
      subtitle: inIgroup ? "svm_san01 · fcp · vmhba-A + vmhba-B WWPNs · ostype vmware" : "svm_san01 · host WWPNs missing",
      accent: inIgroup ? "cobalt" : "ember", group: "igroup", visible: !!sim.igroupExists,
    });
    add("igroup");
    stage.upsertConnector("lunmap", {
      from: "igroup", to: "lun", fromSide: "top", toSide: "bottom", label: "lun mapping · ID 12",
      accent: "cobalt", active: inIgroup, dashed: !inIgroup, group: "igroup", visible: !!sim.mapped,
    });
    const CMDS = [
      "MDS (before): zone vmhba WWPN with the LIF WWPNs of its fabric",
      "volume create -vserver svm_san01 -volume vol_ds01 -aggregate aggr1_n1 -size 1TB -space-guarantee none",
      "lun create -vserver svm_san01 -path /vol/vol_ds01/lun1 -size 800GB -ostype vmware -space-reserve disabled -space-allocation enabled",
      "igroup create -vserver svm_san01 -igroup ig_esx_cl01 -protocol fcp -ostype vmware -initiator <vmhba-A WWPN>,<vmhba-B WWPN>",
      "lun mapping create -vserver svm_san01 -path /vol/vol_ds01/lun1 -igroup ig_esx_cl01 -lun-id 12",
      "vCenter: Rescan Storage on the cluster → new device naa.600a0980… (from the LUN serial)",
      "vCenter: New Datastore → VMFS on naa.600a0980… → ds01",
    ];
    stage.upsertNode("cmd", {
      x: 16, y: 640, w: 1088, h: 56, title: `exposure step ${ex} of 6`, subtitle: CMDS[ex] || "", group: "cmd", tone: "clayMid",
    });
    add("cmd");
    add("lunmap");

    // ---- Cabling and paths ----
    const link = (id, from, to, opts = {}) => {
      stage.upsertConnector(id, { from, to, fromSide: "right", toSide: "left", group: "fabric", ...opts });
      add(id);
    };
    for (const f of ["a", "b"]) {
      const down = f === "a" && !fabricA;
      const carriesAO = paths.some((p) => p.fabric === f.toUpperCase() && p.state === "AO");
      link(`hba_fi_${f}`, `vhba_${f}`, `fi_${f}`, { dashed: down, active: carriesAO, accent: carriesAO ? "teal" : null });
      link(`fi_mds_${f}`, `fi_${f}`, `mds_${f}`, { dashed: down, active: carriesAO, accent: carriesAO ? "teal" : null });
    }
    for (const l of lifs) {
      const p = byId[l.path] || { state: "dead", fabricUp: false, lifUp: false };
      const far = l.path.startsWith("n2");
      const isA = l.f === "A";
      const accent = p.state === "AO" ? "teal" : p.state === "ANO" ? "gold" : null;
      stage.upsertConnector(`zone_${l.path}`, {
        from: `mds_${l.f.toLowerCase()}`,
        to: l.id,
        fromSide: far ? (isA ? "top" : "bottom") : "right",
        toSide: far ? (isA ? "top" : "bottom") : "left",
        bendOffset: far ? (isA ? -40 : 40) : 0,
        dashed: !(p.fabricUp && p.lifUp),
        active: p.state !== "dead",
        accent,
        group: "paths",
      });
      add(`zone_${l.path}`);
      if (p.state === "AO") {
        const t = 0.5 - 0.5 * Math.cos(clock * 1.6 + (far ? 1.1 : 0));
        stage.upsertPacket(`io_${l.path}`, { connectorId: `zone_${l.path}`, progress: t, accent: "teal", group: "paths" });
        add(`io_${l.path}`);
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
