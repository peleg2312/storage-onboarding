// PowerFlex Gen1 (core 4.5.x, MG, mesh mirroring) model: where a chunk's two copies live,
// which SDS the SDC talks to for a read or a write, and what a failed SDS or MDM changes.
// Layout: one protection domain pd1, 3 fault sets x 2 SDS, storage pool sp1, volume vol01
// with 4 example 1MB chunks. The placement is an illustration, not PowerFlex's algorithm.

export const VARIANTS = {
  normal: { label: "הכל תקין", exposed: 4, chunk: 1, op: 1, failedSds: 0, mdmFail: 0 },
  sdsdown: { label: "sds-01 נפל", exposed: 4, chunk: 1, op: 1, failedSds: 1, mdmFail: 0 },
};
export const BASE_VARIANT = "normal";

// fault set of each SDS (index 1..6)
export const FAULT_SET = { 1: 1, 2: 1, 3: 2, 4: 2, 5: 3, 6: 3 };
// chunk -> [primary SDS, secondary SDS], always in two different fault sets
export const PLACEMENT = { 1: [1, 4], 2: [3, 6], 3: [5, 2], 4: [4, 5] };

function int(v, lo, hi, fb) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fb;
  return Math.max(lo, Math.min(hi, n));
}

export function simModel(params = {}, variant = BASE_VARIANT) {
  const v = variant in VARIANTS ? variant : BASE_VARIANT;
  const spec = VARIANTS[v];
  const chunk = int(params.chunk ?? spec.chunk, 1, 4, 1);
  const op = int(params.op ?? spec.op, 0, 1, 1); // 0 read, 1 write
  const failedSds = int(params.failedSds ?? spec.failedSds, 0, 6, 0);
  const mdmFail = int(params.mdmFail ?? spec.mdmFail, 0, 1, 0);
  // exposure order: 0 SDC connected, 1 volume created, 2 mapped to the SDC, 3 rescan, 4 datastore
  const exposed = int(params.exposed ?? spec.exposed, 0, 4, 4);

  const [p0, s0] = PLACEMENT[chunk];
  let primary = p0;
  let secondary = s0;
  let copies = 2;
  let rebuildFrom = 0;
  let rebuildTo = 0;
  if (failedSds === p0 || failedSds === s0) {
    const survivor = failedSds === p0 ? s0 : p0;
    primary = survivor; // the surviving copy serves all I/O for the chunk
    secondary = 0;
    copies = 1;
    rebuildFrom = survivor;
    // new copy: first live SDS (in id order) outside the survivor's fault set
    for (let i = 1; i <= 6; i++) {
      if (i !== failedSds && i !== survivor && FAULT_SET[i] !== FAULT_SET[survivor]) { rebuildTo = i; break; }
    }
  }
  const writeTargets = op === 1 ? (secondary ? [primary, secondary] : [primary]) : [primary];
  // hops on the wire for one I/O: read = SDC->P, P->SDC. write = SDC->P, P->S, S->P, P->SDC
  const hops = op === 1 && secondary ? 4 : 2;

  // per-SDS listing of chunk copies (P = primary copy, S = secondary copy), as placed
  const holds = {};
  for (let i = 1; i <= 6; i++) holds[i] = [];
  for (const [c, [p, s]] of Object.entries(PLACEMENT)) {
    // after a failure the surviving copy of every affected chunk is its primary
    if (failedSds === p) holds[s].push(`C${c} P`);
    else if (failedSds === s) holds[p].push(`C${c} P`);
    else { holds[p].push(`C${c} P`); holds[s].push(`C${c} S`); }
  }
  for (const k of Object.keys(holds)) holds[k].sort();

  return {
    variant: v,
    exposed,
    volExists: exposed >= 1,
    mapped: exposed >= 2,
    rescanned: exposed >= 3,
    datastore: exposed >= 4,
    ioActive: exposed >= 4,
    chunk,
    op,
    opName: op === 1 ? "write" : "read",
    failedSds,
    mdmFail,
    primary,
    secondary,
    copies,
    rebuildFrom,
    rebuildTo,
    writeTargets,
    hops,
    holds,
    primaryMdm: mdmFail ? "mdm-2" : "mdm-1",
    ioContinues: true,
  };
}
