#!/usr/bin/env node
// Standalone HTML Studio builder for "vmware-storage" (2D Tactile Conceptual Studio).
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
const out = outArg > 0 ? resolve(process.argv[outArg + 1]) : join(HERE, "dist", "vmware-storage.html");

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

const ALL = ["cluster", "host", "vhba", "vm", "fabric", "array", "paths", "ds", "rdm", "panel", "cmd"];
const H = "healthy";

const STEPS = [
  {
    step: 0,
    variant: H,
    tab: "המסלול",
    title: "מה-VM עד ה-LUN ב-NetApp",
    narration:
      "קלאסטר ESXi בשם cl-lab עם שלושה hosts, כל אחד blade של UCS. לכל host שני כרטיסי FC: vmhba1 ב-fabric A ו-vmhba2 ב-fabric B. כל fabric עובר ב-Fabric Interconnect וב-MDS משלו, עד מערך ה-NetApp של ה-lab. בסוף השיעור LUN אחד הוא datastore שכל ה-hosts חולקים, ו-LUN שני הוא pRDM של VM אחת. הכל נעשה ונבדק ב-vCenter בלבד: אין לנו גישה ל-host עצמו.",
    focus: null,
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 4, view: 0 },
    callouts: [{ target: "datastore", label: "אותו datastore לכל ה-hosts", place: "top" }],
    tryOut: null,
  },
  {
    step: 1,
    variant: H,
    tab: "vmhba",
    title: "הכרטיסים של ה-host",
    narration:
      "השם ש-ESXi נותן לכל כרטיס אחסון (HBA) הוא vmhba. ב-blade של UCS זה vHBA, וה-WWPN שלו מגיע מה-service profile. ב-vCenter רואים אותם ב-Host > Configure > Storage Adapters: בעמודת Identifier יש WWNN של הכרטיס ו-WWPN של הפורט. ה-WWPN הוא מה שנכנס ל-zone ב-MDS ולהרשאה במערך. המסך הזה לקריאה בלבד.",
    focus: ["host", "vhba", "cmd", "panel"],
    reveal: ["cluster", "host", "vhba", "fabric", "array", "panel", "cmd"],
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 0, view: 1 },
    callouts: [{ target: "hba_esx01_a", label: "לכל vmhba יש WWPN", place: "top" }],
    tryOut: null,
  },
  {
    step: 2,
    variant: H,
    tab: "צד המערך",
    title: "המערך חשף, ה-host עוד לא יודע",
    narration:
      "קודם צד ה-SAN: zone ב-MDS לכל vmhba, ושני LUNs ב-NetApp עם הרשאה לשלושת ה-hosts, אחד עם LUN ID 12 ואחד עם LUN ID 13. LUN ID הוא המספר שהמערך נותן ל-LUN בהרשאה ל-host. במשימות ה-lab החופף עושה את צד המערך ונותן לך את ה-NAA, ובפרקי המערכים תעשה אותו בעצמך. ב-vCenter עדיין אין device חדש, כי ה-hosts לא סרקו מחדש.",
    focus: ["fabric", "array", "paths", "cmd"],
    reveal: ["cluster", "host", "vhba", "fabric", "array", "paths", "panel", "cmd"],
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 0, view: 2 },
    callouts: [{ target: "array", label: "ממופים: LUN 12 ו-LUN 13", place: "top" }],
    tryOut: null,
  },
  {
    step: 3,
    variant: H,
    tab: "Rescan",
    title: "סריקה: Rescan Storage על הקלאסטר",
    narration:
      "קליק ימני על הקלאסטר > Storage > Rescan Storage. האפשרות Scan for new Storage Devices: כל host שואל כל target אילו LUNs יש לו (REPORT LUNS) ומגלה devices חדשים. האפשרות Scan for new VMFS Volumes: מחפש datastores על ה-devices. מריצים על הקלאסטר, לא על datacenter שלם, והריצה מופיעה ב-Recent Tasks.",
    focus: ["host", "vhba", "paths", "cmd", "panel"],
    reveal: ["cluster", "host", "vhba", "fabric", "array", "paths", "panel", "cmd"],
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 1, view: 3 },
    callouts: [{ target: "esx02", label: "כל ה-hosts סרקו", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 4,
    variant: "partial",
    tab: "סריקה חלקית",
    title: "מה קורה כש-rescan רץ על host אחד",
    narration:
      "כאן Rescan Storage רץ רק על esx01. esx01 רואה את שני ה-devices החדשים, עם 4 נתיבים לכל אחד. esx02 ו-esx03 לא רואים אותם בכלל: ב-Storage Devices שלהם אין NAA חדש. זה partial presentation: חלק מה-hosts בקלאסטר רואים LUN וחלק לא. לכן מריצים rescan על הקלאסטר, ואחר כך בודקים בכל host שה-NAA מופיע.",
    focus: ["host", "vhba", "paths", "cmd", "panel"],
    reveal: ["cluster", "host", "vhba", "fabric", "array", "paths", "panel", "cmd"],
    camera: { preset: "low", zoom: 1.0 },
    sim: { stage: 1, view: 4 },
    callouts: [{ target: "esx03", label: "לא סרק: אין device", place: "bottom" }],
    tryOut: {
      prompt: "תקן את זה: בכוונון, העבר את \"סריקה על כל הקלאסטר\" ל-1 (fabric A למעלה, שלב 1).",
      checkSrc: "(sim) => sim.rescanAll === 1 && sim.fabricA === 1 && sim.stage === 1",
      successText: "עכשיו שלושת ה-hosts רואים את ה-devices, עם 4 נתיבים לכל אחד.",
    },
  },
  {
    step: 5,
    variant: H,
    tab: "Storage Devices",
    title: "ה-device החדש והשם שלו: NAA",
    narration:
      "במסך Host > Configure > Storage Devices כל LUN שה-host רואה הוא device, והשם שלו מתחיל ב-naa ואחריו ה-NAA: המזהה הקבוע של ה-LUN, זהה בכל ה-hosts. ב-NetApp הוא מתחיל ב-naa.600a0980, וב-PowerMax ב-naa.60000970. בשורה רואים גם LUN 12, גודל, Operational State: Attached, ועמודת Datastore ריקה. שני ה-devices שלנו נבדלים רק בסוף: 586d ו-586e. לכן בוחרים לפי NAA מלא, לא לפי גודל.",
    focus: ["panel", "host", "cmd"],
    reveal: ["cluster", "host", "vhba", "fabric", "array", "paths", "panel", "cmd"],
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 1, view: 5 },
    callouts: [{ target: "dev12", label: "בוחרים לפי NAA מלא", place: "left" }],
    tryOut: null,
  },
  {
    step: 6,
    variant: H,
    tab: "Paths",
    title: "הנתיבים של ה-device",
    narration:
      "בלשונית Paths כל שורה היא נתיב. שם הנתיב (Runtime Name) נראה כך: vmhba1:C0:T0:L12. החלק הראשון הוא הכרטיס, C הוא ה-channel, T הוא ה-target ו-L הוא מספר ה-LUN. את מספר ה-target ה-host קובע, והוא יכול להשתנות. כל כרטיס רואה שני LIFs, ולכן יש 4 נתיבים. ב-NetApp (ALUA) הנתיבים ל-node-01, הבעלים של ה-LUN, הם Active (I/O) ונושאים I/O. הנתיבים ל-node-02 הם Active: תקינים, בלי I/O. Standby מחכה לכשל. ב-PowerMax כל הנתיבים התקינים Active (I/O). את בחירת הנתיב קובע צוות VMware, ואנחנו לא משנים אותה.",
    focus: ["paths", "vhba", "array", "panel", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 1, view: 6 },
    callouts: [{ target: "pathtable", label: "2 Active (I/O) · 2 Active", place: "left" }],
    tryOut: null,
  },
  {
    step: 7,
    variant: H,
    tab: "datastore",
    title: "דרך 1: VMFS datastore משותף",
    narration:
      "קליק ימני על הקלאסטר > Storage > New Datastore > VMFS > VMFS 6, ובוחרים את ה-device לפי ה-NAA שנגמר ב-586d. נוצר ds-lab01. VMFS היא מערכת קבצים של cluster: כמה hosts ניגשים לאותו datastore בבת אחת. בודקים ב-ds-lab01 > Hosts שכל שלושת ה-hosts מופיעים (אין partial presentation), ומתייגים את ה-datastore עם שם המערך וה-NAA.",
    focus: ["ds", "host", "panel", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 2, view: 7 },
    callouts: [{ target: "datastore", label: "מוצג בכל ה-hosts", place: "top" }],
    tryOut: null,
  },
  {
    step: 8,
    variant: H,
    tab: "VMDK",
    title: "כמה VMs על אותו datastore",
    narration:
      "כל VM היא תיקייה של קבצים על datastore: vm.vmx (ההגדרות), vm.vmdk (descriptor קטן) ו-vm-flat.vmdk (הדאטה של הדיסק). vm-web01 רצה על esx01, lnx-lab01 על esx02 ו-vm-app01 על esx03, וכל הדיסקים שלהן על ds-lab01. כדי ששני hosts לא יפעילו את אותה VM בבת אחת, VMFS נועל קבצים על הדיסק עצמו. רואים את זה ב-ds-lab01 > Files וב-ds-lab01 > VMs.",
    focus: ["ds", "vm", "host", "panel", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 3, view: 8 },
    callouts: [{ target: "vm_web01", label: "הדיסק שלה על ds-lab01", place: "top" }],
    tryOut: null,
  },
  {
    step: 9,
    variant: H,
    tab: "pRDM",
    title: "דרך 2: pRDM ל-VM אחת",
    narration:
      "ה-LUN השני, שה-NAA שלו נגמר ב-586e, נשאר raw, בלי datastore. ב-lnx-lab01 > Edit Settings > Add New Device > RDM Disk בוחרים אותו לפי ה-NAA, ו-Compatibility Mode הוא Physical. נוצר mapping file קטן, lnx-lab01_1-rdmp.vmdk, בתיקיית ה-VM על ds-lab01, והוא מפנה ל-LUN. ב-pRDM ה-VM רואה את ה-LUN כמעט כמו שהוא, ואין VMware snapshots. ה-LUN מוצג לכל ה-hosts, אחרת vMotion נכשל. RDM לא מופיע כ-datastore: מוצאים אותו ב-Edit Settings של ה-VM.",
    focus: ["rdm", "vm", "ds", "panel", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 4, view: 9 },
    callouts: [{ target: "rdmrow", label: "קובץ mapping מפנה ל-LUN 13", place: "left" }],
    tryOut: null,
  },
  {
    step: 10,
    variant: H,
    tab: "התאמה למערך",
    title: "איך מוודאים שזה ה-LUN הנכון",
    narration:
      "ב-ds-lab01 > Configure > Device Backing רואים את ה-NAA שעליו ה-datastore יושב. ב-NetApp, אחרי 600a0980 באים 24 תווי hex, שהם ה-serial של ה-LUN ב-ASCII: 3830715a4b3462547431586d הוא 80qZK4bTt1Xm, וזה ה-serial שמופיע ב-ONTAP בפקודה lun show -fields serial. בודקים גם שה-LUN ID בעמודת LUN שווה ל-LUN ID בהרשאה במערך. ב-PowerMax, אחרי 60000970 באים ה-SID של המערך ומספר ה-device.",
    focus: ["panel", "array", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 4, view: 10 },
    callouts: [{ target: "dev12", label: "serial 80qZK4bTt1Xm", place: "left" }],
    tryOut: null,
  },
  {
    step: 11,
    variant: H,
    tab: "נפילת fabric",
    title: "נפילת fabric: חצי מהנתיבים Dead",
    narration:
      "החלק ב-ESXi שמאחד את כל הנתיבים ל-device אחד ובוחר נתיב לכל פקודה נקרא multipath. כש-fabric A נופל, בכל host שני הנתיבים דרך vmhba1 הופכים ל-Dead, וה-I/O ממשיך דרך vmhba2. ה-datastore נשאר נגיש וה-VMs ממשיכות לרוץ. ב-Monitor > Events של ה-host מופיע Path redundancy degraded: נתיב נפל ונשארו אחרים.",
    focus: null,
    reveal: ALL,
    camera: { preset: "low", zoom: 1.0 },
    sim: { stage: 4, view: 11 },
    callouts: [{ target: "pathtable", label: "כמה נתיבים נשארים?", place: "left" }],
    tryOut: {
      prompt: "בכוונון, הורד את \"חיבור fabric A\" ל-0 (סריקה על כל הקלאסטר, שלב 4).",
      checkSrc: "(sim) => sim.fabricA === 0 && sim.rescanAll === 1 && sim.stage === 4",
      successText: "בכל host נשארו 2 נתיבים דרך vmhba2, אחד Active (I/O) ואחד Active. 2 נתיבים Dead, ו-3 ה-VMs ממשיכות לרוץ.",
    },
  },
];

let html = studioPage({
  title: (evidence.draft === true ? "טיוטה · " : "") + "אחסון ב-vCenter: מ-LUN ל-datastore ול-RDM",
  about: "vCenter · Rescan · Storage Devices · Paths · VMFS · pRDM",
  hint: process.argv.includes("--2d") ? "" : "גרירה לסיבוב · גלגלת לזום",
  sceneId: "vmware-storage",
  engine: process.argv.includes("--2d") ? "C" : "A",
  mode: buildMode(process.argv, "studio"),
  themeDefault: "light",
  variants: [
    { name: "healthy", label: "מצב תקין", defaults: { stage: 4, rescanAll: 1, fabricA: 1 } },
    { name: "partial", label: "סריקה של host אחד", defaults: { stage: 4, rescanAll: 0, fabricA: 1 } },
  ],
  controls: [
    { id: "stage", label: "שלב (0 עד 4)", min: 0, max: 4, step: 1, unit: "" },
    { id: "rescanAll", label: "סריקה על כל הקלאסטר", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
    { id: "fabricA", label: "חיבור fabric A", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
  ],
  telemetry: [
    { id: "hostsSeeing", label: "hosts see LUN", formatSrc: "(s) => s.hostsSeeing + '/3'" },
    { id: "alivePaths", label: "live paths (esx01)", formatSrc: "(s) => String(s.alivePaths)" },
    { id: "ioPaths", label: "Active (I/O)", formatSrc: "(s) => String(s.ioPaths)" },
    { id: "vmsRunning", label: "VMs running", formatSrc: "(s) => String(s.vmsRunning)" },
  ],
  evidence: evidence.draft === true ? null : evidence,
  steps: STEPS,
  voice: VOICE,
  modelSrc,
  engineBundle,
});
html = localizeHe(html, "An interactive step-by-step lesson that shows storage from the vCenter side: a three-host ESXi cluster on UCS gets two NetApp LUNs over two FC fabrics (FI and MDS), Rescan Storage, the device and its NAA in Storage Devices, the Paths tab with runtime names and Active (I/O) / Active / Dead states, a shared VMFS datastore with VMDKs of several VMs, and a physical-mode RDM for one Linux VM. The learner rescans only one host and takes fabric A down to see the effect. Hebrew text, a storage onboarding explainer.");
const net = assertOffline(html);
if (net.length) { console.error("network references:", net); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Built ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
