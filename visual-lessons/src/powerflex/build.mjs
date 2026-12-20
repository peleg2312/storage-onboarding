#!/usr/bin/env node
// Standalone HTML Studio builder for "powerflex-gen1" (2D Tactile Conceptual Studio).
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
const out = outArg > 0 ? resolve(process.argv[outArg + 1]) : join(HERE, "dist", "powerflex-gen1.html");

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

const ALL = ["hosts", "net", "mdm", "mgmt", "pd", "sds", "vol", "io", "cmd"];

const STEPS = [
  {
    step: 0,
    tab: "הרעיון",
    title: "שרתים רגילים שהופכים למערך אחד",
    narration:
      "המערכת PowerFlex היא אחסון בלוק בתוכנה. בכל שרת אחסון רץ SDS, שלוקח את הדיסקים המקומיים ומגיש אותם למאגר. בכל צרכן רץ SDC, driver שמציג volume כדיסק מקומי ומדבר ישירות עם ה-SDSים. הכל עובר ברשת IP, בלי Fibre Channel ובלי zoning.",
    focus: null,
    reveal: ALL.filter((x) => x !== "cmd"),
    camera: { preset: "overview", zoom: 1.0 },
    sim: { chunk: 1, op: 1, exposed: 4 },
    callouts: [{ target: "sdc1", label: "ה-SDC מדבר ישירות עם SDS", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 1,
    tab: "MDM",
    title: "MDM ו-PFMP מחוץ לנתיב הדאטה",
    narration:
      "ה-MDM יודע איזה chunk (חתיכה של volume) יושב על איזה SDS. ב-cluster של 3 יש Primary, Secondary ו-TieBreaker, וצריך רוב של 2 מתוך 3. ה-MDM נותן ל-SDC את המפה ונשאר בצד: I/O לא עובר דרכו. גם PFMP, פלטפורמת הניהול, לא בנתיב הדאטה.",
    focus: ["mdm", "mgmt", "hosts"],
    reveal: ALL.filter((x) => x !== "cmd"),
    camera: { preset: "mdm", zoom: 1.12 },
    sim: { chunk: 1, op: 1, exposed: 4 },
    callouts: [{ target: "mdm3", label: "רק קול ברוב, בלי metadata", place: "bottom" }],
    tryOut: {
      prompt: "בכוונון, הפל את mdm-1 (\"mdm-1 נפל\" ל-1) ותראה מה קורה ל-I/O.",
      checkSrc: "(sim) => sim.mdmFail === 1",
      successText: "השרת mdm-2 הפך ל-Primary וה-I/O ממשיך, כי הוא לא עובר דרך ה-MDM. רק שינויים, כמו mapping או volume חדש, מתעכבים לכמה שניות. עד ש-mdm-1 חוזר, אין מקום לכשל נוסף.",
    },
  },
  {
    step: 2,
    tab: "PD ו-pool",
    title: "Protection domain, fault sets ו-storage pool",
    narration:
      "ה-Protection domain הוא קבוצת SDSים שמגנים זה על זה. fault set הוא SDSים שעלולים ליפול יחד, למשל אותו ארון. storage pool הוא קבוצת devices בתוך ה-PD, וממנו נלקחים ה-volumes. אלה כבר קיימים לפני שחושפים משהו ל-host.",
    focus: ["pd", "sds"],
    reveal: ALL.filter((x) => x !== "cmd"),
    camera: { preset: "pd", zoom: 1.32 },
    sim: { chunk: 1, op: 1, exposed: 0 },
    callouts: [{ target: "fs2", label: "ה-fault set = מה שנופל יחד", place: "top" }],
    tryOut: null,
  },
  {
    step: 3,
    tab: "SDC",
    title: "חשיפה 1: ה-SDC של ה-host מחובר",
    narration:
      "לפני שיוצרים volume, בודקים שה-SDC של ה-ESXi מוכר ל-MDM ומחובר. ל-SDC יש GUID ו-IP, ובהם בוחרים אותו במיפוי. SDC שלא מחובר לא יקבל את ה-volume.",
    focus: ["hosts", "mdm", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { chunk: 1, op: 1, exposed: 0 },
    callouts: [{ target: "sdc1", label: "ל-SDC יש GUID ו-IP", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 4,
    tab: "volume",
    title: "חשיפה 2: יוצרים volume ב-pool",
    narration:
      "יוצרים volume בתוך storage pool. בדוגמה זה vol01, בגודל 512GB ובהקצאה דלילה (thin). ה-volume מחולק ל-chunks של 1MB (ב-MG), ולכל chunk שני עותקים על שני SDSים, בשני fault sets שונים. ה-volume קיים, אבל אף host עוד לא רואה אותו.",
    focus: ["vol", "pd", "sds", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { chunk: 1, op: 1, exposed: 1 },
    callouts: [{ target: "chunks", label: "כל chunk בשני fault sets", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 5,
    tab: "mapping",
    title: "חשיפה 3: ממפים את ה-volume ל-SDC",
    narration:
      "המיפוי אומר ל-MDM איזה SDC רשאי לראות את ה-volume. ב-ESXi cluster ממפים לכל ה-SDCים של ה-cluster, ולשם צריך לאפשר multi-map. אין כאן zoning ואין igroup: המיפוי ל-SDC הוא מה שקובע מי רואה את ה-volume.",
    focus: ["vol", "hosts", "mdm", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { chunk: 1, op: 1, exposed: 2 },
    callouts: [{ target: "sdc1", label: "המיפוי: vol01 ל-SDC הזה", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 6,
    tab: "rescan",
    title: "חשיפה 4: Rescan ב-vCenter",
    narration:
      "ב-vCenter עושים Rescan Storage על ה-host. מופיע device חדש, ומשווים את המזהה שלו למזהה ה-volume ב-PowerFlex Manager, כדי לוודא שזה ה-volume הנכון.",
    focus: ["hosts", "vol", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { chunk: 1, op: 1, exposed: 3 },
    callouts: [{ target: "sdc1", label: "מופיע device חדש אחרי Rescan", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 7,
    tab: "datastore",
    title: "חשיפה 5: datastore ו-I/O ראשון",
    narration:
      "יוצרים datastore מסוג VMFS על ה-device. מכאן ה-VMים כותבים, וה-SDC שולח כל I/O ישירות ל-SDS שמחזיק את ה-chunk.",
    focus: ["hosts", "io", "sds", "cmd"],
    reveal: ALL,
    camera: { preset: "io", zoom: 1.0 },
    sim: { chunk: 1, op: 1, exposed: 4 },
    callouts: [{ target: "sds1", label: "ה-Primary של C1", place: "top" }],
    tryOut: {
      prompt: "בכוונון, החזר את \"שלב חשיפה\" ל-2 ותראה מה נעלם.",
      checkSrc: "(sim) => sim.exposed === 2",
      successText: "בלי Rescan ו-datastore אין I/O: ה-volume ממופה, אבל ESXi עוד לא הציג אותו.",
    },
  },
  {
    step: 8,
    tab: "כתיבה",
    title: "כתיבה: דרך ה-Primary לשני העותקים",
    narration:
      "ה-SDC יודע מהמפה מי ה-Primary של כל chunk ושולח אליו. ה-Primary כותב לדיסק שלו ובמקביל מעביר את הכתיבה ל-Secondary. ה-ACK חוזר ל-SDC רק אחרי ששני העותקים נכתבו. לכן רשת איטית בין שני SDSים מאטה כתיבות, גם כשה-SDC והדיסקים בסדר.",
    focus: ["io", "sds", "hosts"],
    reveal: ALL.filter((x) => x !== "cmd"),
    camera: { preset: "io", zoom: 1.0 },
    sim: { chunk: 1, op: 1, exposed: 4 },
    callouts: [{ target: "sds4", label: "העותק השני", place: "top" }],
    tryOut: null,
  },
  {
    step: 9,
    tab: "קריאה",
    title: "קריאה: רק מה-Primary",
    narration:
      "קריאה הולכת רק ל-Primary של ה-chunk. ה-Secondary מקבל עותק של כל כתיבה, ומחליף את ה-Primary אם הוא נופל. ה-Primaries מפוזרים על כל ה-SDSים, ולכן הקריאות מתחלקות על כולם.",
    focus: ["io", "sds", "hosts"],
    reveal: ALL.filter((x) => x !== "cmd"),
    camera: { preset: "io", zoom: 1.0 },
    sim: { chunk: 3, op: 0, exposed: 4 },
    callouts: [{ target: "sds5", label: "ה-Primary של C3", place: "top" }],
    tryOut: null,
  },
  {
    step: 10,
    variant: "sdsdown",
    tab: "SDS נפל",
    title: "SDS נפל: עותק יחיד ו-rebuild",
    narration:
      "השרת sds-01 נפל. ל-C1 נשאר עותק אחד ב-sds-04, והוא משרת עכשיו את כל ה-I/O של ה-chunk. ה-MDM מורה על rebuild, וה-SDSים בונים עותק חדש של C1 על SDS ב-fault set שונה מזה של sds-04, במקום שמור מראש ב-pool לבנייה מחדש (spare capacity). במערכת אמיתית עשרות SDSים מעתיקים במקביל, ולכן ה-rebuild מהיר, אבל כל ה-pool מרגיש אותו.",
    focus: ["io", "sds", "pd"],
    reveal: ALL.filter((x) => x !== "cmd"),
    camera: { preset: "overview", zoom: 1.0 },
    sim: { chunk: 1, op: 1, exposed: 4 },
    callouts: [{ target: "sds2", label: "העותק החדש", place: "top" }],
    tryOut: null,
  },
  {
    step: 11,
    variant: "normal",
    tab: "עכשיו אתה",
    title: "איפה ה-I/O כשמשהו נופל",
    narration:
      "בחר chunk, סוג I/O ו-SDS שנופל, וראה לאן הולך ה-I/O ומאיפה נבנה העותק החדש. החלוקה של ה-chunks כאן היא דוגמה, לא האלגוריתם של PowerFlex.",
    focus: null,
    reveal: ALL.filter((x) => x !== "cmd"),
    camera: { preset: "overview", zoom: 1.0 },
    sim: { exposed: 4 },
    callouts: [{ target: "chunks", label: "בחר chunk בכוונון", place: "bottom" }],
    tryOut: {
      prompt: "בכוונון: chunk 2, כתיבה (1), והפל את ה-SDS שמחזיק את העותק הראשי של C2.",
      checkSrc: "(sim) => sim.chunk === 2 && sim.op === 1 && sim.failedSds === 3",
      successText: "עכשיו sds-06 משרת את C2 לבד, וה-rebuild בונה עותק חדש ב-sds-01, ב-fault set שונה מזה של sds-06. עד שה-rebuild נגמר יש ל-C2 עותק אחד.",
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
  title: (evidence.draft === true ? "טיוטה · " : "") + "איך PowerFlex מגיש volume",
  about: "PowerFlex Gen1 · SDC · SDS · MDM · protection domain · storage pool · volume mapping",
  hint: process.argv.includes("--2d") ? "" : "גרירה לסיבוב · גלגלת לזום",
  sceneId: "powerflex-gen1",
  engine: process.argv.includes("--2d") ? "C" : "A",
  mode: buildMode(process.argv, "studio"),
  themeDefault: "light",
  variants: [
    { name: "normal", label: "הכל תקין", defaults: { exposed: 4, chunk: 1, op: 1, failedSds: 0, mdmFail: 0 } },
    { name: "sdsdown", label: "sds-01 נפל", defaults: { exposed: 4, chunk: 1, op: 1, failedSds: 1, mdmFail: 0 } },
  ],
  controls: [
    { id: "exposed", label: "שלב חשיפה (0-4)", min: 0, max: 4, step: 1, unit: "" },
    { id: "chunk", label: "chunk", min: 1, max: 4, step: 1, unit: "" },
    { id: "op", label: "כתיבה (1) או קריאה (0)", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
    { id: "failedSds", label: "SDS שנפל (0 = אף אחד)", min: 0, max: 6, step: 1, unit: "" },
    { id: "mdmFail", label: "mdm-1 נפל", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
  ],
  telemetry: [
    { id: "primary", label: "chunk primary", formatSrc: "(s) => 'sds-0' + s.primary" },
    { id: "copies", label: "copies", formatSrc: "(s) => String(s.copies)" },
    { id: "primaryMdm", label: "MDM Primary", formatSrc: "(s) => s.primaryMdm" },
  ],
  evidence: evidence.draft === true ? null : evidence,
  steps: STEPS,
  voice: VOICE,
  modelSrc,
  engineBundle,
});
html = localizeHe(html, "An interactive step-by-step lesson that shows how Dell PowerFlex (Gen1, mirroring) serves a block volume: SDC on the host, SDS on storage nodes, the MDM cluster and PFMP outside the data path, protection domain, fault sets, storage pool and 1MB chunks. The learner follows a write and a read and fails an SDS or the primary MDM to see where I/O goes and where the rebuild copies. Hebrew text, a storage onboarding explainer.");
const net = assertOffline(html);
if (net.length) { console.error("network references:", net); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Built ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
