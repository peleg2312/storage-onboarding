#!/usr/bin/env node
// Standalone HTML Studio builder for "mds-zoning" (light 3D, 2D fallback).
//
//   node build.mjs [--out <page.html>] [--mode interactive|studio]
//
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { studioPage } from "../../../ext/visualize/repo/src/studio/director.mjs";
import { buildMode } from "../../../ext/visualize/repo/scripts/lib/presentation.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const manifest = new URL("../../../ext/visualize/repo/package.json", import.meta.url);
const REPO_ROOT = dirname(fileURLToPath(manifest));
const { buildSync } = createRequire(manifest)("esbuild");

const outArg = process.argv.indexOf("--out");
const out = outArg > 0 ? resolve(process.argv[outArg + 1]) : join(HERE, "dist", "mds-zoning.html");

// Automatically embed offline Kokoro narration when voice.json exists beside build.mjs
const voicePath = join(HERE, "voice.json");
const evidence = JSON.parse(readFileSync(join(HERE, "evidence.json"), "utf8"));
const VOICE = !process.argv.includes("--no-voice") && existsSync(voicePath) ? JSON.parse(readFileSync(voicePath, "utf8")) : null;

const modelSrc = readFileSync(join(HERE, "model.mjs"), "utf8");

const bundleRes = buildSync({
  entryPoints: [join(HERE, process.argv.includes("--2d") ? "scene.mjs" : "scene3d.mjs")],
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  nodePaths: [join(REPO_ROOT, "node_modules")],
});
const engineBundle = bundleRes.outputFiles[0].text;

import { localizeHe, assertOffline } from "../he-localize.mjs";

const PHYS = ["host", "fabric", "array"];
const ALL = ["host", "fabric", "array", "zoning", "cmd"];

const STEPS = [
  {
    step: 0,
    tab: "שני fabrics",
    title: "מה-blade עד המערך: שני fabrics נפרדים",
    narration:
      "ל-host esx-r07-15, שהוא blade ב-UCS, יש שני vHBAs: אחד לכל fabric. בשורה האחורית fabric A, ובשורה הקדמית fabric B. כל fabric עובר ב-Fabric Interconnect משלו וב-MDS משלו, עד הפורטים של המערכים. בין A ל-B אין שום כבל, ולכן נפילה של fabric אחד לא נוגעת בשני: ה-host ממשיך דרך השני.",
    focus: null,
    reveal: PHYS,
    camera: { preset: "overview", zoom: 1.12 },
    sim: { exposed: 7 },
    callouts: [{ target: "sep", label: "אין חיבור בין A ל-B", place: "top" }],
    tryOut: null,
  },
  {
    step: 1,
    tab: "NPV ו-NPIV",
    title: "ה-FI במצב NPV, ה-MDS עם NPIV",
    narration:
      "ה-FI של UCS עובד במצב NPV: הוא רק מעביר logins, הוא לא חלק מה-fabric ולא יודע מה זה zone. ה-vHBA שולח FLOGI, בקשת ההתחברות ל-fabric, וה-FI מעביר אותה ל-MDS על ה-uplink כ-FDISC. ב-MDS מופעל NPIV, שמאפשר הרבה logins על פורט אחד. לכן ב-MDS רואים את כל ה-vHBAs של ה-FI על port-channel אחד, כמה כבלים שמאוחדים ללינק לוגי אחד. ה-zoning כולו נעשה ב-MDS.",
    focus: ["fi_a", "fi_b", "mds_a", "mds_b", "pc_a", "pc2_a", "pc_b", "pc2_b", "vhba_a", "vhba_b", "hba_fi_a", "hba_fi_b"],
    reveal: PHYS,
    camera: { preset: "host", zoom: 1.0 },
    sim: { exposed: 0 },
    callouts: [{ target: "pc_a", label: "כל ה-vHBAs על port-channel אחד", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 2,
    tab: "VSAN ו-zone",
    title: "מה זה VSAN, מה זה zone ומה זה device-alias",
    narration:
      "ה-VSAN הוא fabric לוגי בתוך ה-MDS, עם name server ו-zoning משלו: כאן VSAN 10 ב-fabric A ו-VSAN 20 ב-fabric B. ה-zone היא רשימה של members שמורשים לדבר זה עם זה: ה-host (initiator) והפורטים של המערך (targets). ה-zoneset הוא אוסף של zones, ורק zoneset אחד פעיל בכל VSAN. ה-device-alias הוא שם קריא ל-WWPN, שכל ה-fabric מכיר. device שאינו בשום zone לא רואה אף אחד, כי ה-default-zone אצלנו deny. לכן ה-host לא רואה את ה-NetApp.",
    focus: null,
    reveal: ["host", "fabric", "array", "zoning"],
    camera: { preset: "panel", zoom: 1.0 },
    sim: { exposed: 7 },
    callouts: [{ target: "netapp", label: "אין zone, אין גישה", place: "top" }],
    tryOut: null,
  },
  {
    step: 3,
    tab: "FLOGI",
    title: "חשיפה ב-fabric A, צעד 1: ה-host מחובר?",
    narration:
      "חושפים host חדש קודם ב-fabric A בלבד. את ה-WWPN לוקחים מה-service profile ב-UCS, ובודקים ב-MDS שה-vHBA באמת עשה login. הפקודה show flogi database מראה אותו על port-channel 101 של FI-A, עם FCID, הכתובת שה-fabric נתן לו. הפקודה show fcns database מראה אותו ב-name server של VSAN 10.",
    focus: ["vhba_a", "fi_a", "mds_a", "hba_fi_a", "pc_a", "pc2_a", "flogi_a", "cmd"],
    reveal: ALL,
    camera: { preset: "mds", zoom: 1.0 },
    sim: { exposed: 1 },
    callouts: [{ target: "flogi_a", label: "על port-channel 101", place: "left" }],
    tryOut: null,
  },
  {
    step: 4,
    tab: "device-alias",
    title: "צעד 2: device-alias ו-commit",
    narration:
      "נותנים ל-WWPN שם: device-alias esx-r07-15_hba2. השם מופץ לכל הסוויצ'ים ב-CFS, שירות ההפצה של Cisco. השינוי הראשון נועל את ה-database של ה-device-alias בכל ה-fabric. הפקודה device-alias commit מפיצה את השם ומשחררת את הנעילה. בלי commit השם לא קיים, והנעילה חוסמת את הצוות.",
    focus: ["mds_a", "alias_a", "cmd"],
    reveal: ALL,
    camera: { preset: "mds", zoom: 1.0 },
    sim: { exposed: 2 },
    callouts: [{ target: "alias_a", label: "ה-commit מפיץ ומשחרר", place: "left" }],
    tryOut: null,
  },
  {
    step: 5,
    tab: "zone",
    title: "צעד 3: zone עם ה-host והפורט של המערך",
    narration:
      "יוצרים zone ב-VSAN 10 עם שני members לפי השם: ה-device-alias של ה-host, וה-device-alias של פורט ה-PowerMax pmax0786_fa1d4. ה-zoning אצלנו במצב enhanced: השינוי הראשון פותח session שנועל את ה-zoning של VSAN 10 בכל ה-fabric, עד zone commit.",
    focus: ["mds_a", "port_a", "vhba_a", "zone_a", "cmd"],
    reveal: ALL,
    camera: { preset: "mds", zoom: 1.0 },
    sim: { exposed: 3 },
    callouts: [{ target: "zone_a", label: "ה-session פתוח עד commit", place: "left" }],
    tryOut: null,
  },
  {
    step: 6,
    tab: "zoneset",
    title: "צעד 4: מוסיפים את ה-zone ל-zoneset",
    narration:
      "מוסיפים את ה-zone ל-zoneset ZS_FAB_A. יש שתי רשימות: ה-full, שבה כל מה שהוגדר, וה-active, שאותה הסוויץ' אוכף. שינוי ב-zoneset לא נאכף עד שמפעילים אותו, ולכן ה-host עדיין לא יכול לדבר עם המערך.",
    focus: ["mds_a", "zs_a", "active_a", "cmd"],
    reveal: ALL,
    camera: { preset: "mds", zoom: 1.0 },
    sim: { exposed: 4 },
    callouts: [{ target: "zs_a", label: "רק ב-full, עוד לא נאכף", place: "left" }],
    tryOut: null,
  },
  {
    step: 7,
    tab: "activate",
    title: "צעד 5: zoneset activate ו-zone commit",
    narration:
      "הפקודה zoneset activate בונה active zoneset חדש מכל ה-zoneset, כולל שינויים של אחרים שעוד לא הופעלו. ב-enhanced ההפעלה ממתינה עד zone commit vsan 10, שמפיץ לכל הסוויצ'ים ומשחרר את הנעילה. הסוויצ'ים מתוכנתים מחדש, ה-host מקבל RSCN, הודעה על שינוי, ועושה login לפורט המערך. בחשיפת host אין checkpoint, אין pending-diff ואין copy running-config startup-config.",
    focus: ["vhba_a", "fi_a", "mds_a", "port_a", "hba_fi_a", "pc_a", "pc2_a", "mds_pmax_a", "active_a", "zs_a", "cmd"],
    reveal: ALL,
    camera: { preset: "fabricA", zoom: 1.0 },
    sim: { exposed: 5 },
    callouts: [{ target: "active_a", label: "יש login לפורט ב-fabric A", place: "left" }],
    tryOut: null,
  },
  {
    step: 8,
    tab: "אימות",
    title: "צעד 6: אימות ב-fabric A",
    narration:
      "ב-show zoneset active vsan 10 ה-zone צריך להופיע, ולשני ה-members צריכה להיות * לפניהם. כוכבית אומרת שה-device מחובר עכשיו. ב-show zone status vsan 10 צריך לראות session: none, כלומר לא נשארה נעילה. רק אחרי האימות עוברים ל-fabric B.",
    focus: ["active_a", "zs_a", "mds_a", "port_a", "vhba_a", "cmd"],
    reveal: ALL,
    camera: { preset: "fabricA", zoom: 1.0 },
    sim: { exposed: 6 },
    callouts: [{ target: "active_a", label: "כוכבית לשני ה-members", place: "left" }],
    tryOut: null,
  },
  {
    step: 9,
    tab: "fabric B",
    title: "אותו תהליך ב-fabric B",
    narration:
      "ב-MDS-B, ב-VSAN 20, חוזרים על אותם 6 צעדים. השמות כאן: ל-vHBA-B השם esx-r07-15_hba3, לפורט במערך pmax0786_fa2d4, ול-zoneset השם ZS_FAB_B. עכשיו יש ל-host שני נתיבים לפורטים של המערך, אחד בכל fabric. ה-host עדיין לא רואה LUN: את ההרשאה ל-LUNs מוסיפים בצד המערך, בפרקי המערכים.",
    focus: null,
    reveal: ALL,
    camera: { preset: "panel", zoom: 1.0 },
    sim: { exposed: 7 },
    callouts: [{ target: "active_b", label: "יש login גם ב-fabric B", place: "left" }],
    tryOut: null,
  },
  {
    step: 10,
    variant: "notActivated",
    tab: "לא הופעל",
    title: "zone ב-zoneset, אבל ה-zoneset לא הופעל",
    narration:
      "בתרחיש הזה, ב-fabric A עשו zone commit אבל לא zoneset activate. ה-zone נמצא ב-full ולא ב-active, ולכן ב-fabric A ה-host לא מגיע למערך. ב-show zone status רואים 1839 zones ב-full, אבל רק 1838 ב-active. הפרש כזה אומר שמישהו הגדיר ולא הפעיל. בודקים מה זה לפני כל הפעלה, כי ההפעלה תפעיל גם אותו.",
    focus: null,
    reveal: ALL,
    camera: { preset: "panel", zoom: 1.0 },
    sim: { exposed: 7 },
    callouts: [{ target: "active_a", label: "ה-zone חסר ב-active", place: "left" }],
    tryOut: {
      prompt: "הפעל את ה-zoneset ב-fabric A: בכוונון, העבר את המתג של zoneset activate ב-A ל-1. השאר את fabric A למעלה, את ה-WWPN נכון ואת שלב החשיפה על 7.",
      checkSrc: "(sim) => sim.activateA === 1 && sim.fabricA === 1 && sim.wwpnOk === 1 && sim.exposed === 7",
      successText: "ה-zone פעיל: 1839 zones גם ב-full וגם ב-active, ויש login לפורט המערך בשני ה-fabrics.",
    },
  },
  {
    step: 11,
    variant: "wrongWwpn",
    tab: "WWPN שגוי",
    title: "WWPN שגוי ב-device-alias",
    narration:
      "כאן הוגדר ה-device-alias esx-r07-15_hba2 עם WWPN שמסתיים ב-1e במקום 1f. ה-zone פעיל, אבל ב-show zoneset active אין * ל-member של ה-host, כי אף device עם ה-WWPN הזה לא מחובר. ב-fabric A ה-host לא מגיע למערך, וממשיך רק דרך fabric B. אותו דבר קורה כש-fabric A נופל.",
    focus: null,
    reveal: ALL,
    camera: { preset: "panel", zoom: 1.0 },
    sim: { exposed: 7 },
    callouts: [{ target: "alias_a", label: "ה-WWPN לא נכון", place: "left" }],
    tryOut: {
      prompt: "תקן את ה-WWPN: בכוונון, העבר את המתג של WWPN נכון ב-alias ל-1. השאר את fabric A למעלה, את ה-zoneset מופעל ואת שלב החשיפה על 7.",
      checkSrc: "(sim) => sim.wwpnOk === 1 && sim.fabricA === 1 && sim.activateA === 1 && sim.exposed === 7",
      successText: "ל-member של ה-host יש * שוב, ויש login לפורט המערך בשני ה-fabrics.",
    },
  },
];

// Keep "ה-vHBA", "FI-A", "port-channel" together on one line: a word joiner after each
// in-word hyphen stops the browser from breaking the line there (which garbles bidi text).
const WJ = "\u2060";
const NBSP = "\u00a0";
const glue = (t) => (typeof t === "string"
  ? t.replace(/(\S)-(?=\S)/g, `$1-${WJ}`).replace(/\b(fabric|VSAN|port-\u2060channel|vsan) (?=[A-Z0-9])/g, `$1${NBSP}`)
  : t);
for (const st of STEPS) {
  st.title = glue(st.title);
  st.narration = glue(st.narration);
  for (const c of st.callouts || []) c.label = glue(c.label);
  if (st.tryOut) { st.tryOut.prompt = glue(st.tryOut.prompt); st.tryOut.successText = glue(st.tryOut.successText); }
}

let html = studioPage({
  title: (evidence.draft === true ? "טיוטה · " : "") + "איך חושפים host חדש ב-MDS",
  about: "Cisco MDS · UCS FI · NPV/NPIV · VSAN · device-alias · zone · zoneset",
  hint: process.argv.includes("--2d") ? "" : "גרירה לסיבוב · גלגלת לזום",
  sceneId: "mds-zoning",
  engine: process.argv.includes("--2d") ? "C" : "A",
  mode: buildMode(process.argv, "studio"),
  themeDefault: "light",
  variants: [
    { name: "healthy", label: "מצב תקין", defaults: { exposed: 7, fabricA: 1, activateA: 1, wwpnOk: 1 } },
    { name: "notActivated", label: "zoneset לא הופעל", defaults: { exposed: 7, fabricA: 1, activateA: 0, wwpnOk: 1 } },
    { name: "wrongWwpn", label: "WWPN שגוי ב-alias", defaults: { exposed: 7, fabricA: 1, activateA: 1, wwpnOk: 0 } },
  ],
  controls: [
    { id: "exposed", label: "שלב בחשיפה (0 עד 7)", min: 0, max: 7, step: 1, unit: "" },
    { id: "fabricA", label: "Fabric A למעלה", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
    { id: "activateA", label: "zoneset activate ב-A", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
    { id: "wwpnOk", label: "WWPN נכון ב-alias", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
  ],
  telemetry: [
    { id: "pathCount", label: "logins", formatSrc: "(s) => String(s.pathCount)" },
    { id: "activeA", label: "zone A", formatSrc: "(s) => (s.activeA ? \"yes\" : \"no\")" },
    { id: "sessionA", label: "session A", formatSrc: "(s) => s.sessionA" },
  ],
  evidence: evidence.draft === true ? null : evidence,
  steps: STEPS,
  voice: VOICE,
  modelSrc,
  engineBundle,
});
html = localizeHe(html, "An interactive step-by-step lesson that shows how a new ESXi host on a UCS blade is exposed on two separate Cisco MDS fabrics: UCS Fabric Interconnects in NPV mode, MDS cores with NPIV, VSANs, device-alias, zone, zoneset, enhanced zoning commit and zoneset activation, verified with show flogi database and show zoneset active. The learner steps through a light 3D scene and toggles a missing activation, a wrong WWPN and a fabric failure. Hebrew text, a storage onboarding explainer.");
const net = assertOffline(html);
if (net.length) { console.error("network references:", net); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Built ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
