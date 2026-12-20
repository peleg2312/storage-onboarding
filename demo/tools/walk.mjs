// Real-browser walkthrough of the demo page: every screen for each role, the main flows, light and dark.
//   node tools/walk.mjs http://127.0.0.1:8500/ /tmp/demotest/shots
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import fs from "fs";

const BASE = process.argv[2], OUT = process.argv[3];
fs.mkdirSync(OUT, {recursive: true});
const problems = [];
let checks = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(ok, what) { checks++; if (!ok) { problems.push(what); console.log("FAIL " + what); } }

const browser = await puppeteer.launch({executablePath: await chromium.executablePath(), args: [...chromium.args, "--no-sandbox"], headless: true});
const page = await browser.newPage();
await page.setViewport({width: 1280, height: 860});
page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error") problems.push("console: " + m.text()); });
page.on("requestfailed", (r) => problems.push("requestfailed: " + r.url()));
page.on("request", (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith("data:")) problems.push("outside request: " + u); });

const $t = (sel) => page.$eval(sel, (e) => e.innerText).catch(() => "");
const api = (m, p, b) => page.evaluate((m, p, b) => DemoBackend.handle(m, p, b ? JSON.stringify(b) : "").then((r) => r), m, p, b);
async function settle() { await sleep(350); await page.waitForFunction(() => !document.querySelector("#view .loading, #view .skeleton"), {timeout: 8000}).catch(() => problems.push("still loading: " + page.url())); }
async function go(hash, shot) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await settle();
  const bad = await page.evaluate(() => {
    const v = document.querySelector("#view"); if (!v) return "no view";
    const t = v.innerText;
    if (/לא מצאנו|אין לך גישה|העמוד לא נמצא|השרת לא זמין|שגיאה/.test(t.slice(0, 400))) return t.slice(0, 200);
    if (v.querySelector(".alert.bad")) return "alert.bad: " + v.querySelector(".alert.bad").innerText.slice(0, 160);
    return "";
  });
  check(!bad, hash + " renders (" + bad + ")");
  if (shot) await page.screenshot({path: `${OUT}/${shot}.png`, fullPage: false});
}
async function role(r, username) {
  if (username) await page.evaluate((u) => { const s = document.querySelector("#demobar [data-trainee]"); }, username);
  await page.click(`#demobar [data-role=${r}]`);
  await settle();
  if (username) { await page.select("#demobar [data-trainee]", username); await settle(); }
}

/* run an API call as another user, then go back to whoever the page was signed in as */
async function apiAs(user, m, p, b) {
  return page.evaluate(async (user, m, p, b) => {
    const was = DemoBackend.currentUser();
    DemoBackend.loginAs(user);
    try { return await DemoBackend.handle(m, p, b ? JSON.stringify(b) : ""); } finally { if (was) DemoBackend.loginAs(was.username); }
  }, user, m, p, b);
}
/* submit and approve every exam of a trainee through the API, in course order */
async function passExams(user) {
  const ids = (await apiAs(user, "GET", "/api/my")).json.exams.filter((e) => !e.passed).map((e) => e.id);
  for (const id of ids) {
    const s = await apiAs(user, "POST", "/api/submissions", {task_id: id, body: "מוכן לבוחן"});
    const r = s.status === 200 ? await apiAs("admin", "POST", "/api/submissions/" + s.json.id + "/review", {decision: "approved", comment: "עבר", score: 5}) : s;
    check(r.status === 200, "exam " + id + " passed for " + user + " (" + r.status + ")");
  }
}

await page.goto(BASE, {waitUntil: "networkidle0"});
await settle();
check(await page.$("#demobar") !== null, "demo bar shown");
const who = await page.evaluate(() => DemoBackend.currentUser());
check(who && who.username === "admin" && who.display_name === "דנה לוי", "first visit opens as the חופף (" + JSON.stringify(who) + ")");
const barRoles = await page.$$eval("#demobar [data-role]", (bs) => bs.map((b) => b.dataset.role + ":" + b.textContent.trim()));
check(JSON.stringify(barRoles) === JSON.stringify(["trainee:נחפף", "admin:חופף"]), "the demo bar has two roles (" + barRoles.join(", ") + ")");
check(!/מנטור|מנהל מערכת|dana/.test(await $t("#demobar")), "the demo bar names no third role");
await page.screenshot({path: `${OUT}/01-manager-home.png`});

// ---- the manager's screens
const q = (await api("GET", "/api/manager/queue")).json;
const queue = q.items;
check(Array.isArray(queue) && queue.length >= 3, "review queue has pending submissions (" + (queue && queue.length) + ")");
check(queue.some((s) => s.kind === "exam"), "the queue holds a pending exam");
check((await api("GET", "/api/mentor/queue")).status === 404, "the old mentor routes are gone");
await go("#/reviews", "02-manager-reviews");
check(await page.$$eval("#ql .li", (ls) => ls.some((l) => l.querySelector(".gdk.exam"))), "the review list marks the exam");
const ov = (await api("GET", "/api/manager/overview")).json;
const trainees = ov.trainees;
check(trainees.length === 4 && trainees.some((t) => t.flag === "behind"), "four trainees, someone is flagged behind");
const uriRow = trainees.find((t) => t.user.username === "uri");
check(uriRow && uriRow.flag === "behind", "uri is the one behind (" + (uriRow && uriRow.flag) + ")");
const noamRow = trainees.find((t) => t.user.username === "noam");
check(noamRow && noamRow.exams && noamRow.exams.passed === 3, "noam passed the three MDS parts (" + JSON.stringify(noamRow && noamRow.exams) + ")");
await go("#/trainee/" + noamRow.user.id, "04-manager-trainee");
const exCard = await page.evaluate(() => { const h = [...document.querySelectorAll("#view section.card h2")].find((x) => x.textContent === "בחנים"); return h ? h.closest("section").innerText : ""; });
check(/3 מתוך 11 עברו/.test(exCard) && /מבחן MDS/.test(exCard), "the trainee page lists the exam parts (" + exCard.slice(0, 80).replace(/\n/g, " ") + ")");
await go("#/trainee/" + uriRow.user.id);
await go("#/users", "05-manager-users");
await go("#/gameday", "06-gameday");
const runs = (await api("GET", "/api/gameday/runs")).json;
const runList = runs.items;
if (Array.isArray(runList) && runList.length) await go("#/run/" + runList[0].id, "07-gameday-run");
await go("#/notifications");
await go("#/course?user=" + noamRow.user.id);
check((await page.$$("#view .locked")).length > 0, "the manager sees which chapters are still locked for the trainee");
check(/שבוע 3/.test(await $t("#view")) && !/שלב 3/.test(await $t("#view")), "the manager still sees weeks on the trainee's course");
await go("#/course");
check(/עשרה שבועות/.test(await $t("#view h1")) && /שבוע 1/.test(await $t("#view")), "the manager's own course counts weeks (" + (await $t("#view h1")).slice(0, 60) + ")");
await go("#/trainee/" + noamRow.user.id);
check(/שבוע/.test(await $t("#view")), "the manager's trainee page shows weeks");

// ---- review flow through the UI: return the first pending task (not the exam) with a comment
const first = queue.find((s) => s.kind !== "exam");
await go("#/review/" + first.id, "03-manager-review");
const hasSeg = await page.$("[data-d=needs_work]");
check(!!hasSeg, "review form has approve / return buttons");
if (hasSeg) {
  await page.click("[data-d=needs_work]");
  const ta = await page.$("#rv textarea");
  check(!!ta, "decision form has a feedback box");
  if (ta) await ta.type("צריך להוסיף את הפלט של multipath -ll אחרי ה-rescan, ולהסביר למה יש 4 נתיבים.");
  await page.click("#rv button[type=submit]");
  await settle(); await sleep(400);
  const st = (await api("GET", "/api/submissions/" + first.id)).json;
  check(st.status === "needs_work", "returned for fixes through the UI (status " + st.status + ")");
}

// ---- trainee screens (נועם)
await role("trainee");
let me = await page.evaluate(() => DemoBackend.currentUser());
check(me && me.username === "noam", "switched to a נחפף (" + (me && me.username) + ")");
check((await page.$$("#toasts .toast")).length === 0, "switching to the trainee leaves no toast of the manager's");
await go("#/", "10-trainee-home");
/* a trainee sees stages, never weeks, dates of the plan or reading times ("SANset GameDay שבוע N" is a content name) */
const WEEK_WORDS = /(?<!GameDay )שבוע|שבועות|דק׳|לפי לוח הזמנים|לפי התוכנית|להדביק את הקצב/;
async function noWeekWords(what) {
  // titles of chapters and tasks are content names (a task may be called "...השבוע"); the rest is the app's own wording
  const t = await page.evaluate(() => {
    let x = document.querySelector("#view").innerText;
    const names = window.ONB_CONTENT.chapters.map((c) => c.title).concat(window.ONB_CONTENT.tasks.map((k) => k.title))
      .filter((n) => /שבוע/.test(n)).sort((a, b) => b.length - a.length);
    names.forEach((n) => { x = x.split(n).join("[content title]"); });
    return x;
  });
  const m = t.match(WEEK_WORDS);
  check(!m, what + " has no week or time words" + (m ? " (" + t.slice(Math.max(0, m.index - 50), m.index + 30).replace(/\n/g, " ") + ")" : ""));
}
await noWeekWords("noam's home");
check(/שלב 3/.test(await $t("#view")), "noam's home names his stage");
await go("#/course");
await noWeekWords("noam's course");
check(/10 שלבים/.test(await $t("#view h1")), "the trainee's course counts stages (" + (await $t("#view h1")).slice(0, 60) + ")");
for (const u of ["yael", "uri", "omer"]) {
  await page.select("#demobar [data-trainee]", u); await settle();
  await go("#/"); await noWeekWords(u + "'s home");
  await go("#/course"); await noWeekWords(u + "'s course");
}
await page.select("#demobar [data-trainee]", "noam"); await settle();
// plan order: kupa, SANset and PaaS sit late on the page but in stage 2, monitoring and processes in stage 4: open after MDS
const noamOl = (await api("GET", "/api/outline")).json;
check(["kupa", "sanset", "paas", "monitoring", "processes", "vmware", "pmax-family"].every((c) => !noamOl.locked[c]), "noam (passed MDS): the early-stage chapters late on the page are open");
check(["ontap-family", "databases", "journey"].every((c) => noamOl.locked[c] && noamOl.locked[c].exam_chapter === "pmax-exam"), "the chapters after the PowerMax exam in the plan are locked");
await go("#/ch/kupa", "12b-trainee-kupa-open");
check(!/הפרק עדיין נעול/.test(await $t("#view")) && !!(await page.$("#view .content, #view article")), "kupa opens for noam");
const kupaMeta = await $t("#view .chmeta");
check(/שלב 2/.test(kupaMeta) && !WEEK_WORDS.test(kupaMeta), "the chapter's line says its stage, no week or reading time (" + kupaMeta.replace(/\n/g, " ").slice(0, 80) + ")");
await page.evaluate((h) => { location.hash = h; }, "#/ch/ontap-family"); await settle();
const pmaxLock = await $t("#view");
check(/הפרק עדיין נעול\. הוא נפתח אחרי שהחופף מאשר את 2 החלקים של "מבחן PowerMax"\. החלק הבא להגשה: "חלק 1: מעשי ב-lab"\./.test(pmaxLock),
      "a chapter after the PowerMax exam names its two parts and the next one (" + pmaxLock.slice(0, 160).replace(/\n/g, " ") + ")");
await page.screenshot({path: `${OUT}/19b-trainee-locked-pmax.png`});
await go("#/");
const outline = (await api("GET", "/api/outline")).json;
const ch = outline.chapters[0];
await go("#/course", "11-trainee-course");
await go("#/ch/" + encodeURIComponent(ch.id), "12-trainee-chapter");
const content = await page.evaluate(() => window.ONB_CONTENT.tasks.map((t) => ({id: t.id, hints: (t.hints || []).length, chapter: t.chapter_id, kind: t.kind})));
const opened = (ol) => (t) => t.kind === "task" && !(ol.locked || {})[t.chapter] && !(ol.status || {})[t.id];
const task = content.find(opened(outline));
await go("#/task/" + encodeURIComponent(task.id), "13-trainee-task");
const sel = "#task-" + task.id.replace(/([^\w-])/g, "\\$1");
const card = await page.$(sel);
check(!!card, "task card on the page");
const ta = card && await card.$("form textarea");
check(!!ta, "task has an answer box");
if (ta) {
  await ta.type("בדקתי עם multipath -ll: יש 4 נתיבים פעילים, 2 בכל fabric. הפלט מצורף.");
  const input = await card.$("form input[type=file]");
  fs.writeFileSync("/tmp/demotest/output.txt", "mpatha (360000970000197900123533030303141) dm-2 EMC,SYMMETRIX\nsize=50G features='0' hwhandler='0' wp=rw\n`-+- policy='service-time 0' prio=1 status=active\n  |- 1:0:0:1 sdb 8:16 active ready running\n  |- 1:0:1:1 sdc 8:32 active ready running\n  |- 2:0:0:1 sdd 8:48 active ready running\n  `- 2:0:1:1 sde 8:64 active ready running\n");
  if (input) { await input.uploadFile("/tmp/demotest/output.txt"); await sleep(600); }
  await page.screenshot({path: `${OUT}/14-trainee-submit.png`});
  await (await card.$("form button[type=submit]")).click();
  await settle(); await sleep(500);
}
const subs = (await api("GET", "/api/submissions")).json;
const mine = subs.items.find((s) => s.task_id === task.id);
check(!!mine, "submission saved");
await go("#/my", "15-trainee-my");
if (mine) await go("#/sub/" + mine.id, "16-trainee-sub");
const drills = (await api("GET", "/api/drills")).json;
const dl = drills.items;
if (Array.isArray(dl) && dl.length) await go("#/drill/" + dl[0].id, "17-trainee-drill");
await go("#/notifications");

// ---- the חופף sees the new submission, opens the file, approves it
await role("admin");
const q2 = (await api("GET", "/api/manager/queue")).json;
const pend = q2.items.find((s) => mine && s.id === mine.id);
check(!!pend, "new submission reaches the review queue");
if (pend) {
  await go("#/review/" + pend.id);
  const fileLink = await page.$('a.file[href^="/api/files/"]');
  check(!!fileLink, "submission shows its file");
  if (fileLink) {
    await fileLink.click(); await sleep(400);
    const shown = await page.$eval(".modal pre", (e) => e.innerText).catch(() => "");
    check(/mpatha/.test(shown), "file opens in a dialog with its text");
    await page.screenshot({path: `${OUT}/08-manager-file.png`});
    await page.click(".modal [data-close]"); await sleep(200);
  }
  await page.click("[data-d=approved]");
  await page.click("#rv button[type=submit]");
  await settle(); await sleep(400);
  const st = (await api("GET", "/api/submissions/" + pend.id)).json;
  check(st.status === "approved", "approved through the UI (" + st.status + ")");
}

// ---- exams through the screen: אורי is stopped before the MDS exam, which has three parts
await role("trainee");
await page.select("#demobar [data-trainee]", "uri"); await settle();
check((await page.evaluate(() => DemoBackend.currentUser().username)) === "uri", "picked uri");
const gateTxt = await $t("#view .alert");
check(/פרקים נעולים עד מבחן MDS/.test(gateTxt) && /יש בו 3 חלקים/.test(gateTxt) && /החלק הבא: מבחן מעשי: host חדש מאפס, עם תקלה/.test(gateTxt),
      "uri's home names the exam, its three parts and the next one to send (" + gateTxt.slice(0, 140).replace(/\n/g, " ") + ")");
await page.screenshot({path: `${OUT}/18-trainee-exam-gate.png`});
const uriOl = (await api("GET", "/api/outline")).json;
const lockedIds = Object.keys(uriOl.locked);
const afterMds = uriOl.chapters.filter((c) => uriOl.locked[c.id] && uriOl.locked[c.id].exam_chapter === "mds-exam").sort((a, b) => a.ord - b.ord)[0];
check(lockedIds.length > 10 && afterMds && afterMds.id === "vmware", "chapters after the MDS exam are locked for uri (" + lockedIds.length + ", first " + (afterMds && afterMds.id) + ")");
check(Object.values(uriOl.locked).every((l) => l.exam_chapter === "mds-exam" && l.exam_parts === 3), "every locked chapter names the earliest exam, the MDS one");
await go("#/course");
check(await page.$$eval("#view .li.locked", (ls) => ls.length > 0 && ls.every((l) => l.tagName !== "A")), "the course list shows locked chapters without a link");
await page.evaluate((h) => { location.hash = h; }, "#/ch/" + encodeURIComponent(afterMds.id)); await settle();
const lockedTxt = await $t("#view");
check(/הפרק עדיין נעול/.test(lockedTxt) && /3 החלקים של "מבחן MDS"/.test(lockedTxt), "opening a locked chapter says it is locked until the three parts pass");
await page.screenshot({path: `${OUT}/19-trainee-locked-chapter.png`});
const toExam = await page.$('#view a[href="#/task/mds-exam-1"]');
check(!!toExam, "the locked page links to the first part");
if (toExam) { await toExam.click(); await settle(); }
const exHash = await page.evaluate(() => location.hash);
check(/^#\/(task\/mds-exam-1|ch\/mds-exam\?task=mds-exam-1)$/.test(exHash), "the link opens the exam part (" + exHash + ")");
check(await page.$eval("#task-mds-exam-1", (c) => !!c.querySelector(".gdk.exam") && /זה בוחן שהחופף בודק/.test(c.innerText)).catch(() => false), "the exam card is marked as an exam");
await page.screenshot({path: `${OUT}/24-trainee-exam.png`});
const PARTS = {"mds-exam-1": "המעשי עם דנה: חשפתי את esx-lab03 בשני ה-fabrics, מצאתי alias שגוי ב-A ותיקנתי. 4 נתיבים בסוף.",
               "mds-exam-2": "בעל פה: עברנו על כל הרשימה. ציירתי את ה-activate ואת ההבדל בין FLOGI ל-FCNS.",
               "mds-exam-3": "חקירה בקריאה בלבד: fc3/14, slow drain של שרת הגיבוי בלילה, בשני ה-fabrics. המלצה לצוות המחשוב."};
const exSubs = {};
for (const [id, text] of Object.entries(PARTS)) {
  await go("#/task/" + id);
  const sel = "#task-" + id;
  check(await page.$eval(sel, (c) => !!c.querySelector(".gdk.exam")).catch(() => false), id + ": marked as an exam part");
  await page.type(sel + " form textarea", text);
  await page.click(sel + " form button[type=submit]"); await settle(); await sleep(400);
  exSubs[id] = (await api("GET", "/api/submissions")).json.items.find((s) => s.task_id === id);
  check(exSubs[id] && exSubs[id].status === "pending", id + ": submitted through the screen");
  if (id === "mds-exam-1") {
    await go("#/");
    check(/החלק הבא: מבחן בעל פה/.test(await $t("#view .alert")), "after the first part, home names the next part");
  }
}
await go("#/");
const sentTxt = await $t("#view .alert");
check(/כל החלקים הוגשו ומחכים לחופף/.test(sentTxt), "after the last part, home says all parts wait for the חופף (" + sentTxt.slice(0, 120).replace(/\n/g, " ") + ")");
check((await api("GET", "/api/chapter/" + encodeURIComponent(afterMds.id))).status === 403, "the chapter stays locked until the parts are approved");
await role("admin");
await go("#/reviews");
check(await page.$$eval("#ql a", (as, ids) => ids.every((id) => as.some((a) => a.getAttribute("href") === "#/review/" + id && a.querySelector(".gdk.exam"))),
      Object.values(exSubs).map((s) => s.id)).catch(() => false), "the three new parts are in the review list, marked as exams");
let firstReview = true;
for (const [id, s] of Object.entries(exSubs)) {
  await go("#/review/" + s.id, firstReview ? "25-manager-exam-review" : null);
  if (firstReview) check(/אישור פותח לנחפף את הפרקים שאחריו/.test(await $t("#view")), "the review says approving opens the next chapters");
  await page.click("[data-d=approved]");
  await page.type("#rv textarea", "עבר. מסודר ומדויק.");
  await page.click('#rv [data-s="5"]');
  await page.click("#rv button[type=submit]"); await settle(); await sleep(400);
  check((await api("GET", "/api/submissions/" + s.id)).json.status === "approved", id + ": approved through the UI");
  if (firstReview) {
    const still = await apiAs("uri", "GET", "/api/chapter/" + encodeURIComponent(afterMds.id));
    check(still.status === 403 && /2 החלקים/.test(still.json.error), "one part approved: still locked, two parts left (" + (still.json.error || "").slice(0, 80) + ")");
  }
  firstReview = false;
}
await go("#/trainee/" + uriRow.user.id);
check(/3 מתוך 11 עברו/.test(await $t("#view")), "uri's page counts the passed parts");
await role("trainee"); await page.select("#demobar [data-trainee]", "uri"); await settle();
const notesUri = (await api("GET", "/api/notifications")).json.items;
check(notesUri.some((n) => /עברת את הבוחן: חקירה בייצור/.test(n.text)), "uri is told the exam passed");
await go("#/ch/" + encodeURIComponent(afterMds.id), "26-trainee-unlocked-chapter");
check(!/הפרק עדיין נעול/.test(await $t("#view")), "the next chapter opens after the last part is approved");
await go("#/");
check(/מבחן PowerMax/.test(await $t("#view .alert")) && /2 חלקים/.test(await $t("#view .alert")), "the next gate is the PowerMax exam, two parts");
// the part up to the examiner is an ordinary task, and never gates
await go("#/ch/pmax-exam");
check(await page.$eval("#task-pmax-exam-3", (c) => !c.querySelector(".gdk.exam")).catch(() => false) &&
      await page.$eval("#task-pmax-exam-1", (c) => !!c.querySelector(".gdk.exam")).catch(() => false), "PowerMax exam: parts 1-2 are exams, the optional part 3 is a task");
// יעל's three parts wait: a locked chapter says so; then the manager returns the oral part, and her home says so
const yWait = await apiAs("yael", "GET", "/api/chapter/vmware");
check(yWait.status === 403 && yWait.json.error === 'הפרק עדיין נעול. הוא נפתח אחרי שהחופף מאשר את 3 החלקים של "מבחן MDS". כל החלקים הוגשו ומחכים לחופף.',
      "yael's locked chapter: all parts sent and waiting (" + (yWait.json.error || "").slice(0, 100) + ")");
await role("admin");
const yaelParts = (await api("GET", "/api/manager/queue")).json.items.filter((s) => s.kind === "exam" && /יעל/.test(s.trainee));
check(yaelParts.map((s) => s.task_id).join() === "mds-exam-1,mds-exam-2,mds-exam-3", "yael's three parts wait in the queue (" + yaelParts.map((s) => s.task_id).join() + ")");
const yOral = yaelParts.find((s) => s.task_id === "mds-exam-2");
await go("#/review/" + yOral.id);
await page.click("[data-d=needs_work]");
await page.type("#rv textarea", "בוא נעבור שוב על ה-VSAN ועל ההבדל בין zone ל-zoneset לפני שנסגור.");
await page.click("#rv button[type=submit]"); await settle(); await sleep(400);
check((await api("GET", "/api/submissions/" + yOral.id)).json.status === "needs_work", "an exam part returned for fixes");
await role("trainee"); await page.select("#demobar [data-trainee]", "yael"); await settle();
const yTxt = await $t("#view .alert");
check(/החופף החזיר את החלק הזה לתיקון/.test(yTxt) && /החלק הבא: מבחן בעל פה/.test(yTxt), "yael's home says the oral part came back, chapters stay locked (" + yTxt.slice(0, 120).replace(/\n/g, " ") + ")");

// ---- hints: they sit in the last chapters, which open after all five exams
await passExams("omer");
await page.select("#demobar [data-trainee]", "omer"); await settle();
const omerOl = (await api("GET", "/api/outline")).json;
check(Object.keys(omerOl.locked).length === 0, "all exams passed: nothing is locked");
const htask = content.find((t) => t.hints > 0 && !(omerOl.status || {})[t.id]);
await go("#/task/" + encodeURIComponent(htask.id), "27-trainee-hint-task");
const hsel = "#task-" + htask.id.replace(/([^\w-])/g, "\\$1");
const summ = await page.$(hsel + " details.hint summary");
check(!!summ, "task shows a hint");
if (summ) { await summ.click(); await sleep(600); }
const hint = await page.$eval(hsel + " details.hint", (d) => ({loading: !!d.querySelector("[data-hbody]"), len: d.innerText.length})).catch(() => ({}));
check(!hint.loading && hint.len > 40, "opening a hint shows its text " + JSON.stringify(hint));

// ---- GameDay: plan through the API the screen uses
await role("admin");
const gd = (await api("GET", "/api/gameday")).json;
const sc = gd.scenarios[0];
const tg = (gd.targets || []).find((t) => t.kind === sc.kind);
check(!!tg, "a lab target exists for " + sc.kind);
const params = {}; (sc.params || []).forEach((p) => { params[p.name || p.key] = p.example || p.default || ""; });
const plan = await api("POST", "/api/gameday/plan", {scenario: sc.key, action: "break", target_id: tg && tg.id, params});
check(plan.status === 200, "dry run plan " + plan.status + " " + JSON.stringify(plan.json).slice(0, 200));

// ---- admin screens (the same manager)
await go("#/admin", "20-admin");
check((await page.evaluate(() => location.hash)) === "#/admin/accounts", "admin opens on the accounts");
await go("#/admin/targets", "21-admin-targets");
await go("#/admin/content", "22-admin-content");
const exp = await page.$('a[href="/api/admin/export"]');
if (exp) { await exp.click(); await sleep(300); check(!!(await page.$(".modal")), "export opens a dialog instead of a download"); await page.click(".modal [data-close]"); await sleep(200); }
await go("#/admin/audit", "23-admin-audit");
await go("#/users");

// ---- dark mode
await page.evaluate(() => { localStorage.setItem("onb-theme", "dark"); });
await page.reload({waitUntil: "networkidle0"}); await settle();
await go("#/");
await page.screenshot({path: `${OUT}/30-dark-manager-home.png`});
await go("#/gameday", "31-dark-gameday");
await role("trainee");
await go("#/task/" + encodeURIComponent(task.id), "32-dark-trainee-task");
await page.evaluate(() => { localStorage.setItem("onb-theme", "light"); });

// ---- persistence and login screen
await page.reload({waitUntil: "networkidle0"}); await settle();
me = await page.evaluate(() => DemoBackend.currentUser());
check(me && me.role === "trainee", "session survives a reload");
await page.evaluate(() => DemoBackend.logout()); await page.reload({waitUntil: "networkidle0"}); await sleep(600);
check(!!(await page.$("#loginf")), "login screen after logout");
const hintTxt = await page.evaluate(() => document.body.innerText);
check(/admin/.test(hintTxt) && /123/.test(hintTxt) && /1234/.test(hintTxt) && !/dana|מנהל מערכת/.test(hintTxt), "the login hint gives the two demo logins");
await page.screenshot({path: `${OUT}/00-login.png`});
await page.type("#loginf input[name=username]", "admin");
await page.type("#loginf input[name=password]", "123");
await page.click("#loginf button[type=submit]"); await settle();
me = await page.evaluate(() => DemoBackend.currentUser());
check(me && me.username === "admin" && !(await page.$("#pwf")), "the manager signs in with admin / 123, no password change asked");
await page.evaluate(() => DemoBackend.logout()); await page.reload({waitUntil: "networkidle0"}); await sleep(600);
await page.type("#loginf input[name=username]", "yael");
await page.type("#loginf input[name=password]", "1234");
await page.click("#loginf button[type=submit]"); await settle();
me = await page.evaluate(() => DemoBackend.currentUser());
check(me && me.username === "yael", "a trainee signs in with the demo password");

// ---- phone
await page.setViewport({width: 390, height: 844, isMobile: true, hasTouch: true});
await page.reload({waitUntil: "networkidle0"}); await settle();
await page.screenshot({path: `${OUT}/40-phone-trainee-home.png`});
await role("admin");
await page.screenshot({path: `${OUT}/41-phone-manager-home.png`});

// ================================================================ flows driven through the screen (fresh state)
await page.setViewport({width: 1280, height: 860});
await page.evaluate(() => { DemoBackend.reset(); DemoBackend.loginAs("admin"); localStorage.setItem("onb-theme", "light"); sessionStorage.clear(); });
await page.goto(BASE + "#/", {waitUntil: "networkidle0"}); await settle();
const seedCounts = await page.evaluate(async () => {
  const g = (p) => DemoBackend.handle("GET", p, "").then((r) => r.json);
  return {users: (await g("/api/users")).items.length, subs: (await g("/api/manager/queue")).items.length, runs: (await g("/api/gameday/runs")).items.length,
          drills: (await g("/api/drills")).items.length};
});

async function lastToast() { await sleep(150); return page.evaluate(() => { const t = [...document.querySelectorAll("#toasts .toast")].pop(); return t ? t.innerText : ""; }); }
async function clickText(sel, text) {
  const ok = await page.evaluate((sel, text) => {
    const el = [...document.querySelectorAll(sel)].find((e) => e.offsetParent !== null && e.innerText.replace(/\s+/g, " ").includes(text));
    if (!el) return false; el.click(); return true;
  }, sel, text);
  check(ok, `click "${text}" (${sel})`);
  await sleep(250);
  return ok;
}
/* a dialog focuses its first field 30 ms after it opens: wait for that before typing, or keys land in the wrong field */
async function waitSel(sel, ms) { const ok = await page.waitForSelector(sel, {visible: true, timeout: ms || 4000}).then(() => true, () => false); await sleep(120); return ok; }
async function modalGone() { await page.waitForFunction(() => !document.querySelector(".modal"), {timeout: 4000}).catch(() => problems.push("modal still open on " + page.url())); }
async function asUser(username) { await page.evaluate((u) => DemoBackend.loginAs(u), username); await page.evaluate(() => { location.hash = "#/"; }); await page.reload({waitUntil: "networkidle0"}); await settle(); }
async function fillParams(vals) {
  for (const [k, v] of Object.entries(vals)) {
    const el = await page.$(`#gdf [name="p_${k}"]`);
    check(!!el, "GameDay field " + k);
    if (!el) continue;
    const tag = await el.evaluate((e) => e.tagName);
    if (tag === "SELECT") await page.select(`#gdf [name="p_${k}"]`, v);
    else { await el.click({clickCount: 3}); await el.type(v); }
  }
}
/* dry run, type the confirmation, run; returns the run id */
async function planAndRun(label) {
  await page.click("#gdf button[type=submit]");
  const planned = await waitSel("#apf", 4000);
  check(planned, label + ": dry run shows the confirmation form " + (planned ? "" : (await $t("#gdout")).slice(0, 200)));
  if (!planned) return null;
  const banner = await $t("#apf h3");
  check(/מדומה/.test(banner), label + ": confirmation says the run is simulated (" + banner + ")");
  const val = await page.$eval("#apf label .mono", (e) => e.textContent.trim());
  check(await page.$eval("#apf button[type=submit]", (b) => b.disabled), label + ": run button waits for the confirmation");
  await page.type("#apf input[name=confirm]", val);
  check(!(await page.$eval("#apf button[type=submit]", (b) => b.disabled)), label + ": typing the confirmation enables the run");
  await page.click("#apf button[type=submit]");
  const done = await page.waitForFunction(() => /הצליח/.test((document.querySelector("#gdout") || {}).innerText || "") && document.querySelector('#gdout a[href^="#/run/"]'), {timeout: 6000}).then(() => true, () => false);
  check(done, label + ": the run finishes and links to its page");
  const href = done ? await page.$eval('#gdout a[href^="#/run/"]', (a) => a.getAttribute("href")) : "";
  return href ? +href.split("/").pop() : null;
}
async function scenarioFlow(key, vals, label, shot) {
  await go("#/gameday?scenario=" + key);
  check(await page.$eval(`.sc[data-sc="${key}"]`, (b) => b.getAttribute("aria-pressed")) === "true", label + ": scenario selected");
  await fillParams(vals);
  const breakRun = await planAndRun(label + " break");
  if (shot) await page.screenshot({path: `${OUT}/${shot}.png`});
  // the open fault shows at the top after refreshing the console
  await page.click("#gdout [data-rerender]"); await settle();
  const faultTxt = await $t(".fault");
  check(faultTxt.length > 0, label + ": the open fault is listed");
  check(await page.$eval(`.sc[data-sc="${key}"]`, (b) => /תקלה פתוחה/.test(b.innerText)), label + ": the scenario button marks the open fault");
  // restore from the fault's own link
  const link = await page.$(`.fault a[href*="scenario=${key}"]`);
  check(!!link, label + ": the fault has a restore link");
  if (link) { await link.click(); await settle(); }
  check(await page.$eval("[data-a=restore]", (b) => b.getAttribute("aria-pressed")) === "true", label + ": restore is preselected");
  const restoreRun = await planAndRun(label + " restore");
  await page.click("#gdout [data-rerender]"); await settle();
  check(!(await page.$(`.fault a[href*="scenario=${key}"]`)), label + ": the fault is gone after restore");
  return [breakRun, restoreRun];
}

// ---- trainee (נועם): search, user menu, bell, mark read, hint, submit with a text file and an image, comment
await asUser("noam");
await page.type("#q", "zoning"); await sleep(600);
check(await page.$eval("#res", (r) => !r.hidden && r.querySelectorAll("a").length > 0), "search shows results");
await page.screenshot({path: `${OUT}/50-search.png`});
await page.click("#res a"); await settle();
check(/^#\/(ch|task)\//.test(await page.evaluate(() => location.hash)), "a search result opens its page");
await page.click("#who"); await sleep(200);
check(!!(await page.$(".menu [data-logout]")), "user menu opens");
await page.screenshot({path: `${OUT}/51-user-menu.png`});
await page.click('.menu a[href="#/password"]'); await settle();
check(!!(await page.$("#pwf")), "user menu goes to the password page");
await page.click("#bell"); await settle();
check((await page.evaluate(() => location.hash)) === "#/notifications", "the bell opens the notifications");
// mark a chapter read (an unread one)
const ol = (await api("GET", "/api/outline")).json;
const unread = ol.chapters.find((c) => c.week && ol.reads.indexOf(c.id) < 0 && !ol.locked[c.id]);
check(!!unread, "an unread open chapter for noam");
await go("#/ch/" + encodeURIComponent(unread.id));
await page.click("#markread"); await settle(); await sleep(300);
check((await api("GET", "/api/outline")).json.reads.indexOf(unread.id) >= 0, "mark read through the button");
check(/הפרק סומן כנקרא/.test(await lastToast()) || /ch\//.test(page.url()), "after marking read the next chapter opens");
// an open task he hasn't started (the chapters after his next exam are locked)
const ol2 = (await api("GET", "/api/outline")).json;
const tk = content.find(opened(ol2));
await go("#/task/" + encodeURIComponent(tk.id));
const tsel = "#task-" + tk.id.replace(/([^\w-])/g, "\\$1");
fs.writeFileSync("/tmp/demotest/notes.txt", "show zoneset active vsan 20\nzone name z_esx01_pmax vsan 20\n  device-alias esx01_hba1\n  device-alias pmax_fa1d\n");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAA1klEQVR42u3XQQ6EIAwFUG1mL3caTjWsuRWH4gguJjFEWootWhd0YTLRhJffisy6/b7LmwqWl9UEcfUpf+SYTBAu+NkyWcvQDO+oHJMLHp0Qg4T+DmpewURzuWUmFG1C7eRZDTWmoNewptMDLvjGSwNDws8xUaxaM7hljTxQ6NXdBDSaOvzjgTqzzr0NNBp0JbR9/TstKDXseu0RFoJ6wkcXFnyCYIjmdLe8DgYJBlOjYUCy1+Su85CJhgRZaUhQKXhSQx4/yoQePvnPQz5X6/xvP0HK2gEaHG5yUrM7SgAAAABJRU5ErkJggg==", "base64");
fs.writeFileSync("/tmp/demotest/screen.png", png);
await page.type(tsel + " form textarea", "הנה הפלט מהסוויץ' וצילום מסך מ-Unisphere.");
const fin = await page.$(tsel + " form input[type=file]");
await fin.uploadFile("/tmp/demotest/notes.txt", "/tmp/demotest/screen.png"); await sleep(600);
check((await page.$$(tsel + " [data-files] .file")).length === 2, "two files attached before sending");
await page.click(tsel + " form button[type=submit]"); await settle(); await sleep(400);
check(/ההגשה נשלחה/.test(await lastToast()), "submit toast");
const sub2 = ((await api("GET", "/api/submissions")).json.items).find((s) => s.task_id === tk.id);
check(sub2 && sub2.files.length === 2 && sub2.status === "pending", "submission with two files saved");
await go("#/sub/" + sub2.id);
await page.type(".cform textarea", "שכחתי לציין: ה-rescan נעשה אחרי השינוי.");
await page.click(".cform button[type=submit]"); await settle(); await sleep(300);
check((await api("GET", "/api/submissions/" + sub2.id)).json.comments.some((c) => /rescan/.test(c.body)), "trainee comment saved");
await page.screenshot({path: `${OUT}/52-trainee-thread.png`});

// ---- the חופף: image dialog, comment without decision, return, trainee fixes, approve
await asUser("admin");
await go("#/review/" + sub2.id, "53-manager-review-files");
const img = await page.$$('a.file[href^="/api/files/"]');
check(img.length === 2, "both files listed on the review");
if (img.length === 2) {
  await img[1].click(); await sleep(400);
  await page.waitForFunction(() => { const i = document.querySelector(".modal img"); return i && i.complete; }, {timeout: 3000}).catch(() => {});
  check(await page.$eval(".modal img[src^='data:image/png']", (i) => i.naturalWidth === 48).catch(() => false), "the image opens in a dialog and shows");
  await page.screenshot({path: `${OUT}/54-manager-image.png`});
  await page.click(".modal [data-close]"); await modalGone();
}
await page.type(".cform textarea", "איך ידעת שה-zone נכון? תוסיף את show zone active.");
await page.click(".cform button[type=submit]"); await settle(); await sleep(300);
let s2 = (await api("GET", "/api/submissions/" + sub2.id)).json;
check(s2.status === "pending" && s2.comments.some((c) => /show zone active/.test(c.body)), "comment without a decision keeps it pending");
await go("#/review/" + sub2.id);
await page.click("[data-d=needs_work]");
await page.click("#rv button[type=submit]"); await sleep(300);
check(/כותבים לנחפף/.test(await lastToast()), "returning without feedback is refused");
await page.type("#rv textarea", "חסר הפלט של show zone active vsan 20.");
await page.click('#rv [data-s="3"]');
await page.click("#rv button[type=submit]"); await settle(); await sleep(400);
s2 = (await api("GET", "/api/submissions/" + sub2.id)).json;
check(s2.status === "needs_work" && s2.score === 3, "returned with feedback and a score (" + s2.status + "/" + s2.score + ")");
await asUser("noam");
check(/החופף ביקש תיקון/.test(await $t("#view")), "the trainee home lists the fix");
await go("#/task/" + encodeURIComponent(tk.id));
check(await page.$eval(tsel, (c) => /החופף ביקש תיקון/.test(c.innerText)), "the task card says a fix was asked");
await page.type(tsel + " form textarea", "הוספתי: show zone active vsan 20 מראה את שני ה-members.");
await page.click(tsel + " form button[type=submit]"); await settle(); await sleep(400);
const sub3 = ((await api("GET", "/api/submissions")).json.items).filter((s) => s.task_id === tk.id).sort((a, b) => b.id - a.id)[0];
check(sub3 && sub3.id !== sub2.id && sub3.status === "pending", "fixed version submitted");
await go("#/my", "55-trainee-my-after-fix");
await asUser("admin");
await go("#/review/" + sub3.id);
await page.click("[data-d=approved]");
await page.type("#rv textarea", "מצוין.");
await page.click("#rv button[type=submit]"); await settle(); await sleep(400);
check((await api("GET", "/api/submissions/" + sub3.id)).json.status === "approved", "the fixed version approved");

// ---- the חופף: a new trainee with a password he types, the trainee card, a new password
await go("#/");
await page.click("#addt"); await waitSel("#uf");
await page.type("#uf [name=display_name]", "Ron Tal");
await page.$eval("#uf [name=display_name]", (e) => e.blur()); await sleep(100);
check((await page.$eval("#uf [name=username]", (e) => e.value)) === "ron.tal", "the user name is suggested from a latin name");
check((await page.$eval("#uf [name=password]", (e) => e.value)).length >= 3, "the new-trainee dialog suggests a password");
check(!(await page.$("#uf [name=role]")) && !(await page.$("#uf [name=mentor_id]")), "the dialog has no role or mentor to pick");
await page.$eval("#uf [name=display_name]", (e) => { e.value = ""; });
await page.type("#uf [name=display_name]", "רון טל");
await page.$eval("#uf [name=password]", (e) => { e.value = ""; });
await page.type("#uf [name=password]", "ron1");
await page.screenshot({path: `${OUT}/56-manager-new-trainee.png`});
await page.click("#uf button[type=submit]");
const secretShown = await waitSel(".modal .secret", 4000);
check(secretShown, "the account dialog shows the password to pass on");
const shownPw = secretShown ? await page.$eval(".modal .secret span", (e) => e.textContent.trim()) : "";
check(shownPw === "ron1", "the password shown is the one typed (" + shownPw + ")");
await page.click(".modal [data-close]"); await modalGone();
const ron = (await api("GET", "/api/users")).json.items.find((u) => u.username === "ron.tal");
check(ron && ron.role === "trainee" && !("must_change" in ron) && !("mentor_id" in ron), "new trainee saved, no forced change and no mentor");
await go("#/trainee/" + ron.id, "57-manager-trainee-card");
await page.$eval("#tform [name=start_date]", (e) => { e.value = "2026-12-01"; });
await page.type("#tform [name=note]", "מגיע מ-NOC, מכיר Linux.");
await page.click("#tform button[type=submit]"); await settle(); await sleep(300);
let ronNow = (await api("GET", "/api/manager/trainee/" + ron.id)).json.user;
check(ronNow.start_date === "2026-12-01" && /NOC/.test(ronNow.note), "trainee card saved start date and note");
await page.click("#reset"); await waitSel("#rpf");
await page.$eval("#rpf [name=password]", (e) => { e.value = ""; });
await page.type("#rpf [name=password]", "ab");
await page.click("#rpf button[type=submit]"); await sleep(300);
check(!!(await page.$("#rpf")) && !(await page.$(".modal .secret")), "a two-letter password is not accepted");
await page.$eval("#rpf [name=password]", (e) => { e.value = ""; });
await page.type("#rpf [name=password]", "tal5");
await page.click("#rpf button[type=submit]");
check(await waitSel(".modal .secret", 4000), "setting a password shows it to pass on");
check((await page.$eval(".modal .secret span", (e) => e.textContent.trim()).catch(() => "")) === "tal5", "the new password is the one typed");
await page.click(".modal [data-close]"); await modalGone();
// the new trainee signs in from the login screen with that password and lands on his home
await page.evaluate(() => { location.hash = "#/"; DemoBackend.logout(); }); await page.reload({waitUntil: "networkidle0"}); await sleep(500);
await page.type("#loginf input[name=username]", "ron.tal");
await page.type("#loginf input[name=password]", "ron1");
await page.click("#loginf button[type=submit]"); await sleep(500);
check(!(await page.evaluate(() => DemoBackend.currentUser())), "the old password stops working");
await page.$eval("#loginf input[name=password]", (e) => { e.value = ""; });
await page.type("#loginf input[name=password]", "tal5");
await page.click("#loginf button[type=submit]"); await settle(); await sleep(300);
check((await page.evaluate(() => DemoBackend.currentUser() && DemoBackend.currentUser().username)) === "ron.tal" && !(await page.$("#pwf")), "the trainee is in, no password change asked");
check(/רון טל/.test(await $t("#demobar")), "the demo bar follows a sign-in from the login screen");
check(/שלום רון/.test(await $t("#view")), "new trainee home");
check(/מבחן MDS/.test(await $t("#view .alert")), "a new trainee sees the first exam ahead");
await page.screenshot({path: `${OUT}/58-new-trainee-home.png`});

// ---- admin: edit and deactivate the new user
await asUser("admin");
await go("#/users");
await page.click(`[data-edit="${ron.id}"]`); await waitSel("#ef");
await page.$eval("#ef [name=display_name]", (e) => { e.value = ""; });
await page.type("#ef [name=display_name]", "רון טל-אור");
await page.click("#ef [name=active]");
await page.click("#ef button[type=submit]"); await modalGone(); await settle();
const ron2 = (await api("GET", "/api/users")).json.items.find((u) => u.id === ron.id);
check(ron2.display_name === "רון טל-אור" && !ron2.active, "admin renamed and deactivated the user");
check(/מושבת/.test(await page.evaluate((id) => [...document.querySelectorAll("tr")].find((tr) => tr.querySelector(`[data-edit="${id}"]`)).innerText, ron.id)), "users table says deactivated");
check(!(await page.evaluate(() => DemoBackend.demoUsers().some((u) => u.username === "ron.tal"))), "a deactivated user leaves the demo bar's list");
check(await page.$$eval("#view tbody tr", (trs) => trs.length === 5 && !trs.some((tr) => /דנה לוי/.test(tr.innerText))), "the accounts table lists only trainees");
check(/דנה לוי/.test(await $t("#view")) && !!(await page.$('#view a[href="#/password"]')), "the manager's own account sits below, with a password change");
await page.click(`[data-reset="${(await api("GET", "/api/users")).json.items.find((u) => u.username === "yael").id}"]`); await waitSel("#rpf");
await page.$eval("#rpf [name=password]", (e) => { e.value = ""; });
await page.type("#rpf [name=password]", "yael9");
await page.click("#rpf button[type=submit]");
check(await waitSel(".modal .secret", 4000), "the manager sets a password from the accounts table");
await page.click(".modal [data-close]"); await modalGone();
check((await page.evaluate(async () => { DemoBackend.logout(); const r = await DemoBackend.handle("POST", "/api/login", JSON.stringify({username: "yael", password: "yael9"})); DemoBackend.loginAs("admin"); return r.status; })) === 200, "the trainee signs in with the password the manager set");

// ---- GameDay through the screen: five kinds
await asUser("admin");
await scenarioFlow("01-mds-zone-member", {vsan: "20", zone: "z_esx01_pmax", member_type: "device-alias", member: "esx01_hba1"}, "MDS 01", "60-gameday-mds-run");
await scenarioFlow("04-ontap-qos-throttle", {vserver: "lab_svm1", volume: "lab_vol1", iops: "100"}, "ONTAP 04");
await scenarioFlow("08-ocp-pvc-access-mode", {namespace: "gd-lab", storageclass: "gd-powerflex-immediate", pvc: "gd-shared-data", access_mode: "ReadOnlyMany"}, "OCP 08");
const ocpRun = (await api("GET", "/api/gameday/runs")).json.items.find((r) => r.scenario === "08-ocp-pvc-access-mode" && r.action === "break" && r.mode === "apply");
check(ocpRun && ocpRun.params.access_mode === "ReadOnlyMany", "OCP 08 used the chosen access mode (" + (ocpRun && ocpRun.params.access_mode) + ")");
await scenarioFlow("11-pmax-sg-host-io-limit", {storage_group: "gd_lab_sg1", iops: "300"}, "PowerMax 11", "61-gameday-pmax-run");
const vcRuns = await scenarioFlow("09-vc-vm-disk-iops-limit", {vm: "gd-lab-vm01", disk: "Hard disk 2", iops: "50"}, "vCenter 09");
// a value outside the allow list is refused before anything runs
await go("#/gameday?scenario=10-vc-vm-leftover-snapshot");
await fillParams({vm: "web-prod-01", snapshot: "gd-before-patch"});
await page.click("#gdf button[type=submit]"); await sleep(500);
check(!(await page.$("#apf")) && /allow list|נעצר|לא ב/.test((await lastToast()) + (await $t("#gdout"))), "a VM outside the allow list is refused");
// the field check in the form
await page.$eval('#gdf [name="p_snapshot"]', (e) => { e.value = "before-patch"; });
await page.click("#gdf button[type=submit]"); await sleep(300);
check(await page.$eval('[data-err="snapshot"]', (e) => !e.hidden), "a value in the wrong format is marked in the form");
if (vcRuns[1]) {
  await go("#/run/" + vcRuns[1], "61-run-page");
  check(/שחזור/.test(await $t("#view")) && /הדגמה/.test(await $t(".log")), "run page shows the restore and says it is simulated");
}
await go("#/gameday?tab=runs", "62-gameday-history");
check((await page.$$("#view [data-pane=runs] tbody tr")).length >= 16, "history lists the dry runs and runs");

// ---- drill: created from the trainee card, broken through the console, seen by the trainee, solved, restored, closed
const noamId = (await api("GET", "/api/users")).json.items.find((u) => u.username === "noam").id;
await go("#/trainee/" + noamId);
await page.click("#mkdrill"); await waitSel("#df");
await page.select("#df [name=task]", "gameday-2");
await page.click("#df button[type=submit]"); await modalGone(); await settle();
check(/scenario=02-mds-port-shut/.test(page.url()) && /drill=/.test(page.url()), "a new drill goes to the console with the drill linked");
const drillId = +page.url().split("drill=")[1];
check((await page.$eval("#gdf [name=drill]", (s) => s.value)) === String(drillId), "the drill is preselected in the console");
await fillParams({interface: "fc1/5"});
await planAndRun("drill break");
let dr = (await api("GET", "/api/drills/" + drillId)).json;
check(dr.state === "live", "the break started the drill (" + dr.state + ")");
await asUser("noam");
const homeTxt = await $t("#view");
check(/יש תקלה לחקור/.test(homeTxt), "trainee home shows the live drill");
await go("#/drill/" + drillId, "63-trainee-live-drill");
const liveTitle = await $t("#view h1");
check(liveTitle === "תרגיל תקלה", "live drill title is neutral (" + liveTitle + ")");
check(!/HBA|shutdown|fc1\/5/.test(await $t("#view .ph")), "live drill header names no cause");
const notes = (await api("GET", "/api/notifications")).json.items;
check(notes.some((n) => n.link === "#/drill/" + drillId && !/HBA|shutdown/.test(n.text)), "the drill notification is neutral");
await asUser("admin");
await go("#/drill/" + drillId, "64-manager-live-drill");
await page.type("#outcome", "מצא את הפורט ב-show interface brief תוך 12 דקות.");
await page.click("[data-st=solved]"); await settle(); await sleep(300);
dr = (await api("GET", "/api/drills/" + drillId)).json;
check(dr.state === "solved" && /12 דקות/.test(dr.outcome), "drill marked solved with its summary");
check(await page.$eval("[data-st=closed]", (b) => b.disabled), "closing waits for the restore");
await page.click('a[href*="action=restore"]'); await settle();
await planAndRun("drill restore");
dr = (await api("GET", "/api/drills/" + drillId)).json;
check(dr.state === "restored" && !dr.fault_open, "restore ends the drill (" + dr.state + ")");
await go("#/drill/" + drillId);
await page.click("[data-st=closed]"); await settle(); await sleep(300);
check((await api("GET", "/api/drills/" + drillId)).json.state === "closed", "drill closed");
await asUser("noam");
await go("#/drill/" + drillId);
check(/הנתיבים/.test(await $t("#view h1")), "after the drill the trainee sees its real title");
// a theory drill: started and closed from its page
await asUser("admin");
await go("#/gameday");
await page.click("#newdrill"); await waitSel("#df");
await page.select("#df [name=task]", "gameday-11");
check(await page.$eval("#df [data-tg]", (e) => e.hidden), "a theory drill needs no lab target");
await page.click("#df button[type=submit]"); await modalGone(); await settle();
check(/#\/drill\/\d+/.test(page.url()), "a theory drill opens its page");
await page.click("[data-st=live]"); await settle(); await sleep(200);
await page.click("[data-st=solved]"); await settle(); await sleep(200);
await page.click("[data-st=closed]"); await settle(); await sleep(200);
check((await api("GET", "/api/drills/" + page.url().split("/").pop())).json.state === "closed", "theory drill went live, solved, closed");

// ---- admin: targets, probe, deny list, content import preview, audit filters
await asUser("admin");
await go("#/admin/targets");
await page.click("[data-add]"); await waitSel("#tf");
await page.type("#tf [name=name]", "lab-mds-b");
await page.select("#tf [name=kind]", "mds");
await page.type("#tf [name=base_url]", "https://mds-lab-b.example.internal");
await page.type("#tf [name=identity]", "mds-lab-b");
await page.type("#tf [name=secret_ref]", "gd-lab-mds-b");
await page.type("#tf [name=allowed]", "interface=fc1/7");
await page.select("#tf [name=kind]", "pmax"); await sleep(100);
check(/Symmetrix ID/.test(await $t("#tf [data-oh]")) && /12 ספרות/.test(await $t("#tf [data-ih]")), "PowerMax: the dialog explains its options and identity");
await page.select("#tf [name=kind]", "mds"); await sleep(100);
await page.screenshot({path: `${OUT}/70-admin-target-dialog.png`});
await page.click("#tf button[type=submit]"); await modalGone(); await settle();
let tg2 = (await api("GET", "/api/admin/targets")).json.items.find((t) => t.name === "lab-mds-b");
check(tg2 && tg2.allowed_objects.join() === "interface=fc1/7", "target added through the dialog");
await page.click(`[data-edit="${tg2.id}"]`); await waitSel("#tf");
await page.$eval("#tf [name=allowed]", (e) => { e.value += "\ninterface=fc1/8"; });
await page.click("#tf button[type=submit]"); await modalGone(); await settle();
tg2 = (await api("GET", "/api/admin/targets")).json.items.find((t) => t.name === "lab-mds-b");
check(tg2.allowed_objects.length === 2, "target edited");
await page.click(`[data-probe="${tg2.id}"]`); await sleep(500);
check(/מחובר|הזהות תואמת/.test(await $t(`[data-pr="${tg2.id}"]`)), "probe answers in the card");
check(/הדגמה|מדומ/.test(await $t(`[data-pr="${tg2.id}"]`)), "probe says it is simulated (" + (await $t(`[data-pr="${tg2.id}"]`)).slice(0, 80) + ")");
await page.screenshot({path: `${OUT}/71-admin-probe.png`});
await page.click(`[data-toggle="${tg2.id}"]`); await settle(); await sleep(200);
check(!(await api("GET", "/api/admin/targets")).json.items.find((t) => t.id === tg2.id).enabled, "target disabled");
await page.click(`[data-del="${tg2.id}"]`); await waitSel(".modal [data-ok]");
await page.click(".modal [data-ok]"); await settle(); await sleep(300);
check(!(await api("GET", "/api/admin/targets")).json.items.some((t) => t.id === tg2.id), "a target without history is deleted");
// deny list: a VM in the allow list but on the deny list is refused
const denyBefore = await page.$eval("#denyf textarea", (e) => e.value);
await page.$eval("#denyf textarea", (e) => { e.value += "\ngd-lab-vm02"; });
await page.click("#denyf button"); await sleep(300);
check(/נשמרה/.test(await lastToast()), "deny list saved");
await asUser("admin");
await go("#/gameday?scenario=09-vc-vm-disk-iops-limit");
await fillParams({vm: "gd-lab-vm02", disk: "Hard disk 2", iops: "50"});
await page.click("#gdf button[type=submit]"); await sleep(500);
const denyMsg = (await lastToast()) + " " + (await $t("#gdout"));
check(!(await page.$("#apf")) && /חסימה|deny/i.test(denyMsg), "a plan touching a denied object is refused (" + denyMsg.slice(0, 120) + ")");
await asUser("admin");
await go("#/admin/targets");
await page.$eval("#denyf textarea", (e, v) => { e.value = v; }, denyBefore);
await page.click("#denyf button"); await sleep(300);
// content: preview an exported JSON, apply is refused in the demo
await go("#/admin/content");
await page.click('a[href="/api/admin/export"]'); await sleep(300);
check(!!(await page.$(".modal")), "export opens the demo dialog");
const tryBtn = await page.$(".modal [data-try-import]");
check(!!tryBtn, "the export dialog offers to preview an import");
if (tryBtn) { await tryBtn.click(); await modalGone(); }
else await page.click(".modal [data-close]");
await page.waitForSelector("#capply", {timeout: 4000}).catch(() => {});
check(/183|משימות/.test(await $t("#cprev")) && !!(await page.$("#capply")), "import preview from the exported content");
await page.screenshot({path: `${OUT}/72-admin-import-preview.png`});
await page.click("#capply"); await sleep(400);
check(/בהדגמה אי אפשר להחליף/.test(await lastToast()), "applying is refused with the demo message");
await page.click("#ccancel"); await sleep(100);
const expJson = JSON.stringify((await api("GET", "/api/admin/export")).json);
const edited = JSON.parse(expJson); edited.tasks = edited.tasks.slice(1);
fs.writeFileSync("/tmp/demotest/content-edited.json", JSON.stringify(edited));
await (await page.$("#cfile")).uploadFile("/tmp/demotest/content-edited.json");
await page.waitForSelector("#capply", {timeout: 4000}).catch(() => {});
check(/משימות שיוסרו/.test(await $t("#cprev")), "preview of a file with one task less lists it");
// audit filters
await go("#/admin/audit");
for (const a of ["login", "user.", "submission", "gameday", "drill", "target", "content"]) {
  await page.click(`[data-a="${a}"]`); await settle(); await sleep(200);
  const acts = await page.$$eval("#alog tbody tr td:nth-child(3)", (tds) => tds.map((td) => (td.querySelector(".mono") || td).textContent.trim()));
  check(decodeURIComponent(page.url()).endsWith("action=" + a) && acts.every((x) => x.startsWith(a)), "audit filter " + a + " (" + acts.length + " rows)");
  if (a === "gameday") {
    await page.screenshot({path: `${OUT}/73-admin-audit-gameday.png`});
    check(await page.$$eval("#alog tbody tr td:nth-child(3)", (tds) => tds.every((td) => td.querySelector(".small:not(.mono)"))), "every GameDay audit action has a Hebrew name");
  }
}
await page.click('[data-a=""]'); await settle();

// ---- the demo bar: two roles, each trainee, persistence, reset
for (const r of ["trainee", "admin"]) {
  await page.click(`#demobar [data-role=${r}]`); await settle();
  check((await page.evaluate(() => DemoBackend.currentUser().role)) === r && (await page.$eval(`#demobar [data-role=${r}]`, (b) => b.getAttribute("aria-pressed"))) === "true", "demo bar switches to " + r);
}
check(/דנה לוי/.test(await $t("#demobar")), "the חופף in the demo bar is דנה לוי");
await page.click("#demobar [data-role=trainee]"); await settle();
const traineeOpts = await page.$$eval("#demobar [data-trainee] option", (os) => os.map((o) => o.value));
check(traineeOpts.length === 4, "the demo bar lists the four active trainees (" + traineeOpts.join(",") + ")");
for (const u of traineeOpts) {
  await page.select("#demobar [data-trainee]", u); await settle();
  const cur = await page.evaluate(() => DemoBackend.currentUser());
  const h1 = await $t("#view h1");
  check(cur.username === u && new RegExp(cur.display_name.split(" ")[0]).test(h1), "picked trainee " + u + " (" + h1 + ")");
}
await page.reload({waitUntil: "networkidle0"}); await settle();
check((await page.evaluate(() => DemoBackend.currentUser().username)) === traineeOpts[traineeOpts.length - 1], "the picked trainee survives a reload");
check((await api("GET", "/api/drills")).json !== undefined, "state readable after reload");
await page.click("#demobar [data-reset]"); await waitSel(".modal [data-ok]");
await page.screenshot({path: `${OUT}/80-demo-reset-confirm.png`});
await Promise.all([page.waitForNavigation({waitUntil: "networkidle0"}).catch(() => {}), page.click(".modal [data-ok]")]);
await settle();
const after = await page.evaluate(async () => {
  const g = (p) => DemoBackend.handle("GET", p, "").then((r) => r.json);
  return {who: DemoBackend.currentUser().username, users: (await g("/api/users")).items.length, subs: (await g("/api/manager/queue")).items.length,
          runs: (await g("/api/gameday/runs")).items.length, drills: (await g("/api/drills")).items.length};
});
check(after.who === "admin" && JSON.stringify({users: after.users, subs: after.subs, runs: after.runs, drills: after.drills}) === JSON.stringify(seedCounts), "reset returns to the seed " + JSON.stringify(after) + " vs " + JSON.stringify(seedCounts));
await page.evaluate(() => DemoBackend.loginAs("admin"));
const targetsAfter = (await api("GET", "/api/admin/targets")).json;
check(targetsAfter.items.length === 6 && targetsAfter.deny_list.join() === denyBefore.split("\n").join(), "reset restores the targets and the deny list");
await page.evaluate(() => DemoBackend.loginAs("admin"));

// ---- phone: drawer, chapter list, dialogs and the demo bar
await page.setViewport({width: 390, height: 844, isMobile: true, hasTouch: true});
await asUser("admin");
const barH = await page.$eval("#demobar", (b) => b.offsetHeight);
check(barH <= 110, "the demo bar stays compact on a phone (" + barH + "px)");
const padOk = await page.evaluate(() => parseFloat(getComputedStyle(document.body).paddingBottom) >= document.getElementById("demobar").offsetHeight);
check(padOk, "the page leaves room for the demo bar at the bottom");
await page.click("#burger"); await sleep(250);
check(await page.$eval("#mainnav", (n) => n.classList.contains("open") && n.getBoundingClientRect().bottom < document.getElementById("demobar").getBoundingClientRect().top), "the nav drawer opens above the demo bar");
await page.screenshot({path: `${OUT}/42-phone-drawer.png`});
await page.click('#mainnav a[href="#/gameday"]'); await settle();
check(!(await page.$eval("#mainnav", (n) => n.classList.contains("open"))), "the drawer closes after a pick");
await page.screenshot({path: `${OUT}/43-phone-gameday.png`});
await asUser("noam");
await go("#/ch/" + encodeURIComponent(ol.chapters[3].id));
await page.click("#tocbtn"); await sleep(250);
const tocFit = await page.evaluate(() => { const t = document.getElementById("toc").getBoundingClientRect(), b = document.getElementById("demobar").getBoundingClientRect(); return t.bottom <= b.top + 1; });
check(tocFit, "the phone chapter list ends above the demo bar");
await page.screenshot({path: `${OUT}/44-phone-toc.png`});
check(await page.$eval("#toc", (t) => { const r = t.getBoundingClientRect(); return r.top >= 60 && t.scrollHeight > t.clientHeight; }), "the phone chapter list starts below the header and scrolls");
await page.click("#tocx"); await sleep(150);
check(!(await page.$eval("#toc", (t) => t.classList.contains("open"))), "the phone chapter list closes from its own button");
await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await sleep(200);
const footOk = await page.evaluate(() => document.querySelector(".foot").getBoundingClientRect().bottom <= document.getElementById("demobar").getBoundingClientRect().top + 1);
check(footOk, "the page end is not hidden behind the demo bar on a phone");
await page.screenshot({path: `${OUT}/45-phone-chapter-end.png`});
await page.evaluate(() => { localStorage.setItem("onb-theme", "dark"); });
await page.reload({waitUntil: "networkidle0"}); await settle();
await page.screenshot({path: `${OUT}/46-phone-dark-trainee-home.png`});
// phone, dark: a GameDay run to the confirmation, and the new-user dialog
await asUser("admin");
await go("#/gameday?scenario=02-mds-port-shut");
await fillParams({interface: "fc1/9"});
await page.click("#gdf button[type=submit]");
check(await waitSel("#apf", 4000), "phone: dry run shows the confirmation");
await page.$eval("#apf", (f) => f.scrollIntoView({block: "end"})); await sleep(300);
const apfOk = await page.evaluate(() => document.querySelector("#apf button[type=submit]").getBoundingClientRect().bottom <= document.getElementById("demobar").getBoundingClientRect().top);
check(apfOk, "phone: the run button is above the demo bar");
await page.screenshot({path: `${OUT}/47-phone-dark-gameday-confirm.png`});
await go("#/users");
await page.click("#view [data-add]"); await waitSel("#uf");
await page.screenshot({path: `${OUT}/48-phone-dark-user-dialog.png`});
await page.click("#uf [data-close]"); await modalGone();
await page.evaluate(() => { localStorage.setItem("onb-theme", "light"); });

await browser.close();
console.log(`${checks} checks, ${problems.length} problems`);
for (const p of problems) console.log(" - " + p);
process.exit(problems.length ? 1 : 0);
