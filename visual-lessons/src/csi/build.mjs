#!/usr/bin/env node
// Standalone HTML Studio builder for "csi-openshift" (light 3D, Engine A; --2d builds the Engine C fallback).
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
const out = outArg > 0 ? resolve(process.argv[outArg + 1]) : join(HERE, "dist", "csi-openshift.html");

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

const ALL = ["k8s", "array", "cluster", "ctrl", "node", "net", "pflex", "cmd"];
const TRIDENT_VIEW = ["k8s", "array", "cluster", "ctrl", "node", "net", "ontap", "cmd"];

const STEPS = [
  {
    step: 0,
    tab: "המסלול",
    title: "PVC אחד, מהבקשה עד פוד שרץ",
    narration:
      "נעקוב אחרי PVC אחד בקלאסטר ה-lab, שיש בו רק את ה-CSI של PowerFlex. ל-OpenShift יש control plane של 3 נודים ו-workers. על כל worker רץ ה-node plugin של ה-CSI (פוד של DaemonSet), ועל אחד מהם רץ ה-controller plugin (פוד של Deployment). ב-worker07 רץ גם ה-SDC, ה-driver של PowerFlex שמציג volume כדיסק מקומי ומדבר ברשת IP עם ה-SDSים. בפאנל מימין כל האובייקטים, ובשורה למטה מה מריצים בכל שלב.",
    focus: null,
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 8 },
    callouts: [{ target: "sdc", label: "ה-SDC של worker07", place: "bottom" }],
    tryOut: null,
  },
  {
    step: 1,
    tab: "StorageClass",
    title: "שלב 0: ה-StorageClass כבר קיים",
    narration:
      "הכל מתחיל ב-StorageClass שאנחנו, צוות האחסון, יצרנו מראש: pflex-sp1-xfs. השדה provisioner: csi-vxflexos.dellemc.com אומר איזה CSI driver יוצר את ה-volumes. ה-parameters אומרים מאיזה pool (sp1 ב-pd1) ואיזה filesystem (xfs). השדה volumeBindingMode: WaitForFirstConsumer אומר: לא ליצור volume עד שיש פוד שמשתמש בו. בודקים עם oc get sc.",
    focus: ["sc", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 0 },
    callouts: [{ target: "sc", label: "השדות provisioner ו-volumeBindingMode", place: "left" }],
    tryOut: null,
  },
  {
    step: 2,
    tab: "PVC",
    title: "שלב 1: PVC נוצר ונשאר Pending",
    narration:
      "האפליקציה יוצרת PVC בשם data, בקשה ל-volume מה-StorageClass הזה. בגלל WaitForFirstConsumer ה-PVC נשאר Pending, וב-oc describe pvc רואים שהוא מחכה לפוד הראשון שישתמש בו (waiting for first consumer). זה תקין: עוד אין פוד שמשתמש בו, ולכן במערך עוד לא נוצר כלום.",
    focus: ["pvc", "sc", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 1 },
    callouts: [{ target: "pvc", label: "כאן Pending הוא תקין", place: "left" }],
    tryOut: null,
  },
  {
    step: 3,
    tab: "בחירת נוד",
    title: "שלב 2: הפוד נוצר וה-scheduler בוחר worker07",
    narration:
      "נוצר הפוד db-0, שמשתמש ב-PVC. ה-scheduler בוחר לו נוד, worker07, ורושם את הבחירה על ה-PVC ב-annotation בשם volume.kubernetes.io/selected-node. הפוד עדיין Pending, כי ה-volume שלו עוד לא קיים. עכשיו ה-provisioner יודע לאיזה נוד ה-volume מיועד, ויוצר אותו במערכת שה-SDC של הנוד הזה רואה.",
    focus: ["pod", "pvc", "cp", "pod3d", "worker07", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 2 },
    callouts: [{ target: "pod", label: "נבחר הנוד worker07", place: "left" }],
    tryOut: null,
  },
  {
    step: 4,
    tab: "CreateVolume",
    title: "שלב 3: CreateVolume יוצר volume ב-PowerFlex",
    narration:
      "ה-external-provisioner, ה-container בשם provisioner בפוד של ה-controller, רואה PVC שנבחר לו נוד וקורא ל-CreateVolume של ה-driver. רק ה-driver מכיר את PowerFlex: הוא שולח REST ל-PFMP, ונוצר volume חדש ב-sp1 של pd1. ה-volume עוד לא ממופה לאף SDC. רואים אותו ב-PowerFlex Manager, או עם הפקודה scli --query_volume שבשורה למטה.",
    focus: ["ctrl", "rest", "pfmp", "sds", "avol", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 3 },
    callouts: [{ target: "avol", label: "נוצר במערך, עוד לא ממופה", place: "left" }],
    tryOut: null,
  },
  {
    step: 5,
    tab: "PV",
    title: "שלב 4: נוצר PV וה-PVC עובר ל-Bound",
    narration:
      "אחרי שה-volume נוצר, ה-provisioner יוצר PV. ב-volumeHandle של ה-PV כתובים ה-systemID וה-volumeID של ה-volume ב-PowerFlex, וכך מוצאים אותו במערך. ה-PV נקשר ל-PVC, וה-PVC עובר ל-Bound.",
    focus: ["pv", "pvc", "avol", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 4 },
    callouts: [{ target: "pv", label: "ה-volumeHandle מוביל למערך", place: "left" }],
    tryOut: null,
  },
  {
    step: 6,
    tab: "VolumeAttachment",
    title: "שלב 5: Kubernetes יוצר VolumeAttachment",
    narration:
      "עכשיו הפוד משויך ל-worker07 ונמצא ב-ContainerCreating. ה-attach/detach controller, שרץ ב-kube-controller-manager ב-control plane, יוצר VolumeAttachment: ה-PV הזה ל-worker07, עם attacher csi-vxflexos.dellemc.com. בהתחלה attached=false. שימו לב: לא ה-attacher של ה-CSI יוצר את ה-VolumeAttachment. הוא רק מטפל בו, בשלב הבא.",
    focus: ["va", "pod", "cp", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 5 },
    callouts: [{ target: "va", label: "attached=false", place: "left" }],
    tryOut: null,
  },
  {
    step: 7,
    tab: "ControllerPublish",
    title: "שלב 6: ControllerPublishVolume ממפה ל-SDC",
    narration:
      "ה-external-attacher, ה-container בשם attacher, רואה את ה-VolumeAttachment וקורא ל-ControllerPublishVolume. ה-driver ממפה ב-PowerFlex את ה-volume ל-SDC של worker07. איך הוא יודע איזה SDC? ב-CSINode של worker07 שמור ה-nodeID של ה-driver, וזה ה-GUID של ה-SDC. אחרי המיפוי ה-attacher מסמן attached=true.",
    focus: ["va", "csinode", "amap", "asdc", "ctrl", "rest", "pfmp", "sdc", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 6 },
    callouts: [{ target: "amap", label: "מיפוי ל-SDC לפי ה-GUID", place: "left" }],
    tryOut: null,
  },
  {
    step: 8,
    variant: "pflex",
    tab: "NodeStage",
    title: "שלבים 7 ו-8: NodeStage, NodePublish והפוד רץ",
    narration:
      "ה-kubelet ב-worker07 קורא ל-node plugin. ב-NodeStageVolume ה-SDC כבר רואה את ה-volume, ומופיע בנוד device בשם scinia שמייצג אותו. בפעם הראשונה ה-driver עושה mkfs xfs ו-mount לתיקיית globalmount. ב-NodePublishVolume הוא עושה bind mount לתיקייה של הפוד, והפוד עובר ל-Running. מעכשיו ה-I/O עובר מה-SDC ברשת ישירות ל-SDSים.",
    focus: ["node", "worker07", "net", "sds", "pod", "cmd"],
    reveal: ALL,
    camera: { preset: "worker", zoom: 1.0 },
    sim: { stage: 8 },
    callouts: [{ target: "sdc", label: "ה-device מה-SDC", place: "right" }],
    tryOut: {
      prompt: "בכוונון: העבר את volumeMode ל-Block (1), כשה-SDC מחובר והמחזור בשלב 8, וקרא מה השתנה בשורת הפקודה.",
      checkSrc: "(sim) => sim.block === 1 && sim.stage === 8 && sim.sdc === 1 && sim.trident === false",
      successText: "ב-Block אין mkfs ואין file system. הפוד מקבל את ה-device עצמו ב-devicePath, דרך bind mount. ככה עובדים DBs ו-KubeVirt.",
    },
  },
  {
    step: 9,
    variant: "sdcdown",
    tab: "SDC לא מחובר",
    title: "תקלה: ה-SDC של worker07 לא מחובר",
    narration:
      "כאן ה-SDC של worker07 לא מחובר ל-MDM. ה-VolumeAttachment נוצר, אבל ControllerPublish נכשל ולא נוצר מיפוי ל-SDC. הפוד תקוע ב-ContainerCreating, וב-oc describe pod מופיע FailedAttachVolume עם AttachVolume.Attach failed. בודקים את ה-SDC עם scli --query_all_sdc, או ב-PowerFlex Manager. ב-restricted SDC mode, SDC חדש צריך גם אישור לפי ה-GUID שלו.",
    focus: ["va", "pod", "amap", "asdc", "sdc", "ctrl", "pod3d", "worker07", "w_worker07", "cmd"],
    reveal: ALL,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 8 },
    callouts: [{ target: "va", label: "attached=false", place: "left" }],
    tryOut: {
      prompt: "חבר את ה-SDC: בכוונון, קבע את המתג של חיבור ה-SDC ל-1, והשאר את המחזור בשלב 8.",
      checkSrc: "(sim) => sim.sdc === 1 && sim.stage === 8 && sim.trident === false",
      successText: "ה-map ל-SDC מצליח וה-VolumeAttachment עובר ל-attached=true. אחריו NodeStage ו-NodePublish, והפוד Running.",
    },
  },
  {
    step: 10,
    variant: "trident",
    tab: "Trident",
    title: "בייצור: אותו סדר עם Trident ב-NVMe/TCP",
    narration:
      "בקלאסטרי הייצור יש גם Trident, ה-CSI של NetApp, מול ONTAP ב-NVMe/TCP. אין לו lab, ולכן בו רק מסתכלים. הסדר זהה, וההבדל הוא במערך: CreateVolume יוצר FlexVol ובתוכו namespace, וב-ControllerPublish ה-host NQN של worker07 נרשם ב-subsystem וה-namespace ממופה אליו, במקום map ל-SDC. ב-NodeStage הנוד מתחבר ב-NVMe/TCP לכל LIF. אין כאן SDC, FC או zoning.",
    focus: null,
    reveal: TRIDENT_VIEW,
    camera: { preset: "overview", zoom: 1.0 },
    sim: { stage: 8 },
    callouts: [{ target: "amap", label: "ה-host NQN נרשם ב-subsystem", place: "left" }],
    tryOut: null,
  },
];

let html = studioPage({
  title: (evidence.draft === true ? "טיוטה · " : "") + "איך CSI נותן volume לפוד",
  about: "OpenShift · StorageClass · PVC · PV · VolumeAttachment · CSI PowerFlex · Trident",
  hint: process.argv.includes("--2d") ? "" : "גרירה לסיבוב · גלגלת לזום",
  sceneId: "csi-openshift",
  engine: process.argv.includes("--2d") ? "C" : "A",
  mode: buildMode(process.argv, "studio"),
  themeDefault: "light",
  variants: [
    { name: "pflex", label: "CSI PowerFlex · lab", defaults: { stage: 8, sdc: 1, block: 0 } },
    { name: "sdcdown", label: "SDC לא מחובר", defaults: { stage: 8, sdc: 0, block: 0 } },
    { name: "trident", label: "Trident · ייצור", defaults: { stage: 8, sdc: 1, block: 0 } },
  ],
  controls: [
    { id: "stage", label: "שלב בסדר האובייקטים (0 עד 8)", min: 0, max: 8, step: 1, unit: "" },
    { id: "sdc", label: "SDC של worker07 מחובר", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
    { id: "block", label: "volumeMode Block", min: 0, max: 1, step: 1, unit: "", values: [0, 1] },
  ],
  telemetry: [
    { id: "pvcStatus", label: "PVC", formatSrc: "(s) => s.pvcStatus" },
    { id: "podStatus", label: "Pod", formatSrc: "(s) => s.podStatus" },
    { id: "vaAttached", label: "attached", formatSrc: "(s) => s.vaAttached" },
  ],
  evidence: evidence.draft === true ? null : evidence,
  steps: STEPS,
  voice: VOICE,
  modelSrc,
  engineBundle,
});
html = localizeHe(html, "An interactive step-by-step lesson in light 3D that follows one PersistentVolumeClaim on OpenShift in the real order of objects: StorageClass with WaitForFirstConsumer, PVC Pending, the scheduler picking a worker, CreateVolume creating a PowerFlex volume, the PV, the VolumeAttachment from the attach/detach controller, ControllerPublishVolume mapping the volume to the worker SDC, NodeStage and NodePublish. The learner switches to raw block, disconnects the SDC to see FailedAttachVolume, and compares NetApp Trident over NVMe/TCP. Hebrew text, a storage onboarding explainer.");
const net = assertOffline(html);
if (net.length) { console.error("network references:", net); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Built ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
