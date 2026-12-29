/* Real-browser checks of the manager (חופף) side, with playwright-core and a local Chrome.
     NODE_PATH=<dir with playwright-core> node tests/browser/mentor_flows.js http://127.0.0.1:8092 /tmp/e2e.json
   Needs a fresh server filled by tests/e2e_seed.py (the checks change its data). Chrome from CHROME_PATH
   (default /usr/bin/google-chrome); SHOTS_DIR=<dir> saves a screenshot of every page in the sweep.
   One line per check; exits 1 if any check fails.
   Selectors use roles, visible text, ids and data- attributes only, so a restyle does not break them. */
"use strict";
const { chromium } = require("playwright-core");
const fs = require("fs");
const os = require("os");
const path = require("path");

const BASE = (process.argv[2] || "http://127.0.0.1:8092").replace(/\/$/, "");
const SEED = JSON.parse(fs.readFileSync(process.argv[3] || "/tmp/e2e.json", "utf8"));
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS_DIR || "";

let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log("ok   " + name); }
  else { failed++; console.log("FAIL " + name + (detail !== undefined ? "  :: " + String(detail).slice(0, 400) : "")); }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mflows-"));
const upload = path.join(tmp, "note-file.txt");
fs.writeFileSync(upload, "zone name z1 vsan 20\n");

async function api(page, method, p, body) {
  return page.evaluate(async ([m, u, b]) => {
    const r = await fetch(u, {method: m, headers: {"X-ONB": "1", "Content-Type": "application/json"}, credentials: "same-origin", body: b === undefined ? undefined : JSON.stringify(b)});
    return {status: r.status, data: await r.json().catch(() => null)};
  }, [method, p, body]);
}

/* every console error, page error and HTTP error since the last take() */
function watch(page) {
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push("console: " + m.text()); });
  page.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  page.on("response", (r) => { if (r.status() >= 400) errs.push("HTTP " + r.status() + " " + r.request().method() + " " + r.url().replace(BASE, "")); });
  return {
    take() { return errs.splice(0); },
    /* before login the app asks /api/me and gets 401: that is how it knows to show the login form */
    dropLoginProbe() { const keep = errs.filter((e) => !/^HTTP 401 GET \/api\/me$/.test(e) && !/status of 401/.test(e)); errs.length = 0; errs.push(...keep); }
  };
}

async function newPage(browser, opts) {
  const ctx = await browser.newContext({ locale: "he-IL", colorScheme: opts.dark ? "dark" : "light",
    viewport: opts.phone ? { width: 390, height: 844 } : opts.wide ? { width: 1920, height: 1080 } : { width: 1440, height: 900 }, hasTouch: !!opts.phone });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const w = watch(page);
  page.w = w;
  return { ctx, page, w };
}

async function login(page, user, pw) {
  await page.goto(BASE + "/");
  await page.fill("#loginf [name=username]", user);
  await page.fill("#loginf [name=password]", pw);
  await page.press("#loginf [name=password]", "Enter");
  await page.waitForSelector("#view h1");
  if (page.w) page.w.dropLoginProbe();
}

async function go(page, hash, waitText) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForFunction((h) => location.hash === h && !document.querySelector("#view .loading"), hash);
  if (waitText) await page.waitForFunction((t) => document.querySelector("#view").textContent.includes(t), waitText);
  await page.waitForTimeout(150);
}

/* every visible control on screen can be hit at its centre, is big enough, and is not cut off at the sides */
async function layoutProblems(page) {
  return page.evaluate(() => {
    const out = [];
    const de = document.documentElement;
    const top = document.querySelector("header.top"), topBottom = top ? top.getBoundingClientRect().bottom : 0;
    if (de.scrollWidth > de.clientWidth + 1) out.push("horizontal scroll " + de.scrollWidth + ">" + de.clientWidth);
    document.querySelectorAll("#app button, #app a[href], #app summary, #app select, #app textarea, #app input:not([type=file]), .modal button, .modal input:not([type=file]), .modal select, .modal textarea, .hlpop button").forEach((el) => {
      const rc = el.getBoundingClientRect(); if (!rc.width || !rc.height) return;
      if (getComputedStyle(el).visibility === "hidden") return;
      if (el.checkVisibility && !el.checkVisibility()) return; /* inside a closed <details> */
      if (document.querySelector(".modal") && !el.closest(".modal")) return; /* under an open dialog */
      const label = (el.textContent || el.getAttribute("aria-label") || el.name || "").trim().slice(0, 30);
      const scroller = el.closest(".tblwrap,.scroll,.tabs,.log,.results,pre,.versions");
      if (!scroller && (rc.right > innerWidth + 1 || rc.left < -1)) out.push("off-screen " + el.tagName + " '" + label + "'");
      if (rc.bottom < 0 || rc.top > innerHeight || rc.right < 0 || rc.left > innerWidth) return;
      if (!el.closest("header.top,.modal,.hlpop,.menu") && rc.top + rc.height / 2 < topBottom) return; /* scrolled under the sticky header */
      if (scroller) { const sr = scroller.getBoundingClientRect(); if (rc.left + rc.width / 2 < sr.left || rc.left + rc.width / 2 > sr.right) return; }
      const hit = document.elementFromPoint(rc.left + rc.width / 2, rc.top + rc.height / 2);
      if (hit && hit !== el && !el.contains(hit) && !(hit.tagName === "LABEL" && hit.contains(el)) && !hit.closest(".toasts") && !(el.closest(".modal") && hit.closest(".modal") !== el.closest(".modal") && false))
        out.push("blocked " + el.tagName + " '" + label + "' by " + hit.tagName + "." + hit.className + " '" + (hit.textContent || "").trim().slice(0, 30) + "'");
      if (["BUTTON", "SUMMARY", "SELECT"].includes(el.tagName) && (rc.height < 24 || rc.width < 24)) out.push("too small " + el.tagName + " '" + label + "' " + Math.round(rc.width) + "x" + Math.round(rc.height));
    });
    return out;
  });
}
async function layoutOk(page, name) { const p = await layoutProblems(page); check(name + ": layout (nothing blocked, small or cut off)", p.length === 0, p.join(" | ")); }

async function toast(page, text) {
  return page.locator("#toasts").getByText(text).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
}
async function shot(page, name) { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + ".png"), fullPage: true }); }

/* select the text `quote` inside the answer with the mouse, like a person would (RTL: from the first
   character's right edge to the last character's left edge) */
async function mouseSelect(page, quote) {
  const box = await page.evaluate((q) => {
    const body = document.querySelector("[data-body]");
    body.scrollIntoView({ block: "center" });
    const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT); let n, all = ""; const nodes = [];
    while ((n = w.nextNode())) { nodes.push([n, all.length]); all += n.nodeValue; }
    const i = all.indexOf(q); if (i < 0) return null;
    function at(off) { for (let k = nodes.length - 1; k >= 0; k--) if (nodes[k][1] <= off) return [nodes[k][0], off - nodes[k][1]]; }
    const r = document.createRange(); const a = at(i), b = at(i + q.length - 1);
    r.setStart(a[0], a[1]); r.setEnd(a[0], a[1] + 1); const s = r.getClientRects()[0];
    r.setStart(b[0], b[1]); r.setEnd(b[0], b[1] + 1); const e = r.getClientRects()[0];
    return {sx: s.right - 1, sy: s.top + s.height / 2, ex: e.left + 1, ey: e.top + e.height / 2};
  }, quote);
  if (!box) return false;
  await page.mouse.move(box.sx, box.sy);
  await page.mouse.down();
  await page.mouse.move((box.sx + box.ex) / 2, (box.sy + box.ey) / 2, { steps: 4 });
  await page.mouse.move(box.ex, box.ey, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  return true;
}

async function noErrors(w, name) { const e = w.take(); check(name + ": no console or HTTP errors", e.length === 0, e.join(" | ")); }

/* run a group of steps; an exception fails the group and the run goes on */
let lastPage = null;
async function step(name, fn) {
  try { await fn(); } catch (e) {
    let extra = "";
    if (lastPage) {
      extra = await lastPage.evaluate(() => {
        const m = document.querySelector(".modal"), er = m && m.querySelector(".alert.bad:not([hidden])");
        return " / at " + location.hash + (m ? " / dialog open: " + m.querySelector("h2").textContent + (er ? " / its error: " + er.textContent : "") : "") +
          " / toasts: " + document.querySelector("#toasts").textContent;
      }).catch(() => "");
      if (SHOTS) await lastPage.screenshot({ path: path.join(SHOTS, "fail-" + name.replace(/[^a-z0-9]+/gi, "_") + ".png") }).catch(() => {});
    }
    check(name + ": finished", false, (e && e.message || String(e)).split("\n")[0] + extra);
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-component-update", "--disable-background-networking"] });
  try {
    await desktop(browser);
    for (const dark of [false, true]) for (const phone of [false, true]) await step("sweep", () => sweep(browser, { dark, phone }));
    await step("phone review", () => phoneReview(browser));
    await step("answers", () => answers(browser));
  } catch (e) {
    check("run finished without an exception", false, e.stack);
  } finally {
    await browser.close();
  }
  console.log((failed ? "FAILED: " : "PASSED: ") + passed + " ok, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})();

async function desktop(browser) {
  const { page, w, ctx } = await newPage(browser, {});
  lastPage = page;
  const T = SEED.ids;
  await login(page, SEED.admin[0], SEED.admin[1]);
  check("login: the manager lands on 'מה מחכה לך'", /מה מחכה לך/.test(await page.textContent("#view h1")));

  await step("dashboard", async () => {
    const cards = () => page.$$eval('#tcards a[href^="#/trainee/"]', (a) => a.length);
    const all = await cards();
    check("dashboard: a card per trainee", all === 3, all);
    /* one list of what waits, each row opens its screen; no counters, tiles or filters to read first */
    const waits = await page.$$eval(".mwait a.li", (a) => a.map((x) => x.getAttribute("href")));
    check("dashboard: what waits is one list with direct links", waits.some((h) => h.indexOf("#/review/") === 0) && waits.indexOf(SEED.exam_href) >= 0, waits.join(","));
    check("dashboard: no tiles or filters", await page.locator(".duty, .seg, [data-attn]").count() === 0);
    await page.locator('.mwait a[href="' + SEED.exam_href + '"]').click();
    await page.waitForSelector("#exd");
    check("dashboard: an exam request opens the exam screen", true);
    await go(page, "#/");
    await layoutOk(page, "dashboard");
    await page.locator('#tcards a[href="#/trainee/' + T.noam + '"]').click();
    await page.waitForFunction((h) => location.hash === h, "#/trainee/" + T.noam);
    check("dashboard: a trainee card opens the trainee", true);
    await go(page, "#/");

    /* add a trainee, then log in as them */
    await page.getByRole("button", { name: "הוספת נחפף" }).first().click();
    await page.waitForSelector("#uf");
    await page.waitForTimeout(100);
    check("add trainee: the dialog focuses the first field", await page.evaluate(() => document.activeElement && document.activeElement.name === "display_name"));
    check("dialog: the page behind it is inert", await page.evaluate(() => document.querySelector("#app").inert === true && !document.querySelector(".modal").inert && !document.querySelector("#toasts").inert));
    await layoutOk(page, "add trainee dialog");
    await page.fill('#uf [name="display_name"]', "דנה לוי");
    await page.fill('#uf [name="username"]', "dana");
    await page.fill('#uf [name="password"]', "4321");
    await page.click('#uf [type="submit"]');
    await page.waitForSelector(".modal .secret");
    check("add trainee: the password is shown", (await page.textContent(".modal .secret")).includes("4321"));
    await page.locator(".modal").getByRole("button", { name: "סגירה" }).click();
    await page.waitForFunction(() => !document.querySelector(".modal"));
    check("dialog: closing it gives the page back", await page.evaluate(() => !document.querySelector("#app").inert));
    await page.waitForFunction(() => document.querySelectorAll('#tcards a[href^="#/trainee/"]').length === 4);
    check("add trainee: a new card appears", true);
    await noErrors(w, "dashboard");
    const t = await newPage(browser, {});
    await login(t.page, "dana", "4321");
    check("add trainee: the new trainee can log in", !(await t.page.$("#loginf")) && (await t.page.textContent("#view h1")).length > 1);
    await noErrors(t.w, "new trainee home");
    await t.ctx.close();
  });

  await step("trainee card", async () => {
    await go(page, "#/trainee/" + T.noam, "היסטוריה");
    check("trainee card: progress in one line, no tiles", await page.locator(".thead .tline").count() === 1 && await page.locator(".thead .readout").count() === 0);
    await page.locator("details.tmore > summary", { hasText: "היסטוריה" }).click();
    for (const name of ["קריאה", "רמזים", "תרגילים", "לפי שבוע", "הגשות"]) {
      await page.getByRole("tab", { name: new RegExp("^" + name) }).click();
      const shown = await page.evaluate(() => { const t = document.querySelector('[role=tab][aria-selected="true"]'); const p = document.getElementById(t.getAttribute("aria-controls")); return p && !p.hidden; });
      check("trainee card: tab " + name + " shows its pane", shown);
    }
    await layoutOk(page, "trainee card");
    await page.locator("details.tmore > summary", { hasText: "הערות ופרטים" }).click();
    await page.getByRole("button", { name: "סיסמה חדשה" }).click();
    await page.waitForSelector("#rpf");
    await page.fill('#rpf [name="password"]', SEED.trainees[0][1]);
    await page.click('#rpf [type="submit"]');
    await page.waitForSelector(".modal .secret");
    check("trainee card: the new password is shown", (await page.textContent(".modal .secret")).includes(SEED.trainees[0][1]));
    await page.locator(".modal").getByRole("button", { name: "סגירה" }).click();
    await page.fill('#tform [name="note"]', "חזק ב-MDS");
    await page.click('#tform [type="submit"]');
    await page.waitForFunction(() => document.querySelector("#toasts").textContent.includes("נשמר"));
    await page.waitForSelector("#tform");
    check("trainee card: details saved", await page.inputValue('#tform [name="note"]') === "חזק ב-MDS");
    await page.getByRole("link", { name: "התוכנית שלו" }).click();
    await page.waitForFunction(() => /^#\/course\?user=/.test(location.hash) && /ההתקדמות של/.test(document.querySelector("#view").textContent));
    check("trainee card: the trainee's plan opens", true);
    await noErrors(w, "trainee card");
  });

  await step("review queue", async () => {
    /* one more ordinary submission, from omer, so the queue has two and "להגשה הבאה" has somewhere to go */
    const om = await newPage(browser, {});
    await login(om.page, SEED.trainees[2][0], SEED.trainees[2][1]);
    const os2 = await api(om.page, "POST", "/api/submissions", { task_id: SEED.tasks[2], body: "התשובה של עומר: בדקתי את ה-zone ואת ה-fcalias." });
    check("a trainee can submit (setup)", os2.status === 200, JSON.stringify(os2));
    await om.ctx.close();
    await go(page, "#/reviews", "מבחן");
    const queued = await page.$$eval('#ql a.li', (a) => a.map((x) => x.getAttribute("href")));
    check("reviews: pending items listed (answers and exam requests)", queued.length >= 3 && queued.some((h) => h.indexOf("#/exam/") === 0), queued.join(","));
    check("reviews: trainee replies listed", await page.locator('a[href="#/review/' + SEED.subs[1] + '"]').count() > 0);
    await page.locator('#ql a[href^="#/review/"]').first().click();
    await page.waitForSelector("#rv");
    check("reviews: an item opens its review", true);
    await noErrors(w, "reviews");
  });

  const pend = (await api(page, "GET", "/api/manager/queue")).data.items.filter((s) => s.kind !== "exam")[0];
  await step("review: note on a passage", async () => {
    await go(page, "#/review/" + pend.id, "ההחלטה");
    const body = await page.textContent("[data-body]");
    const quote = body.trim().split(/\s+/).slice(0, 2).join(" ");
    check("review: the answer is shown", body.length > 3, body);
    await layoutOk(page, "review");
    await mouseSelect(page, quote);
    const pop = page.getByRole("button", { name: "הערה על הקטע" });
    check("review: selecting a passage shows 'הערה על הקטע'", await pop.isVisible());
    await layoutOk(page, "review with the note button");
    await pop.click();
    await page.waitForSelector("#nf");
    await page.waitForTimeout(100);
    check("review: the note dialog quotes the passage", (await page.textContent("#nf blockquote")).includes(quote), await page.textContent("#nf blockquote"));
    check("review: the note field has focus", await page.evaluate(() => document.activeElement && document.activeElement.name === "body"));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#nf"));
    check("review: Escape closes the note dialog and focus returns to 'הערה על הקטע'", await page.evaluate(() => !!document.activeElement.closest(".hlpop")) && await pop.isVisible());
    await pop.click();
    await page.waitForSelector("#nf");
    await page.fill('#nf [name="body"]', "כאן חסר פירוט");
    await page.setInputFiles('#nf input[type="file"]', upload);
    await page.waitForFunction(() => document.querySelector("#nf [data-files]").textContent.includes("note-file.txt"));
    check("review: the picked file is listed", true);
    await layoutOk(page, "note dialog");
    await page.click('#nf [type="submit"]');
    await page.waitForFunction(() => !document.querySelector("#nf") && document.querySelector("mark[data-n]"));
    const mk = await page.$eval("mark[data-n]", (m) => ({ n: m.dataset.n, t: m.textContent, ids: m.dataset.notes }));
    check("review: a numbered highlight appears on the passage", mk.n === "1" && mk.t.trim() === quote, JSON.stringify(mk));
    const noteSel = "#note-" + mk.ids.split(" ").pop();
    const nt = await page.textContent(noteSel);
    check("review: the note is listed with its file", /כאן חסר פירוט/.test(nt) && /note-file\.txt/.test(nt), nt);
    check("review: the popup is gone after saving", !(await pop.isVisible()));
    await page.click("mark[data-n]");
    await page.waitForTimeout(700);
    check("review: clicking the highlight goes to its note", await page.$eval(noteSel, (n) => n.classList.contains("flash")));
    await page.click(noteSel + " [data-goto]");
    await page.waitForTimeout(700);
    check("review: clicking the note's quote goes to the highlight", await page.$eval("mark[data-n]", (m) => m.classList.contains("flash")));
    await noErrors(w, "review note");
  });

  await step("review: one flow, what the trainee reads and a note for the mentor alone", async () => {
    const rv = page.locator("#rv");
    check("review: one box for the trainee (no second form beside the answer)", await page.locator(".cform").count() === 0 && await rv.locator("textarea").count() === 2);
    check("review: the box says the trainee reads it", /הערה לנחפף/.test(await rv.locator('[name="comment"]').getAttribute("placeholder")));
    check("review: two buttons decide", await rv.getByRole("button", { name: "לאשר" }).isVisible() && await rv.getByRole("button", { name: "להחזיר לתיקון" }).isVisible());
    check("review: score, file and the private note wait under 'עוד', closed", await rv.locator("details.rvmore:not([open])").count() === 1 && !(await rv.locator('[name="private_note"]').isVisible()) && !(await rv.locator(".rvscore").isVisible()));
    await rv.locator("details.rvmore > summary").click();
    const pl = await rv.locator(".rvpriv .rvl").textContent();
    check("review: the private note says the trainee does not see it", /הערה לעצמך/.test(pl) && /הנחפף לא רואה/.test(pl), pl);
    await layoutOk(page, "review with 'עוד' open");
    await rv.locator('[name="comment"]').fill("שאלה כללית");
    await rv.locator('input[type="file"]').setInputFiles(upload);
    await page.waitForFunction(() => document.querySelector("#rv [data-files]").textContent.includes("note-file.txt"));
    await rv.locator('[name="private_note"]').fill("לשאול בעל פה על rebuild");
    await rv.getByRole("button", { name: /רק לשלוח את ההערה/ }).click();
    await page.waitForFunction(() => /שאלה כללית/.test((document.querySelector(".thread") || {}).textContent || ""));
    const st = (await api(page, "GET", "/api/submissions/" + pend.id)).data;
    check("review: a note without a decision keeps the submission pending", st.status === "pending", st.status);
    check("review: the general note carries its file", st.comments.some((c) => c.body === "שאלה כללית" && c.files && c.files.length === 1));
    check("review: the private note is saved, not sent as a comment", st.private_note === "לשאול בעל פה על rebuild" && !st.comments.some((c) => /rebuild/.test(c.body)), st.private_note);
    check("review: the private note is back in its box after the redraw", await page.inputValue('#rv [name="private_note"]') === "לשאול בעל פה על rebuild");
    await noErrors(w, "general note");
  });

  await step("review: return for work", async () => {
    await page.waitForSelector("#rv");
    const rv = page.locator("#rv");
    check("review: 'עוד' stays open while the private note has text", await rv.locator("details.rvmore[open]").count() === 1);
    await rv.getByRole("button", { name: "להחזיר לתיקון" }).click();
    check("review: returning without feedback is refused", (await page.textContent("#toasts")).includes("מה לתקן") && (await api(page, "GET", "/api/submissions/" + pend.id)).data.status === "pending");
    await rv.locator('[name="comment"]').fill("לתקן את החלק הראשון");
    await rv.locator('input[type="file"]').setInputFiles(upload);
    await page.waitForFunction(() => document.querySelector("#rv [data-files]").textContent.includes("note-file.txt"));
    await rv.locator('[data-s="3"]').click();
    check("review: the score button is pressed", await rv.locator('[data-s="3"]').getAttribute("aria-pressed") === "true");
    await rv.getByRole("button", { name: "להחזיר לתיקון" }).click();
    await page.waitForFunction((h) => location.hash !== h, "#/review/" + pend.id);
    const ret = (await api(page, "GET", "/api/submissions/" + pend.id)).data;
    check("review: returned for work with feedback, file and score", ret.status === "needs_work" && ret.score === 3 &&
      ret.comments.some((c) => c.kind === "review_needs_work" && c.body === "לתקן את החלק הראשון" && c.files.length === 1), JSON.stringify([ret.status, ret.score]));
    check("review: after the decision the next item opens", /#\/(review|exam)\//.test(page.url()), page.url());
    await noErrors(w, "return for work");
  });

  await step("review: reply to a reply", async () => {
    await go(page, "#/review/" + SEED.subs[1], "ההחלטה");
    await page.getByRole("button", { name: "תשובה", exact: true }).first().click();
    const rf = page.locator("form.rform");
    check("reply: the reply box opens with focus", await rf.count() === 1 && await page.evaluate(() => !!document.activeElement.closest("form.rform")));
    await rf.locator("textarea").fill("נכון, תבדקי גם את ה-ALUA");
    await rf.getByRole("button", { name: "שליחה" }).click();
    await page.waitForFunction(() => /תבדקי גם את ה-ALUA/.test((document.querySelector(".notes") || {}).textContent || ""));
    const ys = (await api(page, "GET", "/api/submissions/" + SEED.subs[1])).data;
    const rep = ys.comments.filter((c) => c.body === "נכון, תבדקי גם את ה-ALUA")[0];
    const parent = rep && ys.comments.filter((c) => c.id === rep.parent_id)[0];
    check("reply: saved one level deep under the note", !!(rep && parent && parent.parent_id == null && parent.quote), JSON.stringify(rep));
    await page.waitForTimeout(150);
    const rf2 = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-reply"));
    check("reply: after sending, focus is back on the note's reply button", rf2 === String(parent && parent.id), String(rf2));
    const was = await page.locator("[data-resolve]").first().getAttribute("aria-pressed");
    await page.locator("[data-resolve]").first().scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 120));
    const y0 = await page.evaluate(() => window.scrollY);
    const rid = await page.locator("[data-resolve]").first().getAttribute("data-resolve");
    await page.locator("[data-resolve]").first().click();
    await page.waitForFunction((wv) => document.querySelector("[data-resolve]") && document.querySelector("[data-resolve]").getAttribute("aria-pressed") !== wv, was);
    check("note: 'סימון שטופל' toggles", true);
    await page.waitForTimeout(150);
    const after = await page.evaluate((id) => ({y: window.scrollY, f: document.activeElement && document.activeElement.getAttribute("data-resolve")}), rid);
    check("note: the page stays where it was and focus stays on the button", Math.abs(after.y - y0) < 40 && after.f === rid, JSON.stringify([y0, after]));
    await layoutOk(page, "review thread");
    await noErrors(w, "reply");
  });

  await step("review: next and approve", async () => {
    const q2 = (await api(page, "GET", "/api/manager/queue")).data.items.filter((s) => s.kind !== "exam");
    check("queue still has an ordinary submission", q2.length > 0);
    await go(page, "#/review/" + q2[0].id, "ההחלטה");
    const next = page.getByRole("link", { name: /לפריט הבא/ });
    check("review: 'לפריט הבא' is shown while others wait", await next.count() === 1);
    const href = await next.getAttribute("href");
    await next.click();
    await page.waitForFunction((h) => location.hash === h, href);
    await page.waitForSelector(href.indexOf("#/exam/") === 0 ? "#exd" : "#rv");
    check("review: 'לפריט הבא' opens the next one", true);
    await go(page, "#/review/" + q2[0].id, "ההחלטה");
    await page.locator("#rv").getByRole("button", { name: "לאשר" }).click();
    await page.waitForFunction((h) => location.hash !== h, "#/review/" + q2[0].id);
    check("review: approve", (await api(page, "GET", "/api/submissions/" + q2[0].id)).data.status === "approved");
    await noErrors(w, "approve");
  });

  await step("exam", async () => {
    /* noam asked to be tested; the mentor sends him back to the material with a list, he sees it and asks again,
       the mentor passes him, and the next topic opens */
    const noam = await newPage(browser, {});
    await login(noam.page, SEED.trainees[0][0], SEED.trainees[0][1]);
    const locked = async () => Object.keys((await api(noam.page, "GET", "/api/outline")).data.locked || {});
    const exApi = "/api/manager/exam/" + T.noam + "/" + SEED.exam_chapter;
    const lockedBefore = await locked();
    await go(page, "#/reviews", "מבחן");
    const item = page.locator('#ql a[href="' + SEED.exam_href + '"]');
    check("exam: the request is one item in the queue, marked as an exam", await item.count() === 1 && await item.locator(".gdk.exam").count() === 1);
    await item.click();
    await page.waitForSelector("#exd");
    check("exam: the queue item opens the exam screen", (await page.evaluate(() => location.hash)) === SEED.exam_href);
    const guide = page.locator(".exguide");
    check("exam: the guide shows every part, questions and answers", await guide.count() >= 2 && await page.locator(".exguide .exgq").count() === await guide.count());
    check("exam: each part of the guide is closed until opened", await page.locator("details.exguide[open]").count() === 0);
    await guide.first().locator("summary").click();
    check("exam: a part opens with its answers", await guide.first().locator(".exga").isVisible());
    check("exam: the optional part is marked", /רשות/.test(await page.locator(".rvmain").innerText()));
    check("exam: the trainee's note is shown", /נוח לי ביום ראשון/.test(await page.locator(".exreq").innerText()));
    const gw = await page.evaluate(() => [document.querySelector(".rvmain").getBoundingClientRect().width, document.querySelector(".rvside").getBoundingClientRect().width]);
    check("exam: the guide takes most of the screen", gw[0] > gw[1] * 1.6, JSON.stringify(gw));
    await layoutOk(page, "exam screen");
    await shot(page, "exam-mentor-guide");
    const ed = page.locator("#exd");
    check("exam: one decision, pass or back to the material", await ed.getByRole("button", { name: "עבר", exact: true }).count() === 1 && await ed.getByRole("button", { name: "לחזור על החומר", exact: true }).count() === 1);
    await ed.getByRole("button", { name: "לחזור על החומר", exact: true }).click();
    check("exam: back to the material opens the list", await page.locator("#exitems").isVisible());
    await ed.locator("#exsend").click();
    check("exam: the list is required", await toast(page, "כותבים מה לחזור עליו") && (await api(page, "GET", exApi)).data.status === "waiting");
    await ed.locator("[data-add]").first().click();
    await ed.locator('[name="items"]').press("End");
    await ed.locator('[name="items"]').type("\nלתרגל zoning מאפס");
    await ed.locator("details.rvmore > summary").click();
    await ed.locator('[name="comment"]').fill("כמעט. עוד סיבוב על ה-zoning.");
    await shot(page, "exam-mentor-again");
    await ed.locator("#exsend").click();
    await page.waitForFunction((h) => location.hash !== h, SEED.exam_href);
    const ex1 = (await api(page, "GET", exApi)).data;
    check("exam: back to the material is saved with its list", ex1.status === "again" && ex1.items.length === 2 && !!ex1.items[0].chapter_id, JSON.stringify(ex1.items));
    check("exam: back to the material keeps the chapters locked", (await locked()).length === lockedBefore.length);
    await go(noam.page, "#/ch/" + SEED.exam_chapter);
    const card = noam.page.locator("#exam");
    await card.waitFor();
    check("exam (trainee): the list from the mentor, a chapter as a link", await card.locator(".exback li").count() === 2 && await card.locator(".exback a[href^='#/ch/']").count() >= 1);
    check("exam (trainee): the mentor's comment", /עוד סיבוב על ה-zoning/.test(await card.innerText()));
    await shot(noam.page, "exam-trainee-again");
    const back = card.locator(".exback a[href^='#/ch/']").first(), bh = await back.getAttribute("href");
    await back.click(); await noam.page.waitForTimeout(500);
    check("exam (trainee): an item opens its chapter", (await noam.page.evaluate(() => location.hash)) === bh);
    await go(noam.page, "#/", null);
    check("exam (trainee): home says to go over the list", /לחזור על החומר/.test(await noam.page.locator("#view").innerText()));
    await go(noam.page, "#/ch/" + SEED.exam_chapter);
    await noam.page.locator("#exam").getByRole("button", { name: "לבקש מבחן שוב" }).click();
    await noam.page.locator("#exam.st-waiting").waitFor({ timeout: 5000 });
    check("exam (trainee): asked again, waits for the mentor", true);
    await go(page, SEED.exam_href, "המדריך לבחינה");
    check("exam: the history shows the earlier attempt", /חזר לחומר/.test(await page.locator(".exhistm").textContent()));
    await ed.getByRole("button", { name: "עבר", exact: true }).click();
    await page.waitForFunction((h) => location.hash !== h, SEED.exam_href);
    check("exam: 'עבר' decides at once", (await api(page, "GET", exApi)).data.status === "passed");
    const lockedAfter = await locked();
    const opened = lockedBefore.filter((c) => lockedAfter.indexOf(c) < 0);
    check("exam: the chapters after the exam were locked", lockedBefore.length > 0, lockedBefore.length);
    check("exam: passing unlocks the next topic", opened.length > 0, lockedBefore.length + " -> " + lockedAfter.length);
    await go(noam.page, "#/", null);
    await go(noam.page, "#/ch/" + SEED.exam_chapter);
    check("exam (trainee): passed, the next topic is open", await noam.page.locator("#exam.st-passed").count() === 1);
    await shot(noam.page, "exam-trainee-passed");
    if (opened.length) {
      await go(noam.page, "#/ch/" + opened[0]);
      check("exam: the trainee can open the unlocked chapter", !/הפרק עדיין נעול/.test(await noam.page.textContent("#view")));
    }
    await go(page, "#/trainee/" + T.noam, "מבחנים");
    check("exam: the trainee card shows the exam passed", /עבר/.test(await page.locator(".mexams").innerText()));
    await noam.ctx.close();
    await noErrors(w, "exam");
  });

  await step("skip", async () => {
    /* the mentor lets omer skip one task, then a whole chapter, in the app's own dialog (never window.confirm) */
    let native = 0;
    const onDialog = (d) => { native++; d.dismiss().catch(() => {}); };
    page.on("dialog", onDialog);
    await go(page, "#/trainee/" + T.omer, "משימות");
    const plan = page.locator("#mplan");
    let topic = plan.locator("details.mptopic[open]").first();
    if (!(await topic.count())) { await plan.locator("details.mptopic > summary").first().click(); topic = plan.locator("details.mptopic[open]").first(); }
    const row = topic.locator("li[data-task]").first();
    const tid = await row.getAttribute("data-task");
    await row.getByRole("button", { name: "פטור", exact: true }).click();
    await page.waitForSelector("#skf");
    check("skip: the confirm is the app's own dialog", /^פטור מ/.test(await page.textContent(".modal h2")));
    await page.fill('#skf [name="note"]', "ראית את זה בעבודה");
    await page.click('#skf [type="submit"]');
    await page.waitForFunction(() => /פטור/.test(document.querySelector("#toasts").textContent));
    const after = page.locator('#mplan li[data-task="' + tid + '"]');
    await after.waitFor();
    check("skip: the row shows the grey 'פטור' tag", (await after.locator(".pill.skip").innerText()) === "פטור");
    check("skip: the row shows the note", /ראית את זה בעבודה/.test(await after.innerText()));
    check("skip: the row offers 'בטל פטור'", await after.getByRole("button", { name: "בטל פטור" }).count() === 1);
    const st = (await api(page, "GET", "/api/manager/trainee/" + T.omer)).data;
    check("skip: the server has it", st.plan.some((c) => c.tasks.some((t) => t.id === tid && t.status === "skipped" && t.skip.note === "ראית את זה בעבודה")));
    check("skip: the count shows it", /פטור/.test(await page.locator(".thead .tline").innerText()));
    /* undo */
    await after.getByRole("button", { name: "בטל פטור" }).click();
    await page.waitForFunction((id) => { const r = document.querySelector('#mplan li[data-task="' + id + '"]'); return r && !r.querySelector(".pill.skip"); }, tid);
    check("skip: 'בטל פטור' removes it", await page.locator('#mplan li[data-task="' + tid + '"] [data-skip]').count() === 1);
    /* a whole chapter */
    const ch = page.locator("#mplan details.mptopic[open] .mpch").first();
    const cid = await ch.getAttribute("data-ch"), n = await ch.locator("li[data-task]").count();
    await ch.getByRole("button", { name: "פטור לכל הפרק" }).click();
    await page.waitForSelector("#skf");
    check("skip: the chapter confirm is the app's own dialog", /^פטור לכל ״/.test(await page.textContent(".modal h2")));
    await layoutOk(page, "skip dialog");
    await page.click('#skf [type="submit"]');
    await page.waitForFunction(([id, k]) => document.querySelectorAll('#mplan [data-ch="' + id + '"] li.skipped').length === k, [cid, n]);
    check("skip: every task of the chapter is skipped", await page.locator('#mplan [data-ch="' + cid + '"] .pill.skip').count() === n);
    check("skip: no window.confirm was used", native === 0, native);
    await layoutOk(page, "trainee card with skips");
    await page.locator('#mplan [data-ch="' + cid + '"]').getByRole("button", { name: "בטל פטור לפרק" }).click();
    await page.waitForFunction((id) => document.querySelectorAll('#mplan [data-ch="' + id + '"] li.skipped').length === 0, cid);
    check("skip: 'בטל פטור לפרק' undoes the chapter", true);
    page.off("dialog", onDialog);
    await noErrors(w, "skip");
  });

  await step("gameday", async () => {
    /* the page opens on the drills; the raw console sits under "מתקדם" */
    await go(page, "#/gameday", "תרגילים");
    const g = (await api(page, "GET", "/api/gameday")).data;
    check("gameday: real runs are off on this server", g.apply_enabled === false);
    check("gameday: the drills tab comes first and is open", await page.getAttribute('[role=tab][data-tab="drills"]', "aria-selected") === "true" &&
      (await page.$$eval("[role=tab]", (t) => t.map((x) => x.dataset.tab))).join() === "drills,runs,console");
    check("gameday: the drills tab shows its table", await page.locator('[data-pane="drills"] a[href^="#/drill/"]').first().isVisible());
    check("gameday: SANset practice needs no drill, and the page says so", /SANset/.test(await page.textContent('[data-pane="drills"]')));
    check("gameday: the drill dialog offers lab drills only", g.tasks.length > 0 && g.tasks.every((t) => t.kind === "gameday_hands" && t.scenario));
    await page.getByRole("tab", { name: /היסטוריה/ }).click();
    const runLink = page.locator('[data-pane="runs"] a[href^="#/run/"]').first();
    const runHref = await runLink.getAttribute("href");
    await runLink.click();
    await page.waitForFunction((h) => location.hash === h, runHref);
    await page.waitForSelector("#view .log");
    check("gameday: a run opens from the history", /dry run/.test(await page.textContent("#view")));
    await layoutOk(page, "run page");
    /* the console, for the admin: any scenario on any target, no drill */
    await go(page, "#/gameday?tab=console", "מתקדם");
    const sc = g.scenarios.filter((s) => s.key === SEED.scenario)[0];
    const other = g.scenarios.filter((s) => s.key !== SEED.scenario)[0];
    await page.locator('[data-sc="' + other.key + '"]').click();
    check("gameday console: picking another scenario selects it", await page.getAttribute('[data-sc="' + other.key + '"]', "aria-pressed") === "true");
    await page.locator('[data-sc="' + SEED.scenario + '"]').click();
    await page.waitForSelector("#gdf");
    for (const pa of sc.params) {
      const el = page.locator('#gdf [name="p_' + pa.name + '"]');
      if ((await el.evaluate((e) => e.tagName)) === "INPUT" && pa.example) await el.fill(pa.example);
    }
    await page.getByRole("button", { name: "הרצת dry run" }).click();
    await page.waitForSelector("#gdout .log");
    check("gameday console: the dry run output is shown", /dry run #\d+/.test(await page.textContent("#gdout")), await page.textContent("#gdout"));
    check("gameday console: with real runs off there is no apply form", await page.locator("#apf").count() === 0);
    await layoutOk(page, "gameday console");
    const objParam = sc.params.filter((p) => p.required && !p.choices)[0];
    if (objParam) {
      await page.fill('#gdf [name="p_' + objParam.name + '"]', "");
      await page.getByRole("button", { name: "הרצת dry run" }).click();
      check("gameday console: an empty required field is flagged", await page.locator('[data-err="' + objParam.name + '"]').isVisible());
    }
    /* a lab drill from the trainee's page: "תרגיל lab", the scenario is already picked, "המשך" */
    let clicks = 0;
    await go(page, "#/trainee/" + T.yael);
    await page.getByRole("button", { name: "תרגיל lab" }).click(); clicks++;
    await page.waitForSelector("#df optgroup", { state: "attached" });
    await layoutOk(page, "lab drill dialog");
    check("lab drill dialog: no trainee picker on the trainee's page", (await page.locator('#df select[name="trainee"]').count()) === 0);
    check("lab drill dialog: a scenario that can run is preselected", !!(await page.inputValue('#df [name="task"]')) && !(await page.locator('#df [type="submit"]').isDisabled()));
    check("lab drill dialog: with one target there is nothing to pick", (await page.locator('#df select[name="target"]').count()) === 0);
    await page.click('#df [type="submit"]'); clicks++;
    await page.waitForFunction(() => !document.querySelector("#df") && /^#\/drill\/\d+$/.test(location.hash));
    const did = +(await page.evaluate(() => location.hash.split("/").pop()));
    await page.waitForSelector("#bf");
    check("lab drill: the break form is on the drill page", /בדיקה \(dry run\)/.test(await page.textContent("#brk")));
    const d0 = (await api(page, "GET", "/api/drills/" + did)).data;
    for (const pa of d0.sc.params) {
      const el = page.locator('#bf [name="p_' + pa.name + '"]');
      if ((await el.evaluate((e) => e.tagName)) === "INPUT" && !(await el.inputValue()) && pa.required) { await el.fill(pa.example); clicks++; }
    }
    await layoutOk(page, "lab drill: break form");
    await page.getByRole("button", { name: "בדיקה (dry run)" }).click(); clicks++;
    await page.waitForSelector("#brk [data-out] .log");
    check("lab drill: the dry run shows under the form, same page", (await page.evaluate(() => location.hash)) === "#/drill/" + did);
    await page.getByRole("button", { name: "שברתי ידנית, להתחיל" }).click(); clicks++;
    await page.waitForSelector("[data-end]");
    check("lab drill: started (dry-run-only server: broken by hand)", (await api(page, "GET", "/api/drills/" + did)).data.state === "live");
    check("lab drill: the mentor starts it in a handful of clicks", clicks <= 6, clicks + " clicks");
    await layoutOk(page, "lab drill: live");
    await page.getByRole("button", { name: "לא נפתר" }).click();
    await page.waitForFunction(() => /התרגיל נסגר/.test(document.querySelector("#view").textContent));
    const d1 = (await api(page, "GET", "/api/drills/" + did)).data;
    check("lab drill: one click ends it (nothing to restore here)", d1.state === "closed" && d1.result === "unsolved", JSON.stringify([d1.state, d1.result]));
    /* the same dialog from the GameDay page also asks which trainee */
    await go(page, "#/gameday", "תרגילים");
    await page.getByRole("button", { name: "תרגיל lab" }).click();
    await page.waitForSelector("#df optgroup", { state: "attached" });
    check("lab drill dialog from GameDay: picks the trainee", (await page.locator('#df select[name="trainee"]').count()) === 1);
    await page.keyboard.press("Escape");
    await go(page, "#/drill/" + SEED.drill, "מה הנחפף רואה");
    check("gameday: the seeded drill page opens", (await page.textContent("#view h1")).length > 2);
    await layoutOk(page, "drill page");
    await noErrors(w, "gameday");
  });

  await step("targets", async () => {
    await go(page, "#/admin/targets", "lab-mds-a");
    await page.getByRole("button", { name: "הוספת מערכת מעבדה" }).click();
    await page.waitForSelector("#tf");
    await page.fill('#tf [name="name"]', "lab-ontap-b");
    await page.selectOption('#tf [name="kind"]', "ontap");
    await page.fill('#tf [name="base_url"]', "https://lab-ontap-b.lab.local");
    await page.fill('#tf [name="identity"]', "lab-ontap-b");
    await page.fill('#tf [name="secret_ref"]', "gd-lab-ontap-b");
    await page.fill('#tf [name="allowed"]', "volume=gd-*");
    await layoutOk(page, "target dialog");
    await page.click('#tf [type="submit"]');
    await page.waitForFunction(() => /lab-ontap-b/.test(document.querySelector("#view").textContent) && !document.querySelector("#tf"));
    check("targets: a new target is added", true);
    const tid = (await api(page, "GET", "/api/admin/targets")).data.items.filter((t) => t.name === "lab-ontap-b")[0].id;
    await page.click('[data-edit="' + tid + '"]');
    await page.waitForSelector("#tf");
    check("targets: edit opens with the saved allow list", (await page.inputValue('#tf [name="allowed"]')).includes("volume=gd-*"));
    await page.fill('#tf [name="allowed"]', "volume=gd-*\nlun=gd-lun-*");
    await page.click('#tf [type="submit"]');
    await page.waitForFunction(() => /gd-lun-\*/.test(document.querySelector("#view").textContent) && !document.querySelector("#tf")).catch(async (e) => {
      throw new Error(e.message.split("\n")[0] + " / dialog error: " + await page.$eval("#terr", (x) => x.hidden ? "(none)" : x.textContent).catch(() => "(no dialog)"));
    });
    check("targets: the allow list is edited", true);
    await page.click('[data-toggle="' + tid + '"]');
    await page.waitForFunction(() => /ה-target הושבת/.test(document.querySelector("#toasts").textContent));
    check("targets: disable", true);
    await page.fill('#denyf [name="items"]', "prod-*");
    await page.locator("#denyf").getByRole("button").click();
    await page.waitForFunction(() => /רשימת החסימה נשמרה/.test(document.querySelector("#toasts").textContent));
    check("targets: the deny list is saved", true);
    await layoutOk(page, "targets");
    await noErrors(w, "targets");
  });

  await step("content", async () => {
    await go(page, "#/admin/content", "הגרסה הנוכחית");
    const exp = (await api(page, "GET", "/api/admin/export")).data;
    const jf = path.join(tmp, "content.json"); fs.writeFileSync(jf, JSON.stringify(exp));
    await page.setInputFiles("#cfile", jf);
    await page.waitForSelector("#capply", { timeout: 30000 });
    check("content: the import preview is shown", /אותם פרקים/.test(await page.textContent("#cprev")), (await page.textContent("#cprev")).slice(0, 200));
    await layoutOk(page, "content preview");
    const ed = JSON.parse(JSON.stringify(exp)), et = ed.tasks.find((t) => t.id === "mds-1");
    et.body_html = et.body_html.replace("<ol>", "<ol>\n<li>שורה חדשה מה-AI <code>show vsan</code></li>");
    fs.writeFileSync(jf, JSON.stringify(ed));
    await page.setInputFiles("#cfile", jf);
    await page.waitForSelector("#cprev .cdiff", { timeout: 30000 });
    check("content: only the edited task is listed as changed", await page.locator("#cprev .cdiff").count() === 1);
    await page.click("#cprev .cdiff summary");
    check("content: the new line is shown", (await page.textContent("#cprev .cdiff ins")).trim() === "שורה חדשה מה-AI show vsan");
    await layoutOk(page, "content changes");
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.click("#ccancel");
    check("content: cancel clears the preview", (await page.textContent("#cprev")).trim() === "");
    // Claude Code: the key, a change it drafts over /mcp, and the approval
    await page.locator("#mkey").click();
    await page.waitForFunction(() => /Bearer onb_/.test((document.querySelector("#mcmd textarea") || {}).value || ""));
    const cmd = await page.inputValue("#mcmd textarea");
    check("mcp: the command has this address", cmd.includes(BASE + "/mcp "), cmd.slice(0, 120));
    await layoutOk(page, "mcp key");
    const chap = exp.chapters[0], fresh = chap.title + " עודכן";
    const rpc = async (tool, args) => (await (await fetch(BASE + "/mcp", {method: "POST", headers: {"Content-Type": "application/json", Authorization: cmd.match(/Bearer [^"]+/)[0]},
      body: JSON.stringify({jsonrpc: "2.0", id: 1, method: "tools/call", params: {name: tool, arguments: args}})})).json()).result.content[0].text;
    await rpc("edit_item", {id: chap.id, old_text: "title: " + chap.title, new_text: "title: " + fresh});
    await go(page, "#/admin/audit"); await go(page, "#/admin/content", "מחכים לאישור");
    check("draft: the changed text is shown", (await page.textContent("#draft")).includes(fresh) && await page.locator("#draft .cdiff").count() === 1);
    await layoutOk(page, "draft");
    await page.locator("#dok").click();
    await page.waitForFunction(() => { const d = document.querySelector("#draft"); return d && !d.textContent.trim(); });
    check("draft: approving puts it live", (await api(page, "GET", "/api/admin/export")).data.chapters[0].title === fresh);
    await rpc("edit_item", {id: chap.id, old_text: "title: " + fresh, new_text: "title: " + chap.title});
    await go(page, "#/admin/audit"); await go(page, "#/admin/content", "מחכים לאישור");
    await page.locator("#ddrop").click();
    await page.getByRole("dialog").getByRole("button", { name: "מחיקה" }).click();
    await page.waitForFunction(() => { const d = document.querySelector("#draft"); return d && !d.textContent.trim(); });
    check("draft: deleting it leaves the live course", (await api(page, "GET", "/api/admin/export")).data.chapters[0].title === fresh);
    await noErrors(w, "content");
  });

  await step("audit", async () => {
    await go(page, "#/admin/audit", "login");
    await page.getByRole("button", { name: "GameDay", exact: true }).click();
    await page.waitForFunction(() => location.hash === "#/admin/audit?action=gameday" && document.querySelector("#alog tbody") &&
      Array.prototype.every.call(document.querySelectorAll("#alog tbody tr"), (x) => /gameday/.test(x.textContent)));
    check("audit: filter by GameDay", (await page.$$eval("#alog tbody tr", (r) => r.length > 0 && r.every((x) => /gameday/.test(x.textContent)))) && await page.getAttribute('[data-a="gameday"]', "aria-pressed") === "true");
    const sumH = await page.$eval("#alog summary", (s) => s.getBoundingClientRect().height);
    check("audit: detail rows are easy to hit (>= 24px)", sumH >= 24, sumH);
    await page.click("#alog summary");
    check("audit: a detail row opens", await page.$eval("#alog details", (d) => d.open));
    await page.getByRole("button", { name: "הכל", exact: true }).click();
    await page.waitForFunction(() => location.hash === "#/admin/audit" && document.querySelector("#alog tbody") && /login/.test(document.querySelector("#alog").textContent));
    check("audit: back to all", await page.getAttribute('[data-a=""]', "aria-pressed") === "true");
    await layoutOk(page, "audit");
    await noErrors(w, "audit");
  });

  await step("accounts", async () => {
    await go(page, "#/admin/accounts", "החשבון שלך");
    const dana = (await api(page, "GET", "/api/users")).data.items.filter((u) => u.username === "dana")[0];
    await page.click('[data-edit="' + dana.id + '"]');
    await page.waitForSelector("#ef");
    await page.fill('#ef [name="display_name"]', "דנה לוי-כהן");
    await page.click('#ef [type="submit"]');
    await page.waitForFunction(() => /דנה לוי-כהן/.test(document.querySelector("#view").textContent));
    check("accounts: edit a trainee", true);
    await page.click('[data-reset="' + dana.id + '"]');
    await page.waitForSelector("#rpf");
    await page.click('#rpf [type="submit"]');
    await page.waitForSelector(".modal .secret");
    await page.locator(".modal").getByRole("button", { name: "סגירה" }).click();
    check("accounts: new password for a trainee", true);
    await layoutOk(page, "accounts");
    await noErrors(w, "accounts");
  });

  await step("header", async () => {
    await page.fill("#q", "zone");
    await page.waitForSelector("#res:not([hidden]) a");
    const hit = page.locator("#res a").first(); const hh = await hit.getAttribute("href");
    await hit.click();
    await page.waitForFunction((h) => location.hash === h, hh);
    check("search: a result opens", true);
    await page.click("#bell");
    await page.waitForFunction(() => location.hash === "#/notifications");
    await page.waitForSelector("#view h1");
    check("notifications: the bell opens the page", /התראות/.test(await page.textContent("#view h1")));
    const allread = page.getByRole("button", { name: "סימון הכל כנקרא" });
    if (await allread.count()) { await allread.click(); await page.waitForFunction(() => !document.querySelector("#bell .dot")); check("notifications: mark all read clears the bell", true); }
    const t0 = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    await page.click("#theme");
    const t1 = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    check("theme: the toggle switches", !!t1 && t1 !== t0, t0 + " -> " + t1);
    await page.click("#theme");
    await page.click("#who");
    await page.getByRole("menuitem", { name: "החלפת סיסמה" }).click();
    await page.waitForSelector("#pwf");
    await page.fill('#pwf [name="current"]', SEED.admin[1]);
    await page.fill('#pwf [name="n1"]', SEED.admin[1] + "x");
    await page.fill('#pwf [name="n2"]', SEED.admin[1] + "x");
    await page.click('#pwf [type="submit"]');
    await page.waitForFunction(() => /הסיסמה נשמרה/.test(document.querySelector("#toasts").textContent) && location.hash === "#/");
    check("password: change", true);
    const back = await api(page, "POST", "/api/me/password", { current: SEED.admin[1] + "x", "new": SEED.admin[1] });
    check("password: set back (setup)", back.status === 200, JSON.stringify(back));
    await page.click("#who");
    await page.getByRole("menuitem", { name: "יציאה" }).click();
    await page.waitForSelector("#loginf");
    check("logout: back to the login form", true);
    await noErrors(w, "header");
  });
  await ctx.close();
}

/* every manager page in light/dark and desktop/phone: loads without errors and nothing is blocked, small or cut off */
async function sweep(browser, opts) {
  const tag = (opts.phone ? "phone" : "desktop") + (opts.dark ? " dark" : " light");
  const { page, w, ctx } = await newPage(browser, opts);
  lastPage = page;
  await login(page, SEED.admin[0], SEED.admin[1]);
  w.take();
  const routes = ["#/", "#/reviews", "#/review/" + SEED.subs[1], SEED.exam_href, "#/trainee/" + SEED.ids.noam, "#/admin/accounts",
    "#/gameday", "#/drill/" + SEED.drill, "#/admin/targets", "#/admin/content", "#/admin/audit", "#/notifications", "#/password", "#/course", "#/answers"];
  for (const r of routes) {
    await go(page, r);
    await layoutOk(page, tag + " " + r);
    const e = w.take();
    check(tag + " " + r + ": no errors", e.length === 0, e.join(" | "));
    await shot(page, (tag + r).replace(/[^a-z0-9]+/gi, "_"));
  }
  if (opts.phone) {
    await go(page, "#/");
    await page.click("#burger");
    const nav = page.locator("#mainnav");
    check(tag + ": the menu button opens the navigation", await nav.getByRole("link", { name: "GameDay" }).isVisible());
    const navBad = await page.$$eval("#mainnav a", (as) => as.filter((a) => { const r = a.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !h || !a.contains(h) || r.height < 24; }).map((a) => a.textContent));
    check(tag + ": every link in the open menu can be hit", navBad.length === 0, navBad.join(" | "));
    await nav.getByRole("link", { name: "GameDay" }).click();
    await page.waitForFunction(() => location.hash === "#/gameday");
    /* the search: tapping the icon opens the field over the bar, nothing drawn on top of it */
    await page.click("#q");
    await page.fill("#q", "zone");
    await page.waitForSelector("#res:not([hidden]) a");
    const covered = await page.evaluate(() => {
      const q = document.querySelector("#q"), r = q.getBoundingClientRect(), bad = [];
      for (let x = r.left + 4; x < r.right - 4; x += 12) { const h = document.elementFromPoint(x, r.top + r.height / 2); if (h && h !== q && !h.closest(".search")) bad.push(h.tagName + "#" + h.id); }
      return { w: r.width, bad: [...new Set(bad)] };
    });
    check(tag + ": the open search field is wide and not covered", covered.w > 250 && covered.bad.length === 0, JSON.stringify(covered));
    await page.locator("#res a").first().click();
    await page.waitForFunction(() => /^#\/ch\//.test(location.hash));
    check(tag + ": a search result opens", true);
    await page.click("#burger");
    await nav.getByRole("link", { name: "GameDay" }).click();
    await page.waitForFunction(() => location.hash === "#/gameday");
    await page.waitForTimeout(300);
    check(tag + ": navigating closes the menu", !(await nav.getByRole("link", { name: "GameDay" }).isVisible()));
  }
  await ctx.close();
}

/* on a phone: mark a passage and send a note */
async function phoneReview(browser) {
  const { page, w, ctx } = await newPage(browser, { phone: true });
  lastPage = page;
  await login(page, SEED.admin[0], SEED.admin[1]);
  w.take();
  await go(page, "#/review/" + SEED.subs[1], "ההחלטה");
  const quote = "סיכום קצר";
  check("phone review: the answer is shown", (await page.textContent("[data-body]")).includes(quote));
  await mouseSelect(page, quote);
  const pop = page.getByRole("button", { name: "הערה על הקטע" });
  check("phone review: the note button appears", await pop.isVisible());
  await layoutOk(page, "phone review with the note button");
  await pop.click();
  await page.waitForSelector("#nf");
  await page.fill('#nf [name="body"]', "הערה מהטלפון");
  await layoutOk(page, "phone note dialog");
  await page.click('#nf [type="submit"]');
  await page.waitForFunction(() => /הערה מהטלפון/.test((document.querySelector(".notes") || {}).textContent || ""));
  check("phone review: the note is saved", true);
  const order = await page.evaluate(() => { const a = document.querySelector(".thread").getBoundingClientRect().top, d = document.querySelector("#rv").getBoundingClientRect().top, c = document.querySelector(".mnotes").getBoundingClientRect().top; return a < d && d < c; });
  check("phone review: the decision comes right after the answer", order);
  await go(page, "#/admin/audit", "login");
  const rows = await page.$$eval("#alog tbody tr", (r) => ({n: r.length, h: r.reduce((x, e) => x + e.getBoundingClientRect().height, 0) / r.length}));
  check("phone audit: a short page of compact entries", rows.n <= 30 && rows.h < 110, JSON.stringify(rows));
  await layoutOk(page, "phone audit");
  await noErrors(w, "phone review");
  await ctx.close();
}

/* the answers page: every task with its question and the answer, a filter, a deep link; a trainee can't open it */
async function answers(browser) {
  const { page, w, ctx } = await newPage(browser, { wide: true });
  lastPage = page;
  await login(page, SEED.admin[0], SEED.admin[1]);
  w.take();
  check("answers: the main navigation links to it", await page.locator("#mainnav").getByRole("link", { name: "תשובות" }).count() === 1);
  await page.locator("#mainnav").getByRole("link", { name: "תשובות" }).click();
  await page.waitForSelector("details.ans");
  const all = (await api(page, "GET", "/api/manager/answers")).data.tasks;
  const n = () => page.$$eval("details.ans", (d) => d.filter((x) => !x.hidden).length);
  check("answers: a row per task", await n() === all.length, (await n()) + " vs " + all.length);
  check("answers: grouped by topic", await page.$$eval(".apart > h2", (h) => h.length) === new Set(all.map((t) => t.part)).size);
  const withAns = all.find((t) => t.mentor_html && t.mentor_html.length > 40);
  const row = page.locator("#ans-" + withAns.id);
  await row.locator("summary").click();
  check("answers: a task opens with its question and the answer, labelled", await row.locator(".aq").isVisible() && /תשובה \/ מה לבדוק/.test(await row.locator(".aa h4").textContent()) && (await row.locator(".aa").textContent()).length > 30);
  await row.evaluate((d) => { d.open = false; });
  await page.fill("#aq", withAns.title);
  await page.waitForTimeout(300);
  const shown = await n();
  check("answers: the search filters", shown >= 1 && shown < all.length && !(await row.isHidden()), shown);
  check("answers: a search that leaves a few tasks opens them", shown > 3 || await row.evaluate((d) => d.open), shown);
  await page.fill("#aq", "zzzz-nothing-matches-qq");
  await page.waitForTimeout(300);
  check("answers: no match says so", await n() === 0 && await page.locator("#anone").isVisible());
  await page.fill("#aq", "");
  const lab = all.filter((t) => t.kind === "task" && t.mode === "lab").length;
  await page.locator("details.amore > summary").click();
  await page.selectOption("#atype", "lab");
  check("answers: the type filter", await n() === lab, (await n()) + " vs " + lab);
  await page.selectOption("#atype", "");
  await page.selectOption("#apart", "1");
  const part1 = all.filter((t) => t.part === [...new Set(all.map((x) => x.part))][1]).length;
  check("answers: the topic filter", await n() === part1, (await n()) + " vs " + part1);
  await page.selectOption("#apart", "");
  await page.getByRole("button", { name: "לפתוח הכול" }).click();
  check("answers: open all", await page.$$eval("details.ans", (d) => d.every((x) => x.open)));
  await page.getByRole("button", { name: "לסגור הכול" }).click();
  check("answers: close all", await page.$$eval("details.ans", (d) => d.every((x) => !x.open)));
  const last = all[all.length - 1];
  await go(page, "#/answers?task=" + last.id);
  await page.waitForTimeout(300);
  check("answers: a deep link opens the task and scrolls to it", await page.evaluate((id) => { const d = document.getElementById("ans-" + id); const r = d.getBoundingClientRect(); return d.open && r.top >= 0 && r.top < innerHeight; }, last.id));
  await page.locator(".aidx").getByRole("button").nth(1).click();
  await page.waitForTimeout(200);
  check("answers: the side index jumps to a chapter", await page.evaluate(() => window.scrollY < 2000));
  await layoutOk(page, "answers");
  await go(page, "#/review/" + SEED.subs[0], "ההחלטה");
  const box = page.locator(".mnotes");
  check("review: the answer is shown, headed התשובה", /התשובה/.test(await box.locator("h2").textContent()) && await box.locator(".mentorbox").isVisible());
  await box.getByRole("link", { name: "כל התשובות" }).click();
  await page.waitForFunction(() => /^#\/answers\?task=/.test(location.hash) && document.querySelector("details.ans[open]"));
  check("review: links to the task's answer", true);
  await noErrors(w, "answers");
  const t = await newPage(browser, {});
  await login(t.page, SEED.trainees[0][0], SEED.trainees[0][1]);
  check("answers: no link for a trainee", await t.page.locator("#mainnav").getByRole("link", { name: "תשובות" }).count() === 0);
  check("answers: the API refuses a trainee", (await api(t.page, "GET", "/api/manager/answers")).status === 403);
  await go(t.page, "#/answers");
  await t.page.waitForTimeout(300);
  check("answers: a trainee can't open the page", await t.page.locator("details.ans").count() === 0 && !/תשובה \/ מה לבדוק/.test(await t.page.textContent("#view")));
  await t.ctx.close();
  await ctx.close();
}
