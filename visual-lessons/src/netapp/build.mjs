#!/usr/bin/env node
// Standalone HTML Studio builder for "netapp-ontap-san" (2D Tactile Conceptual Studio).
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
const out = outArg > 0 ? resolve(process.argv[outArg + 1]) : join(HERE, "dist", "netapp-ontap-san.html");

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

const ALL = ["host", "fabric", "cluster", "aggr", "vol", "lif", "igroup", "paths", "cmd"];

const STEPS = [
  {
    step: 0,
    tab: "המסלול",
    title: "מה-ESXi עד ה-LUN ב-NetApp",
    narration:
      "זה המסלול שה-I/O של ה-datastore עובר עד ה-LUN. ל-host יש שני vHBAs, אחד לכל fabric: fabric A בשורה העליונה ו-fabric B בתחתונה. כל fabric עובר דרך Fabric Interconnect של UCS ו-MDS משלו, ושני ה-fabrics לא מחוברים זה לזה.",
    focus: null,
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { exposed: 6 },
    callouts: [{ target: "datastore", label: "4 נתיבים ל-LUN", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 1,
    tab: "HA pair",
    title: "HA pair ו-aggregate",
    narration:
      "ה-cluster כאן הוא HA pair: שני nodes שמגבים זה את זה, וכל כתיבה נרשמת ב-NVRAM (זיכרון ששורד נפילת חשמל) של שניהם. ה-aggregate aggr1_n1 בנוי מ-RAID groups ושייך ל-node-01. אם node-01 נופל, node-02 לוקח את הבעלות על הדיסקים שלו. זה ה-takeover.",
    focus: ["cluster", "aggr"],
    reveal: ["cluster", "aggr", "cmd"],
    camera: { preset: "cluster", zoom: 1.0 },
    sim: { exposed: 0 },
    callouts: [{ target: "aggr1", label: "שייך ל-node-01", place: "top" }],
    tryOut: null,
  },
  {
    step: 2,
    tab: "LIF ו-zoning",
    title: "ה-target הוא FC LIF",
    narration:
      "ה-SVM svm_san01 הוא המערך הלוגי שה-host רואה, ולו יש LIFs, volumes ו-igroups משלו. ב-FC ה-target הוא LIF, לא הפורט הפיזי. לכל FC LIF יש WWPN משלו שמתחיל ב-20, ואילו WWPN של פורט פיזי מתחיל ב-50. לכן ה-zoning ב-MDS נעשה עם ה-WWPN של ה-LIF, וה-MDS שמחובר ל-NetApp חייב NPIV. ה-FI במצב NPV רק מעביר את ה-login של ה-vHBA ל-MDS. ה-zoning הוא הצעד הראשון, לפני החשיפה עצמה.",
    focus: ["fabric", "lif", "paths", "cmd"],
    reveal: ["host", "fabric", "cluster", "aggr", "lif", "paths", "cmd"],
    camera: { preset: "overview", zoom: 1.0 },
    sim: { exposed: 0 },
    callouts: [{ target: "mds_a", label: "ה-zone לפי WWPN של LIF", place: "top" }],
    tryOut: null,
  },
  {
    step: 3,
    tab: "volume",
    title: "חשיפה, צעד 1: volume",
    narration:
      "החשיפה מתחילה ב-volume. יוצרים FlexVol בשם vol_ds01 ב-svm_san01, על aggr1_n1, בדרך כלל thin: space-guarantee none. ה-volume הוא המכל: עליו עובדים snapshots, QoS ו-efficiency.",
    focus: ["vol", "aggr", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { exposed: 1 },
    callouts: [{ target: "vol", label: "ה-volume vol_ds01 על aggr1_n1", place: "top" }],
    tryOut: null,
  },
  {
    step: 4,
    tab: "LUN",
    title: "חשיפה, צעד 2: LUN",
    narration:
      "בתוך ה-volume יוצרים LUN: /vol/vol_ds01/lun1, עם ostype vmware. thin LUN הוא space-reserve disabled, ו-space-allocation enabled מאפשר ל-ESXi לשלוח UNMAP ולהחזיר מקום. ל-LUN יש serial, וממנו נגזר ה-NAA שה-host יראה.",
    focus: ["vol", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { exposed: 2 },
    callouts: [{ target: "lun", label: "ה-LUN lun1 בתוך vol_ds01", place: "top" }],
    tryOut: null,
  },
  {
    step: 5,
    tab: "igroup",
    title: "חשיפה, צעד 3: igroup",
    narration:
      "ה-igroup הוא הרשימה של מי מורשה לראות LUNs. יוצרים ig_esx_cl01 עם protocol fcp ו-ostype vmware, ומכניסים אליו את ה-WWPNs של vmhba-A ו-vmhba-B של ה-hosts. את ה-WWPNs לוקחים מה-host, ובודקים שאותם WWPNs נמצאים ב-zone.",
    focus: ["igroup", "host", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { exposed: 3 },
    callouts: [{ target: "igroup", label: "ה-WWPNs של ה-host", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 6,
    tab: "mapping",
    title: "חשיפה, צעד 4: lun mapping",
    narration:
      "הפקודה lun mapping create ממפה את lun1 ל-ig_esx_cl01 עם LUN ID 12. Selective LUN Map מפרסם את ה-LUN רק דרך ה-node שמחזיק אותו ודרך השותף שלו: אלה ה-reporting nodes, כאן node-01 ו-node-02. בודקים עם lun mapping show את ה-igroup, ה-LUN ID וה-reporting nodes. ה-host עדיין לא רואה כלום, כי עוד לא עשו rescan.",
    focus: ["igroup", "vol", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { exposed: 4 },
    callouts: [{ target: "lun", label: "מספר LUN ID 12 · reporting nodes", place: "top" }],
    tryOut: null,
  },
  {
    step: 7,
    tab: "rescan",
    title: "חשיפה, צעד 5: rescan ו-datastore",
    narration:
      "ב-vCenter עושים Rescan Storage על הקלאסטר. מופיע device חדש, naa.600a0980 ואחריו ה-serial של ה-LUN, עם 4 נתיבים. בלשונית Paths מוודאים את הנתיבים, ואז יוצרים New Datastore ובוחרים את ה-device לפי ה-NAA, לא לפי הגודל.",
    focus: ["host", "paths", "lif", "cmd"],
    reveal: ALL,
    camera: { preset: "expose", zoom: 1.0 },
    sim: { exposed: 6 },
    callouts: [{ target: "datastore", label: "בוחרים לפי NAA", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 8,
    variant: "missing",
    tab: "igroup חסר",
    title: "מה קורה כש-WWPN חסר ב-igroup",
    narration:
      "ה-zoning לבד לא מספיק. בתרחיש \"WWPN חסר ב-igroup\" ה-zoning תקין, וה-vHBAs עדיין מתחברים ל-LIFs (רואים אותם ב-vserver fcp initiator show), אבל ה-LUN לא מוצג ל-host: 0 נתיבים, גם אחרי rescan.",
    focus: ["igroup", "vol", "host", "paths"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { exposed: 6 },
    callouts: [{ target: "igroup", label: "ה-WWPNs של ה-host", place: "bottom" }],
    tryOut: {
      prompt: "החזר את ה-WWPNs של ה-host ל-igroup: בכוונון, העבר את \"host ב-igroup\" ל-1 (fabric A למעלה, בלי takeover, חשיפה בשלב 6).",
      checkSrc: "(sim) => sim.inIgroup === 1 && sim.fabricA === 1 && sim.takeover === 0 && sim.exposed === 6",
      successText: "ה-LUN גלוי שוב: 4 נתיבים, 2 מהם Active/Optimized.",
    },
  },
  {
    step: 9,
    variant: "healthy",
    tab: "ALUA",
    title: "נתיבים מועדפים: AO ו-ANO",
    narration:
      "ב-SVM במצב ALUA (הדרך שבה המערך מסמן ל-host איזה נתיב עדיף), הנתיבים דרך node-01, שמחזיק את ה-LUN, הם Active/Optimized (AO). הנתיבים דרך node-02 הם Active/Non-optimized (ANO), כי ה-I/O עובר ל-node השני דרך ה-cluster interconnect. ESXi שולח I/O רק בנתיבי AO כל עוד יש כאלה, וב-vCenter הם מסומנים Active (I/O). ב-ASA, ובגרסאות חדשות גם ב-SVM של AFF שנוצר במצב symmetric active-active, כל הנתיבים optimized.",
    focus: ["paths", "lif", "host"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { exposed: 6 },
    callouts: [{ target: "lif_n2a", label: "נתיבי ANO דרך השותף", place: "top" }],
    tryOut: null,
  },
  {
    step: 10,
    tab: "תקלות",
    title: "takeover ונפילת fabric",
    narration:
      "ב-AFF, FC LIF לא עובר בין nodes (ב-ASA יש persistent ports). ב-takeover ה-LIFs של node-01 יורדים, node-02 משרת את aggr1_n1, והנתיבים דרכו הופכים ל-AO. נפילה של fabric שלם מורידה את כל הנתיבים שלו, ו-multipath (התוכנה ב-host שמנהלת את כל הנתיבים) ממשיך ב-fabric השני.",
    focus: null,
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { exposed: 6 },
    callouts: [{ target: "datastore", label: "כמה נתיבים נשארו?", place: "bottom" }],
    tryOut: {
      prompt: "בכוונון: הורד את fabric A ל-0 והפעל takeover של node-01 (1), כש-host ב-igroup והחשיפה בשלב 6.",
      checkSrc: "(sim) => sim.fabricA === 0 && sim.takeover === 1 && sim.inIgroup === 1 && sim.exposed === 6",
      successText: "נשאר נתיב אחד: vmhba-B, FI-B, MDS-B ו-lif_n2_b. הוא AO, כי אחרי ה-takeover node-02 משרת את aggr1_n1.",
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
  title: (evidence.draft === true ? "טיוטה · " : "") + "איך NetApp חושף LUN ל-ESXi",
  about: "ONTAP · HA pair · SVM · FC LIF · igroup · MDS",
  hint: process.argv.includes("--2d") ? "" : "גרירה לסיבוב · גלגלת לזום",
  sceneId: "netapp-ontap-san",
  engine: process.argv.includes("--2d") ? "C" : "A",
  mode: buildMode(process.argv, "studio"),
  themeDefault: "light",
  variants: [
    { name: "healthy", label: "מצב תקין", defaults: { exposed: 6, fabricA: 1, takeover: 0, inIgroup: 1 } },
    { name: "missing", label: "חסר WWPN ב-igroup", defaults: { exposed: 6, fabricA: 1, takeover: 0, inIgroup: 0 } },
  ],
  controls: [
    { id: "exposed", label: "שלב בחשיפה (0 עד 6)", min: 0, max: 6, step: 1, unit: "" },
    { id: "fabricA", label: "Fabric A למעלה", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
    { id: "takeover", label: "takeover של node-01", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
    { id: "inIgroup", label: "host ב-igroup", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
  ],
  telemetry: [
    { id: "pathCount", label: "paths", formatSrc: "(s) => String(s.pathCount)" },
    { id: "optimized", label: "AO", formatSrc: "(s) => String(s.optimized)" },
    { id: "ownerName", label: "LUN served by", formatSrc: "(s) => s.ownerName" },
  ],
  evidence: evidence.draft === true ? null : evidence,
  steps: STEPS,
  voice: VOICE,
  modelSrc,
  engineBundle,
});
html = localizeHe(html, "An interactive step-by-step lesson that shows how a NetApp ONTAP HA pair presents a LUN to an ESXi host over Fibre Channel: aggregate, SVM, FlexVol, FC LIFs, igroup, lun map, UCS Fabric Interconnects and Cisco MDS fabrics. The learner steps through a 2D diagram and toggles fabric loss, takeover and igroup masking to see paths and ALUA states change. Hebrew text, a storage onboarding explainer.");
const net = assertOffline(html);
if (net.length) { console.error("network references:", net); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Built ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
