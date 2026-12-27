// Real-browser walk of the built demo (both roles, the main flows), with playwright-core and an installed Chrome.
//   python3 tools/build.py && python3 -m http.server 8095 -d dist &
//   NODE_PATH=/path/to/node_modules node tools/walk.mjs http://127.0.0.1:8095/ /tmp/demo-shots
//   NODE_PATH=/path/to/node_modules node tools/walk.mjs file://$PWD/dist/index.html /tmp/demo-shots
// Optional third argument "quick": no screenshots, no lesson pass. CHROME=/path/to/chrome overrides /usr/bin/google-chrome.
// Exits 1 on any failed check, console error, failed request or request that leaves the demo's origin.
import { createRequire } from "module";
import fs from "fs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const BASE = process.argv[2], OUT = process.argv[3] || "/tmp/demo-shots", QUICK = process.argv[4] === "quick";
fs.mkdirSync(OUT, { recursive: true });
const problems = [];
let checks = 0;
function check(ok, what) { checks++; if (!ok) { problems.push(what); console.log("FAIL " + what); } else console.log("ok   " + what); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const origin = BASE.startsWith("file:") ? "file://" : new URL(BASE).origin;
page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error") problems.push("console error: " + m.text() + " @ " + page.url()); });
page.on("requestfailed", (r) => /ERR_ABORTED/.test((r.failure() && r.failure().errorText) || "") && /icon\.svg$/.test(r.url()) ? null : problems.push("requestfailed: " + r.url() + " " + (r.failure() && r.failure().errorText)));
ctx.on("request", (r) => { const u = r.url(); if (!u.startsWith(origin) && !u.startsWith("data:") && !u.startsWith("blob:") && !u.startsWith("about:")) problems.push("outside request: " + u); });

async function settle() {
  await sleep(250);
  await page.waitForFunction(() => !document.querySelector("#app .loading, #app .skeleton") && !document.querySelector("[aria-busy=true]"), null, { timeout: 8000 }).catch(() => problems.push("still loading: " + page.url()));
  await sleep(150);
}
async function go(hash) { await page.evaluate((h) => { location.hash = h; }, hash); await settle(); }
const text = () => page.evaluate(() => document.getElementById("app").innerText);
async function shot(name) { if (!QUICK) await page.screenshot({ path: `${OUT}/${name}.png` }); }
async function asRole(role, trainee) {
  const cur = await page.evaluate(() => DemoBackend.currentUser());
  if (!cur || cur.role !== role) { await page.click(`#demobar [data-role=${role}]`); await settle(); }
  if (trainee) {
    const now = await page.evaluate(() => DemoBackend.currentUser().username);
    if (now !== trainee) { await page.selectOption("#demobar [data-trainee]", trainee); await settle(); }
  }
}
async function toast() { return page.evaluate(() => (document.getElementById("toasts") || {}).innerText || ""); }

// ---------- first visit: the חופף's dashboard ----------
await page.goto(BASE + (BASE.endsWith("/") || BASE.endsWith(".html") ? "" : "/"));
await page.evaluate(() => { localStorage.clear(); });
await page.reload();
await settle();
check(await page.locator("#demobar").isVisible(), "demo bar is shown");
let me = await page.evaluate(() => DemoBackend.currentUser());
check(me && me.role === "admin", "first visit opens as the חופף");
let t = await text();
check(/לבדיקה|מחכה|נחפפים/.test(t), "mentor home renders (" + t.slice(0, 80).replace(/\n/g, " ") + ")");
await shot("01-mentor-home");
const fontsOk = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family); });
check(fontsOk.some((f) => /Onb Sans/.test(f)), "bundled Hebrew font loaded (" + [...new Set(fontsOk)].join(",") + ")");

// ---------- role switch ----------
await asRole("trainee");
me = await page.evaluate(() => DemoBackend.currentUser());
check(me.role === "trainee", "switch to נחפף");
t = await text();
check(/שלום/.test(t), "trainee home renders");
await asRole("trainee", "uri");
t = await text();
check(/(מחכה לך|לתקן תשובה)/.test(t) && /host מול ה-PowerMax/.test(t), "uri's home shows the returned answer waiting for him");
check(!/\d+\s*דק(ות|')|שעות|באיחור/.test(t), "trainee home shows no times");
await shot("02-uri-home");
await page.locator("main a[href^='#/sub/']").first().click();
await settle();
t = await text();
check(/הערות על התשובה/.test(t) && (await page.locator(".note").count()) === 3, "uri sees the three marked notes");
check((await page.locator("mark.nm").count()) >= 3, "the notes are marked in the answer");
const chip = page.locator(".note a.file").first();
check(await chip.count() === 1, "the manager's file on a note is shown");
await chip.click();
await sleep(300);
check(await page.locator(".modal, [role=dialog]").filter({ hasText: "session: none" }).count() > 0, "the note's file opens in the demo viewer");
const dl = page.locator("[role=dialog] a[download], .modal a[download]").first();
if (await dl.count()) {
  const [d] = await Promise.all([page.waitForEvent("download", { timeout: 5000 }).catch(() => null), dl.click()]);
  check(d && d.suggestedFilename() === "zone-status-after-build.txt", "the file downloads with its name");
}
await page.keyboard.press("Escape");
await sleep(200);
await shot("03-uri-notes");

// ---------- trainee: chapter, task, submit with a file ----------
await asRole("trainee", "omer");
await go("#/ch/capacity");
t = await text();
check(/המקום שלא חזר/.test(t), "chapter page with its tasks");
await go("#/task/capacity-3");
await shot("04-task");
const form = page.locator("#task-capacity-3 form.sub");
check(await form.count() === 1, "task page has the answer form");
const ANSWER = "1. ב-SAN מערכת הקבצים בשרת. המחיקה משנה רק את ה-metadata שלה, והמערך לא יודע שהבלוקים התפנו.\nהמקום יחזור לבד אחרי כמה זמן, כשהמערך ינקה ברקע.\n2. ב-NAS מערכת הקבצים במערך עצמו, אז הוא יודע מה נמחק ומשחרר בעצמו.";
await form.locator("textarea").fill(ANSWER);
await form.locator("input[type=file]").setInputFiles({ name: "pool-usage.txt", mimeType: "text/plain", buffer: Buffer.from("before delete: 61.2TB used\nafter delete:  61.2TB used\n") });
await sleep(300);
check(/pool-usage\.txt/.test(await form.innerText()), "the picked file is listed");
await form.locator("[type=submit]").click();
await settle();
check(/ההגשה נשלחה/.test(await toast()), "submit: toast");
const sid = await page.evaluate(() => DemoBackend.handle("GET", "/api/submissions?task=capacity-3", "").then((r) => r.json.items[0].id));
check(!!sid, "the submission exists (" + sid + ")");
// a file over the demo's cap gets the Hebrew error
await go("#/task/performance-1");

// ---------- the חופף reviews: mark a passage, note with a file, return ----------
await asRole("admin");
await go("#/reviews");
t = await text();
check(/עומר ביטון/.test(t) && /המקום שלא חזר/.test(t), "the new submission is in the review queue");
check((await page.locator("#ql a.li .sigtag").count()) > 0 && /לקרוא/.test(t), "the reply from uri waits for the manager");
await shot("05-reviews");
await page.click(`a.li[href='#/review/${sid}']`);
await settle();
t = await text();
check(/pool-usage\.txt/.test(t), "review page shows the trainee's file");
const QUOTE = "המקום יחזור לבד אחרי כמה זמן, כשהמערך ינקה ברקע.";
const selected = await page.evaluate((q) => {
  const body = document.querySelector("[data-body]");
  const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    const i = n.nodeValue.indexOf(q);
    if (i >= 0) {
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + q.length);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      body.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      return true;
    }
  }
  return false;
}, QUOTE);
check(selected, "a passage of the answer is selected");
await sleep(300);
const pop = page.locator(".hlpop [data-hl]");
check(await pop.isVisible(), "the 'note on the passage' button appears");
await pop.click();
await sleep(200);
const nf = page.locator("#nf");
check(await nf.isVisible(), "the note dialog opens with the quote");
await nf.locator("textarea").fill("לא לבד. המערך לא יודע שהבלוקים פנויים. מה צריך להישלח אליו, ומי בדרך צריך להעביר את זה?");
await nf.locator("input[type=file]").setInputFiles({ name: "unmap-path.txt", mimeType: "text/plain", buffer: Buffer.from("file system (guest) -> VMFS -> LUN -> array: UNMAP\n") });
await sleep(300);
await nf.locator("[type=submit]").click();
await settle();
check(/ההערה נשמרה/.test(await toast()), "note saved");
check((await page.locator("mark.nm").count()) === 1 && (await page.locator(".note").count()) === 1, "the note shows, marked in the answer");
await shot("06-review-note");
await page.fill("#rv textarea[name=comment]", "כמעט. ראה את ההערה על איך המקום חוזר ותגיש שוב.");
await page.click("#rv details.rvmore > summary");
await page.click("#rv [data-s='3']");
await page.click("#rv [data-d=needs_work]");
await settle();
check(/הוחזרה לתיקון/.test(await toast()), "returned for a fix");

// ---------- the trainee sees the note, replies, marks it handled ----------
await asRole("trainee", "omer");
t = await text();
check(/(מחכה לך|לתקן תשובה)/.test(t) && /המקום שלא חזר/.test(t), "omer's home: the fix waits for him");
check(/(הערה אחת על התשובה|החופף השאיר הערות)/.test(t), "with its open note");
await go("#/sub/" + sid);
t = await text();
check(/לא לבד\. המערך לא יודע/.test(t) && /unmap-path\.txt/.test(t), "omer sees the note and its file");
await page.click(".note [data-reply]");
await page.fill("form.rform textarea", "פקודת UNMAP. כל שכבה בדרך צריכה להעביר אותה: מערכת הקבצים, VMFS וה-LUN.");
await page.click("form.rform [type=submit]");
await settle();
check(/התשובה נשלחה/.test(await toast()), "reply sent");
check(await page.locator(".note .reply").count() === 1, "the reply shows under the note");
await page.click(".note [data-resolve]");
await settle();
check(await page.locator(".note.done").count() === 1, "the note is marked handled");
await shot("07-trainee-reply");
// fix and resubmit from the task
await go("#/task/capacity-3");
t = await text();
check(/כמעט\. ראה את ההערה/.test(t), "the task shows the return note above the form");
const fromLast = page.locator("[data-fromlast]");
if (await fromLast.count()) { await fromLast.click(); await sleep(200); }
await page.locator("#task-capacity-3 form.sub textarea").fill(ANSWER.replace("המקום יחזור לבד אחרי כמה זמן, כשהמערך ינקה ברקע.", "המקום חוזר רק כשנשלח UNMAP למערך, וכל שכבה בדרך מעבירה אותו: מערכת הקבצים, VMFS וה-LUN."));
await page.locator("#task-capacity-3 form.sub [type=submit]").click();
await settle();
check(/ההגשה נשלחה/.test(await toast()), "a fixed version is sent");
const vers = await page.evaluate(() => DemoBackend.handle("GET", "/api/submissions?task=capacity-3", "").then((r) => r.json.items[0].versions.length));
check(vers === 2, "two versions of the answer");
// a too-big file: Hebrew error from the demo backend
await go("#/task/performance-1");
const f1 = page.locator("#task-performance-1 form.sub");
if (await f1.count()) {
  if (await page.locator("#task-performance-1 [data-reopen]").count()) await page.click("#task-performance-1 [data-reopen]");
  await f1.locator("textarea").fill("גדול");
  await f1.locator("input[type=file]").setInputFiles({ name: "big.log", mimeType: "text/plain", buffer: Buffer.alloc(500 * 1024, 65) });
  await sleep(400);
  await f1.locator("[type=submit]").click();
  await settle();
  check(/בהדגמה אפשר לצרף קבצים עד 400 KB/.test(await toast()), "a file over the demo cap: Hebrew error (" + (await toast()).slice(0, 80) + ")");
}

// ---------- exam: pass unlocks the next chapters ----------
await asRole("trainee", "yael");
await go("#/ch/vmware");
t = await text();
check(/נעול/.test(t), "yael: VMware is locked while her MDS exam waits");
await asRole("admin");
const yq = await page.evaluate(() => DemoBackend.handle("GET", "/api/manager/queue", "").then((r) => r.json.items.filter((x) => x.kind === "exam").map((x) => x.href)));
check(yq.length === 1, "the manager sees yael's exam request as one item");
await go(yq[0]);
t = await text();
check(/המדריך לבחינה/.test(t), "the exam screen shows the guide");
check(/עבר/.test(await page.locator("#exd [data-d=passed]").innerText()), "the button says pass");
await page.click("#exd [data-d=passed]");
await settle();
check(/עבר/.test(await toast()), "exam passed");
await asRole("trainee", "yael");
await go("#/ch/vmware");
t = await text();
check(!/הפרק עדיין נעול/.test(t) && /vCenter|VMware/.test(t), "after the pass, VMware opens for yael");
const notes = await page.evaluate(() => DemoBackend.handle("GET", "/api/notifications", "").then((r) => r.json.items[0].text));
check(/הנושא הבא נפתח/.test(notes), "yael is told she passed (" + notes + ")");
await shot("08-yael-unlocked");

// ---------- lesson in its own file ----------
const lessonCh = await page.evaluate(() => window.ONB_CONTENT.chapters.filter((c) => /lesson-frame/.test(c.html) && (c.week || 0) <= 2)[0]);
if (lessonCh) {
  await go("#/ch/" + lessonCh.id);
  const fr = page.locator("iframe.lesson-frame").first();
  await fr.scrollIntoViewIfNeeded();
  await sleep(1500);
  const src = await fr.getAttribute("src");
  check(/^static\/lessons\/[a-z0-9-]+\.html$/.test(src), "lesson iframe points at its own file (" + src + ")");
  const frame = page.frames().find((f) => /lessons\//.test(f.url()));
  const len = frame ? await frame.evaluate(() => document.body.innerText.length).catch(() => -1) : -1;
  check(len > 50, "the lesson loads in its frame (" + len + " chars)");
  await shot("09-lesson");
}

// ---------- GameDay, simulated ----------
await asRole("admin");
await go("#/gameday?scenario=02-mds-port-shut&action=break");
t = await text();
check(/הדגמה/.test(t), "GameDay says it is a demo");
await shot("10-gameday");
const gdf = page.locator("#gdf");
check(await gdf.count() === 1, "GameDay console form");
const sel = gdf.locator("select[name=target]");
await gdf.locator("input[name=p_interface]").fill("fc1/9");
await gdf.locator("[type=submit]").click();
await settle();
let apf = page.locator("#apf");
check(await apf.count() === 1, "dry run done: the confirm form shows");
let val = await apf.locator(".mono").first().innerText();
await apf.locator("input[name=confirm]").fill(val);
await apf.locator("[type=submit]").click();
await sleep(1500);
t = await text();
check(/הרצה #\d+/.test(t) && /הדגמה/.test(t), "break ran (simulated) and says so");
await shot("11-gameday-break");
await go("#/gameday?scenario=02-mds-port-shut&action=restore");
await page.locator("#gdf [type=submit]").click();
await settle();
apf = page.locator("#apf");
val = await apf.locator(".mono").first().innerText();
await apf.locator("input[name=confirm]").fill(val);
await apf.locator("[type=submit]").click();
await sleep(1500);
const faults = await page.evaluate(() => DemoBackend.handle("GET", "/api/gameday", "").then((r) => r.json.faults.length));
check(faults === 0, "restore closed the fault");
await go("#/gameday?tab=drills");
t = await text();
check(/נועם כהן/.test(t), "drill history lists noam's drills");

// ---------- a lab drill in a few clicks: dialog, dry run, break, end, restore, all on the drill page ----------
await page.getByRole("button", { name: "תרגיל lab" }).click();
await page.waitForSelector("#df optgroup", { state: "attached" });
check(await page.locator("#df select").count() <= 3 && !(await page.locator("#df textarea").count()), "lab drill dialog: trainee and scenario, nothing else");
await shot("12-lab-drill-dialog");
await page.selectOption("#df [name=task]", "gameday-2");
await page.click("#df [type=submit]");
await page.waitForSelector("#bf");
check(/^#\/drill\/\d+$/.test(await page.evaluate(() => location.hash)), "the dialog leads to the drill page");
const ifc = page.locator("#bf input[name=p_interface]");
if (!(await ifc.inputValue())) await ifc.fill("fc1/9");
await page.getByRole("button", { name: "בדיקה (dry run)" }).click();
await page.waitForSelector("#brk [data-apf]");
check(/מדומה/.test(await page.locator("#brk [data-apf]").innerText()), "the confirm on the drill page says it is simulated");
await page.locator("#brk [data-apf] input[name=confirm]").fill(await page.locator("#brk [data-apf] .mono").first().innerText());
await shot("13-lab-drill-break");
await page.locator("#brk [data-apf] [type=submit]").click();
await page.waitForSelector("[data-end]", { timeout: 8000 });
check(/תקלה פתוחה/.test(await text()), "broken: the drill is live and the fault is open");
await page.getByRole("button", { name: "נפתר", exact: true }).click();
await page.waitForFunction(() => !document.querySelector("[data-end]") && /נשאר לשחזר/.test(document.querySelector("#view").textContent), null, { timeout: 8000 }).catch(() => {});
check(/נשאר לשחזר/.test(await text()) && !(await page.locator("[data-end]").count()), "ended with one click; the restore is what is left");
await page.locator("#rst [data-go]").click();
await page.waitForSelector("#rst [data-apf]");
await page.locator("#rst [data-apf] input[name=confirm]").fill(await page.locator("#rst [data-apf] .mono").first().innerText());
await page.locator("#rst [data-apf] [type=submit]").click();
await page.waitForFunction(() => /התרגיל נסגר/.test(document.querySelector("#view").textContent), null, { timeout: 8000 });
check(true, "the restore closes the drill");
await shot("14-lab-drill-closed");

// ---------- all lessons load, each from its own file ----------
if (!QUICK) {
  await asRole("admin");
  const lchs = await page.evaluate(() => window.ONB_CONTENT.chapters.filter((c) => /lesson-frame/.test(c.html)).map((c) => c.id));
  check(lchs.length === 19, "19 chapters carry a lesson or a simulation (" + lchs.length + ")");
  for (const id of lchs) {
    await go("#/ch/" + id);
    const fr = page.locator("iframe.lesson-frame").first();
    await fr.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => { const f = document.querySelector("iframe.lesson-frame"); return f && f.getAttribute("src"); }, null, {timeout: 5000}).catch(() => {});
    await sleep(1800);
    const src = await fr.getAttribute("src");
    const frame = page.frames().find((f) => f.url().endsWith(src));
    const n = frame ? await frame.evaluate(() => (window.__sim ? 101 : 0) + document.querySelectorAll("*").length).catch(() => -1) : -1;
    check(n > 100, "lesson " + src + " loads (" + n + " elements)");
  }
}

// ---------- every main screen renders for each role, no error alert ----------
const screens = { admin: ["#/", "#/reviews", "#/trainee/3", "#/admin/accounts", "#/admin/targets", "#/admin/content", "#/admin/audit", "#/gameday", "#/notifications", "#/course"],
  trainee: ["#/", "#/course", "#/my", "#/notifications", "#/ch/start", "#/password"] };
for (const [r, list] of Object.entries(screens)) {
  await asRole(r, r === "trainee" ? "noam" : null);
  for (const h of list) {
    await go(h);
    const bad = await page.evaluate(() => { const a = document.querySelector("#app .alert.bad"); return a ? a.innerText.slice(0, 120) : ""; });
    check(!bad, r + " " + h + " renders" + (bad ? " (" + bad + ")" : ""));
  }
}
// phone width: nothing wider than the screen
await page.setViewportSize({ width: 390, height: 844 });
for (const [r, h] of [["trainee", "#/"], ["trainee", "#/ch/performance"], ["admin", "#/"], ["admin", "#/reviews"], ["admin", "#/gameday"]]) {
  await asRole(r, r === "trainee" ? "uri" : null);
  await go(h);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(over <= 1, "phone " + r + " " + h + ": no sideways scroll (" + over + "px)");
  const bar = await page.evaluate(() => { const b = document.getElementById("demobar").getBoundingClientRect(); return b.bottom <= window.innerHeight + 1 && b.height < 140; });
  check(bar, "phone " + r + " " + h + ": the demo bar fits");
}
await shot("13-phone");
await page.setViewportSize({ width: 1360, height: 900 });

// dark theme quick look
await page.emulateMedia({ colorScheme: "dark" });
await go("#/");
await shot("12-dark");
await page.emulateMedia({ colorScheme: "light" });

// reset
page.once("dialog", (d) => d.accept());
await page.click("#demobar [data-reset]");
await sleep(400);
const conf = page.locator(".modal button, [role=dialog] button").filter({ hasText: "איפוס" });
if (await conf.count()) { await conf.first().click(); }
await page.waitForLoadState("load");
await settle();
const q2 = await page.evaluate(() => DemoBackend.handle("GET", "/api/manager/queue", "").then((r) => r.json.items.length));
check(q2 === 3, "reset brings back the seeded queue (" + q2 + ")");

await browser.close();
console.log("\n" + checks + " checks, " + problems.length + " problems");
problems.forEach((p) => console.log("  - " + p));
process.exit(problems.length ? 1 : 0);
