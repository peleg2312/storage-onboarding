// UI smoke test: loads the real app in jsdom against a running server, visits every page
// for both roles (the manager and a trainee), runs a few interactions, and fails on any script error or error view.
//   node tests/ui/ui_smoke.js http://127.0.0.1:8099 /tmp/e2e.json
// needs: npm install jsdom (in NODE_PATH)
"use strict";
const {JSDOM, VirtualConsole} = require("jsdom");
const fs = require("fs");
const BASE = process.argv[2];
const E = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
let failures = 0, checks = 0;
const TPW = E.trainees[0][1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(user, pw) {
  const r = await fetch(BASE + "/api/login", {method: "POST", headers: {"X-ONB": "1", "Content-Type": "application/json"}, body: JSON.stringify({username: user, password: pw})});
  if (!r.ok) throw new Error("login " + user + " " + r.status);
  return r.headers.get("set-cookie").split(";")[0];
}

async function open(cookie, label) {
  const errors = [];
  const vc = new VirtualConsole();
  /* jsdom has no canvas and no ResizeObserver, which the lessons inside iframes use; the real-browser suites and
     visual-lessons/src/sims/test.mjs run the lessons for real */
  const noCanvas = /HTMLCanvasElement's getContext|ResizeObserver is not defined/;
  vc.on("jsdomError", (e) => { if (!noCanvas.test(e.message || e)) errors.push("jsdom: " + (e.message || e)); });
  vc.on("error", (...a) => errors.push("console.error: " + a.join(" ")));
  const html = await (await fetch(BASE + "/")).text();
  const dom = new JSDOM(html, {
    url: BASE + "/", runScripts: "dangerously", resources: "usable", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = (p, o) => fetch(BASE + p, Object.assign({}, o, {headers: Object.assign({}, o && o.headers, cookie ? {Cookie: cookie} : {})})).then((r) => {
        const sc = r.headers.get("set-cookie"); if (sc && /onb_session=[^;]+/.test(sc)) cookie = sc.split(";")[0];
        return r;
      });
      w.matchMedia = () => ({matches: false, addEventListener() {}, addListener() {}});
      w.scrollTo = () => {};
      w.Element.prototype.scrollIntoView = function () {};
      w.addEventListener("error", (e) => errors.push("window: " + e.message));
      w.addEventListener("unhandledrejection", (e) => errors.push("rejection: " + (e.reason && e.reason.stack || e.reason)));
    }
  });
  const w = dom.window;
  for (let i = 0; i < 60 && !(w.App && w.App.me) && !w.document.querySelector(".login"); i++) await sleep(100);
  return {w, errors, label};
}

async function settle(w) {
  for (let i = 0; i < 60; i++) {
    const v = w.document.querySelector("#view");
    if (v && !v.querySelector(".loading") && !v.querySelector(".skeleton")) return;
    await sleep(80);
  }
}

async function api(cookie, path, opt) {
  const o = Object.assign({}, opt || {});
  o.headers = Object.assign({"X-ONB": "1", Cookie: cookie}, o.body ? {"Content-Type": "application/json"} : {}, o.headers || {});
  return (await fetch(BASE + path, o)).json();
}

function key(ctx, el, k, opts) {
  el.dispatchEvent(new ctx.w.KeyboardEvent("keydown", Object.assign({key: k, bubbles: true, cancelable: true}, opts || {})));
}

function check(ctx, name, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log("  FAIL", ctx.label, name, extra || ""); }
}

async function visit(ctx, hash, mustContain, minLen) {
  const w = ctx.w;
  ctx.errors.length = 0;
  w.location.hash = hash;
  await sleep(60);
  await settle(w);
  await sleep(120);
  const v = w.document.querySelector("#view");
  const text = v ? v.textContent : "";
  const bad = v && /לא הצלחנו לטעון את העמוד|העמוד לא נמצא|לא מצאנו את מה שחיפשת|אין לך גישה לעמוד הזה/.test(text);
  check(ctx, hash + " renders", v && text.trim().length > (minLen || 40) && !bad, bad ? text.slice(0, 200) : "");
  check(ctx, hash + " no script errors", ctx.errors.length === 0, ctx.errors.join(" | "));
  if (mustContain) check(ctx, hash + " contains " + mustContain, text.indexOf(mustContain) >= 0, text.slice(0, 160));
  console.log("  ok?", ctx.label, hash, (text.trim().length) + " chars");
  return v;
}

async function click(ctx, sel, root) {
  const el = (root || ctx.w.document).querySelector(sel);
  check(ctx, "click " + sel + " exists", !!el);
  if (el) el.click();
  await sleep(250);
  await settle(ctx.w);
  return el;
}

(async () => {
  const ids = {};
  const adminCookie = await login(E.admin[0], E.admin[1]);
  const users = await (await fetch(BASE + "/api/users", {headers: {Cookie: adminCookie}})).json();
  users.items.forEach((u) => { ids[u.username] = u.id; });

  // --- logged out
  let ctx = await open(null, "anon");
  check(ctx, "login page", !!ctx.w.document.querySelector("#loginf"));
  const f = ctx.w.document.querySelector("#loginf");
  f.elements.username.value = "noam"; f.elements.password.value = "wrong-password";
  f.dispatchEvent(new ctx.w.Event("submit", {cancelable: true}));
  await sleep(600);
  check(ctx, "bad login shows error", !ctx.w.document.querySelector("#lerr").hidden);
  f.elements.password.value = TPW;
  f.dispatchEvent(new ctx.w.Event("submit", {cancelable: true}));
  await sleep(900); await settle(ctx.w);
  check(ctx, "login reaches home", !!ctx.w.document.querySelector("#view .hero"), ctx.w.document.body.textContent.slice(0, 200));

  // --- trainee
  ctx = await open(await login("noam", TPW), "trainee");
  // a trainee sees topics, not stages, weeks, reading times or "behind schedule" (the manager keeps those)
  const NOTIME = /(?<!GameDay )שבוע|שבועות|שלב \d|דק׳|לפי לוח הזמנים|לפי התוכנית|להדביק את הקצב/;  // "SANset GameDay שבוע 1" is a content name
  const th = await visit(ctx, "#/", "הנושאים");
  check(ctx, "trainee home shows no weeks or times", !NOTIME.test(ctx.w.document.querySelector("#view").textContent), (ctx.w.document.querySelector("#view").textContent.match(NOTIME) || [""])[0]);
  await visit(ctx, "#/course");
  check(ctx, "trainee course shows no weeks or times", !NOTIME.test(ctx.w.document.querySelector("#view").textContent), (ctx.w.document.querySelector("#view").textContent.match(NOTIME) || [""])[0]);
  await visit(ctx, "#/ch/" + E.chapter);
  const t3 = E.tasks[2];
  const tv = await (await fetch(BASE + "/api/task/" + t3, {headers: {Cookie: await login("noam", TPW)}})).json();
  const v = await visit(ctx, "#/ch/" + tv.chapter_id + "?task=" + t3);
  check(ctx, "task cards injected", v.querySelectorAll(".task").length > 0);
  // submit on the third task through the form
  const card = v.querySelector("#task-" + t3);
  const ta = card && card.querySelector("textarea");
  check(ctx, "submit textarea", !!ta);
  if (ta) {
    ta.value = "הגשה מתוך בדיקת הממשק"; ta.dispatchEvent(new ctx.w.Event("input", {bubbles: true}));
    const form = ta.closest("form");
    form.dispatchEvent(new ctx.w.Event("submit", {cancelable: true, bubbles: true}));
    await sleep(900); await settle(ctx.w);
    check(ctx, "submission shows pending", /מחכה לבדיקה/.test(ctx.w.document.querySelector("#view").textContent));
  }
  await visit(ctx, "#/my");
  {
    const sv = await visit(ctx, "#/sub/" + E.subs[0], "מצוין");
    check(ctx, "thread says the submission was approved, in plain words", /ההגשה אושרה/.test(sv.textContent) && !/\/ה/.test(sv.textContent));
    check(ctx, "tab title names the page", /^(\(\d+\) )?[^·]+ · /.test(ctx.w.document.title), ctx.w.document.title);
  }
  {
    // a missing item says so and offers the way home, not a retry that can't help
    ctx.w.location.hash = "#/sub/999999"; await sleep(80); await settle(ctx.w); await sleep(120);
    const nv = ctx.w.document.querySelector("#view");
    check(ctx, "missing item: not-found state", nv && /לא מצאנו את מה שחיפשת/.test(nv.textContent) && !!nv.querySelector('a[href="#/"]') && !nv.querySelector("[data-reload]"), nv && nv.textContent.slice(0, 120));
  }
  {
    // the thread was opened above, so its notification no longer counts as new
    const nv = await visit(ctx, "#/notifications", "ההגשה אושרה", 20);
    const a = nv.querySelector('.li[href="#/sub/' + E.subs[0] + '"]');
    check(ctx, "opened thread's notification is read", a && !!a.querySelector(".notice-dot.read"), a ? a.outerHTML.slice(0, 160) : "no item");
  }
  await visit(ctx, "#/password");
  ctx.w.location.hash = "#/gameday"; await sleep(400);
  check(ctx, "trainee can't open gameday", /לא נמצא/.test(ctx.w.document.querySelector("#view").textContent));

  // shell: theme toggle persists, the account menu opens and closes from the keyboard
  {
    const w = ctx.w, d = w.document;
    const before = d.documentElement.getAttribute("data-theme");
    d.querySelector("#theme").click();
    const after = d.documentElement.getAttribute("data-theme");
    check(ctx, "theme toggles", after && after !== before && w.localStorage.getItem("onb-theme") === after, before + " -> " + after);
    d.querySelector("#theme").click();
    d.querySelector("#who").click(); await sleep(50);
    const menu = d.querySelector(".menu");
    check(ctx, "account menu opens", !!menu && d.querySelector("#who").getAttribute("aria-expanded") === "true");
    check(ctx, "account menu takes focus", menu && menu.contains(d.activeElement));
    if (menu) key(ctx, d.activeElement, "Escape");
    check(ctx, "account menu closes on Escape", !d.querySelector(".menu") && d.querySelector("#who").getAttribute("aria-expanded") === "false");
  }

  // trainee: opening a hint is recorded for the manager
  ctx = await open(await login("yael", TPW), "trainee-hints");
  {
    // yael passed every exam, so the whole course (and its hints) is open to her
    const ck = await login("yael", TPW);
    const ol = await api(ck, "/api/outline");
    let hintTask = null;
    for (const c of ol.chapters) {
      if (ol.locked[c.id]) continue;
      const ch = await api(ck, "/api/chapter/" + encodeURIComponent(c.id));
      hintTask = ch.tasks.filter((t) => (t.hints || []).length && !(t.hints_opened || []).length && t.status !== "approved")[0];
      if (hintTask) break;
    }
    check(ctx, "found a task with hints", !!hintTask);
    if (hintTask) {
      const hv = await visit(ctx, "#/ch/" + hintTask.chapter_id + "?task=" + encodeURIComponent(hintTask.id));
      const det = hv.querySelector("#task-" + hintTask.id + " details.hint");
      check(ctx, "hint rendered", !!det);
      if (det) {
        check(ctx, "unopened hint text is not sent", !!det.querySelector("[data-hbody]"));
        det.open = true; await sleep(400);
        check(ctx, "hint text loads when opened", !det.querySelector("[data-hbody]") && det.textContent.length > 20, det.textContent.slice(0, 80));
        const mt = await api(await login(E.admin[0], E.admin[1]), "/api/manager/trainee/" + ids.yael);
        check(ctx, "hint opening reaches the manager", mt.hints.some((h) => h.task_id === hintTask.id && h.hint_no === 0), JSON.stringify(mt.hints));
        const tk = await api(ck, "/api/task/" + encodeURIComponent(hintTask.id));
        check(ctx, "opening a hint starts the task", tk.status === "in_progress", tk.status);
      }
    }
  }
  ctx = await open(await login("omer", TPW), "trainee3");
  {
    const ck = await login("omer", TPW);
    // mark the first chapter read from the read bar, then the app moves to the next chapter
    const cv = await visit(ctx, "#/ch/" + E.chapter);
    const mr = cv.querySelector("#markread");
    check(ctx, "read bar", !!mr);
    if (mr) {
      mr.click(); await sleep(700); await settle(ctx.w);
      const o2 = await api(ck, "/api/outline");
      check(ctx, "chapter marked read", o2.reads.indexOf(E.chapter) >= 0);
      // the first chapter is a whole topic: it stays, with the calm "topic done" card that leads on
      const td = ctx.w.document.querySelector("#tdone");
      check(ctx, "moved on, or the finished topic card leads on", ctx.w.location.hash !== "#/ch/" + E.chapter || (td && /סיימת את הנושא/.test(td.textContent) && !!td.querySelector("a[href^='#/ch/']")), ctx.w.location.hash);
      // the background refresh must not hide the reading progress bar
      const rp = ctx.w.document.querySelector("#readprog");
      await ctx.w.App.refreshMe(); await sleep(50);
      check(ctx, "reading progress survives refresh", rp && !rp.hidden);
    }
  }

  ctx = await open(await login("yael", TPW), "trainee2");
  await visit(ctx, "#/", "לתיקון ההגשה");
  {
    // the returned answer: two marked parts, numbered notes, the corrected file, and a reply
    const sv = await visit(ctx, "#/sub/" + E.subs[1], "החופף ביקש תיקון");
    check(ctx, "two marked parts in the answer", sv.querySelectorAll("mark.nm").length >= 2, sv.querySelectorAll("mark.nm").length);
    check(ctx, "two numbered notes", sv.querySelectorAll(".note").length === 2);
    check(ctx, "the reply sits under its note", /אבדוק את מצב כל נתיב/.test(sv.querySelector(".note").textContent));
    check(ctx, "the mentor's file is shown", /paths-example\.txt/.test(sv.textContent));
    const mk = sv.querySelector("mark.nm"), txt = sv.querySelector("[data-body]").textContent;
    check(ctx, "marks keep the answer's text whole", txt.indexOf("ולכן הכל תקין") > 0 && !/\d,?\d*ולכן/.test(txt), txt.slice(0, 120));
    // reply to the second note through its form
    const rb = sv.querySelectorAll("[data-reply]")[1];
    rb.click(); await sleep(50);
    const rf = sv.querySelector("form.rform");
    check(ctx, "reply form opens", !!rf);
    if (rf) {
      rf.querySelector("textarea").value = "ה-ALUA: נתיב 1 Active/Optimized";
      rf.dispatchEvent(new ctx.w.Event("submit", {cancelable: true, bubbles: true}));
      await sleep(700); await settle(ctx.w);
      const after = await api(await login("yael", TPW), "/api/submissions/" + E.subs[1]);
      check(ctx, "reply saved under the note", after.comments.some((c) => c.parent_id && /ALUA: נתיב 1/.test(c.body)));
    }
    const rz = ctx.w.document.querySelector("#view [data-resolve]");
    rz.click(); await sleep(700); await settle(ctx.w);
    const after2 = await api(await login("yael", TPW), "/api/submissions/" + E.subs[1]);
    check(ctx, "a note marked handled", after2.open_notes === 1, after2.open_notes);
    const tv = await visit(ctx, "#/task/" + E.tasks[0]);
    await sleep(500); await settle(ctx.w);
    const fx = ctx.w.document.querySelector("#view [data-fixnotes]");
    check(ctx, "the fix box lists the open note", fx && /ALUA/.test(fx.textContent), fx && fx.textContent.slice(0, 120));
    const fl = ctx.w.document.querySelector("#view [data-fromlast]");
    if (fl) { fl.click(); await sleep(50); }
    const ta = ctx.w.document.querySelector("#view form.sub textarea");
    check(ctx, "start from the last answer", ta && /לא בדקתי את ה-ALUA/.test(ta.value), ta && ta.value.slice(0, 60));
    if (ta) { ta.value = ""; ta.dispatchEvent(new ctx.w.Event("input")); }
  }
  {
    // a returned answer that was fixed and sent again is listed once, under its new state; the returned version moves down
    const yck = await login("yael", TPW);
    await api(yck, "/api/submissions", {method: "POST", body: JSON.stringify({task_id: E.tasks[0], body: "גרסה מתוקנת מבדיקת הממשק", files: []})});
    const mv = await visit(ctx, "#/my", "גרסאות קודמות");
    check(ctx, "resubmitted task no longer listed as returned", !/הוחזרו לתיקון/.test(mv.textContent), mv.textContent.slice(0, 200));
  }

  // --- trainees and exams: chapters after an exam stay locked until the manager approves it
  ctx = await open(await login("noam", TPW), "trainee-exam");
  {
    const ck = await login("noam", TPW);
    const ol = await api(ck, "/api/outline");
    check(ctx, "chapter after the exam is locked", !!ol.locked[E.locked_chapter], JSON.stringify(ol.locked[E.locked_chapter]));
    const cv = await visit(ctx, "#/course", "נפתח אחרי שעוברים עם החופף את");
    const lk = cv.querySelector(".li.locked");
    check(ctx, "locked chapter is not a link for the trainee", lk && lk.tagName !== "A" && !!lk.querySelector(".lockic"), lk ? lk.outerHTML.slice(0, 120) : "none");
    ctx.w.location.hash = "#/ch/" + E.locked_chapter; await sleep(80); await settle(ctx.w); await sleep(120);
    const lv = ctx.w.document.querySelector("#view");
    check(ctx, "opening a locked chapter says it is locked and links the exam", /הפרק עדיין נעול/.test(lv.textContent) && !!lv.querySelector('a[href="#/ch/' + E.exam_chapter + '"]'), lv.textContent.slice(0, 160));
    const hv = await visit(ctx, "#/", "נעול עד");
    check(ctx, "home: the locked topic names the exam that opens it", /נעול עד מבחן/.test(hv.textContent) && hv.querySelectorAll(".trow.lock").length > 0);
    const ev = await visit(ctx, "#/ch/" + E.exam_chapter + "?task=" + E.exam, "הבקשה אצל החופף");
    const card = ev.querySelector("#exam");
    check(ctx, "exam chapter: one exam card, no question cards", !!card && card.classList.contains("st-waiting") && !ev.querySelector("#task-" + E.exam) && !ev.querySelector(".task .tb form.sub"));
    check(ctx, "exam card: review the material, then ask the mentor", /לחזור על החומר של הנושא/.test(card.textContent) && card.querySelectorAll(".exch a[href^='#/ch/']").length > 0);
    check(ctx, "exam card: no request form while waiting", !card.querySelector("form.exask"));
    const toc = ev.querySelector("#toc .locked");
    check(ctx, "table of contents shows the lock", !!toc && toc.tagName !== "A");
  }
  // omer has not asked yet: the card offers one request for the whole exam, with an optional note
  ctx = await open(await login("omer", TPW), "trainee-exam-ask");
  {
    const ev = await visit(ctx, "#/ch/" + E.exam_chapter, "אני מוכן, לבקש מבחן");
    const f = ev.querySelector("#exam form.exask");
    check(ctx, "exam card: ready, one request button", !!ev.querySelector("#exam.st-ready") && !!f && ev.querySelectorAll("#exam button[type=submit]").length === 1);
    if (f) {
      f.elements.note.value = "מוכן מיום שלישי";
      f.dispatchEvent(new ctx.w.Event("submit", {cancelable: true, bubbles: true}));
      await sleep(900); await settle(ctx.w);
    }
    check(ctx, "exam card: after asking, it waits for the mentor", !!ctx.w.document.querySelector("#exam.st-waiting") && /מוכן מיום שלישי/.test(ctx.w.document.querySelector("#exam").textContent));
    const q = await api(await login(E.admin[0], E.admin[1]), "/api/manager/queue");
    check(ctx, "the request reaches the mentor's queue", q.items.some((x) => x.exam_request && x.user_id === ids.omer && x.chapter_id === E.exam_chapter));
  }
  ctx = await open(await login("yael", TPW), "trainee-passed");
  await visit(ctx, "#/ch/" + E.locked_chapter);

  // --- the manager (the one חופף)
  ctx = await open(await login(E.admin[0], E.admin[1]), "manager");
  {
    const qv = await visit(ctx, "#/reviews", "מבחן");
    check(ctx, "queue: the exam request is one item, marked as an exam", qv.querySelectorAll('a[href="' + E.exam_href + '"] .gdk.exam').length === 1);
    const rv0 = await visit(ctx, E.exam_href, "המדריך לבחינה");
    check(ctx, "no mine/all filter in the queue", !qv.querySelector('[data-f="mine"]') && !!rv0);
    check(ctx, "exam screen: every part's guide, the optional part marked", rv0.querySelectorAll(".exguide").length >= 2 && /רשות/.test(rv0.textContent));
    check(ctx, "exam screen: the trainee's note", /נוח לי ביום ראשון/.test(rv0.querySelector(".exreq").textContent));
    check(ctx, "exam screen: pass or back to the material", !!rv0.querySelector('#exd [data-d="passed"]') && !!rv0.querySelector('#exd [data-d="again"]'));
    const tp0 = await visit(ctx, "#/trainee/" + ids.noam, "מבחנים");
    check(ctx, "trainee card: exam waiting", /ביקש מבחן/.test(tp0.textContent) && /נעולים לנחפף/.test(tp0.textContent) && !!tp0.querySelector('a[href="' + E.exam_href + '"]'));
    check(ctx, "trainee card: no mentor picker", !tp0.querySelector('[name="mentor_id"]'));
    await visit(ctx, "#/ch/" + E.locked_chapter + "?user=" + ids.noam, "הפרק עדיין נעול לנחפף");
    await visit(ctx, "#/ch/" + E.locked_chapter, "", 40);
    const cv = await visit(ctx, "#/course?user=" + ids.noam, "נעול לנחפף");
    check(ctx, "manager can open a chapter locked for the trainee", !!cv.querySelector('a.li.locked[href^="#/ch/' + E.locked_chapter + '"]'));
    const nav = Array.from(ctx.w.document.querySelectorAll("#mainnav a")).map((a) => a.textContent.replace(/\s*\d+.*$/, "").trim());
    check(ctx, "one manager navigation", ["נחפפים", "לבדיקה", "תוכן", "תשובות", "GameDay", "ניהול"].every((x, i) => nav[i] === x) && nav.length === 6, nav.join(","));
  }
  {
    {
      // a trainee whose start date passed weeks ago with no activity at all is behind, not just "not started"
      const mck0 = await login(E.admin[0], E.admin[1]);
      const late = await api(mck0, "/api/users", {method: "POST", body: JSON.stringify({username: "late.starter", display_name: "מאחר בדיקה", role: "trainee", password: "abc",
        start_date: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)})});
      const lv = await visit(ctx, "#/", "מאחר בדיקה");
      lv.querySelector('.seg [data-f="attn"]').click(); await sleep(30);
      const lateCard = lv.querySelector('#tcards .tcard[href="#/trainee/' + late.id + '"]');
      check(ctx, "late starter shown as behind and needing attention", lateCard && /מאחור/.test(lateCard.textContent) && /היה אמור להתחיל/.test(lateCard.textContent), lateCard ? lateCard.textContent.slice(0, 160) : JSON.stringify(late));
      lv.querySelector('.seg [data-f="all"]').click();
    }
    const hv = await visit(ctx, "#/", "נועם");
    // the attention tile and the attention filter use one rule, and the tile applies the filter
    const tileBtn = hv.querySelector("button[data-attn]");
    const n = tileBtn ? +tileBtn.querySelector(".v").textContent : -1;
    if (tileBtn) { tileBtn.click(); await sleep(50); }
    check(ctx, "attention tile filters the list", tileBtn && hv.querySelector('.seg [data-f="attn"]').getAttribute("aria-pressed") === "true" &&
      hv.querySelectorAll("#tcards .tcard").length === n, n + " vs " + hv.querySelectorAll("#tcards .tcard").length);
    hv.querySelector('.seg [data-f="all"]').click();
    // moving between pages from the main menu puts focus on the new page's heading and names the tab after it
    const navLink = ctx.w.document.querySelector('#mainnav a[href="#/reviews"]');
    navLink.focus(); navLink.click(); ctx.w.location.hash = "#/reviews";
    await sleep(80); await settle(ctx.w); await sleep(120);
    const h1 = ctx.w.document.querySelector("#view h1");
    check(ctx, "focus moves to the new page heading", h1 && ctx.w.document.activeElement === h1, ctx.w.document.activeElement && ctx.w.document.activeElement.outerHTML.slice(0, 80));
    check(ctx, "tab title follows the page", /לבדיקה · /.test(ctx.w.document.title), ctx.w.document.title);
  }
  const rv = await visit(ctx, "#/review/2");
  const tp = await visit(ctx, "#/trainee/" + ids.noam, "נועם");
  await click(ctx, '[role="tab"]:nth-child(2)');
  {
    const tabs = tp.querySelectorAll('[role="tab"]');
    check(ctx, "second tab selected", tabs[1] && tabs[1].getAttribute("aria-selected") === "true" && !tp.querySelector('[data-pane="reads"]').hidden);
    key(ctx, tabs[1], "ArrowLeft"); await sleep(30);
    check(ctx, "arrow key moves to the next tab", tabs[2].getAttribute("aria-selected") === "true" && !tp.querySelector('[data-pane="hints"]').hidden && ctx.w.document.activeElement === tabs[2]);
    check(ctx, "tab panels are labelled", tp.querySelector('[data-pane="hints"]').getAttribute("role") === "tabpanel");
  }
  await visit(ctx, "#/course?user=" + ids.noam);
  // review: approve a pending submission through the decision form
  {
    // the mentor marks a part of an answer and writes a note on it
    const mck = await login(E.admin[0], E.admin[1]);
    const sid = E.subs[0];
    const ev = await visit(ctx, "#/review/" + sid, "ההחלטה");
    const body = ev.querySelector("[data-body]");
    let want = "";
    if (body) {
      const tn = body.firstChild, r = ctx.w.document.createRange();
      want = tn.textContent.slice(0, 7);
      r.setStart(tn, 0); r.setEnd(tn, 7);
      const sel = ctx.w.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      body.dispatchEvent(new ctx.w.MouseEvent("mouseup", {bubbles: true}));
      await sleep(300);
      const pop = ctx.w.document.querySelector(".hlpop");
      check(ctx, "marking offers a note", pop && !pop.hidden, "pops=" + ctx.w.document.querySelectorAll(".hlpop").length + " sel=" + ctx.w.getSelection().toString());
      if (pop) {
        pop.querySelector("[data-hl]").click(); await sleep(60);
        const nf = ctx.w.document.querySelector("#nf");
        check(ctx, "note dialog shows the marked text", nf && nf.querySelector(".qq").textContent.indexOf(want) >= 0);
        if (nf) {
          nf.elements.body.value = "חסר כאן פירוט";
          nf.dispatchEvent(new ctx.w.Event("submit", {cancelable: true, bubbles: true}));
          await sleep(800); await settle(ctx.w);
          const s2 = await api(mck, "/api/submissions/" + sid);
          const n = s2.comments.filter((c) => c.quote)[0];
          check(ctx, "note on the marked part saved", n && n.quote === want && n.body === "חסר כאן פירוט", JSON.stringify(n));
          check(ctx, "the page shows the new mark", ctx.w.document.querySelectorAll("#view mark.nm").length >= 1);
        }
      }
    }
  }
  {
    const mck = await login(E.admin[0], E.admin[1]);
    const pend = (await api(mck, "/api/manager/queue")).items.filter((x) => x.task_id === E.tasks[1])[0];
    check(ctx, "pending submission to review", !!pend);
    if (pend) {
      const rv2 = await visit(ctx, "#/review/" + pend.id);
      await sleep(500);
      const nl = await api(mck, "/api/notifications");
      check(ctx, "opening a submission clears its notification", !nl.items.some((n) => n.link === "#/review/" + pend.id && !n.read_at), JSON.stringify(nl.items.filter((n) => n.link === "#/review/" + pend.id)));
      const form = rv2.querySelector("#rv"), sb = form && form.querySelector("[type=submit]");
      check(ctx, "review form", !!form && sb.disabled);
      if (form) {
        // returning without a comment is refused in the UI
        form.querySelector('[data-d="needs_work"]').click();
        form.dispatchEvent(new ctx.w.Event("submit", {cancelable: true, bubbles: true}));
        await sleep(400);
        check(ctx, "needs_work needs a comment", (await api(mck, "/api/submissions/" + pend.id)).status === "pending");
        form.querySelector('[data-d="approved"]').click();
        check(ctx, "decision enables submit", !sb.disabled && /אישור/.test(sb.textContent), sb.textContent);
        form.querySelector('[data-s="4"]').click();
        form.elements.comment.value = "עבודה טובה, ממשק";
        form.dispatchEvent(new ctx.w.Event("submit", {cancelable: true, bubbles: true}));
        await sleep(900); await settle(ctx.w);
        const after = await api(mck, "/api/submissions/" + pend.id);
        check(ctx, "approved through the form", after.status === "approved" && after.score === 4, after.status + " " + after.score);
        check(ctx, "feedback comment saved", after.comments.some((c) => c.kind === "review_approved" && c.body === "עבודה טובה, ממשק"));
        check(ctx, "moved on after review", ctx.w.location.hash !== "#/review/" + pend.id, ctx.w.location.hash);
        check(ctx, "review no errors", ctx.errors.length === 0, ctx.errors.join(" | "));
        const nt = await api(await login("noam", TPW), "/api/notifications");
        check(ctx, "trainee notified of approval", nt.items.some((n) => n.link === "#/sub/" + pend.id));
      }
    }
  }
  {
    // the exam: back to the material with a list (through the form), the trainee sees it and asks again, then passed
    const mck = await login(E.admin[0], E.admin[1]);
    const xv = await visit(ctx, E.exam_href, "המדריך לבחינה");
    const xf = xv.querySelector("#exd"), xsb = xf.querySelector("[type=submit]");
    xf.querySelector('[data-d="again"]').click();
    check(ctx, "exam: back to the material shows the list", !xv.querySelector("#exitems").hidden && /לחזור על החומר/.test(xsb.textContent));
    xf.dispatchEvent(new ctx.w.Event("submit", {cancelable: true, bubbles: true}));
    await sleep(400);
    const ex0 = await api(mck, "/api/manager/exam/" + ids.noam + "/" + E.exam_chapter);
    check(ctx, "exam: back to the material needs a list", ex0.status === "waiting", ex0.status);
    const chip = xf.querySelector("[data-add]");
    if (chip) chip.click();
    xf.elements.items.value += "\nזונינג: לתרגל שוב מאפס";
    xf.dispatchEvent(new ctx.w.Event("submit", {cancelable: true, bubbles: true}));
    await sleep(900); await settle(ctx.w);
    const ex1 = await api(mck, "/api/manager/exam/" + ids.noam + "/" + E.exam_chapter);
    check(ctx, "exam: back to the material is saved with the list", ex1.status === "again" && ex1.items.length === 2 && !!ex1.items[0].chapter_id, JSON.stringify(ex1.items));
    const nck = await login("noam", TPW);
    const tctx = await open(nck, "trainee-exam-again");
    const tv = await visit(tctx, "#/ch/" + E.exam_chapter, "החופף ביקש לחזור על החומר");
    check(tctx, "trainee sees the list, a chapter as a link", tv.querySelectorAll("#exam .exback li").length === 2 && !!tv.querySelector("#exam .exback a[href^='#/ch/']"));
    const af = tv.querySelector("#exam form.exask");
    check(tctx, "trainee can ask again", !!af && /לבקש מבחן שוב/.test(af.textContent));
    if (af) { af.dispatchEvent(new tctx.w.Event("submit", {cancelable: true, bubbles: true})); await sleep(900); await settle(tctx.w); }
    check(tctx, "asked again: waiting", !!tctx.w.document.querySelector("#exam.st-waiting"));
    await api(mck, "/api/manager/exam/" + ids.noam + "/" + E.exam_chapter, {method: "POST", body: JSON.stringify({decision: "passed"})});
    const ol = await api(nck, "/api/outline");
    check(ctx, "passed exam unlocks the next chapter", !ol.locked[E.locked_chapter]);
    const nt = await api(nck, "/api/notifications");
    check(ctx, "trainee told the next topic opened", nt.items.some((n) => /הנושא הבא נפתח/.test(n.text)));
    await visit(tctx, "#/my");
    const pv = await visit(tctx, "#/ch/" + E.exam_chapter, "עברת את המבחן");
    check(tctx, "exam card: passed, with the history", !!pv.querySelector("#exam.st-passed") && !!pv.querySelector("#exam .exhist"));
  }
  {
    const uv = await visit(ctx, "#/users", "נחפפים");
    check(ctx, "accounts page lives under ניהול", !!uv.querySelector('.tabs a[aria-current="page"][href="#/admin/accounts"]') && !/חופף חדש|תפקיד/.test(uv.textContent));
    await visit(ctx, "#/admin/accounts", "החשבון שלך");
  }
  await visit(ctx, "#/gameday", "GameDay");
  const gv = await visit(ctx, "#/gameday?scenario=" + E.scenario + "&action=break&target=" + E.target + "&drill=" + E.drill);
  const gf = gv.querySelector("#gdf");
  check(ctx, "gameday form", !!gf);
  if (gf) {
    const sc = (await (await fetch(BASE + "/api/gameday", {headers: {Cookie: await login(E.admin[0], E.admin[1])}})).json()).scenarios.filter((s) => s.key === E.scenario)[0];
    sc.params.forEach((p) => { const i = gf.querySelector('[name="p_' + p.name + '"]'); if (i && i.tagName === "INPUT") i.value = p.example; if (i && i.tagName === "SELECT") i.value = p.example; });
    gf.dispatchEvent(new ctx.w.Event("submit", {cancelable: true, bubbles: true}));
    await sleep(900);
    const out = gv.querySelector("#gdout");
    check(ctx, "dry run log shown", out && out.querySelectorAll(".log .ln").length > 5, out && out.textContent.slice(0, 200));
    check(ctx, "dry run no errors", ctx.errors.length === 0, ctx.errors.join(" | "));
    const st3 = gv.querySelector('.steps li[data-st="3"]');
    check(ctx, "dry-run-only server: the confirm step is not marked current", st3 && st3.className !== "on" && /dry run בלבד/.test(out.textContent), st3 && st3.className);
  }
  await visit(ctx, "#/run/" + E.plan, "dry run");
  {
    const dv = await visit(ctx, "#/drill/" + E.drill);
    // a planned lab drill: the break form on the drill page itself, filled with the last values; dry run, then (on a
    // dry-run-only server) a manual start, all on the same screen
    const bf = dv.querySelector("#bf");
    check(ctx, "planned lab drill: the break form is on the drill page", !!bf && /בדיקה \(dry run\)/.test(bf.textContent));
    const filled = bf && Array.prototype.every.call(bf.querySelectorAll("input.in[required]"), (i) => i.value.trim());
    check(ctx, "planned lab drill: the form is filled with the last values", !!filled);
    if (bf) { bf.dispatchEvent(new ctx.w.Event("submit", {cancelable: true, bubbles: true})); await sleep(900); }
    const out = dv.querySelector("#brk [data-out]");
    check(ctx, "drill dry run: the plan shows under the form", out && out.querySelectorAll(".log .ln").length > 3, out && out.textContent.slice(0, 120));
    const manual = dv.querySelector("[data-manual]");
    check(ctx, "planned lab drill on a dry-run-only server offers a manual start after the dry run", !!manual && /ידנית/.test(manual.textContent) && ctx.w.location.hash === "#/drill/" + E.drill);
    // the content's own labels ("מה המתאמן רואה:", "נקודות למנחה") are not repeated under the app's headings
    const sym = dv.querySelector(".symptom");
    check(ctx, "drill symptom has no repeated label", sym && !/מה המתאמן רואה/.test(sym.textContent) && sym.textContent.length > 40, sym && sym.textContent.slice(0, 80));
    const mb = dv.querySelector(".mentorbox");
    check(ctx, "drill mentor notes: one heading, app's term", mb && mb.querySelectorAll("h2,h3,h4").length >= 1 && !/^למנחה/.test((mb.querySelectorAll("h3,h4")[1] || {textContent: ""}).textContent), mb && mb.textContent.slice(0, 80));
  }
  {
    const rv = await visit(ctx, "#/review/" + E.subs[0]);
    const mb = rv.querySelector(".mentorbox");
    check(ctx, "review mentor notes are not headed twice", mb && !/נקודות למנחה/.test(mb.textContent) && mb.textContent.length > 30, mb && mb.textContent.slice(0, 80));
  }
  await visit(ctx, "#/gameday?tab=drills");
  // dialogs
  ctx.w.App.drillDialog(ids.omer); await sleep(700);
  check(ctx, "drill dialog", !!ctx.w.document.querySelector(".modal #df"));
  {
    const df = ctx.w.document.querySelector(".modal #df");
    const opts = df ? Array.prototype.map.call(df.querySelectorAll('[name="task"] option'), (o) => o.value) : [];
    check(ctx, "lab drill dialog: lab scenarios only, grouped by system", opts.length >= 5 && opts.every((x) => !/^gameday-1[1-4]$/.test(x)) && df.querySelectorAll('[name="task"] optgroup').length >= 2, opts.join(","));
    check(ctx, "lab drill dialog: the trainee comes from the page, no other fields", df && df.elements.trainee.type === "hidden" && !df.querySelector("textarea") && df.querySelectorAll("select").length <= 2);
  }
  const m = ctx.w.document.querySelector(".modal"); if (m) m.remove();
  ctx.w.App.userDialog(); await sleep(400);
  check(ctx, "user dialog", !!ctx.w.document.querySelector(".modal form"));
  {
    const uf = ctx.w.document.querySelector(".modal #uf");
    check(ctx, "new trainee: the manager types a password (prefilled)", uf && uf.elements.password && uf.elements.password.value.length >= 3 && !uf.elements.role && !uf.elements.mentor_id);
  }
  {
    const md = ctx.w.document.querySelector(".modal");
    check(ctx, "dialog is labelled", md && md.getAttribute("aria-labelledby") && ctx.w.document.getElementById(md.getAttribute("aria-labelledby")));
    check(ctx, "dialog takes focus", md && md.contains(ctx.w.document.activeElement));
    key(ctx, ctx.w.document.activeElement || ctx.w.document.body, "Escape"); await sleep(30);
    check(ctx, "Escape closes the dialog", !ctx.w.document.querySelector(".modal"));
    check(ctx, "focus returns to the page, not the body", ctx.w.document.activeElement && ctx.w.document.activeElement !== ctx.w.document.body, ctx.w.document.activeElement && ctx.w.document.activeElement.tagName);
  }
  ctx.w.document.querySelectorAll(".modal").forEach((x) => x.remove());
  {
    // the session ends while the app is open: the login screen says why and keeps the page address
    await ctx.w.fetch("/api/logout", {method: "POST", headers: {"X-ONB": "1", "Content-Type": "application/json"}, body: "{}"});
    ctx.w.location.hash = "#/users"; await sleep(700);
    const lf = ctx.w.document.querySelector("#loginf");
    check(ctx, "expired session: login says why", lf && /החיבור הסתיים/.test(lf.textContent), lf ? lf.textContent.slice(0, 120) : "no login form");
    check(ctx, "expired session: address kept", ctx.w.location.hash === "#/users", ctx.w.location.hash);
  }

  // --- the manager's ניהול pages
  ctx = await open(adminCookie, "admin");
  {
    // create a trainee through the dialog with a typed password; he logs in with it, no forced change
    await visit(ctx, "#/admin/accounts");
    ctx.w.App.userDialog(); await sleep(300);
    const uf = ctx.w.document.querySelector(".modal #uf");
    uf.elements.display_name.value = "בדיקת ממשק"; uf.elements.username.value = "ui.new"; uf.elements.password.value = "777";
    uf.dispatchEvent(new ctx.w.Event("submit", {cancelable: true, bubbles: true}));
    await sleep(700);
    const sec = ctx.w.document.querySelector(".modal .secret");
    check(ctx, "new trainee's password shown", sec && /777/.test(sec.textContent));
    ctx.w.document.querySelectorAll(".modal").forEach((x) => x.remove());
    const nk = await login("ui.new", "777");
    const me = await api(nk, "/api/me");
    check(ctx, "new trainee logs in with the typed password", me.user && me.user.role === "trainee" && !("must_change" in me.user));
  }
  await visit(ctx, "#/admin/targets", "lab-mds-a");
  await click(ctx, "[data-add]");
  check(ctx, "target dialog", !!ctx.w.document.querySelector(".modal #tf"));
  ctx.w.document.querySelectorAll(".modal").forEach((x) => x.remove());
  const cv2 = await visit(ctx, "#/admin/content", "פרקים");
  check(ctx, "content version shows load info", /נטען/.test(cv2.querySelector("aside").textContent), cv2.querySelector("aside").textContent.slice(0, 200));
  check(ctx, "admin section nav marks the page", !!cv2.querySelector('.tabs a[aria-current="page"][href="#/admin/content"]'));
  {
    const av = await visit(ctx, "#/admin/audit", "login");
    const loginRow = Array.from(av.querySelectorAll("tbody tr")).filter((tr) => /^login$/.test((tr.querySelector("td:nth-child(3) .mono") || {}).textContent || ""))[0];
    check(ctx, "audit: actions have a Hebrew name", loginRow && /כניסה/.test(loginRow.textContent));
    check(ctx, "audit: no empty detail expander", loginRow && !loginRow.querySelector("details"));
  }
  await visit(ctx, "#/admin/audit?action=gameday");
  await visit(ctx, "#/", "נחפפים");
  {
    // a page read that returns after the user moved on is dropped, so it can't draw over the new page
    let settled = false;
    ctx.w.App.get("/api/admin/audit?before=0").then(() => { settled = true; }, () => { settled = true; });
    ctx.w.location.hash = "#/notifications";
    await sleep(500); await settle(ctx.w);
    check(ctx, "stale page read is dropped", !settled);
  }
  await visit(ctx, "#/notifications");
  ctx.w.location.hash = "#/nope"; await sleep(300);
  check(ctx, "unknown page says not found", /העמוד לא נמצא/.test(ctx.w.document.querySelector("#view").textContent));

  console.log("\n" + checks + " checks, " + failures + " failures");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
