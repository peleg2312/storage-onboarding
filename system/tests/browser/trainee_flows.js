/* Real-browser check of the trainee (נחפף) side, with playwright-core and a local Chrome.

     python3 tests/e2e_seed.py http://127.0.0.1:8091 123 > /tmp/e2e.json     # fresh server + seed first
     NODE_PATH=/path/to/node_modules node tests/browser/trainee_flows.js http://127.0.0.1:8091 /tmp/e2e.json

   Chrome comes from CHROME_PATH (default /usr/bin/google-chrome). Prints one line per check, exits 1 on any failure.
   Selectors are roles, visible Hebrew text, ids and data- attributes, not classes, so a restyle keeps them valid.
   The run changes data (submissions, notes, the theme in local storage): reseed before running again. */
"use strict";
const { chromium } = require("playwright-core");
const fs = require("fs");

const BASE = (process.argv[2] || "http://127.0.0.1:8091").replace(/\/$/, "");
const SEED = JSON.parse(fs.readFileSync(process.argv[3] || "/tmp/e2e.json", "utf8"));
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS_DIR || "";  // set to a folder to keep a screenshot per page
const DESKTOP = { width: 1440, height: 900 }, PHONE = { width: 390, height: 844 };

let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log("ok   " + name); }
  else { failed++; console.log("FAIL " + name + (detail ? "  -- " + detail : "")); }
  return ok;
}
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name, false, (e && e.message || String(e)).split("\n")[0] + ((e && e.stack || "").match(/trainee_flows\.js:(\d+)/) || ["", ""])[0].replace("trainee_flows.js", " line")); }
}

/* ---------- the admin, through the API (sets up what a trainee reacts to) ---------- */
async function apiLogin(user, pw) {
  const r = await fetch(BASE + "/api/login", { method: "POST", headers: { "X-ONB": "1", "Content-Type": "application/json" }, body: JSON.stringify({ username: user, password: pw }) });
  if (!r.ok) throw new Error("login " + user + " " + r.status);
  const cookie = r.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
  return async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { "X-ONB": "1", "Content-Type": "application/json", Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(method + " " + path + " " + res.status + " " + JSON.stringify(data));
    return data;
  };
}

/* ---------- page helpers ---------- */
function watch(page) {
  const errs = [];
  page.on("pageerror", e => errs.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errs.push("console: " + m.text()); });
  page.on("response", r => { if (r.status() >= 400) errs.push("HTTP " + r.status() + " " + r.url().replace(BASE, "")); });
  return {
    /* errors since the last call, minus the expected ones */
    take(allow) { const out = errs.filter(e => !(allow || []).some(a => e.indexOf(a) >= 0)); errs.length = 0; return out; }
  };
}
/* every visible control inside the viewport must receive a click at its centre */
async function blocked(page) {
  return page.evaluate(() => {
    const out = [];
    document.querySelectorAll("button, a[href], [role=button], input, textarea, select, summary").forEach(el => {
      if (el.type === "file" || el.type === "hidden") return;
      const rc = el.getBoundingClientRect(); if (rc.width < 2 || rc.height < 2) return;
      const cs = getComputedStyle(el); if (cs.visibility === "hidden" || +cs.opacity === 0) return;
      const x = rc.left + rc.width / 2, y = rc.top + rc.height / 2;
      if (y < 0 || y > innerHeight || x < 0 || x > innerWidth) return;
      if (el.closest("[hidden]")) return;
      /* cut off by a scrolling box (a long list): not really in view */
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const o = getComputedStyle(a); if (o.overflowY === "visible" && o.overflowX === "visible") continue;
        const ar = a.getBoundingClientRect(); if (y < ar.top || y > ar.bottom || x < ar.left || x > ar.right) return;
      }
      const hit = document.elementFromPoint(x, y);
      /* an open layer (toast, search box and results, menu, dialog, chapter list, full-screen lesson) may cover what is under it */
      const layer = hit && hit.closest("#toasts, #res, :has(> #q:focus), [role=menu], [role=dialog], " +
        "body:has(#tocbtn[aria-expanded=true]) #toc, figure:has(button[aria-pressed=true]), #mainnav.open");
      if (layer && !layer.contains(el)) return;
      /* content scrolled up under the sticky header is just out of view */
      const hdr = document.querySelector("header");
      if (hdr && hit && hdr.contains(hit) && !hdr.contains(el) && rc.top < hdr.getBoundingClientRect().bottom) return;
      if (hit && hit !== el && !el.contains(hit) && !(el.labels && [...el.labels].some(l => l.contains(hit))))
        out.push(el.tagName + ' "' + (el.textContent || el.getAttribute("aria-label") || el.name || "").trim().slice(0, 30) + '" under ' + hit.tagName + "." + String(hit.className).slice(0, 30));
    });
    return out;
  });
}
async function pageOk(page, w, name, allow) {
  await page.waitForTimeout(250);
  const b = await blocked(page);
  check(name + ": every control in view is clickable", !b.length, b.slice(0, 4).join("; "));
  const hs = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(name + ": no sideways scroll", hs <= 1, "overflow " + hs + "px");
  const e = w.take((allow || []).concat(LESSON_NOISE));
  check(name + ": no JS errors or failed requests", !e.length, e.slice(0, 3).join("; "));
  if (SHOTS) await page.screenshot({ path: SHOTS + "/" + name.replace(/[^\w\u0590-\u05ff-]+/g, "_") + ".png" });
}
async function go(page, hash) {
  await page.goto(BASE + "/" + hash);
  await page.waitForSelector("#view h1", { timeout: 8000 });
  await page.waitForTimeout(300);
}
async function login(page, user, pw) {
  await page.goto(BASE + "/");
  await page.waitForSelector("#loginf");
  await page.fill("#loginf [name=username]", user);
  await page.fill("#loginf [name=password]", pw);
  await page.getByRole("button", { name: "כניסה", exact: true }).click();
  await page.waitForSelector("header #who", { timeout: 8000 });
  await page.waitForSelector("#view h1");
  await page.waitForTimeout(200);
}
async function toast(page, text) {
  return page.locator("#toasts").getByText(text).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
}
/* the sandboxed 3D lessons try to focus their first button; Chrome logs that it blocked it */
const LESSON_NOISE = ["Blocked autofocusing",
  /* the app asks "who am I" before the login form shows; before login that answers 401 */
  "HTTP 401 /api/me"];
const noTimes = /\d+\s*(דק׳|דקות|שעות|שעה)\b|שבוע \d/;

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const admin = await apiLogin(SEED.admin[0], SEED.admin[1]);
  const [noamU, pw] = SEED.trainees[0];
  const t3 = SEED.tasks[2];

  /* ================= desktop, light ================= */
  const ctx = await browser.newContext({ locale: "he-IL", viewport: DESKTOP, colorScheme: "light", acceptDownloads: true });
  const page = await ctx.newPage();
  const w = watch(page);

  await step("login", async () => {
    await page.goto(BASE + "/");
    await page.fill("#loginf [name=username]", noamU);
    await page.fill("#loginf [name=password]", "wrong");
    await page.getByRole("button", { name: "כניסה", exact: true }).click();
    check("login: a wrong password shows an error", await page.locator("#lerr").isVisible().catch(() => false) || await page.locator("#lerr:not([hidden])").waitFor({ timeout: 3000 }).then(() => true, () => false));
    w.take(["/api/login", "/api/me"]);
    await login(page, noamU, pw);
    check("login: lands on the home page", /שלום/.test(await page.locator("#view h1").textContent()));
    await pageOk(page, w, "home");
  });

  await step("home", async () => {
    const txt = await page.locator("#view").innerText();
    check("home: shows the topics, not stages", /הנושאים/.test(txt) && /עכשיו בנושא/.test(txt) && /PowerMax/.test(txt) && !/שלב \d/.test(txt));
    check("home: no times shown to the trainee", !noTimes.test(txt), (txt.match(noTimes) || [])[0]);
    /* loop 9: the map's legend names only what the map shows, and "הבא בתור" is the same topic as on the cards */
    const mp = await page.evaluate(() => {
      const on = [...new Set([...document.querySelectorAll(".tmap g.n")].map((g) => ["done", "cur", "next", "lock"].find((k) => g.classList.contains(k))).filter(Boolean))].sort();
      const leg = [...document.querySelectorAll(".mleg .k")].map((k) => ({ k: ["done", "cur", "next", "lock"].find((c) => k.classList.contains(c)), t: k.textContent }));
      const card = (cls) => { const c = document.querySelector(".tcards .tcard." + cls + " .tn"); return c ? c.textContent : null; };
      return { on, legK: leg.map((x) => x.k).sort(), leg, next: card("next"), cur: card("cur") };
    });
    check("home: the map's legend lists only states shown on the map", JSON.stringify(mp.on) === JSON.stringify(mp.legK), JSON.stringify(mp));
    const legNext = mp.leg.find((x) => x.k === "next"), legCur = mp.leg.find((x) => x.k === "cur");
    check("home: 'הבא בתור' on the map names the next topic of the cards", !legNext || legNext.t === "הבא בתור: " + mp.next, JSON.stringify(mp));
    check("home: 'עכשיו' on the map names the current topic", !legCur || legCur.t === "עכשיו: " + mp.cur, JSON.stringify(mp));
    check("home: the lead line and the topic cards agree on the topic now", mp.cur && txt.indexOf("עכשיו בנושא " + mp.cur) >= 0, mp.cur);
    const cta = page.locator("#view").getByRole("link", { name: /^(להמשיך|להתחיל|למשימה הבאה|לתוכנית)/ }).first();
    const href = await cta.getAttribute("href");
    await cta.click(); await page.waitForTimeout(600);
    check("home: the continue button opens the next item", (await page.evaluate(() => location.hash)).indexOf(href.replace(/^#\/task\/.*/, "#/ch/")) === 0 && await page.locator("#view h1").count() === 1);
    await go(page, "#/");
    await page.locator(".tstages a[href^='#/course?topic=']").nth(3).click(); await page.waitForTimeout(500);
    check("home: a topic opens the plan at that topic", /^#\/course\?topic=3/.test(await page.evaluate(() => location.hash)) && await page.locator("#wk-t3").count() === 1);
  });

  await step("plan", async () => {
    await go(page, "#/course");
    await pageOk(page, w, "plan");
    const txt = await page.locator("#view").innerText();
    check("plan: no times shown to the trainee", !noTimes.test(txt), (txt.match(noTimes) || [])[0]);
    check("plan: grouped by topic", /נושאים, \d+ פרקים/.test(txt) && await page.locator(".stagecard").count() >= 14 && !/שלב \d/.test(txt));
    check("plan: only the current topic is open", await page.locator(".tplan .thd[aria-expanded=true]").count() === 1);
    const chl = page.locator("#view a[href='#/ch/" + SEED.chapter + "']").first();
    if (!await chl.isVisible()) {
      const thd = page.locator(".tplan > section:has(a[href='#/ch/" + SEED.chapter + "']) .thd");
      await thd.click();
      check("plan: a topic opens to its chapters", await chl.isVisible() && (await thd.getAttribute("aria-expanded")) === "true");
    }
    await chl.click();
    await page.waitForSelector("#chbody");
    check("plan: a chapter link opens the chapter", (await page.evaluate(() => location.hash)) === "#/ch/" + SEED.chapter);
    const crumbs = await page.locator(".crumbs").innerText();
    check("chapter: the topic sits above the title (plan › topic)", /^תוכנית החפיפה\s*›\s*.+/.test(crumbs.trim()) && !/שלב/.test(crumbs), crumbs);
    const pos = await page.locator(".chpos").innerText();
    check("chapter: says where it sits in its topic, no times", /פרק \d+ מתוך \d+ בנושא/.test(pos) && !noTimes.test(pos), pos);
  });

  await step("chapter opens at the top", async () => {
    /* a chapter far down the list: the list scrolls to it, the page must not */
    await go(page, "#/ch/" + SEED.exam_chapter);
    await page.waitForTimeout(400);
    check("chapter: page starts at the top", await page.evaluate(() => scrollY) < 5, "scrollY " + await page.evaluate(() => scrollY));
    check("chapter: the current chapter is visible in the list", await page.evaluate(() => {
      const a = document.querySelector("#toc [aria-current]"), t = document.querySelector("#toc");
      if (!a) return false; const r = a.getBoundingClientRect(), tr = t.getBoundingClientRect();
      return r.top >= tr.top && r.bottom <= Math.min(tr.bottom, innerHeight);
    }));
    await pageOk(page, w, "exam chapter");
    await page.getByRole("navigation", { name: "מיקום" }).getByRole("link", { name: "תוכנית החפיפה" }).click();
    await page.waitForTimeout(400);
    check("chapter: breadcrumb goes to the plan", (await page.evaluate(() => location.hash)) === "#/course");
  });

  await step("chapter list and paging", async () => {
    await go(page, "#/ch/" + SEED.chapter);
    /* the side list holds every topic, like the course site: only the current topic is open */
    const tocTxt = await page.locator("#toc").innerText();
    check("chapter: the list groups every topic, only the current one open", await page.locator("#toc .grp").count() >= 14 &&
      await page.locator("#toc .wkh[aria-expanded=true]").count() === 1 && await page.locator("#toc .grp.cur [aria-current=page]").count() === 1 && /כל הנושאים/.test(tocTxt), tocTxt.slice(0, 120));
    const g2 = page.locator("#toc .grp:not(.cur) .wkh").first();
    await g2.click();
    check("chapter: another topic in the list opens on click", (await g2.getAttribute("aria-expanded")) === "true");
    await page.locator("#toc").getByRole("link", { name: "כל הנושאים" }).click(); await page.waitForTimeout(400);
    check("chapter: 'כל הנושאים' opens the plan", (await page.evaluate(() => location.hash)) === "#/course");
    await go(page, "#/ch/" + SEED.chapter);
    const nx = page.getByRole("navigation", { name: "מעבר בין פרקים" }).getByRole("link").last();
    const href = await nx.getAttribute("href");
    await nx.click(); await page.waitForTimeout(500);
    check("chapter: next-chapter link works", (await page.evaluate(() => location.hash)) === href);
    check("chapter: next chapter starts at the top", await page.evaluate(() => scrollY) < 5);
  });

  await step("locked chapter", async () => {
    await page.goto(BASE + "/#/ch/" + SEED.locked_chapter);
    await page.getByRole("link", { name: /למבחן/ }).first().waitFor({ timeout: 8000 });
    const txt = await page.locator("#view").innerText();
    check("locked chapter: says it is locked", /הפרק עדיין נעול/.test(txt));
    check("locked chapter: says how it opens (the exam with the mentor)", /עוברים עם החופף/.test(txt), txt.slice(0, 200));
    await pageOk(page, w, "locked chapter", ["/api/chapter/" + SEED.locked_chapter]);
    await page.getByRole("link", { name: /למבחן/ }).first().click();
    await page.waitForTimeout(800);
    check("locked chapter: the exam button opens the exam chapter", (await page.evaluate(() => location.hash)) === "#/ch/" + SEED.exam_chapter);
  });

  await step("exam: no questions, one card; noam's request waits", async () => {
    await go(page, "#/ch/" + SEED.exam_chapter);
    const card = page.locator("#exam");
    await card.waitFor({ timeout: 8000 });
    const txt = await card.innerText();
    check("exam: one card at the top of the chapter", await page.locator("#chbody > #exam").count() === 1 && await page.evaluate(() => document.querySelector("#chbody").firstElementChild.id === "exam"));
    check("exam: no question cards and no answer form", await page.locator("#chbody .task").count() === 0 && await page.locator("form.sub").count() === 0);
    check("exam: the card says review the material and ask the mentor", /לחזור על החומר של הנושא/.test(txt) && /לבקש מהחופף לבחון אותך/.test(txt), txt.slice(0, 160));
    check("exam: waiting for the mentor, no second request", /הבקשה אצל החופף/.test(txt) && await card.locator("form.exask").count() === 0);
    const links = card.locator(".exch a");
    check("exam: the topic's chapters are links to review", await links.count() >= 2);
    const href = await links.first().getAttribute("href");
    await links.first().click(); await page.waitForTimeout(500);
    check("exam: a chapter link opens that chapter", (await page.evaluate(() => location.hash)) === href);
    await go(page, "#/ch/" + SEED.exam_chapter);
    await pageOk(page, w, "exam card waiting");
  });

  await step("exam: omer asks to be tested", async () => {
    const octx = await browser.newContext({ locale: "he-IL", viewport: DESKTOP, colorScheme: "light" });
    const op = await octx.newPage(), ow = watch(op);
    await login(op, SEED.trainees[2][0], SEED.trainees[2][1]);
    await go(op, "#/ch/" + SEED.exam_chapter);
    const card = op.locator("#exam");
    check("exam (omer): not asked yet", await op.locator("#exam.st-ready").count() === 1);
    await pageOk(op, ow, "exam card ready");
    const btn = card.getByRole("button", { name: "אני מוכן, לבקש מבחן" });
    check("exam (omer): one request button", await btn.count() === 1);
    await card.locator("textarea[name=note]").fill("חזרתי על הכל, נוח לי בשלישי");
    await btn.click();
    check("exam (omer): a toast confirms", await toast(op, "הבקשה נשלחה לחופף"));
    await op.locator("#exam.st-waiting").waitFor({ timeout: 5000 }).catch(() => {});
    check("exam (omer): now waits for the mentor, with the note", await op.locator("#exam.st-waiting").count() === 1 && /נוח לי בשלישי/.test(await op.locator("#exam").innerText()));
    const q = (await admin("GET", "/api/manager/queue")).items.filter((x) => x.exam_request && x.chapter_id === SEED.exam_chapter);
    check("exam (omer): the mentor's queue has one item per trainee", q.length === 2 && q.every((x) => x.href.indexOf("#/exam/") === 0), JSON.stringify(q.map((x) => x.trainee)));
    await octx.close();
  });

  await step("task page", async () => {
    await go(page, "#/task/" + t3);
    await page.waitForTimeout(900);
    check("task: redirects to the chapter with the task", (await page.evaluate(() => location.hash)).indexOf("task=" + t3) > 0);
    const pos = await page.evaluate(id => {
      const el = document.getElementById("task-" + id), top = document.querySelector("header").getBoundingClientRect();
      return { t: el.getBoundingClientRect().top, h: top.top, hb: top.bottom };
    }, t3);
    check("task: header stays at the top", pos.h === 0, JSON.stringify(pos));
    check("task: the task is in view below the header", pos.t >= pos.hb - 1 && pos.t < 300, JSON.stringify(pos));
    await pageOk(page, w, "task");
    const th = await page.locator("#task-" + t3 + " .th").innerText();
    check("task: the card names its type of work", /מעבדה|עבודה כתובה|קריאה והסבר|בוחן|GameDay/.test(th), th);
    /* leaving right away: the next page must not inherit the jump */
    await page.goto(BASE + "/#/task/" + SEED.tasks[0]);
    await page.waitForTimeout(150);
    await go(page, "#/ch/" + SEED.exam_chapter);
    await page.waitForTimeout(1200);
    check("task: leaving at once, the next page starts at the top", await page.evaluate(() => scrollY) < 5, "scrollY " + await page.evaluate(() => scrollY));
    await go(page, "#/task/" + t3);
    await page.waitForTimeout(600);
  });

  let newSub;
  await step("submit an answer with a file", async () => {
    const card = page.locator("#task-" + t3);
    const ta = card.getByRole("textbox", { name: /התשובה שלך/ });
    await ta.fill("בדקתי את הקיבולת.\nה-thin pool מלא ב-80 אחוז, וה-UNMAP לא רץ.");
    await page.waitForTimeout(700);
    check("submit: the draft is saved", /נשמרה/.test(await card.locator("[data-saved]").innerText()));
    await card.locator("input[type=file]").setInputFiles({ name: "df-output.txt", mimeType: "text/plain", buffer: Buffer.from("Filesystem 1K-blocks Used\n/dev/sdb 1000 800\n") });
    await page.waitForTimeout(300);
    check("submit: the file is listed", /df-output\.txt/.test(await card.locator("[data-files]").innerText()));
    await card.getByRole("button", { name: "הסרת df-output.txt" }).click();
    check("submit: a file can be removed", !/df-output/.test(await card.locator("[data-files]").innerText()));
    await card.locator("input[type=file]").setInputFiles({ name: "df-output.txt", mimeType: "text/plain", buffer: Buffer.from("Filesystem 1K-blocks Used\n/dev/sdb 1000 800\n") });
    await page.waitForTimeout(300);
    await card.getByRole("button", { name: "הגשה לחופף" }).click();
    check("submit: confirmation", await toast(page, "ההגשה נשלחה לחופף"));
    await page.waitForTimeout(800);
    check("submit: task shows waiting for review", /מחכה לבדיקה/.test(await page.locator("#task-" + t3).innerText()));
    await pageOk(page, w, "after submit");
    const subs = await admin("GET", "/api/submissions?status=pending");
    newSub = (subs.items || []).filter(s => s.task_id === t3 && s.trainee && (s.trainee.username === noamU || s.user_id === SEED.ids[noamU])).map(s => s.id).sort((a, b) => b - a)[0];
    if (!newSub) { const all = await admin("GET", "/api/submissions"); newSub = all.items.filter(s => s.task_id === t3).map(s => s.id).sort((a, b) => b - a)[0]; }
    check("submit: the manager sees the submission", !!newSub);
    /* loop 8: the home says the answer is with the mentor, and that reading goes on meanwhile */
    const was = await page.evaluate(() => location.hash);
    await go(page, "#/");
    const mb = page.locator(".mentorbox");
    check("home: the sent answer shows as with the mentor", await mb.count() === 1 && /אצל החופף/.test(await mb.innerText()) && /מחכה לבדיקה/.test(await mb.innerText()));
    check("home: nothing to wait for", /ממשיכים לקרוא/.test(await mb.innerText()));
    await pageOk(page, w, "home with an answer at the mentor");
    await go(page, was); await page.waitForTimeout(400);
  });

  await step("returned with notes", async () => {
    const s = await admin("GET", "/api/submissions/" + newSub);
    const q = "ה-UNMAP לא רץ", i = s.body.indexOf(q);
    await admin("POST", "/api/submissions/" + newSub + "/comments", { body: "איך בדקת שה-UNMAP לא רץ?", quote: q, start: i, end: i + q.length });
    await admin("POST", "/api/submissions/" + newSub + "/review", { decision: "needs_work", comment: "חסר הסבר על ה-UNMAP.",
      files: [{ name: "unmap-example.txt", mime: "text/plain", data: Buffer.from("esxcli is not used; vCenter only\n").toString("base64") }] });
    await go(page, "#/");
    await page.evaluate(() => App.refreshMe());
    await page.waitForTimeout(300);
    /* the returned answer is the one next step (and is not listed twice under "מחכה לך") */
    const wait = page.locator("#view .hero .now");
    check("home: the next step is the returned answer", /לתקן תשובה/.test(await wait.innerText()) && await page.getByRole("heading", { name: "מחכה לך" }).count() === 0);
    check("bell: shows a new notification", /חדש/.test(await page.locator("#bell").getAttribute("aria-label")));
    await wait.getByRole("link").first().click();
    await page.waitForSelector("[data-body]");
    check("sub: opens the returned answer", (await page.evaluate(() => location.hash)) === "#/sub/" + newSub);
    check("sub: the trainee sees dates without clock times", !/\d\d:\d\d/.test(await page.locator("#view .thread").innerText()));
    const txt = await page.locator("#view").innerText();
    check("sub: shows the note and the decision", /איך בדקת/.test(txt) && /חסר הסבר/.test(txt));
    await pageOk(page, w, "returned sub");
  });

  await step("note: jump, reply, handled", async () => {
    const note = page.locator("[data-note]").first();
    await note.locator("[data-goto]").click();
    await page.waitForTimeout(600);
    check("note: quote jumps to the marked text", await page.evaluate(() => { const m = document.querySelector("mark"); const r = m.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
    await note.getByRole("button", { name: "תשובה", exact: true }).click();
    const rta = note.getByRole("textbox", { name: "תשובה להערה" });
    check("note: reply box opens with focus", await rta.evaluate(e => e === document.activeElement));
    await rta.fill("בדקתי ב-vCenter, אין reclaim.");
    await note.getByRole("button", { name: "שליחה" }).click();
    check("note: reply sent", await toast(page, "התשובה נשלחה"));
    await page.waitForTimeout(700);
    check("note: reply shows under the note", /אין reclaim/.test(await page.locator("[data-note]").first().innerText()));
    /* after leaving and coming back, one click still sends one request */
    await go(page, "#/my"); await go(page, "#/sub/" + newSub);
    const sent = [];
    const onReq = r => { if (r.method() === "POST" && /\/resolve$/.test(r.url())) sent.push(r.url()); };
    page.on("request", onReq);
    await page.locator("[data-note]").first().getByRole("button", { name: "סימון שטופל" }).click();
    check("note: marked handled", await toast(page, "ההערה סומנה כמטופלת"));
    await page.waitForTimeout(400); page.off("request", onReq);
    check("note: one click sends one request", sent.length === 1, sent.length + " requests");
    await page.waitForTimeout(700);
    check("note: button now says handled", (await page.locator("[data-resolve]").first().getAttribute("aria-pressed")) === "true");
    check("note: focus stays on the handled button", await page.evaluate(() => document.activeElement && document.activeElement.hasAttribute("data-resolve")));
    await pageOk(page, w, "after reply");
  });

  await step("files download", async () => {
    const links = page.locator("a[href^='/api/files/']");
    check("files: the answer and the returned file are listed", await links.count() >= 2);
    for (let i = 0; i < await links.count(); i++) {
      const href = await links.nth(i).getAttribute("href");
      const r = await page.request.get(BASE + href);
      check("files: " + (await links.nth(i).innerText()).split("\n")[0] + " downloads", r.status() === 200 && (await r.body()).length > 0);
    }
    const [pop] = await Promise.all([ctx.waitForEvent("page", { timeout: 4000 }).catch(() => null), links.first().click()]);
    check("files: clicking a file opens it", !!pop);
    if (pop) await pop.close();
  });

  await step("general message", async () => {
    const f = page.locator("form").filter({ has: page.getByRole("textbox", { name: /הודעה לחופף/ }) });
    await f.getByRole("textbox").fill("שאלה: לבדוק גם ב-vROps?");
    await f.locator("input[type=file]").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a", "hex") });
    await page.waitForTimeout(300);
    await f.getByRole("button", { name: "שליחה" }).click();
    check("message: sent", await toast(page, "נשלח"));
    await page.waitForTimeout(700);
    check("message: shows in the thread", /לבדוק גם ב-vROps/.test(await page.locator("#view").innerText()));
    w.take();
  });

  await step("fix and resubmit", async () => {
    await page.getByRole("link", { name: "לתקן ולהגיש" }).click();
    await page.waitForTimeout(1200);
    const card = page.locator("#task-" + t3);
    const from = card.getByRole("button", { name: "להתחיל מהתשובה הקודמת" });
    await from.waitFor({ timeout: 4000 });
    await from.click();
    const ta = card.getByRole("textbox", { name: /התשובה שלך/ });
    check("resubmit: the earlier answer is in the form", /ה-UNMAP לא רץ/.test(await ta.inputValue()));
    check("resubmit: focus goes to the form", await ta.evaluate(e => e === document.activeElement));
    await ta.fill((await ta.inputValue()) + "\nבדקתי ב-vCenter: אין space reclamation על ה-datastore.");
    await pageOk(page, w, "fix form");
    await card.getByRole("button", { name: "הגשה לחופף" }).click();
    check("resubmit: confirmation", await toast(page, "ההגשה נשלחה לחופף"));
    await page.waitForTimeout(800);
    check("resubmit: task waits for review again", /מחכה לבדיקה/.test(await page.locator("#task-" + t3).innerText()));
    await page.locator("#task-" + t3).getByRole("button", { name: "הגשת גרסה מעודכנת" }).click();
    check("resubmit: 'updated version' opens the form", await card.getByRole("textbox", { name: /התשובה שלך/ }).isVisible());
  });

  await step("my submissions", async () => {
    await go(page, "#/my");
    const txt = await page.locator("#view").innerText();
    check("my: lists waiting and older versions", /ממתינות לבדיקה/.test(txt) && /גרסאות קודמות/.test(txt));
    await pageOk(page, w, "my");
    await page.locator("#view a[href^='#/sub/']").first().click();
    await page.waitForSelector("[data-body], .thread");
    check("my: a submission opens", /^#\/sub\//.test(await page.evaluate(() => location.hash)));
    const vers = page.getByRole("navigation", { name: "גרסאות של התשובה" });
    if (await vers.count()) {
      await vers.getByRole("link").first().click(); await page.waitForTimeout(600);
      check("versions: an older version opens and says so", /גרסה קודמת/.test(await page.locator("#view").innerText()));
    }
  });

  await step("notifications", async () => {
    await page.locator("#bell").click();
    await page.waitForSelector("#view h1");
    check("bell: opens the notifications page", (await page.evaluate(() => location.hash)) === "#/notifications");
    await pageOk(page, w, "notifications");
    const item = page.locator("#view a[data-id]").first();
    if (await item.count()) {
      const href = await item.getAttribute("href");
      await item.click(); await page.waitForTimeout(700);
      check("notifications: an item opens its page", (await page.evaluate(() => location.hash)) === href);
      await go(page, "#/notifications");
    }
    const all = page.getByRole("button", { name: "סימון הכל כנקרא" });
    if (await all.count()) {
      await all.click(); await page.waitForTimeout(700);
      check("notifications: mark all read clears the bell", (await page.locator("#bell").getAttribute("aria-label")) === "התראות");
    }
  });

  await step("search", async () => {
    await go(page, "#/");
    await page.keyboard.press("/");
    check("search: '/' focuses the search box", await page.evaluate(() => document.activeElement.id === "q"));
    await page.keyboard.type("zone");
    const res = page.getByLabel("תוצאות חיפוש");
    await res.locator("a").first().waitFor({ timeout: 4000 });
    check("search: results show", await res.locator("a").count() > 0);
    await pageOk(page, w, "search open");
    await page.keyboard.press("ArrowDown");
    check("search: arrow moves into the results", await page.evaluate(() => !!document.activeElement.closest("#res")));
    const href = await page.evaluate(() => document.activeElement.getAttribute("href"));
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    check("search: Enter opens the result", (await page.evaluate(() => location.hash)).indexOf(href.split("?")[0]) === 0);
    check("search: the results close", await page.evaluate(() => document.getElementById("res").hidden));
    await page.fill("#q", "zone");
    await res.locator("a").first().waitFor({ timeout: 4000 });
    await page.keyboard.press("Escape");
    check("search: Escape closes", await page.evaluate(() => document.getElementById("res").hidden));
    await page.fill("#q", "zone");
    await res.locator("a").nth(1).waitFor({ timeout: 4000 });
    const h2 = await res.locator("a").nth(1).getAttribute("href");
    await res.locator("a").nth(1).click(); await page.waitForTimeout(800);
    check("search: clicking a result opens it", (await page.evaluate(() => location.hash)).indexOf(h2.split("?")[0]) === 0);
    await page.fill("#q", "qqqzzzxx");
    await page.waitForTimeout(700);
    check("search: no results says so", /לא נמצאו/.test(await res.innerText()));
    await page.fill("#q", "");
  });

  await step("copy buttons", async () => {
    await go(page, "#/ch/performance");
    const cp = page.getByRole("button", { name: "העתקה" }).first();
    await cp.scrollIntoViewIfNeeded();
    await cp.click();
    check("copy: button says copied", await page.getByRole("button", { name: "הועתק" }).first().waitFor({ timeout: 2000 }).then(() => true, () => false));
    /* on plain http (no clipboard API) the copy goes through a hidden text box: the page must not move or lose focus */
    await page.evaluate(() => Object.defineProperty(window, "isSecureContext", { value: false, configurable: true }));
    const cp2 = page.getByRole("button", { name: "העתקה" }).nth(2);
    await cp2.scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
    const y0 = await page.evaluate(() => scrollY);
    await cp2.focus(); await page.keyboard.press("Enter");
    check("copy over http: says copied", await page.getByRole("button", { name: "הועתק" }).first().waitFor({ timeout: 2000 }).then(() => true, () => false));
    check("copy over http: the page stays in place", Math.abs(await page.evaluate(() => scrollY) - y0) < 5, y0 + " -> " + await page.evaluate(() => scrollY));
    check("copy over http: focus stays on the button", await page.evaluate(() => document.activeElement.tagName === "BUTTON" && /הועתק|העתקה/.test(document.activeElement.textContent)));
  });

  await step("lesson full screen", async () => {
    await go(page, "#/ch/fc-design");
    const b = page.locator("figure button[aria-pressed]").first();
    if (!await b.count()) return check("lesson: chapter has a lesson", false);
    await b.scrollIntoViewIfNeeded();
    await b.click();
    check("lesson: opens full screen", (await b.getAttribute("aria-pressed")) === "true");
    const fig = await page.evaluate(() => { const f = document.querySelector("figure:has(button[aria-pressed=true])"); if (!f) return null; const r = f.getBoundingClientRect(); return [r.top, r.left, r.width, r.height, innerWidth, innerHeight]; });
    check("lesson: covers the window", fig && fig[0] <= 1 && fig[2] >= fig[4] - 2 && fig[3] >= fig[5] - 2, JSON.stringify(fig));
    check("lesson: the close button is clickable", (await blocked(page)).every(x => x.indexOf("סגירה") < 0));
    await page.keyboard.press("Escape");
    check("lesson: Escape closes", (await b.getAttribute("aria-pressed")) === "false");
    await b.click();
    await page.frameLocator("figure.lesson iframe").first().locator("body").click({ position: { x: 20, y: 20 } }).catch(() => {});
    await page.keyboard.press("Escape");
    /* the lesson tells the app by a message, which arrives a moment later */
    await page.waitForFunction(() => document.querySelector("figure button[aria-pressed]").getAttribute("aria-pressed") === "false", null, { timeout: 2000 }).catch(() => {});
    check("lesson: Escape closes after clicking inside the lesson", (await b.getAttribute("aria-pressed")) === "false");
    check("lesson: focus returns to its button", await b.evaluate(e => e === document.activeElement));
    await page.waitForTimeout(400);  /* the page settles back (scroll, layout) before the next click */
    if ((await b.getAttribute("aria-pressed")) === "true") await b.click();
    await b.click();
    await page.waitForTimeout(200);
    check("lesson: its button now reads סגירה", (await b.innerText()).trim() === "סגירה");
    await b.click();
    check("lesson: the close button closes", (await b.getAttribute("aria-pressed")) === "false");
    check("lesson: page scroll comes back", await page.evaluate(() => !document.body.classList.contains("lesson-open")));
    await b.click();
    await page.goBack(); await page.waitForTimeout(600);
    check("lesson: leaving it with Back keeps the next page scrollable", await page.evaluate(() => getComputedStyle(document.body).overflowY !== "hidden"));
    w.take();
  });

  await step("mark chapter read", async () => {
    await go(page, "#/ch/scsi");
    const mr = page.locator("#markread");
    const label = await mr.innerText();
    await mr.scrollIntoViewIfNeeded(); await mr.click();
    await page.waitForTimeout(900);
    if (/קראתי/.test(label)) {
      check("read: moves to the next chapter", (await page.evaluate(() => location.hash)) !== "#/ch/scsi");
      check("read: the next chapter starts at the top", await page.evaluate(() => scrollY) < 5);
    } else check("read: unmark works", /קראתי/.test(await page.locator("#markread").innerText()));
  });

  await step("theme", async () => {
    await go(page, "#/");
    await page.locator("#theme").click();
    check("theme: switches to dark", (await page.evaluate(() => document.documentElement.dataset.theme)) === "dark");
    await page.reload(); await page.waitForSelector("#view h1");
    check("theme: kept after reload", (await page.evaluate(() => document.documentElement.dataset.theme)) === "dark");
    await pageOk(page, w, "home dark");
    for (const r of ["#/course", "#/ch/" + SEED.exam_chapter, "#/sub/" + newSub, "#/my"]) { await go(page, r); await pageOk(page, w, "dark " + r); }
    await page.locator("#theme").click();
    check("theme: back to light", (await page.evaluate(() => document.documentElement.dataset.theme)) === "light");
  });

  await step("password", async () => {
    await page.locator("#who").click();
    await page.getByRole("menuitem", { name: "החלפת סיסמה" }).click();
    await page.waitForSelector("#pwf");
    await pageOk(page, w, "password");
    await page.getByLabel("הסיסמה הנוכחית").fill(pw);
    await page.getByLabel(/^סיסמה חדשה/).fill("abcd");
    await page.getByLabel("הסיסמה החדשה שוב").fill("abce");
    await page.getByRole("button", { name: "שמירה" }).click();
    check("password: mismatch is reported", /לא זהות/.test(await page.locator("#pwerr").innerText()));
    await page.getByLabel("הסיסמה החדשה שוב").fill("abcd");
    await page.getByRole("button", { name: "שמירה" }).click();
    check("password: saved", await toast(page, "הסיסמה נשמרה"));
    await page.waitForTimeout(500);
    await page.goto(BASE + "/#/password"); await page.waitForSelector("#pwf");
    await page.getByLabel("הסיסמה הנוכחית").fill("abcd");
    await page.getByLabel(/^סיסמה חדשה/).fill(pw);
    await page.getByLabel("הסיסמה החדשה שוב").fill(pw);
    await page.getByRole("button", { name: "שמירה" }).click();
    check("password: changed back", await toast(page, "הסיסמה נשמרה"));
  });

  await step("logout", async () => {
    await page.waitForTimeout(400);
    await page.locator("#who").click();
    await page.keyboard.press("ArrowDown");
    check("menu: arrow keys move", await page.evaluate(() => document.activeElement.getAttribute("role") === "menuitem"));
    await page.getByRole("menuitem", { name: "יציאה" }).click();
    check("logout: back to the login form", await page.locator("#loginf").waitFor({ timeout: 5000 }).then(() => true, () => false));
    await page.reload();
    check("logout: the session is gone", await page.locator("#loginf").waitFor({ timeout: 5000 }).then(() => true, () => false));
    w.take(["/api/me"]);
  });
  await ctx.close();

  /* ================= GameDay drill, as the trainee it was given to ================= */
  await step("drill", async () => {
    /* the manager starts the drill (with real apply off, a drill with a script may start by hand) */
    await admin("POST", "/api/drills/" + SEED.drill + "/state", { state: "live", outcome: "" }).catch(e => check("drill: the manager can start it", false, e.message));
    const dctx = await browser.newContext({ locale: "he-IL", viewport: DESKTOP });
    const dp = await dctx.newPage(); const dw = watch(dp);
    await login(dp, "omer", "1234");
    const card = dp.locator("a[href='#/drill/" + SEED.drill + "']");
    if (await card.count()) check("drill: the home card shows no time", !/לפני|\d\d:\d\d/.test(await card.innerText()), await card.innerText());
    if (await card.count()) {
      await card.click(); await dp.waitForSelector("#view h1");
      check("drill: opens from the home page", (await dp.evaluate(() => location.hash)) === "#/drill/" + SEED.drill);
      await pageOk(dp, dw, "drill");
      const dtxt = await dp.locator("#view").innerText();
      check("drill: no clock or duration on the trainee side", !(await dp.locator("#timer, [role=timer]").count()) && !/\d\d:\d\d|מאז שהתקלה|התחיל לפני/.test(dtxt), dtxt.slice(0, 120));
      /* only the symptom, the hints and the answer box: no steps, no "how to work" text, nothing naming the cause */
      check("drill: the symptom card is there, without its label repeated", await dp.locator(".symptom").isVisible() && !/מה רואים:/.test(await dp.locator(".symptom").innerText()));
      check("drill: no extra text (no steps list, no how-to)", !(await dp.locator(".howto, .tdrillp ol").count()) && !/איך עובדים|מתקנים תקלה שהחופף/.test(dtxt), dtxt.slice(0, 200));
      check("drill: the hints are on the page", (await dp.locator(".task.bare details.hint").count()) > 0);
      const box = dp.locator(".task.bare form.sub textarea");
      check("drill: the answer box is on the page", await box.isVisible());
      await box.fill("ה-Target של fc1/5 נעלם בשני ה-hosts; הפורט היה shutdown.");
      await dp.locator(".task.bare form.sub [type=submit]").click();
      await dp.waitForFunction(() => /מחכה לבדיקה/.test(document.querySelector("#view").textContent));
      check("drill: the answer goes from the drill page and the page stays", (await dp.evaluate(() => location.hash)) === "#/drill/" + SEED.drill);
    } else check("drill: the live drill shows on the home page", false);
    await dctx.close();
  });

  /* ================= SANset practice: an ordinary task, opened alone; a lab drill waits for the mentor ================= */
  await step("sanset", async () => {
    const sctx = await browser.newContext({ locale: "he-IL", viewport: DESKTOP });
    const sp = await sctx.newPage(); const sw = watch(sp);
    await login(sp, SEED.trainees[1][0], SEED.trainees[1][1]);
    await go(sp, "#/task/gameday-11"); await sp.waitForSelector("#task-gameday-11");
    const card = sp.locator("#task-gameday-11");
    check("sanset: the card names it SANset practice and says where to click", /תרגול ב-SANset/.test(await card.locator(".th").innerText()) && /Game days › Simulated/.test(await card.locator(".sanwhere").innerText()));
    check("sanset: the trainee can answer it with no drill", await card.locator("form.sub textarea").count() === 1);
    const lab = sp.locator("#task-gameday-1");
    check("sanset: a lab drill shows one line until the mentor starts it", await lab.count() === 1 && /החופף מפעיל/.test(await lab.innerText()) && !(await lab.locator("form.sub, details.hint, .gd-card").count()));
    await pageOk(sp, sw, "sanset task");
    await sctx.close();
  });

  /* ================= hints, as yael (every exam passed, so the chapters with hints are open) ================= */
  await step("hints", async () => {
    const exp = await admin("GET", "/api/admin/export");
    const t = exp.tasks.find(x => (x.hints || []).length && x.kind === "task");
    if (!t) return check("hints: the content has a task with hints", false);
    const hctx = await browser.newContext({ locale: "he-IL", viewport: DESKTOP });
    const hp = await hctx.newPage(); const hw = watch(hp);
    await login(hp, SEED.trainees[1][0], SEED.trainees[1][1]);
    await go(hp, "#/task/" + t.id); await hp.waitForTimeout(600);
    const hint = hp.locator("#task-" + t.id + " details").first();
    await hint.locator("summary").click();
    await hp.waitForTimeout(700);
    check("hints: opens", await hint.evaluate(d => d.open));
    check("hints: loads its text", !/נטען/.test(await hint.innerText()) && (await hint.innerText()).length > (t.hints[0].label || "").length + 5);
    await hint.locator("summary").click();
    check("hints: closes", !(await hint.evaluate(d => d.open)));
    await hint.locator("summary").focus(); await hp.keyboard.press("Enter");
    check("hints: opens from the keyboard", await hint.evaluate(d => d.open));
    await pageOk(hp, hw, "hint open");
    await hctx.close();
  });

  /* ================= reading: continue where you stopped (any PC), next / previous, reading mode ================= */
  await step("reading", async () => {
    const [yu, ypw] = SEED.trainees[1];
    const rctx = await browser.newContext({ locale: "he-IL", viewport: DESKTOP });
    const rp = await rctx.newPage(); const rw = watch(rp);
    await login(rp, yu, ypw);
    await go(rp, "#/ch/disks");
    check("reading: the sheet is most of the screen", await rp.evaluate(() => document.querySelector(".reader>article").getBoundingClientRect().width > innerWidth * 0.7));
    const tocIn = await rp.evaluate(() => { const t = document.getElementById("toc"), a = t.querySelector("a[aria-current]"); if (!a) return false; const r = a.getBoundingClientRect(), tr = t.getBoundingClientRect(); return r.top >= tr.top && r.bottom <= Math.min(tr.bottom, innerHeight); });
    check("reading: the current chapter is in view in the list", tocIn);
    const target = await rp.evaluate(() => { const hs = [...document.querySelectorAll("#chbody > h2[id], #chbody > section > h2[id]")]; const h = hs[2] || hs[hs.length - 1]; h.scrollIntoView({ block: "start" }); return h.id; });
    await rp.waitForTimeout(1800);
    check("reading: the progress bar fills while reading", await rp.evaluate(() => { const b = document.getElementById("readprog"); return !b.hidden && parseFloat(b.firstChild.style.width) > 0; }));
    /* logout, then log in again in a new browser (another PC): the home page offers the same section */
    await rp.evaluate(() => fetch("/api/logout", { method: "POST", headers: { "X-ONB": "1" } }));
    await rctx.close();
    const r2 = await browser.newContext({ locale: "he-IL", viewport: DESKTOP });
    const rq = await r2.newPage(); const qw = watch(rq);
    await login(rq, yu, ypw);
    const res = rq.locator("#resume");
    check("resume: home offers to continue where you stopped", await res.isVisible() && /להמשיך מאיפה שעצרת/.test(await rq.locator("#view").innerText()));
    check("resume: it names the chapter", /ביטים, בלוקים ודיסקים|disks/.test(await rq.locator("#view").innerText()));
    await pageOk(rq, qw, "home with continue");
    await res.click();
    await rq.waitForSelector("#chbody"); await rq.waitForTimeout(500);
    check("resume: opens the same chapter", /^#\/ch\/disks/.test(await rq.evaluate(() => location.hash)), await rq.evaluate(() => location.hash));
    check("resume: at the same section", await rq.evaluate((id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= 0 && r.top < 220; }, target), target);
    /* next and previous: the top buttons, the keyboard (RTL: Alt+← is forward), the bottom pager */
    const nextHref = await rq.locator(".rtools a[rel=next]").getAttribute("href");
    await rq.keyboard.press("Alt+ArrowLeft"); await rq.waitForSelector("#chbody"); await rq.waitForTimeout(500);
    check("keys: Alt+← opens the next chapter", (await rq.evaluate(() => location.hash)) === nextHref, await rq.evaluate(() => location.hash));
    check("keys: a new chapter starts at its top", await rq.evaluate(() => scrollY < 50));
    await rq.keyboard.press("Alt+ArrowRight"); await rq.waitForTimeout(700);
    check("keys: Alt+→ goes back", /^#\/ch\/disks$/.test(await rq.evaluate(() => location.hash)), await rq.evaluate(() => location.hash));
    await rq.keyboard.press("BracketLeft"); await rq.waitForTimeout(700);
    check("keys: [ also goes forward", (await rq.evaluate(() => location.hash)) === nextHref);
    await rq.locator(".rtools a[rel=prev]").click(); await rq.waitForTimeout(700);
    check("top buttons: previous chapter", /^#\/ch\/disks$/.test(await rq.evaluate(() => location.hash)));
    await rq.locator(".rtools a[rel=next]").click(); await rq.waitForTimeout(700);
    check("top buttons: next chapter", (await rq.evaluate(() => location.hash)) === nextHref);
    await rq.fill("#q", "a"); await rq.keyboard.press("BracketRight"); await rq.waitForTimeout(400);
    check("keys: typing in a box doesn't move", (await rq.evaluate(() => location.hash)) === nextHref);
    await rq.fill("#q", ""); await rq.locator("#view h1").click();
    check("keys: the hint is shown", /Alt/.test(await rq.locator(".kbdhint").innerText()));
    /* back to top */
    await rq.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await rq.waitForTimeout(300);
    check("back to top: shows down the page", await rq.locator("#totop").isVisible());
    await rq.locator("#totop").click(); await rq.waitForTimeout(200);
    check("back to top: goes to the top", await rq.evaluate(() => scrollY < 5));
    /* reading mode: only the sheet; kept in this browser; Esc leaves it */
    await rq.locator("#focusbtn").click();
    check("reading mode: the side columns hide", !(await rq.locator("#toc").isVisible()) && (await rq.locator("#focusbtn").getAttribute("aria-pressed")) === "true");
    await pageOk(rq, qw, "reading mode");
    await rq.reload(); await rq.waitForSelector("#chbody"); await rq.waitForTimeout(300);
    check("reading mode: kept after a reload", !(await rq.locator("#toc").isVisible()));
    await rq.keyboard.press("Escape"); await rq.waitForTimeout(200);
    check("reading mode: Esc leaves it", await rq.locator("#toc").isVisible());
    /* the list folds to a rail and opens again */
    await rq.locator("#railbtn").click();
    check("rail: the list folds", !(await rq.locator("#toc .tocl").isVisible()) && await rq.locator("#tocopen").isVisible());
    await pageOk(rq, qw, "folded list");
    await rq.locator("#tocopen").click();
    check("rail: the list opens again", await rq.locator("#toc .tocl").isVisible());
    await r2.close();
  });

  /* ================= the mentor's approval reaches the home with his words (loop 8) ================= */
  await step("approval on the home", async () => {
    const [yu, ypw] = SEED.trainees[1];
    const yApi = await apiLogin(yu, ypw);
    const sub = await yApi("POST", "/api/submissions", { task_id: SEED.tasks[1], body: "תשובה לבדיקה." });
    await admin("POST", "/api/submissions/" + sub.id + "/review", { decision: "approved", comment: "עבודה מסודרת, החשבון נכון." });
    const actx = await browser.newContext({ locale: "he-IL", viewport: PHONE });
    const ap = await actx.newPage(); const aw = watch(ap);
    await login(ap, yu, ypw);
    const mb = ap.locator(".mentorbox");
    const txt = (await mb.count()) ? await mb.innerText() : "";
    check("approval: the home shows it with the mentor's words", /אושר:/.test(txt) && /עבודה מסודרת, החשבון נכון/.test(txt), txt.slice(0, 120));
    check("approval: no times, no score", !noTimes.test(txt) && !/ציון|נקודות/.test(txt));
    check("approval: nothing on the phone is covered", (await blocked(ap)).length === 0, (await blocked(ap)).join("; "));
    await pageOk(ap, aw, "home with an approval");
    await mb.locator('a[href="#/sub/' + sub.id + '"]').click();
    await ap.waitForSelector(".thread"); await ap.waitForTimeout(400);
    await go(ap, "#/");
    check("approval: once read it leaves the home", !/עבודה מסודרת/.test(await ap.locator("#view").innerText()));
    await actx.close();
  });

  /* ================= skips ("פטור"): the mentor lets the trainee skip; the trainee has no such control ================= */
  await step("skip", async () => {
    const [yu, ypw] = SEED.trainees[1];
    const yApi = await apiLogin(yu, ypw);
    const yid = SEED.ids[yu];
    /* the trainee can't create or remove a skip, for themselves or anyone */
    for (const p of ["/skip", "/unskip"]) {
      const r = await yApi("POST", "/api/manager/trainee/" + yid + p, { task_ids: [SEED.tasks[2]] }).then(() => 200, (e) => +(e.message.match(/ (\d{3}) /) || [])[1]);
      check("skip: a trainee gets 403 on " + p, r === 403, r);
    }
    /* the mentor skips one task with a note, and a whole chapter the trainee has not touched */
    const t3 = SEED.tasks[2], t3ch = (await yApi("GET", "/api/task/" + t3)).chapter_id;
    await admin("POST", "/api/manager/trainee/" + yid + "/skip", { task_ids: [t3], note: "עשית את זה בעבודה הקודמת" });
    const ol = await yApi("GET", "/api/outline");
    const whole = ol.chapters.find((c) => c.week && c.tasks >= 2 && !ol.locked[c.id] && c.id !== t3ch && !Object.keys(ol.status).some((k) => k.indexOf(c.id + "-") === 0));
    await admin("POST", "/api/manager/trainee/" + yid + "/skip", { chapter_id: whole.id });
    const sctx = await browser.newContext({ locale: "he-IL", viewport: DESKTOP });
    const sp = await sctx.newPage(); const sw = watch(sp);
    await login(sp, yu, ypw);
    await go(sp, "#/ch/" + t3ch + "?task=" + t3);
    const card = sp.locator("#task-" + t3);
    await card.waitFor();
    const ctext = await card.innerText();
    check("skip: the task card shows the grey 'פטור (החופף)' tag", await card.locator(".pill.skip").first().innerText() === "פטור (החופף)", ctext.slice(0, 120));
    check("skip: the task card shows the mentor's note", /עשית את זה בעבודה הקודמת/.test(ctext));
    check("skip: the trainee can still read and answer it", await card.locator(".tb").count() === 1 && await card.locator("form.sub").count() === 1);
    check("skip: the tag is grey, not a colour", await card.locator(".pill.skip").first().evaluate((e) => { const c = getComputedStyle(e).color.match(/\d+/g).map(Number); return Math.max(...c) - Math.min(...c) < 30; }));
    const ctrl = await sp.evaluate(() => [...document.querySelectorAll("button, [role=button], input[type=submit]")].filter((b) => { const c = b.cloneNode(true); c.querySelectorAll(".pill").forEach((x) => x.remove()); return /פטור/.test(c.textContent) || b.matches("[data-skip],[data-skipch],[data-unskip],[data-unskipch]"); }).length);
    check("skip: no skip control anywhere for the trainee", ctrl === 0, ctrl);
    check("skip: the chapter list marks the whole skipped chapter", /פטור \(החופף\)/.test(await sp.locator('#toc a[href="#/ch/' + whole.id + '"]').innerText()));
    await pageOk(sp, sw, "skipped task");
    await go(sp, "#/ch/" + whole.id);
    check("skip: the chapter's line says it is all skipped", /פטור מכל המשימות בפרק/.test(await sp.locator(".chpos").innerText()));
    check("skip: every task of the skipped chapter shows the tag", await sp.locator("#chbody .task .pill.skip").count() === whole.tasks);
    await go(sp, "#/course");
    const row = sp.locator('.tplan a[href="#/ch/' + whole.id + '"]');
    if (!(await row.isVisible())) await sp.locator(".tplan > section:has(a[href='#/ch/" + whole.id + "']) .thd").click();
    check("skip: the plan's chapter list shows the tag", /פטור \(החופף\)/.test(await row.innerText()));
    check("skip: no skip control on the plan", await sp.locator("button:has-text('פטור'), [data-skip], [data-skipch]").count() === 0);
    await pageOk(sp, sw, "plan with a skipped chapter");
    await admin("POST", "/api/manager/trainee/" + yid + "/unskip", { chapter_id: whole.id });
    await sctx.close();
  });

  /* ================= progress made visible (loop 5): a finished topic, self-check marks, the exact place ================= */
  await step("progress", async () => {
    const [ou, opw] = SEED.trainees[2];
    const pctx = await browser.newContext({ locale: "he-IL", viewport: DESKTOP });
    const pp = await pctx.newPage(); const pw2 = watch(pp);
    await login(pp, ou, opw);
    check("topic done: no card before anything is finished", await pp.locator("#tdone").count() === 0);
    await go(pp, "#/ch/start");
    await pp.locator("#markread").scrollIntoViewIfNeeded(); await pp.locator("#markread").click();
    await pp.waitForSelector("#tdone", { timeout: 4000 });
    const card = await pp.locator("#tdone").innerText();
    check("topic done: the last read of a topic shows a calm card in place", /סיימת את הנושא פתיחה/.test(card) && /^#\/ch\/start/.test(await pp.evaluate(() => location.hash)), card.slice(0, 80));
    check("topic done: no times, no score", !noTimes.test(card) && !/נקודות|ציון|רצף/.test(card), (card.match(noTimes) || [])[0]);
    const nx = pp.locator("#tdone a.btn.pri");
    check("topic done: it leads to the next topic", /יסודות אחסון/.test(await nx.innerText()) && (await nx.getAttribute("href")) === "#/ch/disks");
    /* loop 8: the page stays, so the list and the position line show the read mark at once; one red step only */
    check("topic done: the chapter list shows it read", await pp.locator('#toc a[href="#/ch/start"] .ck.y').count() === 1);
    check("topic done: the position line says read", /נקרא/.test(await pp.locator(".chpos").innerText()));
    check("topic done: the next-chapter link is quiet beside the card", await pp.evaluate(() => { const a = document.querySelector(".tdone+.pn>a.nx"), b = document.querySelector("#tdone .btn.pri"); return !!a && getComputedStyle(a).backgroundColor !== getComputedStyle(b).backgroundColor; }));
    await pageOk(pp, pw2, "topic done in the reader");
    await go(pp, "#/");
    check("topic done: the home shows it too", /סיימת את הנושא פתיחה/.test(await pp.locator("#tdone").innerText()));
    check("topic done: on the home its button is not a second red step", await pp.locator("#tdone .btn.pri").count() === 0 && await pp.locator("#tdone a.btn").count() === 1);
    await pageOk(pp, pw2, "home with a finished topic");
    await pp.locator("#tdclose").click();
    check("topic done: it closes", await pp.locator("#tdone").count() === 0);
    await pp.reload(); await pp.waitForSelector("#view h1"); await pp.waitForTimeout(300);
    check("topic done: closed stays closed", await pp.locator("#tdone").count() === 0);
    /* self-check: the answer opens freely; "לא" is saved and shows "לחזור לזה" next time */
    await go(pp, "#/ch/disks");
    const sc = pp.locator("#chbody details.sc").first();
    check("self-check: no buttons inside a closed answer", await sc.locator(".scmark").count() === 0);
    await sc.locator("summary").click();
    await sc.locator("button[data-sc=n]").click();
    check("self-check: the mark is pressed", (await sc.locator("button[data-sc=n]").getAttribute("aria-pressed")) === "true");
    await pageOk(pp, pw2, "self-check open");
    await pp.reload(); await pp.waitForSelector("#chbody"); await pp.waitForTimeout(300);
    check("self-check: 'חזור לזה' shows on the question next time", await pp.locator("#chbody details.sc").first().locator(".scback").isVisible());
    check("self-check: other questions stay plain", !(await pp.locator("#chbody details.sc").nth(1).locator(".scback").isVisible()));
    /* the review page: one question at a time, the answer behind a button, the mark saved, a calm end */
    check("review: nothing to ask before a chapter is read", (await (async () => { await go(pp, "#/practice"); return pp.locator("#prac .btn.pri").count(); })()) === 1);
    await pp.evaluate(() => Promise.all(["storage-types", "array"].map((c) => App.post("/api/my/read/" + c, {}))));
    await go(pp, "#/");
    check("review: the home offers it, and not as a second red step", await pp.locator("#rvhome").count() === 1 && await pp.locator("#rvhome .btn.pri").count() === 0);
    await pp.locator("#rvhome").click(); await pp.waitForSelector("#rvshow");
    check("review: a question, its answer hidden", await pp.locator("#rvh").isVisible() && !(await pp.locator("#rva").isVisible()));
    await pageOk(pp, pw2, "review question");
    const rvN = +(await pp.locator(".rvtop .muted").textContent()).match(/(\d+)\s*$/)[1];
    for (let k = 0; k < rvN; k++) {
      await pp.locator("#rvshow").click();
      if (!k) { check("review: the answer opens", await pp.locator("#rva").isVisible()); await pageOk(pp, pw2, "review answer"); }
      await pp.locator('[data-v="' + (k ? "k" : "n") + '"]').click();
      await pp.waitForFunction((n) => document.querySelector("#rvend") || new RegExp("שאלה " + n + " ").test(document.querySelector(".rvtop").textContent), k + 2);
    }
    check("review: the end names the chapter to go back to", await pp.locator(".rvback li").count() === 1 && await pp.locator("#rvend").isVisible());
    check("review: no score on the page", !/\d+\s*(%|נקודות)/.test(await pp.locator("#prac").textContent()));
    await pageOk(pp, pw2, "review end");
    /* the exact place: a paragraph in the middle of a section comes back at the same height */
    await pp.evaluate(() => App.post("/api/my/read/array", { read: false }));
    await go(pp, "#/ch/array");
    const mark = await pp.evaluate(() => { const ps = [...document.querySelectorAll("#chbody > p, #chbody > section > p")]; const p = ps[Math.floor(ps.length / 2)];
      scrollTo(0, p.getBoundingClientRect().top + scrollY - 300); return { t: p.textContent.slice(0, 50), top: Math.round(p.getBoundingClientRect().top) }; });
    await pp.waitForTimeout(1800);
    await go(pp, "#/");
    await pp.locator("#resume").click();
    await pp.waitForSelector("#chbody"); await pp.waitForTimeout(500);
    const back = await pp.evaluate((t) => { const p = [...document.querySelectorAll("#chbody p")].find(x => x.textContent.slice(0, 50) === t); return p ? Math.round(p.getBoundingClientRect().top) : null; }, mark.t);
    check("resume: back to the exact place, not only the section", back !== null && Math.abs(back - mark.top) <= 30, "was " + mark.top + ", now " + back);
    await pctx.close();
  });

  /* ================= wide screen: the dashboard and the chapter outline column ================= */
  await step("wide screen", async () => {
    const wctx = await browser.newContext({ locale: "he-IL", viewport: { width: 1920, height: 1080 } });
    const wp = await wctx.newPage(); const ww = watch(wp);
    await login(wp, noamU, pw);
    const home = await wp.evaluate(() => { const r = document.querySelector("#view .tday").getBoundingClientRect(); return [r.width, Math.round(r.left + r.width / 2)]; });
    check("wide: home is one comfortable centred column", home[0] <= 1200 && Math.abs(home[1] - 960) < 20, JSON.stringify(home));
    check("wide: the topics are cards in a grid", await wp.evaluate(() => getComputedStyle(document.querySelector(".tstages .stages")).gridTemplateColumns.split(" ").length >= 3));
    await go(wp, "#/ch/" + SEED.chapter);
    const outline = wp.getByRole("complementary", { name: "בפרק הזה" });
    check("wide: the chapter outline column shows", await outline.isVisible());
    const jump = outline.locator("[data-jump^='task-']").first();
    if (await jump.count()) {
      const id = await jump.getAttribute("data-jump");
      await jump.click(); await wp.waitForTimeout(300);
      check("wide: a task in the outline scrolls to it", await wp.evaluate((i) => { const r = document.getElementById(i).getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight / 2; }, id));
    }
    check("wide: reading lines stay under ~90 characters", await wp.evaluate(() => {
      const p = document.querySelector("#chbody > p"); if (!p) return true;
      return p.getBoundingClientRect().width / parseFloat(getComputedStyle(p).fontSize) <= 56;
    }));
    await pageOk(wp, ww, "wide chapter");
    await wctx.close();
  });

  /* ================= phone, dark ================= */
  await step("phone", async () => {
    const pctx = await browser.newContext({ locale: "he-IL", viewport: PHONE, colorScheme: "dark", isMobile: true, hasTouch: true });
    const pp = await pctx.newPage(); const pw2 = watch(pp);
    await login(pp, SEED.trainees[1][0], SEED.trainees[1][1]);
    await pageOk(pp, pw2, "phone home");
    await pp.locator("#burger").click();
    check("phone: the menu opens", (await pp.locator("#burger").getAttribute("aria-expanded")) === "true");
    await pageOk(pp, pw2, "phone menu open");
    await pp.mouse.click(200, 700);
    check("phone: a tap outside closes the menu", (await pp.locator("#burger").getAttribute("aria-expanded")) === "false");
    await pp.locator("#burger").click();
    await pp.getByRole("navigation", { name: "ניווט ראשי" }).getByRole("link", { name: "תוכנית החפיפה" }).click();
    await pp.waitForTimeout(600);
    check("phone: a menu link navigates and closes the menu", (await pp.evaluate(() => location.hash)) === "#/course" && (await pp.locator("#burger").getAttribute("aria-expanded")) === "false");
    await pageOk(pp, pw2, "phone plan");
    await go(pp, "#/ch/" + SEED.exam_chapter);
    await pageOk(pp, pw2, "phone chapter");
    check("phone: chapter starts at the top", await pp.evaluate(() => scrollY) < 5);
    await pp.locator("#tocbtn").click();
    check("phone: chapter list opens", (await pp.locator("#tocbtn").getAttribute("aria-expanded")) === "true");
    check("phone: the current chapter is visible in the list", await pp.evaluate(() => { const a = document.querySelector("#toc [aria-current]"); if (!a) return false; const r = a.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
    check("phone: focus moves into the open list", await pp.evaluate(() => !!document.activeElement.closest("#toc")));
    await pageOk(pp, pw2, "phone chapter list");
    await pp.keyboard.press("Escape");
    check("phone: Escape closes the list and focus goes back to its button", (await pp.locator("#tocbtn").getAttribute("aria-expanded")) === "false" && await pp.evaluate(() => document.activeElement.id === "tocbtn"));
    await pp.locator("#tocbtn").click();
    await pp.locator("#tocx").click();
    check("phone: chapter list closes", (await pp.locator("#tocbtn").getAttribute("aria-expanded")) === "false");
    await go(pp, "#/sub/" + SEED.subs[1]);
    await pageOk(pp, pw2, "phone returned sub");
    /* acting on a note far down the page keeps the place and the focus */
    const rz = pp.locator("[data-note]").last().locator("[data-resolve]");
    await rz.scrollIntoViewIfNeeded();
    const y0 = await pp.evaluate(() => scrollY), id = await rz.getAttribute("data-resolve");
    await rz.click();
    await toast(pp, "ההערה סומנה כמטופלת"); await pp.waitForTimeout(500);
    const y1 = await pp.evaluate(() => scrollY);
    check("phone: marking a note handled keeps the place on the page", y0 > 100 && Math.abs(y1 - y0) < 40, y0 + " -> " + y1);
    check("phone: and keeps focus on its button", await pp.evaluate(i => document.activeElement && document.activeElement.getAttribute("data-resolve") === i, id));
    const form = pp.locator("form").filter({ has: pp.getByRole("textbox", { name: /הודעה לחופף/ }) });
    await form.getByRole("textbox").fill("עדכון: בדקתי את מצב הנתיבים.");
    await form.getByRole("button", { name: "שליחה" }).scrollIntoViewIfNeeded();
    const y2 = await pp.evaluate(() => scrollY);
    await form.getByRole("button", { name: "שליחה" }).click();
    await toast(pp, "נשלח"); await pp.waitForTimeout(500);
    check("phone: sending a message keeps the place on the page", Math.abs(await pp.evaluate(() => scrollY) - y2) < 300, y2 + " -> " + await pp.evaluate(() => scrollY));
    await go(pp, "#/task/" + SEED.tasks[0]);
    await pp.waitForTimeout(900);
    await pageOk(pp, pw2, "phone task");
    await go(pp, "#/ch/fc-design");
    const lb = pp.locator("figure button[aria-pressed]").first();
    await lb.scrollIntoViewIfNeeded(); await lb.click();
    await pageOk(pp, pw2, "phone lesson full screen");
    await lb.click();
    check("phone: lesson closes", (await lb.getAttribute("aria-pressed")) === "false");
    await go(pp, "#/");
    await pp.fill("#q", "zone");
    await pp.getByLabel("תוצאות חיפוש").locator("a").first().waitFor({ timeout: 4000 });
    await pageOk(pp, pw2, "phone search");
    check("phone: the open search box fits the header", await pp.evaluate(() => { const r = document.getElementById("q").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 200; }));
    await pp.getByLabel("תוצאות חיפוש").locator("a").first().tap();
    await pp.waitForTimeout(700);
    check("phone: tapping a result opens it", /^#\/(ch|task)\//.test(await pp.evaluate(() => location.hash)));
    check("phone: header controls are back after the search", (await blocked(pp)).length === 0 && await pp.locator("#bell").isVisible());
    await pctx.close();
  });

  await browser.close();
  console.log((failed ? "FAILED" : "PASSED") + ": " + passed + " ok, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
