#!/usr/bin/env node
// Standalone HTML Studio builder for "powermax-masking" (light 3D, 2D fallback).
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
const out = outArg > 0 ? resolve(process.argv[outArg + 1]) : join(HERE, "dist", "powermax-masking.html");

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

const ALL = ["hosts", "fabric", "array", "drives", "ports", "paths", "srp", "ig", "pg", "sg", "mv", "dev", "cmd"];
const HW = ["hosts", "fabric", "array", "drives", "ports", "paths"];

const STEPS = [
  {
    step: 0,
    tab: "המסלול",
    title: "מ-ESXi עד ה-device ב-PowerMax",
    narration:
      "זה המסלול של ה-I/O מקלאסטר VMware עד PowerMax. בקלאסטר יש שני hosts, esx01 ו-esx02, ולכל אחד שני vHBAs (כרטיס FC וירטואלי של ה-blade), אחד לכל fabric. כל fabric עובר דרך Fabric Interconnect של UCS ודרך MDS משלו, עד פורטי ה-FA של המערך. שני ה-fabrics לא מחוברים זה לזה. בסוף השיעור כל host יראה את ה-device בארבעה נתיבים.",
    focus: null,
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { exposed: 7 },
    callouts: [{ target: "datastore", label: "בכל host יש 4 נתיבים", place: "right" }],
    tryOut: null,
  },
  {
    step: 1,
    tab: "המערך",
    title: "engine, directors ופורטי FA",
    narration:
      "המערך כאן הוא PowerMax 8000 עם engine אחד, ו-engine הוא שני directors. כל director הוא מחשב: מעבדים, זיכרון שהוא חלק מה-cache הגלובלי, ומודולי I/O. התפקיד FA (front end FC) מפעיל את הפורטים שה-hosts מתחברים אליהם. שם של פורט נכתב director:port, למשל FA 1D:4, ולכל director כאן יש שני פורטים, אחד בכל fabric. מתחת יושבות מגירות הדיסקים, DAE. בדור 2 (דגמי 2500 ו-8500) ה-emulation נקראת OR ולא FA.",
    focus: ["array", "ports", "drives"],
    reveal: [...HW, "cmd"],
    camera: { preset: "array", zoom: 1.0 },
    sim: { exposed: 0 },
    callouts: [{ target: "dir1", label: "כל director הוא מחשב", place: "right" }],
    tryOut: null,
  },
  {
    step: 2,
    tab: "SRP",
    title: "SRP, TDEV ו-service level",
    narration:
      "כל הדיסקים במערך מאורגנים ב-RAID ובונים מאגר אחד: SRP (Storage Resource Pool). בדרך כלל יש SRP אחד למערך, וכל ה-devices נמשכים ממנו. ה-device שה-host רואה נקרא TDEV: הוא תמיד thin, והמקום מוקצה ב-tracks של 128KB רק כשכותבים. רמת השירות, service level, למשל Diamond, נקבעת ל-storage group ומשפיעה על עדיפות ה-I/O בתוך המערך.",
    focus: ["srp", "drives"],
    reveal: [...HW, "srp", "cmd"],
    camera: { preset: "array", zoom: 1.0 },
    sim: { exposed: 0 },
    callouts: [{ target: "srp", label: "מאגר אחד לכל המערך", place: "left" }],
    tryOut: null,
  },
  {
    step: 3,
    tab: "logins",
    title: "לפני שיוצרים: zoning ו-logins",
    narration:
      "החשיפה מתחילה בבדיקה. את ה-WWPNs של ה-vHBAs לוקחים ב-vCenter, במסך Storage Adapters של כל host. ה-zoning ב-MDS כבר קיים: כל vHBA ב-zone עם שני הפורטים שב-fabric שלו, אחד מכל director, ולכן הוא עשה login לשניהם. בודקים ב-symaccess list logins שכל WWPN מחובר לשני הפורטים. login יש, אבל device אין: עוד אין IG, PG, SG או masking view.",
    focus: ["hosts", "fabric", "ports", "paths", "cmd"],
    reveal: [...HW, "srp", "ig", "pg", "sg", "mv", "dev", "cmd"],
    camera: { preset: "overview", zoom: 1.0 },
    sim: { exposed: 0 },
    callouts: [{ target: "p2d5", label: "ה-login קיים, ה-device עוד לא", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 4,
    tab: "IG",
    title: "חשיפה, צעד 1: IG (ב-Unisphere: Host)",
    narration:
      "הקבוצה הראשונה היא Initiator Group (IG), והיא עונה על השאלה \"מי\": רשימת WWPNs שמורשים לראות devices. לכל ESXi יוצרים IG עם שני ה-WWPNs שלו. ב-Unisphere זה Create Host, כי Unisphere קורא ל-IG בשם Host. אחר כך יוצרים Host Group, שהוא cascaded IG של הקלאסטר: IG_CL01 מכיל את IG_esx01 ואת IG_esx02. כלל חשוב: WWPN יכול להיות רק ב-IG אחד.",
    focus: ["ig", "hosts", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { exposed: 1 },
    callouts: [{ target: "ig", label: "רשימת ה-WWPNs המורשים", place: "left" }],
    tryOut: null,
  },
  {
    step: 5,
    tab: "PG",
    title: "חשיפה, צעד 2: PG",
    narration:
      "הקבוצה השנייה היא Port Group (PG), והיא עונה על \"דרך איפה\": אילו פורטי FA יציגו את ה-devices. ב-PG_CL01 שמים את ארבעת הפורטים שה-vHBAs מחוברים אליהם, משני directors ומשני fabrics. כל vHBA רואה רק את שני הפורטים שב-fabric שלו, ולכן לכל host יהיו 2 vHBAs כפול 2 פורטים = 4 נתיבים.",
    focus: ["pg", "ports", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { exposed: 2 },
    callouts: [{ target: "pg", label: "ארבעה פורטים משני directors שונים", place: "left" }],
    tryOut: null,
  },
  {
    step: 6,
    tab: "SG",
    title: "חשיפה, צעד 3: storage group",
    narration:
      "הקבוצה השלישית היא Storage Group (SG), והיא עונה על \"מה\": קבוצת devices. ה-SG הוא היחידה של masking, service level, host I/O limits, snapshots וניטור. יוצרים את SG_ESX_CL01 על SRP_1, עם service level בשם Diamond. ב-Unisphere זה wizard אחד: מתחילים ב-Create במסך Storage Groups, וממשיכים באותו wizard ל-devices ול-masking view.",
    focus: ["sg", "srp", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { exposed: 3 },
    callouts: [{ target: "sg", label: "ה-SG מקבל רמת שירות", place: "left" }],
    tryOut: null,
  },
  {
    step: 7,
    tab: "TDEV",
    title: "חשיפה, צעד 4: device בתוך ה-SG",
    narration:
      "יוצרים TDEV בגודל 2TB. כל device מקבל מזהה hex של 5 ספרות, כאן 001FD, ונכנס ל-SG_ESX_CL01. ה-device קיים ושייך ל-SG, אבל אף host עוד לא רואה אותו: אין masking view שמחבר את ה-SG ל-hosts ולפורטים.",
    focus: ["sg", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { exposed: 4 },
    callouts: [{ target: "tdev", label: "ה-device 001FD קיים, אבל מוסתר", place: "left" }],
    tryOut: null,
  },
  {
    step: 8,
    tab: "masking view",
    title: "חשיפה, צעד 5: masking view",
    narration:
      "עכשיו יוצרים Masking View (MV), שמחבר את שלושתם: MV_CL01 הוא IG_CL01 ועוד PG_CL01 ועוד SG_ESX_CL01. הכלל: כל initiator ב-IG רואה כל device ב-SG דרך כל פורט ב-PG. גם ה-HLU, ה-LUN ID שה-host רואה, נקבע ב-masking view. מעכשיו device חדש שנכנס ל-SG מוצג לכל ה-hosts בלי לגעת ב-IG, ב-PG או ב-MDS. ה-hosts עוד לא יודעים עליו, כי עוד לא עשו rescan.",
    focus: ["mv", "ig", "pg", "sg", "ports", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { exposed: 5 },
    callouts: [{ target: "mv", label: "מחבר את IG, PG ו-SG יחד", place: "left" }],
    tryOut: null,
  },
  {
    step: 9,
    tab: "rescan",
    title: "חשיפה, צעד 6: Rescan ו-datastore",
    narration:
      "ב-vCenter עושים קליק ימני על הקלאסטר ובוחרים Storage ואז Rescan Storage. מופיע device חדש של EMC SYMMETRIX, ושמו NAA (המזהה של ה-device): naa.60000970, אחריו מספר המערך (SID) ומספר ה-device. בלשונית Paths יש 4 נתיבים בכל host, וכולם Active (I/O), כי PowerMax הוא symmetric active/active. יוצרים New Datastore ובוחרים את ה-device לפי ה-NAA, או מוסיפים אותו ל-VM כ-RDM.",
    focus: ["hosts", "paths", "ports", "dev", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { exposed: 7 },
    callouts: [{ target: "datastore", label: "בוחרים לפי ה-NAA, לא לפי גודל", place: "right" }],
    tryOut: null,
  },
  {
    step: 10,
    variant: "igMissing",
    tab: "WWPN חסר",
    title: "מה קורה כש-WWPN חסר ב-IG",
    narration:
      "בתרחיש הזה ה-WWPN של vmhba-B של esx02 לא נכנס ל-IG_esx02. ה-zoning תקין וה-vHBA מחובר לפורטים, ורואים אותו ב-list logins, אבל ה-masking view לא מציג לו את ה-device. ל-esx02 יש רק 2 נתיבים, כולם ב-fabric A. נפילה של fabric A תנתק אותו מה-datastore.",
    focus: ["ig", "hosts", "paths", "dev"],
    reveal: ALL,
    camera: { preset: "tryout", zoom: 1.0 },
    sim: { exposed: 7 },
    callouts: [{ target: "ig", label: "ה-WWPN של vmhba-B חסר כאן", place: "left" }],
    tryOut: {
      prompt: "החזר את ה-WWPN ל-IG: בכוונון, העבר את \"WWPNs של esx02 ב-IG\" ל-2, ואת שאר הכוונון השאר כמו שהוא.",
      checkSrc: "(sim) => sim.esx02Wwpns === 2 && sim.pgDirs === 2 && sim.dir1Down === 0 && sim.exposed === 7",
      successText: "אחרי Rescan Storage, esx02 רואה שוב את ה-device ב-4 נתיבים, בשני ה-fabrics.",
    },
  },
  {
    step: 11,
    variant: "oneDirector",
    tab: "director נפל",
    title: "PG על director אחד",
    narration:
      "כאן PG_CL01 נבנה רק מהפורטים של director 1D: הפורט FA 1D:4 ב-fabric A והפורט FA 1D:5 ב-fabric B. כל עוד director 1D תקין, יש לכל host שני נתיבים, אחד בכל fabric. עכשיו director 1D נפל, ושני ה-hosts איבדו את כל הנתיבים: יש שני fabrics, אבל רק director אחד. לכן הפורטים ב-PG צריכים להגיע משני directors לפחות.",
    focus: ["pg", "ports", "array", "paths", "dev"],
    reveal: ALL,
    camera: { preset: "tryout", zoom: 1.0 },
    sim: { exposed: 7 },
    callouts: [{ target: "dir1", label: "ה-PG כולו על director שנפל", place: "top" }],
    tryOut: {
      prompt: "תקן את ה-PG: בכוונון, העבר את \"directors ב-PG\" ל-2, ואת הנפילה של director 1D השאר כמו שהיא.",
      checkSrc: "(sim) => sim.pgDirs === 2 && sim.dir1Down === 1 && sim.esx02Wwpns === 2 && sim.exposed === 7",
      successText: "עם PG על שני directors, הנפילה של director 1D מורידה רק חצי מהנתיבים. לכל host נשארים שני נתיבים, דרך הפורט FA 2D:4 ב-fabric A והפורט FA 2D:5 ב-fabric B.",
    },
  },
];

let html = studioPage({
  title: (evidence.draft === true ? "טיוטה · " : "") + "איך PowerMax חושף device ל-ESXi",
  about: "PowerMax · SRP · IG · PG · SG · masking view · MDS",
  hint: process.argv.includes("--2d") ? "" : "גרירה לסיבוב · גלגלת לזום",
  sceneId: "powermax-masking",
  engine: process.argv.includes("--2d") ? "C" : "A",
  mode: buildMode(process.argv, "studio"),
  themeDefault: "light",
  variants: [
    { name: "healthy", label: "מצב תקין", defaults: { exposed: 7, esx02Wwpns: 2, pgDirs: 2, dir1Down: 0 } },
    { name: "igMissing", label: "WWPN חסר ב-IG", defaults: { exposed: 7, esx02Wwpns: 1, pgDirs: 2, dir1Down: 0 } },
    { name: "oneDirector", label: "PG על director אחד", defaults: { exposed: 7, esx02Wwpns: 2, pgDirs: 1, dir1Down: 1 } },
  ],
  controls: [
    { id: "exposed", label: "שלב בחשיפה (0 עד 7)", min: 0, max: 7, step: 1, unit: "" },
    { id: "esx02Wwpns", label: "WWPNs של esx02 ב-IG", min: 0, max: 2, step: 1, unit: "", values: [0, 1, 2] },
    { id: "pgDirs", label: "directors ב-PG", min: 1, max: 2, step: 1, unit: "", values: [1, 2] },
    { id: "dir1Down", label: "director 1D נפל", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
  ],
  telemetry: [
    { id: "esx01Paths", label: "esx01 paths", formatSrc: "(s) => String(s.esx01Paths)" },
    { id: "esx02Paths", label: "esx02 paths", formatSrc: "(s) => String(s.esx02Paths)" },
    { id: "esx02Fabrics", label: "esx02 fabrics", formatSrc: "(s) => s.esx02Fabrics || 'none'" },
  ],
  evidence: evidence.draft === true ? null : evidence,
  steps: STEPS,
  voice: VOICE,
  modelSrc,
  engineBundle,
});
html = localizeHe(html, "An interactive step-by-step lesson that shows how a Dell PowerMax array presents a device to two ESXi hosts over Fibre Channel: engine and directors, FA ports, SRP, initiator group (Host and Host Group), port group, storage group with a thin device, masking view, then a vCenter rescan that shows the naa.60000970 device. The learner toggles a missing WWPN in the IG, the directors in the port group and a director failure to see paths change. Hebrew text, a storage onboarding explainer.");
const net = assertOffline(html);
if (net.length) { console.error("network references:", net); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Built ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
