#!/usr/bin/env node
// Standalone HTML Studio builder for "lab-chain" (light 3D, 2D fallback).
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
const out = outArg > 0 ? resolve(process.argv[outArg + 1]) : join(HERE, "dist", "lab-chain.html");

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

const ALL = ["esx", "vm", "fabric", "ntap", "pmax", "ocp", "ipnet", "pflex", "panel", "cmd"];

const STEPS = [
  {
    step: 0,
    variant: "healthy",
    tab: "שלוש שרשראות",
    title: "שלוש השרשראות של ה-lab",
    narration:
      "ב-lab יש שלוש שרשראות מקצה לקצה. מאחור שתי שרשראות FC, מ-NetApp ומ-PowerMax, דרך MDS ודרך ה-Fabric Interconnects של UCS עד ESXi. ל-host יש vHBA אחד בכל fabric, ושני ה-fabrics נפרדים. מקדימה שרשרת IP: workers של OpenShift מקבלים volumes מ-PowerFlex דרך ה-CSI, וה-SDC בנוד מדבר ישירות עם ה-SDSים.",
    focus: null,
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 5, view: 0 },
    callouts: [{ target: "fi_mds_a", label: "שני ה-fabrics נפרדים", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 1,
    variant: "healthy",
    tab: "NetApp",
    title: "NetApp: מה בונים במערך",
    narration:
      "שרשרת NetApp מתחילה במערך. ב-HA pair יש SVM בשם svm_lab_fc עם ארבעה FC LIFs, אחד לכל node בכל fabric. לכל FC LIF יש WWPN משלו, וה-host מגיע ל-LIF ולא לפורט הפיזי. בתוך volume בשם vol_lab_ds01 יוצרים את lun_ds01: thin, עם ostype vmware. ה-LUN קיים, אבל אף host עוד לא מגיע אליו.",
    focus: ["ntap", "sec_ntap", "cmd", "panel"],
    reveal: ALL,
    camera: { preset: "ntap", zoom: 1.0 },
    sim: { stage: 1, view: 1 },
    callouts: [{ target: "r_n_svm", label: "לכל node ולכל fabric יש LIF משלו", place: "left" }],
    tryOut: null,
  },
  {
    step: 2,
    variant: "healthy",
    tab: "zoning",
    title: "הדרך: zoning ב-MDS-A וב-MDS-B",
    narration:
      "כדי שה-host יגיע למערך צריך zone. ה-FI במצב NPV לא עושה zoning: הוא רק מעביר את ה-login של ה-vHBA ל-MDS. ב-MDS-A יוצרים zone ל-vmhba-A עם פורטי המערך ב-fabric A, מפעילים את ה-zoneset ועושים zone commit. מאמתים, ורק אז fabric B. את כל זה עושים מאפס על שני ה-hosts של קלאסטר הבדיקות, שמתחילים בלי zones.",
    focus: ["fabric", "esx", "cmd", "panel", "sec_ntap", "sec_pmax"],
    reveal: ALL,
    camera: { preset: "fc", zoom: 1.0 },
    sim: { stage: 2, view: 0 },
    callouts: [{ target: "mds_b", label: "קודם fabric A, אחר כך השני", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 3,
    variant: "healthy",
    tab: "igroup",
    title: "NetApp: igroup ו-lun map",
    narration:
      "לפני ה-igroup בודקים ב-vserver fcp initiator show שה-WWPNs של ה-host מחוברים ל-LIFs. אם לא, הבעיה ב-zoning. ה-igroup הוא רשימת ה-WWPNs שמורשים לראות LUNs: כאן ה-WWPNs של vmhba-A ושל vmhba-B. lun map ממפה את lun_ds01 ל-igroup עם LUN ID 10. ה-host עוד לא רואה כלום, כי לא עשו rescan.",
    focus: ["ntap", "sec_ntap", "cmd", "panel"],
    reveal: ALL,
    camera: { preset: "ntap", zoom: 1.0 },
    sim: { stage: 3, view: 1 },
    callouts: [{ target: "r_n_map", label: "LUN ID 10", place: "left" }],
    tryOut: null,
  },
  {
    step: 4,
    variant: "healthy",
    tab: "rescan",
    title: "NetApp: rescan ו-datastore",
    narration:
      "ב-vCenter עושים Rescan Storage, ומופיע device חדש: naa.600a0980 עם 4 נתיבים. 2 מהם עוברים דרך node-01, שמחזיק את ה-LUN, והם Active (I/O). 2 עוברים דרך השותף ומסומנים Active. על ה-device יוצרים את ds_lab_ntap01, ובוחרים אותו לפי ה-NAA ולא לפי הגודל.",
    focus: ["ntap", "esx", "vm", "fabric", "sec_ntap", "cmd", "panel"],
    reveal: ALL,
    camera: { preset: "ntap", zoom: 1.0 },
    sim: { stage: 5, view: 1 },
    callouts: [{ target: "ds_ntap", label: "בוחרים לפי NAA, לא לפי גודל", place: "left" }],
    tryOut: null,
  },
  {
    step: 5,
    variant: "healthy",
    tab: "Linux VM",
    title: "ה-VM של Linux ו-pRDM",
    narration:
      "ה-VM של Linux ב-lab מקבל LUN של NetApp כ-pRDM: LUN שלם, וקובץ mapping קטן על datastore מפנה אליו. ב-Physical ה-guest רואה את ה-LUN כמעט כמו שהוא, ולכן lsblk מראה vendor של NETAPP. ל-Linux אין HBA ואין multipath: ESXi בוחר נתיב מתחתיו. הנקודה הכחולה היא כתיבה אחת, מה-VM עד ה-LIF של node-01.",
    focus: ["vm", "esx", "fabric", "ntap", "sec_ntap", "cmd", "panel"],
    reveal: ALL,
    camera: { preset: "ntap", zoom: 1.0 },
    sim: { stage: 5, view: 1 },
    callouts: [{ target: "linuxvm", label: "דיסק אחד, בלי multipath ב-Linux", place: "right" }],
    tryOut: null,
  },
  {
    step: 6,
    variant: "healthy",
    tab: "PowerMax",
    title: "PowerMax: PG, IG, SG ו-masking view",
    narration:
      "שרשרת PowerMax עוברת באותם FI ו-MDS, עם אובייקטים אחרים. PG_LAB_XX כבר קיים: 4 פורטי FA על שני directors, שניים בכל fabric. אחרי ה-zoning יוצרים IG עם שני ה-WWPNs של ה-host, SG עם device של 10GB, ו-masking view שמחבר IG, PG ו-SG. אחרי Rescan מופיע naa.60000970 עם 4 נתיבים, וכולם Active (I/O).",
    focus: ["pmax", "esx", "vm", "fabric", "sec_pmax", "cmd", "panel"],
    reveal: ALL,
    camera: { preset: "pmax", zoom: 1.0 },
    sim: { stage: 5, view: 2 },
    callouts: [{ target: "r_p_mv", label: "IG + PG + SG", place: "left" }],
    tryOut: null,
  },
  {
    step: 7,
    variant: "zoneMissing",
    tab: "zone חסר",
    title: "שבירה: zone חסר ב-fabric A",
    narration:
      "כאן ה-zone של vmhba-A לא פעיל ב-MDS-A, וכל השאר תקין. לכל מערך נשארים 2 נתיבים דרך fabric B, וה-datastores ממשיכים לעבוד. אין שגיאה גלויה, אבל אין יתירות. ב-vCenter, בלשונית Paths, רואים 2 נתיבים במקום 4. ב-MDS-A הפקודה show zoneset active לא מראה zone עם vmhba-A.",
    focus: ["fabric", "esx", "vm", "ntap", "pmax", "cmd", "panel", "sec_ntap", "sec_pmax"],
    reveal: ALL,
    camera: { preset: "fc", zoom: 1.0 },
    sim: { stage: 5, view: 0 },
    callouts: [{ target: "mds_a", label: "ה-zone של vmhba-A לא פעיל", place: "top" }],
    tryOut: {
      prompt: "בכוונון: החזר את \"יש zone ב-fabric A\" ל-1, ואז הוצא את ה-host מה-igroup של NetApp: \"ה-host ב-igroup\" ל-0. השלב נשאר 5.",
      checkSrc: "(sim) => sim.zoneA === 1 && sim.igroup === 0 && sim.stage === 5",
      successText: "ה-zoning שלם, ובכל זאת שרשרת NetApp נעצרת במערך: 0 נתיבים, וה-datastore וה-pRDM בלי נתיבים. ב-ONTAP הפקודה vserver fcp initiator show מראה שה-WWPNs מחוברים, ו-igroup show מראה שהם חסרים. PowerMax לא מושפע: 4 נתיבים.",
    },
  },
  {
    step: 8,
    variant: "healthy",
    tab: "SDC ורשת",
    title: "PowerFlex: SDC ושתי רשתות data",
    narration:
      "השרשרת השלישית עוברת ב-IP: בלי HBA, בלי MDS ובלי zoning. בכל worker רץ SDC, driver בקרנל (scini) שה-CSI מתקין. ה-SDC מדבר ישירות עם ה-SDSים, דרך שתי רשתות data. ה-MDM רץ על שלושת ה-nodes, מחזיק את המפה ולא נמצא בנתיב הדאטה. ה-SDC חייב להיות מחובר ל-MDM.",
    focus: ["ocp", "ipnet", "pflex", "sec_pflex", "cmd", "panel"],
    reveal: ALL,
    camera: { preset: "pflex", zoom: 1.0 },
    sim: { stage: 2, view: 3 },
    callouts: [{ target: "sdc", label: "מחובר ל-MDM", place: "right" }],
    tryOut: null,
  },
  {
    step: 9,
    variant: "healthy",
    tab: "PVC עד pod",
    title: "OpenShift: מ-PVC עד pod",
    narration:
      "ה-StorageClass pflex-lab-xfs עובד עם WaitForFirstConsumer, ולכן ה-PVC lab-pvc-1 נשאר Pending עד שיש pod. כשה-pod מתוזמן ל-worker, ה-CSI יוצר volume ב-PowerFlex ו-PV. נוצר VolumeAttachment, וה-CSI ממפה את ה-volume ל-SDC של הנוד. בנוד עושים mkfs ו-mount, וה-pod רץ.",
    focus: ["ocp", "ipnet", "pflex", "sec_pflex", "cmd", "panel"],
    reveal: ALL,
    camera: { preset: "pflex", zoom: 1.0 },
    sim: { stage: 5, view: 3 },
    callouts: [{ target: "r_f_va", label: "מיפוי ל-SDC של הנוד", place: "left" }],
    tryOut: null,
  },
  {
    step: 10,
    variant: "sdcDown",
    tab: "SDC מנותק",
    title: "שבירה: ה-SDC לא מחובר",
    narration:
      "עכשיו ה-SDC של worker-1 לא מחובר ל-MDM. ה-PVC Bound וה-volume קיים, אבל השרשרת נעצרת בחיבור לנוד, וה-pod נשאר ב-ContainerCreating. ב-oc describe pod רואים AttachVolume.Attach failed. בצד של PowerFlex, scli --query_all_sdc מראה שה-SDC לא מחובר, ובנוד בודקים עם drv_cfg --query_mdms.",
    focus: ["ocp", "ipnet", "pflex", "sec_pflex", "cmd", "panel"],
    reveal: ALL,
    camera: { preset: "pflex", zoom: 1.0 },
    sim: { stage: 5, view: 3 },
    callouts: [{ target: "sdc", label: "ה-SDC לא מחובר ל-MDM", place: "right" }],
    tryOut: {
      prompt: "בכוונון, חבר את ה-SDC בחזרה: \"ה-SDC מחובר\" ל-1, כשהשלב 5.",
      checkSrc: "(sim) => sim.sdc === 1 && sim.stage === 5 && sim.podRunning === true",
      successText: "ה-volume ממופה ל-SDC של הנוד, ה-VolumeAttachment ב-attached: true, ה-xfs עולה ב-mount וה-pod lab-writer רץ.",
    },
  },
  {
    step: 11,
    variant: "healthy",
    tab: "הכל ביחד",
    title: "שלוש שרשראות, אותו סדר",
    narration:
      "בכל שרשרת צריך שלושה דברים. דרך: zone ב-MDS, או SDC שמחובר ל-MDM. זהות: WWPN של ה-vHBA, או GUID של ה-SDC. הרשאה במערך: igroup עם lun map, masking view, או מיפוי volume ל-SDC. בתקלה הולכים לאורך השרשרת לפי הסדר, ובכל תחנה בודקים בכלי שלה: vCenter, ה-MDS, המערך, או oc ו-scli.",
    focus: null,
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 5, view: 0 },
    callouts: [{ target: "mid", label: "אותו סדר בכל שרשרת", place: "right" }],
    tryOut: null,
  },
];

let html = studioPage({
  title: (evidence.draft === true ? "טיוטה · " : "") + "שרשראות ה-lab מקצה לקצה",
  about: "NetApp · PowerMax · MDS · UCS · ESXi · PowerFlex CSI · OpenShift",
  hint: process.argv.includes("--2d") ? "" : "גרירה לסיבוב · גלגלת לזום",
  sceneId: "lab-chain",
  engine: process.argv.includes("--2d") ? "C" : "A",
  mode: buildMode(process.argv, "studio"),
  themeDefault: "light",
  variants: [
    { name: "healthy", label: "הכל תקין", defaults: { stage: 5, zoneA: 1, igroup: 1, sdc: 1 } },
    { name: "zoneMissing", label: "חסר zone ב-fabric A", defaults: { stage: 5, zoneA: 0, igroup: 1, sdc: 1 } },
    { name: "sdcDown", label: "SDC לא מחובר", defaults: { stage: 5, zoneA: 1, igroup: 1, sdc: 0 } },
  ],
  controls: [
    { id: "stage", label: "שלב בשרשרת (0 עד 5)", min: 0, max: 5, step: 1, unit: "" },
    { id: "zoneA", label: "יש zone ב-fabric A", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
    { id: "igroup", label: "ה-host ב-igroup", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
    { id: "sdc", label: "ה-SDC מחובר", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
  ],
  telemetry: [
    { id: "ntapCount", label: "NetApp paths", formatSrc: "(s) => String(s.ntapCount)" },
    { id: "pmaxCount", label: "PowerMax paths", formatSrc: "(s) => String(s.pmaxCount)" },
    { id: "podPhase", label: "pod", formatSrc: "(s) => s.podPhase" },
  ],
  evidence: evidence.draft === true ? null : evidence,
  steps: STEPS,
  voice: VOICE,
  modelSrc,
  engineBundle,
});
html = localizeHe(html, "An interactive step-by-step capstone lesson on the three end-to-end storage chains of a lab: NetApp ONTAP and PowerMax over Fibre Channel through Cisco MDS fabrics and UCS Fabric Interconnects to ESXi datastores and a Linux VM with a physical RDM, and PowerFlex over IP to OpenShift workers through the PowerFlex CSI driver (StorageClass, PVC, PV, VolumeAttachment, SDC). The learner follows one I/O end to end and breaks a zone, an igroup or the SDC connection to see where each chain stops. Hebrew text, a storage onboarding explainer.");
const net = assertOffline(html);
if (net.length) { console.error("network references:", net); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Built ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
