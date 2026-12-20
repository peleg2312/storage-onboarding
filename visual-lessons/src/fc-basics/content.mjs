// Shared text for the 3D scene and the 2D fallback: example names and the command bar.
// All names, WWNs, FCIDs, VSANs and domains are illustrative examples.

export const N = {
  wwnn: "20:00:00:90:fa:a1:b2:00",
  p1: "10:00:00:90:fa:a1:b2:01",
  p2: "10:00:00:90:fa:a1:b2:02",
  arrWwnn: "50:06:01:60:be:a0:12:34",
  tA1: "50:06:01:60:3e:a0:12:34",
  tB1: "50:06:01:68:3e:a0:12:34",
  tA2: "50:06:01:61:3e:a0:12:34",
  tB2: "50:06:01:69:3e:a0:12:34",
  naa: "naa.6006016…",
};

export const STAGE_NAMES = [
  "cabled",
  "link up",
  "FLOGI",
  "name server + SCR",
  "name server query",
  "PLOGI",
  "PRLI",
  "SCSI discovery + I/O",
];

const pad = (s, n) => (s + " ".repeat(n)).slice(0, Math.max(n, s.length));

// Returns { head, lines } for the command bar, read from fabric A's MDS and the host port.
export function commandFor(sim = {}, tab = "") {
  const st = sim.stage ?? 7;
  const A = sim.A || {};
  const head = `login step ${st} of 7 · ${STAGE_NAMES[st] || ""}`;
  const lines = [];
  if (st === 0) {
    lines.push("server01 · HBA WWNN " + N.wwnn);
    lines.push("  port 1  WWPN " + N.p1 + "  → cable to MDS-A fc1/1 (fabric A)");
    lines.push("  port 2  WWPN " + N.p2 + "  → cable to MDS-B fc1/1 (fabric B)");
    lines.push("type = first hex digit: 1 for the ports (10:00:…), 2 for the WWNN (20:00:…), 5 for the array ports (50:06:01:6x:…)");
    lines.push("no light on the server's cables yet: no link, no FCID for port 1 / port 2");
  } else if (st === 1) {
    lines.push("MDS-A# show interface brief      (shortened)");
    lines.push(pad("fc1/1", 8) + pad("vsan 10", 10) + (A.link ? "up      Oper Mode F   ← server01 port 1" : "down    (no light)    ← server01 port 1"));
    lines.push(pad("fc1/2", 8) + pad("vsan 10", 10) + "up      Oper Mode F   ← array01 ctrlA-p1");
    lines.push(pad("fc1/3", 8) + pad("vsan 10", 10) + "up      Oper Mode F   ← array01 ctrlB-p1");
  } else if (st === 2 && tab === "FCID" && A.flogi) {
    lines.push("FCID 0x150040  =  domain 0x15 (21, MDS-A)  |  area 0x00  |  port 0x40");
    lines.push("MDS-A# show flogi database vsan 10      (same area 00 on three different interfaces)");
    lines.push("fc1/1      10    0x150040  " + N.p1 + "  ← server01 port 1");
    lines.push("fc1/2      10    0x150000  " + N.tA1 + "  ← array01 ctrlA-p1");
    lines.push("fc1/3      10    0x150020  " + N.tB1 + "  ← array01 ctrlB-p1");
  } else if (st === 2) {
    lines.push("MDS-A# show flogi database vsan 10");
    lines.push("INTERFACE  VSAN  FCID      PORT NAME                NODE NAME");
    if (A.flogi) lines.push("fc1/1      10    0x150040  " + N.p1 + "  " + N.wwnn + "   ← new");
    lines.push("fc1/2      10    0x150000  " + N.tA1 + "  " + N.arrWwnn);
    lines.push("fc1/3      10    0x150020  " + N.tB1 + "  " + N.arrWwnn);
    if (!A.flogi) lines.push("(no row for fc1/1: port 1 has no link, so no FLOGI)");
  } else if (st === 3) {
    lines.push("MDS-A# show fcns database vsan 10      (shortened)");
    lines.push("FCID      TYPE  PWWN                     (VENDOR)   FC4-TYPE:FEATURE");
    lines.push("0x150000  N     " + N.tA1 + "             scsi-fcp:target");
    lines.push("0x150020  N     " + N.tB1 + "             scsi-fcp:target");
    if (A.registered) lines.push("0x150040  N     " + N.p1 + "  (Emulex)   scsi-fcp:init   ← new");
    else lines.push("(port 1 is not registered: no FLOGI on fabric A)");
  } else if (st === 4) {
    lines.push("port 1 (0x150040) → name server FFFFFC: GID_FT scsi-fcp  \"which SCSI devices can I see?\"");
    if (!A.link) lines.push("no answer: port 1 never logged in to fabric A (no link, no FLOGI)");
    else if (A.targetsSeen > 0) {
      lines.push("accept: 0x150000 (ctrlA-p1), 0x150020 (ctrlB-p1)");
      lines.push("why: the active zoneset in VSAN 10 has a zone with port 1 + ctrlA-p1 + ctrlB-p1");
    } else {
      lines.push("accept: no targets");
      lines.push("why: no zone in VSAN 10 has port 1 together with the array ports");
    }
  } else if (st === 5) {
    if (A.plogi > 0) {
      lines.push("port 1 → PLOGI → 0x150000 (ctrlA-p1) · ACC      port 1 → PLOGI → 0x150020 (ctrlB-p1) · ACC");
      lines.push("array01 · logins on ctrlA-p1 and ctrlB-p1: " + N.p1 + "  logged in");
    } else {
      lines.push("port 1 sends no PLOGI: the name server returned 0 targets");
      lines.push("array01 · logins on ctrlA-p1 and ctrlB-p1: " + N.p1 + "  not logged in");
    }
  } else if (st === 6) {
    if (A.prli > 0) {
      lines.push("port 1 → PRLI (FCP, initiator) → 0x150000 · ACC (FCP, target)");
      lines.push("port 1 → PRLI (FCP, initiator) → 0x150020 · ACC (FCP, target)");
      lines.push("SCSI commands can flow now");
    } else lines.push("no PRLI on fabric A: there was no PLOGI");
  } else {
    if (A.prli > 0 && sim.masking !== 0) {
      lines.push("REPORT LUNS → LUN 0 of 0x150000 and 0x150020 → LUN 5   ·   INQUIRY → " + N.naa + "   ·   READ CAPACITY");
    } else if (A.prli > 0) {
      lines.push("REPORT LUNS → LUN 0 of 0x150000 and 0x150020 → no LUNs (no masking for port 1 on array01)");
    } else {
      lines.push("fabric A: " + (A.link ? "registered, but 0 targets (no zone) → no PLOGI, no PRLI, no SCSI" : "no link → no FLOGI → nothing on fabric A"));
    }
    if (sim.pathCount > 0) lines.push(`READ${A.lunPaths ? "" : " (fabric B only)"}:  FCP_CMND →   ·   ← FCP_DATA   ·   ← FCP_RSP (GOOD)`);
    lines.push(`paths to LUN 5: ${sim.pathCount ?? 0}  (fabric A ${sim.pathsA ?? 0} + fabric B ${sim.pathsB ?? 0})  ·  multipath shows ${sim.pathCount > 0 ? "1 device " + N.naa : "no device"}`);
  }
  return { head, lines };
}
