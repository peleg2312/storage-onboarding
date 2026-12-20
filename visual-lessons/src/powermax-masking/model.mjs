// PowerMax FC exposure model: which paths from two ESXi hosts to one device exist.
// Setup (fixed, as in the course): a VMware cluster of esx01 and esx02 (UCS blades), each
// with vmhba-A (fabric A) and vmhba-B (fabric B); FI-A/B in NPV, MDS-A/B; a PowerMax 8000
// with one engine = directors 1D and 2D (FA emulation). FA ports 1D:4 and 2D:4 are cabled to
// fabric A, 1D:5 and 2D:5 to fabric B. Zoning is done: each vHBA is zoned to the two FA ports
// of its fabric. PowerMax is symmetric active/active: every live path is Active (I/O).

export const VARIANTS = {
  healthy: { label: "מצב תקין", exposed: 7, esx02Wwpns: 2, pgDirs: 2, dir1Down: 0 },
  igMissing: { label: "WWPN חסר ב-IG", exposed: 7, esx02Wwpns: 1, pgDirs: 2, dir1Down: 0 },
  oneDirector: { label: "PG על director אחד", exposed: 7, esx02Wwpns: 2, pgDirs: 1, dir1Down: 1 },
};

export const BASE_VARIANT = "healthy";

export const PORTS = [
  { id: "1D:4", dir: "1D", fabric: "A" },
  { id: "2D:4", dir: "2D", fabric: "A" },
  { id: "1D:5", dir: "1D", fabric: "B" },
  { id: "2D:5", dir: "2D", fabric: "B" },
];

function bit(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return n >= 0.5 ? 1 : 0;
}

function clampInt(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

/**
 * @param {{ exposed?: number, esx02Wwpns?: number, pgDirs?: number, dir1Down?: number }} [params]
 * @param {string} [variant]
 */
export function simModel(params = {}, variant = BASE_VARIANT) {
  const v = variant in VARIANTS ? variant : BASE_VARIANT;
  const spec = VARIANTS[v];
  // exposure order (course): 0 zoning + logins checked, 1 IG (Host + Host Group), 2 PG,
  // 3 SG on the SRP, 4 TDEV in the SG, 5 masking view, 6 Rescan Storage, 7 datastore
  const exposed = clampInt(params.exposed ?? spec.exposed, 0, 7, 7);
  const esx02Wwpns = clampInt(params.esx02Wwpns ?? spec.esx02Wwpns, 0, 2, 2);
  const pgDirs = clampInt(params.pgDirs ?? spec.pgDirs, 1, 2, 2);
  const dir1Down = bit(params.dir1Down ?? spec.dir1Down, 0);

  const igExists = exposed >= 1;
  const pgExists = exposed >= 2;
  const sgExists = exposed >= 3;
  const tdevExists = exposed >= 4;
  const mvExists = exposed >= 5;
  const rescanned = exposed >= 6;

  // PG_CL01 holds all 4 ports (2 directors) or only director 1D's ports (1D:4, 1D:5).
  const pgPorts = PORTS.filter((p) => pgDirs === 2 || p.dir === "1D").map((p) => p.id);

  const hosts = [
    { id: "esx01", wwpns: { A: true, B: true } },
    { id: "esx02", wwpns: { A: esx02Wwpns >= 1, B: esx02Wwpns >= 2 } },
  ];
  const paths = [];
  for (const h of hosts) {
    for (const f of ["A", "B"]) {
      for (const p of PORTS) {
        if (p.fabric !== f) continue; // zoning: a vHBA only reaches the ports of its own fabric
        const inPg = pgPorts.includes(p.id);
        const dirUp = !(dir1Down === 1 && p.dir === "1D");
        const inIg = igExists && h.wwpns[f];
        const live = inPg && dirUp && inIg && mvExists && tdevExists && rescanned;
        paths.push({
          id: `${h.id}-${f.toLowerCase()}-${p.id}`,
          host: h.id,
          fabric: f,
          port: p.id,
          dir: p.dir,
          inPg,
          dirUp,
          inIg,
          loggedIn: dirUp, // zoning is in place, so the vHBA logs in to every live port of its fabric
          state: live ? "Active (I/O)" : "dead",
        });
      }
    }
  }
  const live = paths.filter((p) => p.state !== "dead");
  const count = (host) => live.filter((p) => p.host === host).length;
  const fabricsOf = (host) => [...new Set(live.filter((p) => p.host === host).map((p) => p.fabric))].sort().join("+");
  const esx01Paths = count("esx01");
  const esx02Paths = count("esx02");

  return {
    variant: v,
    exposed,
    esx02Wwpns,
    pgDirs,
    dir1Down,
    igExists,
    pgExists,
    sgExists,
    tdevExists,
    mvExists,
    rescanned,
    datastore: exposed >= 7 && esx01Paths + esx02Paths > 0,
    pgPorts,
    paths,
    esx01Paths,
    esx02Paths,
    pathCount: live.length,
    activeIO: live.length,
    esx01Fabrics: fabricsOf("esx01"),
    esx02Fabrics: fabricsOf("esx02"),
    esx01Sees: esx01Paths > 0,
    esx02Sees: esx02Paths > 0,
    naa: "naa.60000970000197600786533030314644",
  };
}
