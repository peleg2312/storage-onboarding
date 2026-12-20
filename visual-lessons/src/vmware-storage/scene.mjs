import { createEditorialStage } from "../../../ext/visualize/repo/src/studio/engine-c.ts";

// 2D fallback: ESXi cluster (3 hosts, vmhba1 = fabric A, vmhba2 = fabric B) -> FI -> MDS -> NetApp,
// and on the right the vCenter objects: devices (NAA), Paths, datastore, VM files, pRDM.

const W = 1120;
const H = 760;

const CAMERA_PRESETS = {
  overview: { x: 560, y: 380, zoom: 1.0 },
  hosts: { x: 560, y: 380, zoom: 1.0 },
  array: { x: 560, y: 380, zoom: 1.0 },
  low: { x: 560, y: 380, zoom: 1.0 },
};

const HOSTS = [
  { name: "esx01", y: 120, vm: "vm-web01" },
  { name: "esx02", y: 296, vm: "lnx-lab01" },
  { name: "esx03", y: 472, vm: "vm-app01" },
];
const PANEL_IDS = new Set(["dev12", "pathtable", "ds", "vmdk", "dev13", "rdmrow"]);
const VIEW_CMDS = [
  "vCenter: cl-lab > Hosts → esx01 · esx02 · esx03",
  "vCenter: esx01 > Configure > Storage > Storage Adapters → vmhba1 / vmhba2 · WWNN + WWPN",
  "SAN side first: zone in MDS · NetApp LUN 12 + LUN 13 mapped to the 3 hosts · vCenter: no new device yet",
  "vCenter: right-click cl-lab > Storage > Rescan Storage → Scan for new Storage Devices + Scan for new VMFS Volumes",
  "vCenter: right-click esx01 > Storage > Rescan Storage (one host only)",
  "vCenter: esx01 > Configure > Storage > Storage Devices → naa.600a0980…586d · LUN 12 · Attached",
  "vCenter: esx01 > Configure > Storage Devices > naa.600a0980…586d > Paths",
  "vCenter: right-click cl-lab > Storage > New Datastore > VMFS > VMFS 6 → naa.600a0980…586d → ds-lab01",
  "vCenter: ds-lab01 > Files → vm-web01/ lnx-lab01/ vm-app01/ (.vmx · .vmdk · -flat.vmdk)",
  "vCenter: lnx-lab01 > Edit Settings > Add New Device > RDM Disk → naa.600a0980…586e → Physical",
  "vCenter: ds-lab01 > Configure > Device Backing → naa.600a0980 + 3830715a4b3462547431586d = serial 80qZK4bTt1Xm",
  "vCenter: esx01 > Monitor > Events → Path redundancy degraded · Paths → vmhba1 paths Dead",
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

  function sync(sim = {}) {
    const ids = new Set();
    const add = (id) => ids.add(id);
    const fabricA = sim.fabricA !== 0;
    const st = sim.stage ?? 4;
    const byHost = Object.fromEntries((sim.hosts || []).map((h) => [h.name, h]));
    const ioOn = (sim.hosts || []).some((h) => h.rescanned);

    // ---- cluster ----
    stage.upsertZone("cluster", { x: 16, y: 88, w: 240, h: 560, title: "cl-lab", subtitle: "ESXi cluster · UCS", group: "cluster" });
    add("cluster");
    for (const h of HOSTS) {
      const s = byHost[h.name] || { rescanned: false, alivePaths: 0, pathCount: 0, devices: 0 };
      const id = h.name;
      stage.upsertZone(id, {
        x: 32, y: h.y + 16, w: 208, h: 160, title: h.name,
        subtitle: !s.rescanned ? (st >= 1 ? "not rescanned" : "no new device") : `${s.devices} devices · ${s.alivePaths}/${s.pathCount} paths`,
        accent: s.rescanned ? null : st >= 1 ? "ember" : null, group: "host",
      });
      add(id);
      const vm = (sim.vms || []).find((x) => x.host === h.name) || { exists: false };
      stage.upsertNode(`vm_${h.name}`, {
        x: 44, y: h.y + 72, w: 108, h: 56, title: h.vm, subtitle: vm.rdm ? "+ pRDM" : "VMDK",
        group: "vm", accent: vm.rdm ? "cobalt" : null, visible: !!vm.exists,
      });
      add(`vm_${h.name}`);
      for (const [f, yy] of [["a", 56], ["b", 112]]) {
        const down = f === "a" && !fabricA;
        stage.upsertNode(`hba_${h.name}_${f}`, {
          x: 160, y: h.y + yy, w: 72, h: 40, title: f === "a" ? "vmhba1" : "vmhba2", subtitle: f === "a" ? "fabric A" : "fabric B",
          group: "vhba", dimmed: down, accent: down ? "ember" : s.rescanned ? "teal" : null,
        });
        add(`hba_${h.name}_${f}`);
      }
    }

    // ---- fabrics ----
    for (const f of ["a", "b"]) {
      const y = f === "a" ? 168 : 520;
      const down = f === "a" && !fabricA;
      stage.upsertNode(`fi_${f}`, { x: 288, y, w: 128, h: 56, title: `FI-${f.toUpperCase()}`, subtitle: "UCS · NPV", group: "fabric", dimmed: down });
      stage.upsertNode(`mds_${f}`, {
        x: 448, y, w: 128, h: 56, title: `MDS-${f.toUpperCase()}`, subtitle: down ? "fabric down" : "zoning",
        group: "fabric", dimmed: down, accent: down ? "ember" : null,
      });
      add(`fi_${f}`); add(`mds_${f}`);
      for (const h of HOSTS) {
        const s = byHost[h.name] || {};
        stage.upsertConnector(`c_${h.name}_${f}`, {
          from: `hba_${h.name}_${f}`, to: `fi_${f}`, fromSide: "right", toSide: "left",
          dashed: down, active: !down && !!s.rescanned, accent: !down && s.rescanned ? "teal" : null, group: "fabric",
        });
        add(`c_${h.name}_${f}`);
      }
      stage.upsertConnector(`fm_${f}`, { from: `fi_${f}`, to: `mds_${f}`, fromSide: "right", toSide: "left", dashed: down, group: "fabric" });
      add(`fm_${f}`);
    }

    // ---- NetApp array ----
    stage.upsertZone("array", { x: 608, y: 88, w: 192, h: 560, title: "NetApp (lab)", subtitle: "svm_san01", group: "array" });
    add("array");
    const lifs = [
      { id: "n1a", y: 168, t: "node-01 · LIF A", node: 1, f: "a" },
      { id: "n2a", y: 248, t: "node-02 · LIF A", node: 2, f: "a" },
      { id: "n1b", y: 440, t: "node-01 · LIF B", node: 1, f: "b" },
      { id: "n2b", y: 520, t: "node-02 · LIF B", node: 2, f: "b" },
    ];
    for (const l of lifs) {
      const down = l.f === "a" && !fabricA;
      const state = down ? "Dead" : !ioOn ? "" : l.node === 1 ? "Active (I/O)" : "Active";
      stage.upsertNode(`lif_${l.id}`, {
        x: 624, y: l.y, w: 160, h: 56, title: l.t, subtitle: state || "FC LIF",
        accent: down ? "ember" : state === "Active (I/O)" ? "teal" : state === "Active" ? "gold" : null, dimmed: down, group: "array",
      });
      add(`lif_${l.id}`);
      stage.upsertConnector(`z_${l.id}`, {
        from: `mds_${l.f}`, to: `lif_${l.id}`, fromSide: "right", toSide: "left", dashed: down,
        active: !down && ioOn && l.node === 1, accent: down ? null : !ioOn ? null : l.node === 1 ? "teal" : "gold", group: "paths",
      });
      add(`z_${l.id}`);
    }
    stage.upsertNode("lun12", { x: 624, y: 328, w: 76, h: 56, title: "LUN 12", subtitle: "datastore", group: "array", accent: "teal" });
    stage.upsertNode("lun13", { x: 708, y: 328, w: 76, h: 56, title: "LUN 13", subtitle: "pRDM", group: "array", accent: "cobalt" });
    add("lun12"); add("lun13");

    // ---- vCenter objects ----
    stage.upsertZone("panel", { x: 832, y: 88, w: 272, h: 560, title: "vCenter view", subtitle: "cl-lab", group: "panel" });
    add("panel");
    const seen = sim.hostsSeeing ?? 0;
    stage.upsertNode("dev12", {
      x: 848, y: 136, w: 240, h: 64, title: "naa.600a0980…586d",
      subtitle: st < 1 ? "not seen: no rescan" : `LUN 12 · seen by ${seen}/3 hosts`, group: "panel",
      accent: st >= 1 && seen < 3 ? "ember" : null, dimmed: st < 1,
    });
    const paths = (byHost.esx01 && byHost.esx01.paths) || [];
    stage.upsertNode("pathtable", {
      x: 848, y: 216, w: 240, h: 64, title: "Paths (esx01)",
      subtitle: paths.length ? `${sim.ioPaths} Active (I/O) · ${sim.activePaths} Active · ${sim.deadPaths} Dead` : "no paths",
      value: paths.length ? String(sim.alivePaths) : "0", group: "panel", accent: sim.deadPaths ? "gold" : paths.length ? "teal" : null,
    });
    stage.upsertNode("ds", {
      x: 848, y: 296, w: 240, h: 64, title: "ds-lab01 · VMFS 6", subtitle: sim.datastore ? `on …586d · hosts ${sim.datastoreHosts}/3` : "not created yet",
      group: "panel", accent: sim.datastore ? "teal" : null, dimmed: !sim.datastore,
    });
    stage.upsertNode("vmdk", {
      x: 848, y: 376, w: 240, h: 64, title: "VM folders", subtitle: st >= 3 ? ".vmx · .vmdk · -flat.vmdk" : "no VMs yet",
      group: "panel", dimmed: st < 3,
    });
    stage.upsertNode("dev13", {
      x: 848, y: 456, w: 240, h: 64, title: "naa.600a0980…586e", subtitle: st < 1 ? "not seen: no rescan" : "LUN 13 · raw, no datastore",
      group: "panel", dimmed: st < 1,
    });
    stage.upsertNode("rdmrow", {
      x: 848, y: 536, w: 240, h: 64, title: "pRDM · lnx-lab01", subtitle: sim.rdm ? "lnx-lab01_1-rdmp.vmdk → LUN 13" : "not added yet",
      group: "panel", accent: sim.rdm ? "cobalt" : null, dimmed: !sim.rdm,
    });
    for (const id of ["dev12", "pathtable", "ds", "vmdk", "dev13", "rdmrow"]) add(id);
    stage.upsertNode("datastore", { x: 288, y: 344, w: 288, h: 56, title: "ds-lab01", subtitle: `shared by ${sim.datastoreHosts ?? 0}/3 hosts`, group: "ds", accent: "teal", visible: !!sim.datastore });
    add("datastore");

    let cmd = VIEW_CMDS[sim.view ?? 0] || "";
    if (sim.view === 4 && sim.rescanAll === 1) cmd = "vCenter: right-click cl-lab > Storage > Rescan Storage (whole cluster)";
    stage.upsertNode("cmd", { x: 16, y: 8, w: 1088, h: 56, title: "vCenter UI", subtitle: cmd, group: "cmd", tone: "clayMid" });
    add("cmd");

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
    getCalloutPos(id) {
      const p = stage.projectAnchor(id === "vm_web01" ? "vm_esx01" : id);
      // panel rows: point at the left edge of the row, so a "left" chip does not cover it
      if (p && PANEL_IDS.has(id)) {
        const sc = Math.min(canvas.clientWidth / W, canvas.clientHeight / H);
        return { ...p, x: p.x - 118 * sc };
      }
      return p;
    },
    update(dt, sim = {}) {
      const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0.016;
      sync(sim);
      stage.render(safeDt);
    },
  };
}

globalThis.STUDIO_SCENE = { mount };
