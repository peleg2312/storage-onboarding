#!/usr/bin/env node
// Standalone HTML Studio builder for "fc-basics" (light 3D, 2D fallback with --2d).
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
const out = outArg > 0 ? resolve(process.argv[outArg + 1]) : join(HERE, "dist", "fc-basics.html");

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

const ALL = ["host", "fabric", "array", "paths", "names", "login", "fabricB", "cmd"];
const A_LOGIN = ["port1", "mds_a", "c_host_a", "cmd"];

const STEPS = [
  {
    step: 0,
    tab: "המסלול",
    title: "מהשרת עד ה-LUN בשני fabrics",
    narration:
      "זה מסלול Fibre Channel שלם. לשרת server01 יש כרטיס HBA עם שני פורטים: port 1 מחובר לסוויץ' MDS-A ב-fabric A (השורה האחורית), ו-port 2 ל-MDS-B ב-fabric B (השורה הקדמית). למערך array01 יש פורט target בכל בקר בכל fabric. בין שני ה-fabrics אין שום כבל, ולכן תקלה באחד לא מגיעה לשני. בשיעור נעבור על הרצף מהרגע שהלינק עולה ועד שעובר I/O.",
    focus: null,
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 7 },
    callouts: [{ target: "lun", label: "ארבעה נתיבים ל-LUN אחד", place: "top" }],
    tryOut: null,
  },
  {
    step: 1,
    tab: "WWN",
    title: "שמות קבועים: WWNN ו-WWPN",
    narration:
      "לכל רכיב ב-FC יש WWN: מספר של 64 ביט שייחודי בעולם. לכרטיס יש WWNN אחד, השם של הכרטיס כולו, ולכל פורט שלו יש WWPN משלו. עם ה-WWPN עובדים בכל מקום: הרשאות ברשת, הרשאות במערך וחיפוש. הספרה הראשונה היא סוג ה-WWN, והיא אומרת איך שאר המספר בנוי: ב-WWPNs של השרת היא 1, ובפורטים של המערך היא 5. לשרת עוד אין לינק, ולכן לפורטים שלו אין עדיין כתובת. פורטי המערך כבר מחוברים.",
    focus: ["host", "names", "array", "port1", "port2"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 0 },
    callouts: [{ target: "r_ports", label: "הספרה הראשונה: סוג ה-WWN", place: "left" }],
    tryOut: null,
  },
  {
    step: 2,
    tab: "פורטים",
    title: "סוגי פורטים, והלינק עולה",
    narration:
      "פורט של node, כמו פורט ב-HBA או פורט target במערך, נקרא N_Port. הפורט בסוויץ' שאליו הוא מתחבר נקרא F_Port. פורט בסוויץ' שמתחבר לסוויץ' אחר נקרא E_Port, והכבל ביניהם נקרא ISL. כאן כל fabric הוא סוויץ' אחד, ולכן אין ISL. כשמחברים כבל, שני ה-SFPs משדרים אור, הצדדים מסכמים מהירות והלינק עולה. אם זה לא קורה, בודקים כבל, SFP ו-polarity.",
    focus: ["port1", "mds_a", "c_host_a", "ptype", "tA1", "tB1", "c_tA1", "c_tB1", "tports_a", "r_link", "cmd"],
    reveal: [...ALL, "ptype"],
    camera: { preset: "fabricA", zoom: 1.0 },
    sim: { stage: 1 },
    callouts: [{ target: "r_link", label: "שלב 1: לינק", place: "left" }],
    tryOut: null,
  },
  {
    step: 3,
    tab: "FLOGI",
    title: "ההצטרפות ל-fabric: FLOGI",
    narration:
      "עכשיו port 1 שולח FLOGI לכתובת השמורה FFFFFE, שרת ה-login של ה-fabric. בתוכו ה-WWPN וה-WWNN שלו, וכמה buffers (credits) יש לו. MDS-A עונה ACC, כלומר אישור, ובתוכו FCID: הכתובת שלפיה ה-frames מנותבים. מעכשיו port 1 מופיע בטבלת ה-FLOGI של הסוויץ', ליד פורטי המערך שהתחברו לפניו. ב-fabric B אותו דבר קורה בנפרד.",
    focus: [...A_LOGIN, "fcid_a", "r_flogi"],
    reveal: ALL,
    camera: { preset: "fabricA", zoom: 1.0 },
    sim: { stage: 2 },
    callouts: [{ target: "r_flogi", label: "שלב 2: FLOGI", place: "left" }],
    tryOut: null,
  },
  {
    step: 4,
    tab: "FCID",
    title: "איך קוראים FCID: domain, area, port",
    narration:
      "כתובת FCID היא 24 ביט, שלושה בתים. ב-0x150040 הבית הראשון, 15, הוא ה-domain של MDS-A (0x15 הוא 21). לכל סוויץ' ב-fabric יש domain ייחודי בין 1 ל-239. הבית השני, 00, הוא ה-area, והשלישי, 40, הוא ה-port. ב-MDS ה-area לא מזהה פורט פיזי: שלושת ה-devices קיבלו area 00 עם port שונה, ולכן את הפורט הפיזי לוקחים מטבלת ה-FLOGI. ה-FCID יכול להשתנות אם הפורט עובר מקום, ה-WWPN לא משתנה.",
    focus: ["mds_a", "fcid_a", "r_flogi", "port1", "cmd"],
    reveal: ALL,
    camera: { preset: "fabricA", zoom: 1.0 },
    sim: { stage: 2 },
    callouts: [{ target: "r_flogi", label: "domain · area · port", place: "left" }],
    tryOut: null,
  },
  {
    step: 5,
    tab: "name server",
    title: "רישום ב-name server ו-SCR",
    narration:
      "עכשיו port 1 עושה PLOGI לכתובת FFFFFC, ה-name server, ונרשם בו: אני מדבר SCSI-FCP ואני initiator, ועוד symbolic name, תיאור כמו דגם הכרטיס וגרסת ה-driver. ה-name server הוא ספר הטלפונים של ה-fabric: לכל FCID, ה-WWPN, הסוג והתיאור. אחר כך port 1 שולח SCR ל-FFFFFD: תודיעו לי כשמשהו משתנה. ההודעות האלה נקראות RSCN.",
    focus: [...A_LOGIN, "r_ns"],
    reveal: ALL,
    camera: { preset: "fabricA", zoom: 1.0 },
    sim: { stage: 3 },
    callouts: [{ target: "r_ns", label: "שלב 3: רישום", place: "left" }],
    tryOut: null,
  },
  {
    step: 6,
    tab: "שאילתה",
    title: "אילו targets אני רואה?",
    narration:
      "ה-initiator שואל את ה-name server: תן לי את כל מי שמדבר SCSI. ה-name server מחזיר רק את מי שמותר לו לראות. ההרשאה הזו נקראת zoning: zone הוא קבוצה של members שמותר להם לראות זה את זה ב-fabric. ל-port 1 יש zone עם ctrlA-p1 ו-ctrlB-p1, ולכן חוזרים 2 targets עם ה-FCIDs שלהם. את ה-zoning עצמו נלמד בפרק MDS.",
    focus: [...A_LOGIN, "r_query", "tA1", "tB1", "tports_a"],
    reveal: ALL,
    camera: { preset: "fabricA", zoom: 1.0 },
    sim: { stage: 4 },
    callouts: [{ target: "r_query", label: "רק מה שב-zone", place: "left" }],
    tryOut: null,
  },
  {
    step: 7,
    tab: "PLOGI",
    title: "התחברות ישירה לכל target: PLOGI",
    narration:
      "לכל target שחזר, port 1 שולח PLOGI ישירות ל-FCID שלו, דרך הסוויץ'. שני הצדדים מחליפים פרמטרים כמו גודל frame ו-credits, ומעכשיו יש חיבור בין שני הפורטים. גם במערך רואים את זה: ה-WWPN של port 1 מופיע כמחובר (logged in) בפורטים ctrlA-p1 ו-ctrlB-p1. בפרקי המערכים תראה איפה בודקים את זה בכל מערך.",
    focus: [...A_LOGIN, "c_tA1", "c_tB1", "tA1", "tB1", "tports_a", "r_plogi"],
    reveal: ALL,
    camera: { preset: "fabricA", zoom: 1.0 },
    sim: { stage: 5 },
    callouts: [{ target: "r_plogi", label: "גם במערך: logged in", place: "left" }],
    tryOut: null,
  },
  {
    step: 8,
    tab: "PRLI",
    title: "הסכמה לדבר SCSI: PRLI",
    narration:
      "בשלב PRLI, שנקרא גם process login, מסכמים על הפרוטוקול. port 1 אומר: אני מדבר FCP, כלומר SCSI על FC, כ-initiator. הפורט במערך עונה: ואני כ-target. רק אחרי PRLI אפשר לשלוח פקודות SCSI. אם PLOGI או PRLI נכשלים, בודקים הגדרות בצד המערך או בכרטיס.",
    focus: [...A_LOGIN, "c_tA1", "c_tB1", "tA1", "tB1", "tports_a", "r_prli"],
    reveal: ALL,
    camera: { preset: "fabricA", zoom: 1.0 },
    sim: { stage: 6 },
    callouts: [{ target: "r_prli", label: "שלב 6: FCP", place: "left" }],
    tryOut: null,
  },
  {
    step: 9,
    tab: "גילוי LUN",
    title: "גילוי ה-LUN, ואז I/O",
    narration:
      "עכשיו השרת שולח REPORT LUNS ל-LUN 0 של כל target: אילו LUNs יש פה? התשובה תלויה ב-masking, ההרשאה בצד המערך. כאן חוזר LUN 5. INQUIRY מחזיר את ה-NAA, המזהה של ה-LUN, ו-READ CAPACITY מחזיר את הגודל. השרת רואה את אותו NAA ב-4 נתיבים, 2 בכל fabric, ותוכנת ה-multipath מאחדת אותם ל-device אחד. קריאה היא FCP_CMND מהשרת, FCP_DATA מהמערך, ובסוף FCP_RSP.",
    focus: null,
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 7 },
    callouts: [{ target: "lun", label: "אותו NAA בכל הנתיבים", place: "top" }],
    tryOut: null,
  },
  {
    step: 10,
    variant: "healthy",
    tab: "לינק נופל",
    title: "פורט נופל ב-fabric A",
    narration:
      "מה קורה כשהלינק של port 1 נופל, למשל בגלל כבל או SFP? אין לינק, ולכן אין FLOGI: השורה של port 1 נעלמת מטבלת ה-FLOGI ב-MDS-A, ושני הנתיבים של fabric A מתים. fabric B לא יודע על זה כלום וממשיך לעבוד, וה-multipath ממשיך ב-2 נתיבים. בחקירה מתחילים מלמטה: אין טעם לבדוק zoning או masking כשאין FLOGI.",
    focus: null,
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 7 },
    callouts: [{ target: "port1", label: "אין לינק, אין FLOGI", place: "top" }],
    tryOut: {
      prompt: "הפל את הלינק: בכוונון, העבר את הלינק ב-fabric A ל-0. השאר את הרשאת ה-zone ואת ה-masking ב-1, ואת שלב ה-login ב-7.",
      checkSrc: "(sim) => sim.linkA === 0 && sim.zoneA === 1 && sim.masking === 1 && sim.stage === 7",
      successText: "ל-port 1 אין FLOGI ואין FCID. נשארו 2 נתיבים דרך fabric B, וה-LUN עדיין גלוי.",
    },
  },
  {
    step: 11,
    variant: "nozone",
    tab: "zone חסר",
    title: "חסר zone ב-fabric A",
    narration:
      "כאן הלינק למעלה, FLOGI עבר ו-port 1 רשום ב-name server. אבל אין zone שבו port 1 נמצא יחד עם פורטי המערך, ולכן השאילתה מחזירה 0 targets. אין PLOGI ואין PRLI, ובמערך port 1 לא מופיע כמחובר. זה המצב הנפוץ ביותר של רשום אבל לא רואה target, וה-LUN גלוי רק דרך fabric B.",
    focus: [...A_LOGIN, "r_flogi", "r_ns", "r_query", "r_plogi", "tports_a", "tA1", "tB1", "lun"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 7 },
    callouts: [{ target: "r_query", label: "0 targets", place: "left" }],
    tryOut: {
      prompt: "החזר את ההרשאה: בכוונון, העבר את הרשאת ה-zone ב-fabric A ל-1. השאר את הלינק ואת ה-masking ב-1, ואת שלב ה-login ב-7.",
      checkSrc: "(sim) => sim.zoneA === 1 && sim.linkA === 1 && sim.masking === 1 && sim.stage === 7",
      successText: "השאילתה מחזירה 2 targets, PLOGI ו-PRLI עוברים, ויש שוב 4 נתיבים.",
    },
  },
];

let html = studioPage({
  title: (evidence.draft === true ? "טיוטה · " : "") + "איך שרת מתחבר ל-Fibre Channel",
  about: "WWN · FCID · FLOGI · name server · PLOGI · PRLI · fabric A/B",
  hint: process.argv.includes("--2d") ? "" : "גרירה לסיבוב · גלגלת לזום",
  sceneId: "fc-basics",
  engine: process.argv.includes("--2d") ? "C" : "A",
  mode: buildMode(process.argv, "studio"),
  themeDefault: "light",
  variants: [
    { name: "healthy", label: "מצב תקין", defaults: { stage: 7, linkA: 1, zoneA: 1, masking: 1 } },
    { name: "nozone", label: "zone חסר ב-fabric A", defaults: { stage: 7, linkA: 1, zoneA: 0, masking: 1 } },
  ],
  controls: [
    { id: "stage", label: "שלב ה-login, 0 עד 7", min: 0, max: 7, step: 1, unit: "" },
    { id: "linkA", label: "הלינק ב-fabric A", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
    { id: "zoneA", label: "הרשאת zone ב-fabric A", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
    { id: "masking", label: "masking במערך", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
  ],
  telemetry: [
    { id: "pathCount", label: "paths", formatSrc: "(s) => String(s.pathCount)" },
    { id: "fcidA", label: "FCID port 1", formatSrc: "(s) => s.fcidA" },
    { id: "targetsA", label: "targets A", formatSrc: "(s) => String(s.targetsA)" },
  ],
  evidence: evidence.draft === true ? null : evidence,
  steps: STEPS,
  voice: VOICE,
  modelSrc,
  engineBundle,
});
html = localizeHe(html, "An interactive step-by-step lesson on Fibre Channel basics: WWNN and WWPN, the 24-bit FCID (domain, area, port), port types, and the login sequence in order (link up, FLOGI, name server registration and SCR, name server query and zoning, PLOGI, PRLI, SCSI discovery and I/O) on two separate fabrics with Cisco MDS switches. The learner steps through a light 3D scene and breaks the fabric A link or zoning to see where the login stops. Hebrew text, a storage onboarding explainer.");
const net = assertOffline(html);
if (net.length) { console.error("network references:", net); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Built ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
