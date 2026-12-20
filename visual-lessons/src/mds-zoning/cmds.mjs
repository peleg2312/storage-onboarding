// The command bar text for each exposure stage, shared by the 3D and 2D scenes.
// Real NX-OS commands in the order of the course chapter MDS 3 (no checkpoint, no
// pending-diff, no copy running-config startup-config in this procedure).
import { NAMES } from "./model.mjs";

const A = NAMES.A;
const B = NAMES.B;

const STAGES = [
  {
    title: "start · nothing configured yet",
    lines: [
      "UCS (read only): service profile esx-r07-15 → vHBA-A on fabric A, VSAN 10 · vHBA-B on fabric B, VSAN 20",
      "FI-A, FI-B in NPV: each vHBA FLOGI goes up the SAN port-channel to the MDS core as FDISC (NPIV on the MDS)",
    ],
  },
  {
    title: "fabric A · step 1 of 6 · is the host logged in?",
    lines: [
      `show flogi database | include ${A.wwpn}`,
      `   → port-channel${A.pc}   10   0x0a1b00   ${A.wwpn}`,
      `show fcns database vsan 10 | include ${A.wwpn}`,
    ],
  },
  {
    title: "fabric A · step 2 of 6 · device-alias",
    lines: [
      "conf t",
      "device-alias database",
      `  device-alias name ${A.alias} pwwn ${A.wwpn}`,
      "device-alias commit",
    ],
  },
  {
    title: "fabric A · step 3 of 6 · zone",
    lines: [
      `zone name ${A.zone} vsan 10`,
      `  member device-alias ${A.alias}`,
      `  member device-alias ${A.target}`,
    ],
  },
  {
    title: "fabric A · step 4 of 6 · add the zone to the zoneset",
    lines: [`zoneset name ${A.zoneset} vsan 10`, `  member ${A.zone}`],
  },
  {
    title: "fabric A · step 5 of 6 · activate and commit",
    lines: [`zoneset activate name ${A.zoneset} vsan 10`, "zone commit vsan 10", "end"],
  },
  {
    title: "fabric A · step 6 of 6 · verify",
    lines: [
      "show zoneset active vsan 10 | grep next 3 z_esx-r07-15     ! the zone is there, both members with *",
      "show zone status vsan 10                                    ! session: none",
    ],
  },
  {
    title: "fabric B · MDS-B · VSAN 20 · the same 6 steps, only after fabric A is verified",
    lines: [
      `device-alias name ${B.alias} pwwn ${B.wwpn}  →  device-alias commit`,
      `zone name ${B.zone} vsan 20  (members ${B.alias}, ${B.target})`,
      `zoneset name ${B.zoneset} vsan 20  member ${B.zone}`,
      `zoneset activate name ${B.zoneset} vsan 20  →  zone commit vsan 20  →  show zoneset active vsan 20`,
    ],
  },
];

/** @returns {{ title: string, lines: string[], warn?: boolean }} */
export function cmdFor(sim = {}) {
  const ex = Number.isFinite(sim.exposed) ? sim.exposed : 7;
  const a = sim.A || {};
  if (ex >= 1 && sim.fabricA === 0) {
    return {
      warn: true,
      title: "fabric A down · MDS-A",
      lines: [
        `show flogi database | include ${A.wwpn}     ! no FLOGI: vHBA-A has no fabric`,
        `the zone stays in ${A.zoneset}, but its members have no *`,
        "the host keeps working on fabric B only: one fabric is enough, that is why there are two",
      ],
    };
  }
  if (ex >= 5 && a.committed && !a.active) {
    return {
      warn: true,
      title: "fabric A · show zone status vsan 10",
      lines: [
        `Full Zoning Database :  Zonesets:1  Zones:${a.fullZones}`,
        `Active Zoning Database :  Name: ${A.zoneset}  Zonesets:1  Zones:${a.activeZones}`,
        "session: none     ! zone commit was done, zoneset activate was not: the zone is only in the full database",
      ],
    };
  }
  if (ex >= 5 && a.active && !a.wwpnOk) {
    return {
      warn: true,
      title: "fabric A · show zoneset active vsan 10",
      lines: [
        `zone name ${A.zone} vsan 10`,
        `    pwwn ${A.wrong} [${A.alias}]      ! no *: no device with this WWPN is logged in`,
        `  * fcid 0x0a0300 [pwwn 50:00:09:73:00:0c:4d:03] [${A.target}]`,
      ],
    };
  }
  return STAGES[ex] || STAGES[7];
}
