import { createEditorialStage } from "../../../ext/visualize/repo/src/studio/engine-c.ts";

// PowerFlex Gen1: SDC on the host, SDS on storage nodes (3 fault sets x 2), MDM cluster
// and PFMP outside the data path, volume vol01 cut into 1MB chunks.

const W = 1120;
const H = 704;

const CAMERA_PRESETS = {
  overview: { x: 560, y: 352, zoom: 1.0 },
  expose: { x: 560, y: 352, zoom: 1.0 },
  mdm: { x: 576, y: 176, zoom: 1.12 },
  pd: { x: 744, y: 400, zoom: 1.32 },
  io: { x: 560, y: 352, zoom: 1.0 },
};

const FS_X = { 1: 400, 2: 640, 3: 880 };
const sdsPos = (i) => ({ x: FS_X[Math.ceil(i / 2)] + 16 + ((i - 1) % 2) * 96, y: 256 });
const side = () => "top"; // SDS-to-SDS traffic runs above the row, host I/O below it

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
    const failed = sim.failedSds ?? 0;
    const primary = sim.primary ?? 1;
    const secondary = sim.secondary ?? 0;
    const write = sim.op === 1;
    const chunk = sim.chunk ?? 1;
    const holds = sim.holds || {};
    const mdmFail = sim.mdmFail === 1;

    // ---- Consumers (SDC) ----
    stage.upsertZone("hosts", { x: 16, y: 160, w: 192, h: 400, title: "Hosts", subtitle: "SDC", group: "hosts" });
    stage.upsertNode("sdc1", {
      x: 32, y: 208, w: 160, h: 72, title: "ESXi", subtitle: "SDC · scini", accent: "teal",
      value: sim.ioActive ? (write ? "WRITE" : "READ") : sim.mapped ? "MAPPED" : "SDC", group: "hosts",
    });
    stage.upsertNode("sdc2", { x: 32, y: 320, w: 160, h: 64, title: "Linux", subtitle: "SDC · scini", group: "hosts", tone: "clayMid" });
    stage.upsertNode("sdc3", { x: 32, y: 432, w: 160, h: 64, title: "OCP worker", subtitle: "SDC (via CSI)", group: "hosts", tone: "clayMid" });
    for (const id of ["hosts", "sdc1", "sdc2", "sdc3"]) add(id);

    stage.upsertZone("net", { x: 224, y: 160, w: 144, h: 400, title: "IP data nets", subtitle: "", group: "net" });
    stage.upsertNode("netnote", {
      x: 240, y: 432, w: 112, h: 64, title: "2-4 nets", subtitle: "MTU 9000", group: "net", tone: "clayMid",
    });
    add("net"); add("netnote");

    // ---- Management: MDM cluster + PFMP (outside the data path) ----
    stage.upsertZone("mdmz", { x: 224, y: 16, w: 608, h: 112, title: "MDM cluster", subtitle: "metadata · not in the data path", group: "mdm" });
    const mdms = [
      { id: "mdm1", t: "mdm-1", s: mdmFail ? "down" : "Primary", acc: mdmFail ? "ember" : "gold", dim: mdmFail },
      { id: "mdm2", t: "mdm-2", s: mdmFail ? "Primary (new)" : "Secondary", acc: mdmFail ? "gold" : null, dim: false },
      { id: "mdm3", t: "mdm-3", s: "TieBreaker", acc: null, dim: false },
    ];
    mdms.forEach((m, i) => {
      stage.upsertNode(m.id, { x: 240 + i * 192, y: 48, w: 176, h: 64, title: m.t, subtitle: m.s, accent: m.acc, dimmed: m.dim, group: "mdm" });
      add(m.id);
    });
    stage.upsertNode("pfmp", {
      x: 864, y: 32, w: 224, h: 80, title: "PFMP", subtitle: "PowerFlex Manager · UI · REST", group: "mgmt", tone: "clayMid",
    });
    add("mdmz"); add("pfmp");
    const pmdm = mdmFail ? "mdm2" : "mdm1";
    stage.upsertConnector("map", {
      from: pmdm, to: "sdc1", fromSide: "left", toSide: "top", label: "volume map", dashed: true,
      accent: "gold", active: true, group: "mdm",
    });
    add("map");

    // ---- Protection domain, fault sets, SDS ----
    stage.upsertZone("pd", { x: 384, y: 160, w: 720, h: 464, title: "Protection domain pd1", subtitle: "storage pool sp1 · MG", group: "pd" });
    add("pd");
    for (const f of [1, 2, 3]) {
      stage.upsertZone(`fs${f}`, { x: FS_X[f], y: 192, w: f === 3 ? 208 : 224, h: 176, title: `fault set ${f}`, group: "pd" });
      add(`fs${f}`);
    }
    for (let i = 1; i <= 6; i++) {
      const pos = sdsPos(i);
      const isFailed = failed === i;
      const role = i === primary ? "P" : i === secondary ? "S" : i === sim.rebuildTo ? "NEW" : "";
      const accent = isFailed ? "ember" : role === "P" ? "teal" : role === "S" && write ? "cobalt" : role === "NEW" ? "orange" : null;
      stage.upsertNode(`sds${i}`, {
        x: pos.x, y: pos.y, w: 88, h: 88, title: `sds-0${i}`,
        subtitle: isFailed ? "failed" : (holds[i] || []).map((h) => h.replace(" ", "")).join(" "),
        badge: isFailed ? "down" : role === "NEW" ? `C${chunk} rebuild` : role ? `C${chunk} ${role}` : "",
        accent, dimmed: isFailed, group: "sds",
      });
      add(`sds${i}`);
    }

    // ---- Volume chunks ----
    stage.strip("chunks", {
      x: 448, y: 528, eyebrow: "vol01 · 1MB chunks · 2 copies each",
      items: [1, 2, 3, 4].map((c) => ({ id: `chunk${c}`, key: `C${c}`, occupied: true, active: c === chunk, accent: c === chunk ? "teal" : null })),
      itemW: 72, itemH: 44, gap: 16, group: "vol", visible: !!sim.volExists,
    });
    add("chunks");
    const ex = sim.exposed ?? 4;
    stage.upsertConnector("vmap", {
      from: "sdc1", to: "chunks", fromSide: "bottom", toSide: "left", label: "mapped to this SDC",
      dashed: true, active: true, accent: "cobalt", group: "vol", visible: !!sim.mapped,
    });
    add("vmap");
    const CMDS = [
      "scli --query_all_sdc   (the host's SDC: GUID, IP, connected to the MDM)",
      "scli --add_volume --protection_domain_name pd1 --storage_pool_name sp1 --size_gb 512 --volume_name vol01 --thin_provisioned",
      "scli --map_volume_to_sdc --volume_id <id> --sdc_ip <ESXi IP>   (--allow_multi_map for a cluster)",
      "vCenter: Rescan Storage → new device; match its ID with the volume in PowerFlex Manager",
      "vCenter: New Datastore → VMFS on that device",
    ];
    stage.upsertNode("cmd", { x: 16, y: 640, w: 1088, h: 56, title: `exposure step ${ex + 1} of 5`, subtitle: CMDS[ex] || "", group: "cmd", tone: "clayMid" });
    add("cmd");

    // ---- Data path ----
    const ping = (k) => 0.5 - 0.5 * Math.cos(clock * 1.8 + k);
    const io = !!sim.ioActive;
    stage.upsertConnector("io_p", {
      from: "sdc1", to: `sds${primary}`, fromSide: "bottom", toSide: "bottom", bendOffset: 104,
      active: true, accent: "teal", label: write ? "write" : "read", group: "io", visible: io,
    });
    stage.upsertPacket("pkt_p", { connectorId: "io_p", progress: ping(0), accent: "teal", group: "io", visible: io });
    add("io_p"); add("pkt_p");
    if (io && write && secondary) {
      stage.upsertConnector("io_s", {
        from: `sds${primary}`, to: `sds${secondary}`, fromSide: side(primary), toSide: side(secondary),
        active: true, accent: "cobalt", label: "mirror", group: "io",
      });
      stage.upsertPacket("pkt_s", { connectorId: "io_s", progress: ping(1.2), accent: "cobalt", group: "io" });
      add("io_s"); add("pkt_s");
    }
    if (io && sim.rebuildTo) {
      stage.upsertConnector("rebuild", {
        from: `sds${sim.rebuildFrom}`, to: `sds${sim.rebuildTo}`, fromSide: side(sim.rebuildFrom), toSide: side(sim.rebuildTo),
        dashed: true, active: true, accent: "orange", label: "rebuild", group: "io",
      });
      add("rebuild");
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
