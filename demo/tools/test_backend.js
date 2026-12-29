// Tests for src/backend.js (the demo's in-browser fake backend).
// Run: node tools/test_backend.js     (plain node, no packages)
"use strict";
var sh = require("./shim.js");

var passed = 0, failed = 0, current = "";
function ok(cond, msg) {
  if (cond) { passed++; return; }
  failed++; console.log("  FAIL [" + current + "] " + msg);
}
function eq(a, b, msg) { ok(JSON.stringify(a) === JSON.stringify(b), msg + " (got " + JSON.stringify(a) + ", want " + JSON.stringify(b) + ")"); }

var store = sh.makeStorage();
var B = sh.boot(store);

function call(method, url, body) {
  return B.handle(method, url, body === undefined ? undefined : JSON.stringify(body));
}
async function as(user, method, url, body) { B.loginAs(user); return call(method, url, body); }
async function section(name, fn) {
  current = name;
  try { await fn(); } catch (e) { failed++; console.log("  FAIL [" + name + "] threw: " + (e.stack || e)); }
}
function userId(name) { return JSON.parse(store.getItem("onb-demo-state-v1")).users.filter(function (u) { return u.username === name; })[0].id; }

(async function () {
  await section("seed and session", async function () {
    eq(B.demoUsers().map(function (u) { return u.username; }), ["admin", "uri", "noam", "yael", "omer"], "demo users: the manager and four trainees");
    eq(B.demoUsers()[0], {username: "admin", display_name: "דנה לוי", role: "admin"}, "the manager is דנה לוי");
    eq(B.passwords, {manager: "123", trainee: "1234"}, "demo passwords");
    eq(B.currentUser(), null, "no session at first");
    var r = await call("GET", "/api/me");
    eq([r.status, r.json.error], [401, "צריך להתחבר"], "401 without session");
    r = await call("POST", "/api/login", {username: "noam", password: "wrong"});
    eq(r.status, 401, "wrong password");
    r = await call("POST", "/api/login", {username: "NOAM", password: "1234"});
    eq(r.status, 200, "login ok (case-insensitive username)");
    eq(store.getItem("onb-demo-session"), "noam", "session key");
    eq(B.currentUser(), {username: "noam", display_name: "נועם כהן", role: "trainee"}, "currentUser");
    r = await call("GET", "/api/me");
    eq([r.json.user.username, r.json.user.role], ["noam", "trainee"], "/api/me");
    eq(Object.keys(r.json.user), ["id", "username", "display_name", "role", "start_date", "active", "created_at", "last_seen"], "public user: no mentor, no must_change, no note");
    r = await call("POST", "/api/login", {username: "admin", password: "123"});
    eq([r.status, r.json.user.role, r.json.user.display_name], [200, "admin", "דנה לוי"], "manager logs in with admin/123");
    ok("note" in r.json.user, "the manager sees notes");
    r = await call("POST", "/api/logout");
    eq(r.status, 200, "logout");
    eq((await call("GET", "/api/outline")).status, 401, "401 after logout");
    ok(B.storageOk === true, "storageOk");
  });

  await section("last reading place", async function () {
    var r = await as("yael", "GET", "/api/me");
    eq(r.json.last, null, "no place saved yet");
    eq((await as("yael", "POST", "/api/me/last", {route: "/ch/disks", anchor: "sec-2", label: "בלוק"})).status, 200, "place saved");
    r = await as("yael", "GET", "/api/me");
    eq([r.json.last.chapter, r.json.last.anchor, r.json.last.label], ["disks", "sec-2", "בלוק"], "/api/me gives the place back");
    ok(!!r.json.last.title, "with the chapter's title");
    eq((await as("yael", "POST", "/api/me/last", {route: "/course"})).status, 400, "only a chapter");
    eq((await as("yael", "POST", "/api/me/last", {route: "/ch/disks", anchor: "<x>"})).status, 400, "anchor checked");
    eq((await as("yael", "POST", "/api/me/last", {route: "/ch/nope"})).status, 404, "unknown chapter");
    eq((await as("yael", "POST", "/api/me/last", {route: "/ch/disks", anchor: "sec-2", block: 14, off: 37})).status, 200, "exact place saved");
    r = await as("yael", "GET", "/api/me");
    eq([r.json.last.block, r.json.last.off], [14, 37], "the block and the offset come back");
    for (var bad of [{block: -1}, {block: "3"}, {block: true}, {block: 2, off: -5}, {block: 2, off: 1.5}])
      eq((await as("yael", "POST", "/api/me/last", Object.assign({route: "/ch/disks"}, bad))).status, 400, "bad place " + JSON.stringify(bad));
    eq((await as("yael", "POST", "/api/me/last", {route: "/ch/disks", anchor: "sec-2"})).status, 200, "a section only");
    eq((await as("yael", "GET", "/api/me")).json.last.block, null, "no block then");
    eq((await as("omer", "GET", "/api/me")).json.last, null, "each user has his own place");
  });

  await section("roles", async function () {
    eq((await as("noam", "GET", "/api/manager/overview")).status, 403, "trainee can't see overview");
    eq((await as("noam", "GET", "/api/manager/queue")).status, 403, "trainee can't see the queue");
    eq((await as("noam", "GET", "/api/users")).status, 403, "trainee can't list users");
    eq((await as("admin", "GET", "/api/my")).status, 403, "the manager has no /api/my");
    eq((await as("admin", "GET", "/api/manager/overview")).status, 200, "the manager sees overview");
    var ans = await as("noam", "GET", "/api/manager/answers");
    eq(ans.status, 403, "trainee can't see the answers");
    ok(!/mentor_html/.test(JSON.stringify(ans.json)), "no answer text in the 403");
    ans = await as("admin", "GET", "/api/manager/answers");
    eq(ans.status, 200, "the manager sees the answers");
    eq(ans.json.tasks.length, sh.content.tasks.length, "every task is in the answers");
    eq(Object.keys(ans.json.tasks[0]).sort(), ["body_html", "chapter_id", "chapter_ord", "chapter_title", "hints", "id", "kind", "level", "mentor_html", "mode", "ord", "part", "title"], "answer fields");
    ok(ans.json.tasks.filter(function (t) { return t.mentor_html; }).length > 100, "the answers carry mentor_html");
    var seq = ans.json.tasks.map(function (t) { return [t.chapter_ord, t.ord]; });
    ok(seq.every(function (x, i) { return !i || seq[i - 1][0] < x[0] || (seq[i - 1][0] === x[0] && seq[i - 1][1] <= x[1]); }), "answers in course order");
    var tv = (await as("noam", "GET", "/api/task/" + ans.json.tasks[0].id)).json;
    ok(!("mentor_html" in tv), "a trainee's task view has no mentor_html");
    eq((await as("admin", "GET", "/api/mentor/overview")).status, 404, "old /api/mentor routes are gone");
    eq((await as("admin", "GET", "/api/mentors")).status, 404, "/api/mentors is gone");
    eq((await as("admin", "POST", "/api/users/1/reset")).status, 404, "/reset is gone");
    eq((await as("noam", "GET", "/api/nope")).status, 404, "unknown route");
    var r = await as("noam", "POST", "/api/submissions", "not json");
    eq(r.status, 400, "body must be an object");
  });

  var EXAMS = sh.content.tasks.filter(function (t) { return t.kind === "exam"; }).map(function (t) { return t.id; });
  /* in course order, the trainee asks to be tested on each exam and the manager passes them (upto counts exam parts) */
  async function passExams(who, upto) {
    var chs = [];
    (await as(who, "GET", "/api/my")).json.exams.slice(0, upto || 99).forEach(function (e) { if (chs.indexOf(e.chapter_id) < 0) chs.push(e.chapter_id); });
    var uid = (await as("admin", "GET", "/api/users")).json.items.filter(function (u) { return u.username === who; })[0].id;
    for (var i = 0; i < chs.length; i++) {
      var r = await as(who, "POST", "/api/my/exam/" + chs[i] + "/request", {note: "מוכן למבחן"});
      if (r.status !== 200) throw new Error("exam " + chs[i] + ": " + JSON.stringify(r.json));
      r = await as("admin", "POST", "/api/manager/exam/" + uid + "/" + chs[i], {decision: "passed"});
      if (r.status !== 200) throw new Error("pass " + chs[i]);
    }
  }
  function chOf(tid) { return sh.content.tasks.filter(function (t) { return t.id === tid; })[0].chapter_id; }

  await section("seed: one manager, four trainees, exams", async function () {
    eq(EXAMS, ["mds-exam-1", "mds-exam-2", "pmax-exam-1", "pmax-exam-2", "ontap-exam-1", "ontap-exam-2",
               "pflex-exam-1", "pflex-exam-2", "ocp-exam-1", "ocp-exam-2"], "the course's own exam parts that gate, in course order");
    eq(EXAMS.map(chOf).filter(function (x, i, a) { return a.indexOf(x) === i; }), ["mds-exam", "pmax-exam", "ontap-exam", "pflex-exam", "ocp-exam"], "five exam chapters");
    eq(["mds-exam-3", "pmax-exam-3", "ontap-exam-3", "pflex-exam-3", "ocp-exam-3"].map(function (id) { return sh.content.tasks.filter(function (t) { return t.id === id; })[0].kind; }),
       ["task", "task", "task", "task", "task"], "a part up to the examiner stays an ordinary task");
    var r = await as("admin", "GET", "/api/manager/overview");
    var by = {};
    r.json.trainees.forEach(function (t) { by[t.user.username] = t; });
    eq(Object.keys(by).sort(), ["noam", "omer", "uri", "yael"], "four trainees");
    eq(by.noam.exams, {passed: 2, total: 10, waiting: 0}, "noam passed the two MDS parts");
    eq(by.yael.exams, {passed: 0, total: 10, waiting: 1}, "yael asked to be tested on MDS");
    eq(by.uri.exams, {passed: 0, total: 10, waiting: 0}, "uri has sent none");
    eq([by.noam.flag, by.yael.flag, by.uri.flag, by.omer.flag], ["on_track", "on_track", "behind", "on_track"], "flags");
    ok(!("mentor" in by.noam) && !("mentor_id" in by.noam.user), "no mentor in the overview");
    r = await call("GET", "/api/manager/queue");
    eq(r.json.items.map(function (x) { return [x.trainee, x.task_id, x.kind, x.href.split("/")[1]]; }),
       [["יעל אברהם", null, "exam", "exam"], ["עומר ביטון", "performance-1", "task", "review"], ["נועם כהן", "vmware-4", "task", "review"]],
       "queue: yael's exam request (one item), then two tasks, oldest first");
    eq([r.json.items[0].chapter_id, r.json.items[0].href], ["mds-exam", "#/exam/" + userId("yael") + "/mds-exam"], "the exam item opens the exam screen");
    ok(r.json.items.every(function (x) { return !("mine" in x) && !("mentor_id" in x); }), "no mine/mentor_id in the queue");
    eq((await call("GET", "/api/me")).json.pending, 3, "the manager's pending count");
    r = await call("GET", "/api/manager/trainee/" + userId("noam"));
    eq(r.json.exams.map(function (e) { return [e.id, e.status, e.passed]; }).slice(0, 4),
       [["mds-exam-1", "approved", true], ["mds-exam-2", "approved", true], ["pmax-exam-1", null, false], ["pmax-exam-2", null, false]], "noam's exams");
    eq(r.json.exams.map(function (e) { return e.locks > 0; }).slice(0, 4), [false, false, true, false], "the first exam part not passed holds the chapters after it");
    eq(r.json.locked_chapters, r.json.exams.reduce(function (n, e) { return n + e.locks; }, 0), "locked_chapters is their sum");
    eq(r.json.exam_topics.map(function (e) { return [e.chapter_id, e.status, e.attempts]; }).slice(0, 2), [["mds-exam", "passed", 2], ["pmax-exam", "ready", 0]], "trainee page: one exam per topic, with the attempts");
    ok(!r.json.submissions.some(function (x) { return x.kind === "exam"; }), "no exam answers among the submissions");
    ok(!("mentor" in r.json), "no mentor on the trainee page");

    r = await as("noam", "GET", "/api/my");
    eq(r.json.gate, {task_id: "pmax-exam-1", title: "חלק 1: מעשי ב-lab", chapter_id: "pmax-exam", status: null,
                     chapter_title: "מבחן PowerMax", parts: 2, locked_chapters: r.json.gate.locked_chapters}, "noam's gate: the PowerMax exam, 2 parts");
    eq([r.json.progress.current_week, r.json.progress.expected_week, r.json.progress.flag], [3, 3, "on_track"], "noam is in week 3, on time");
    eq(r.json.progress.parts.map(function (x) { return x.part; }).slice(0, 3), ["פתיחה", "יסודות אחסון", "Fibre Channel"], "/api/my: progress per topic, in chapter order");
    eq(r.json.progress.current_part, (r.json.next.task ? r.json.next.task.part : r.json.next.part), "the current topic follows the next step");
    eq(r.json.progress.weeks.slice(0, 2).map(function (w) { return w.complete; }), [true, true], "weeks 1 and 2 complete, kupa, SANset and PaaS included");
    eq(r.json.next, {id: "vmware-ops", title: r.json.next.title, minutes: r.json.next.minutes, part: "VMware"}, "his next is the VMware reading the MDS exam opened");
    eq(r.json.exams.length, 10, "/api/my lists the exam parts");
    ok(!("mentor" in r.json), "no mentor on /api/my");
    r = await as("yael", "GET", "/api/my");
    eq([r.json.gate.task_id, r.json.gate.status, r.json.gate.parts, r.json.gate.chapter_title], ["mds-exam-1", "submitted", 2, "מבחן MDS"], "yael waits on the MDS exam, both parts sent");
    eq(r.json.next, null, "while it waits, nothing else is next (the optional part is the examiner's)");
    r = await as("uri", "GET", "/api/my");
    eq([r.json.gate.task_id, r.json.gate.status, r.json.gate.parts], ["mds-exam-1", null, 2], "uri stopped before the MDS exam");
    eq(r.json.fixes.map(function (f) { return f.task_id; }), ["mds-lab-4"], "uri has one answer to fix");
    r = await as("omer", "GET", "/api/my");
    eq([r.json.gate.task_id, r.json.next.id], ["mds-exam-1", "protection"], "omer: the MDS exam locks what follows, next is his reading");
    // plan order: chapters late on the page but in an early week
    var hi = sh.content.chapters.filter(function (c) { return ["kupa", "sanset", "paas", "monitoring", "processes", "databases"].indexOf(c.id) >= 0; })
      .map(function (c) { return c.id + ":" + c.week + "/" + c.ord; });
    eq(hi, ["databases:8/62", "kupa:2/64", "sanset:2/65", "paas:2/66", "monitoring:4/67", "processes:4/68"], "high ord, early week in the content");
    for (var c of ["kupa", "sanset", "paas"]) eq((await as("omer", "GET", "/api/chapter/" + c)).status, 200, c + " (week 2) is open before the MDS exam (week 3)");
    eq((await call("GET", "/api/chapter/monitoring")).status, 403, "monitoring (week 4) waits for the MDS exam");
    for (c of ["kupa", "sanset", "paas", "monitoring", "processes"]) eq((await as("noam", "GET", "/api/chapter/" + c)).status, 200, c + " is open for noam, who passed MDS");
  });

  await section("seeded review threads: notes, replies, handled, files both ways", async function () {
    // uri's MDS lab answer was returned with three marked notes; he answered one and marked another handled
    var inbox = (await as("uri", "GET", "/api/inbox")).json;
    eq(inbox.fixes.map(function (f) { return [f.task_id, f.open_notes]; }), [["mds-lab-4", 2]], "uri's inbox: one fix, two notes still open");
    eq(inbox.replies, [], "no other replies for uri");
    var me = (await call("GET", "/api/me")).json;
    eq(me.waiting, 1, "uri's /api/me counts what waits for him");
    ok(!("pending" in me) && !("replies" in me), "a trainee has no manager counts");
    var sub = (await call("GET", "/api/submissions/" + inbox.fixes[0].id)).json;
    var notes = sub.comments.filter(function (c) { return c.quote !== null && c.parent_id === null; });
    eq(notes.length, 3, "three marked notes");
    ok(notes.every(function (n) { return sub.body.slice(n.anchor_start, n.anchor_end) === n.quote; }), "each note's anchor points at its quote in the answer");
    eq(notes.map(function (n) { return !!n.resolved_at; }), [true, false, false], "the first note is handled");
    eq(notes[2].files.map(function (f) { return f.name; }), ["zone-status-after-build.txt"], "the manager sent a file with a note");
    var reply = sub.comments.filter(function (c) { return c.parent_id === notes[1].id; });
    eq([reply.length, reply[0] && reply[0].author_role], [1, "trainee"], "uri answered the second note");
    eq(sub.open_notes, 2, "open_notes");
    eq(sub.status, "needs_work", "returned");
    ok(sub.comments.some(function (c) { return c.kind === "review_needs_work"; }), "the return decision is in the thread");
    eq(Object.keys(sub).filter(function (k) { return ["versions", "seen_before", "unread", "reviewer", "open_notes"].indexOf(k) >= 0; }).sort(),
       ["open_notes", "reviewer", "seen_before", "unread", "versions"], "the submission's extra fields");
    var info = B.fileInfo(notes[2].files[0].id);
    ok(info && /^data:text\/plain;base64,/.test(info.dataUrl) && /session: none/.test(Buffer.from(info.dataBase64, "base64").toString()), "the note's file body is kept in the browser");

    // the manager: uri's reply waits as a new reply; noam's failed exam try is in his history
    var q = (await as("admin", "GET", "/api/manager/queue")).json;
    eq(q.replies.map(function (r) { return [r.trainee, r.task_id, r.unread]; }), [["אורי דוד", "mds-lab-4", 1]], "the manager's replies: uri's answer to a note");
    me = (await call("GET", "/api/me")).json;
    eq([me.pending, me.replies, me.gameday_apply], [3, 1, true], "the manager's /api/me counts");
    ok(!("waiting" in me), "the manager has no trainee count");
    var ib = (await call("GET", "/api/inbox")).json;
    eq([ib.to_check.length, ib.replies.length], [3, 1], "the manager's inbox: to check and replies");
    var opened = (await call("GET", "/api/submissions/" + q.replies[0].id)).json;
    eq(opened.unread, 1, "the reply is unread before opening");
    ok(opened.seen_before > 0, "seen_before: the last visit");
    eq((await call("GET", "/api/manager/queue")).json.replies, [], "opening the submission clears the reply");
    var nx = (await call("GET", "/api/manager/exam/" + userId("noam") + "/mds-exam")).json;
    eq(nx.requests.map(function (x) { return x.status; }), ["passed", "again"], "noam's MDS exam: back to the material once, then passed");
    eq([nx.requests[1].items.length, nx.requests[1].items[0].chapter_id, nx.requests[1].items[1].chapter_id], [3, "mds", null], "the list he went over: a line that names a chapter links to it");
    ok(nx.guide.length === 3 && nx.guide.every(function (g) { return g.body_html.length > 50; }) && nx.guide.map(function (g) { return g.required; }).join() === "true,true,false", "the guide: every part's questions, the optional part marked");
    var cap = (await call("GET", "/api/submissions?user=" + userId("noam") + "&task=capacity-1")).json.items;
    eq(cap.map(function (x) { return x.status; }), ["approved", "needs_work"], "noam fixed capacity-1 after the notes");
    eq([cap[1].open_notes, cap[1].comments.filter(function (c) { return c.parent_id; }).length], [1, 1], "one note handled, one answered");
    var ys = (await call("GET", "/api/submissions?user=" + userId("yael") + "&task=multipath-2")).json.items[0];
    eq([ys.files.map(function (f) { return f.name; }), ys.comments.filter(function (c) { return c.kind === "review_approved"; })[0].files.map(function (f) { return f.name; })],
       [["multipath-ll.txt"], ["multipath-prod-example.txt"]], "yael's file, and the file the manager sent back with the approval");
    var omer = (await as("omer", "GET", "/api/inbox")).json;
    eq([omer.fixes, omer.replies], [[], []], "omer waits for nothing");
    eq((await call("GET", "/api/me")).json.waiting, 0, "omer's count is 0");
  });

  await section("exam gating", async function () {
    var PMAX_LOCK = "הפרק עדיין נעול. הוא נפתח אחרי שעוברים עם החופף את \"מבחן PowerMax\". חוזרים על החומר ומבקשים מהחופף לבחון אותך.";
    // noam passed MDS: VMware and PowerMax open, the chapters after the PowerMax exam stay locked
    var r = await as("noam", "GET", "/api/chapter/pmax-family");
    eq(r.status, 200, "a chapter the passed exam opened");
    r = await call("GET", "/api/chapter/pmax-exam");
    eq([r.status, r.json.next.locked, r.json.prev.locked], [200, true, false], "the exam's chapter: next is locked");
    eq(r.json.tasks.map(function (t) { return [t.id, t.kind]; }), [["pmax-exam-1", "exam"], ["pmax-exam-2", "exam"], ["pmax-exam-3", "task"]],
       "the exam chapter's parts; the part up to the examiner is a task");
    r = await call("GET", "/api/chapter/ontap-family");
    eq([r.status, r.json.error, r.json.locked, r.json.exam], [403, PMAX_LOCK, true,
       {id: "pmax-exam-1", title: "חלק 1: מעשי ב-lab", chapter_id: "pmax-exam"}], "locked chapter: 403 that names the exam and its next part");
    eq((await call("GET", "/api/task/cases-1")).status, 403, "locked task");
    eq((await call("POST", "/api/my/task/cases-1/hint/0")).status, 403, "no hint in a locked chapter");
    eq((await call("POST", "/api/my/task/cases-1/start")).status, 403, "no start in a locked chapter");
    eq((await call("POST", "/api/my/read/cases", {read: true})).status, 403, "no read mark in a locked chapter");
    eq((await call("POST", "/api/submissions", {task_id: "cases-1", body: "x"})).status, 403, "no submission in a locked chapter");
    eq((await call("POST", "/api/my/read/glossary", {read: true})).status, 200, "the library never locks");
    eq((await call("GET", "/api/chapter/kupa")).status, 200, "kupa (week 2, late on the page) comes before the exams in plan order: open");
    eq((await call("GET", "/api/chapter/databases")).json.error, PMAX_LOCK, "databases (week 8) comes after the PowerMax exam: locked");
    eq((await call("GET", "/api/chapter/journey")).json.error, PMAX_LOCK, "journey (week 9): the lock names the earliest exam that holds it");
    var ol = (await call("GET", "/api/outline")).json;
    eq(ol.locked["ontap-family"], {exam_id: "pmax-exam-1", exam_title: "חלק 1: מעשי ב-lab", exam_chapter: "pmax-exam",
       exam_chapter_title: "מבחן PowerMax", exam_parts: 2, exam_status: null}, "outline names the lock");
    ok(!ol.locked.glossary && !ol.locked["pmax-family"] && !ol.locked.vmware, "library and opened chapters are not locked");
    eq([ol.locked["ocp-platform"].exam_id, ol.locked.cases.exam_id], ["pmax-exam-1", "pmax-exam-1"], "every later chapter names the earliest exam that holds it");
    eq(ol.exams.map(function (e) { return e.passed; }), [true, true, false, false, false, false, false, false, false, false], "outline lists the exam parts");
    // search hides locked chapters and their tasks from the trainee, not from the manager
    r = await call("GET", "/api/search?q=Trident");
    ok(!r.json.chapters.some(function (c) { return c.id === "trident"; }) && !r.json.tasks.some(function (t) { return chOf(t.id) === "trident"; }), "trainee search skips locked chapters");
    r = await as("admin", "GET", "/api/search?q=Trident");
    ok(r.json.chapters.some(function (c) { return c.id === "trident"; }), "the manager's search finds them");
    r = await call("GET", "/api/chapter/cases?user=" + userId("noam"));
    eq([r.status, r.json.locked_for_trainee && r.json.locked_for_trainee.exam_id], [200, "pmax-exam-1"], "the manager opens the chapter and sees it is locked for the trainee");
    r = await call("GET", "/api/chapter/cases");
    ok(r.status === 200 && !("locked_for_trainee" in r.json) && r.json.next.locked === false, "the manager's own view has no locks");
    eq((await call("GET", "/api/outline?user=" + userId("noam"))).json.locked.cases.exam_id, "pmax-exam-1", "outline for a trainee, as the manager");

    // yael asked: the chapters stay locked until the manager passes her; back to the material first, with a list
    var MDS_WAIT = "הפרק עדיין נעול. הוא נפתח אחרי שעוברים עם החופף את \"מבחן MDS\". הבקשה למבחן כבר אצל החופף.";
    var q = (await as("admin", "GET", "/api/manager/queue")).json.items.filter(function (x) { return x.kind === "exam"; });
    eq(q.map(function (x) { return [x.trainee, x.chapter_id, x.note.length > 0]; }), [["יעל אברהם", "mds-exam", true]], "yael's request in the queue, with her note");
    eq((await as("yael", "GET", "/api/chapter/vmware")).json.error, MDS_WAIT, "yael: locked while her request waits");
    var ex = (await call("GET", "/api/chapter/mds-exam")).json;
    eq([ex.exam.status, ex.exam.topic, ex.exam.review.length > 3, ex.exam.parts.length], ["waiting", "Cisco MDS ו-Fabric", true, 3], "the exam card's state for yael");
    ok(ex.tasks.filter(function (t) { return t.mode === "exam"; }).every(function (t) { return t.body_html.indexOf("מבקשים מהחופף") >= 0 && !t.hints.length; }), "no exam question reaches the trainee");
    eq((await call("POST", "/api/my/exam/mds-exam/request", {})).status, 400, "one request at a time");
    var YX = "/api/manager/exam/" + userId("yael") + "/mds-exam";
    eq((await as("admin", "POST", YX, {decision: "again", items: []})).status, 400, "back to the material needs a list");
    r = await call("POST", YX, {decision: "again", items: "MDS 3: העבודה בפועל\n\n- smart zoning", comment: "כמעט"});
    eq([r.status, r.json.exam.status, r.json.exam.items.map(function (i) { return i.chapter_id; })], [200, "again", ["mds", null]], "back to the material: the list, a chapter linked");
    eq((await as("yael", "GET", "/api/notifications")).json.items[0].text, "מבחן MDS: החופף ביקש לחזור על החומר (2 נושאים), ואחר כך לבקש מבחן שוב.", "yael told what to go over (the real app's text)");
    eq((await call("GET", "/api/chapter/vmware")).json.error, "הפרק עדיין נעול. הוא נפתח אחרי שעוברים עם החופף את \"מבחן MDS\". החופף ביקש לחזור על החומר, ואחר כך מבקשים מבחן שוב.", "still locked");
    eq((await call("GET", "/api/inbox")).json.exams.map(function (e) { return [e.chapter_id, e.items]; }), [["mds-exam", 2]], "her inbox: the exam to go back to");
    eq((await call("GET", "/api/my")).json.gate.status, "needs_work", "the gate shows it");
    eq((await call("POST", "/api/my/exam/mds-exam/request", {note: "חזרתי"})).status, 200, "she asks again");
    r = await as("admin", "POST", YX, {decision: "passed"});
    eq([r.status, r.json.exam.status, r.json.exam.requests.length], [200, "passed", 2], "passed, the attempts kept");
    eq((await as("yael", "GET", "/api/notifications")).json.items[0].text, "עברת את מבחן MDS. הנושא הבא נפתח.", "passed: the next topic opens");
    eq((await call("GET", "/api/chapter/vmware")).status, 200, "open");
    r = await call("GET", "/api/my");
    eq([r.json.gate.task_id, r.json.gate.parts], ["pmax-exam-1", 2], "yael's next gate");
    var acts = (await as("admin", "GET", "/api/activity")).json.items.map(function (a) { return a.kind; });
    ok(acts.indexOf("exam_passed") >= 0 && acts.indexOf("exam_again") >= 0 && acts.indexOf("exam_request") >= 0, "the activity feed has the exam events");

    // uri has not asked: no answers to send; the manager may also decide without a request
    B.loginAs("uri");
    eq((await call("GET", "/api/chapter/vmware")).json.error, "הפרק עדיין נעול. הוא נפתח אחרי שעוברים עם החופף את \"מבחן MDS\". חוזרים על החומר ומבקשים מהחופף לבחון אותך.", "uri: review and ask");
    eq((await call("POST", "/api/submissions", {task_id: "mds-exam-1", body: "x"})).status, 400, "no answers to an exam");
    eq((await call("POST", "/api/my/task/mds-exam-1/hint/0")).status, 400, "no exam hints");
    eq((await call("GET", "/api/search?q=FLOGI")).json.tasks.filter(function (t) { return /-exam-/.test(t.id); }), [], "search does not reach the exam's questions");
    r = await call("POST", "/api/my/exam/mds-exam/request", {note: ""});
    eq(r.status, 200, "uri asks");
    eq((await as("admin", "GET", "/api/notifications")).json.items[0].text, "בקשה למבחן מאורי דוד: מבחן MDS", "the manager hears of the request");
    await as("admin", "POST", "/api/manager/exam/" + userId("uri") + "/mds-exam", {decision: "passed"});
    eq((await as("uri", "GET", "/api/chapter/vmware")).status, 200, "passed: open");
    r = await as("admin", "POST", "/api/manager/exam/" + userId("uri") + "/pmax-exam", {decision: "passed"});
    eq([r.status, r.json.exam.requests.length], [200, 1], "passed without a request: kept as an attempt");
    // an optional part (up to the examiner) never gates: the PowerMax exam opens NetApp without part 3
    eq((await as("uri", "GET", "/api/chapter/ontap-family")).status, 200, "NetApp opens without the optional third part");
    eq((await call("GET", "/api/my")).json.gate.task_id, "ontap-exam-1", "and the gate moves on");
    eq((await call("POST", "/api/submissions", {task_id: "pmax-exam-3", body: "חקירה."})).status, 400, "the optional part is the examiner's too");
    eq((await as("admin", "GET", "/api/manager/exam/" + userId("uri") + "/intro")).status, 404, "no exam in an ordinary chapter");
    eq((await as("uri", "GET", "/api/manager/exam/" + userId("uri") + "/mds-exam")).status, 403, "the exam screen is the manager's");

    // a GameDay drill the manager started opens its task while it is live
    var mds = (await as("admin", "GET", "/api/gameday")).json.targets.filter(function (t) { return t.kind === "mds"; })[0].id;
    r = await call("POST", "/api/drills", {trainee_id: userId("omer"), task_id: "gameday-2", target_id: mds});
    var did = r.json.id;
    eq((await as("omer", "GET", "/api/task/gameday-2")).status, 403, "planned drill: still locked");
    r = await as("admin", "POST", "/api/gameday/plan", {scenario: "02-mds-port-shut", target_id: mds, action: "break", params: {interface: "fc1/9", port_type: "array"}, drill_id: did});
    await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "fc1/9"});
    eq((await as("omer", "GET", "/api/task/gameday-2")).status, 200, "live drill opens its task");
    eq((await call("GET", "/api/chapter/gameday")).status, 200, "and its chapter");
    eq((await call("GET", "/api/task/gameday-1")).status, 403, "but not another task's page");
    eq((await call("POST", "/api/my/task/gameday-2/hint/0")).status, 200, "hint during the drill");
    r = await as("admin", "POST", "/api/gameday/plan", {scenario: "02-mds-port-shut", target_id: mds, action: "restore", params: {}, drill_id: did});
    await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "fc1/9"});
    eq((await call("POST", "/api/drills/" + did + "/state", {state: "closed"})).status, 200, "drill closed");
    eq((await as("omer", "GET", "/api/task/gameday-2")).status, 403, "closed drill: locked again");
  });

  await section("a finished topic: calm card with the can-do lines", async function () {
    var r = await as("admin", "POST", "/api/users", {username: "nir", display_name: "ניר בר", start_date: "2026-12-01", password: "nir"});
    eq(r.status, 200, "a trainee for this section");
    eq((await as("nir", "GET", "/api/my")).json.topic_done, null, "nothing finished yet");
    r = await call("POST", "/api/my/read/start", {read: true});
    eq([r.json.topic_done.part, r.json.topic_done.next.chapter_id, r.json.topic_done.next.locked], ["פתיחה", "disks", false], "reading the only chapter finishes the opening topic");
    ok(!("topic_done" in (await call("POST", "/api/my/read/start", {read: true})).json), "marking again is not a new finish");
    eq((await call("GET", "/api/my")).json.topic_done.part, "פתיחה", "the home has the card");
    var ol = (await call("GET", "/api/outline")).json;
    var chs = ol.chapters.filter(function (c) { return c.part === "יסודות אחסון" && c.week; });
    for (var c of chs.slice(0, -1)) ok(!("topic_done" in (await call("POST", "/api/my/read/" + c.id, {read: true})).json), "not yet: " + c.id);
    for (c of chs) for (var t of (await call("GET", "/api/chapter/" + c.id)).json.tasks)
      eq((await call("POST", "/api/submissions", {task_id: t.id, body: "תשובה"})).status, 200, "sent " + t.id);
    r = await call("POST", "/api/my/read/" + chs[chs.length - 1].id, {read: true});
    var td = r.json.topic_done;
    eq([td.part, td.chapters, td.next.part], ["יסודות אחסון", chs.length, "Fibre Channel"], "the last read finishes the topic");
    var lines = [].concat.apply([], td.can.map(function (x) { return x.lines; }));
    ok(lines.some(function (l) { return /TiB/.test(l); }) && lines.every(function (l) { return l.indexOf("<") < 0; }), "can-do lines as plain text");
    eq((await call("GET", "/api/my")).json.topic_done.part, "יסודות אחסון", "the latest finished topic on the home");
    ok(!/minutes|week/.test(JSON.stringify(td)), "no times in the card");
  });

  await section("the home: what is with the mentor, and what he approved (loop 8)", async function () {
    var r = await as("admin", "POST", "/api/users", {username: "wm.home", display_name: "רון לב", start_date: "2026-12-01", password: "wm-home"});
    eq(r.status, 200, "a trainee for this section");
    var my = (await as("wm.home", "GET", "/api/my")).json;
    eq([my.with_mentor, my.praise], [[], []], "nothing yet");
    await call("POST", "/api/submissions", {task_id: "performance-1", body: "ראשונה"});
    var s2 = (await call("POST", "/api/submissions", {task_id: "performance-1", body: "מתוקנת"})).json;
    my = (await call("GET", "/api/my")).json;
    eq(my.with_mentor.map(function (x) { return [x.id, x.exam]; }), [[s2.id, false]], "one row per task, the latest version");
    eq((await as("admin", "POST", "/api/submissions/" + s2.id + "/review", {decision: "approved", comment: "יפה מאוד"})).status, 200, "approved");
    my = (await as("wm.home", "GET", "/api/my")).json;
    eq([my.with_mentor.length, my.praise.map(function (x) { return [x.id, x.note]; })], [0, [[s2.id, "יפה מאוד"]]], "the approval with the mentor's words");
    await call("GET", "/api/submissions/" + s2.id);
    eq((await call("GET", "/api/my")).json.praise, [], "once opened it leaves the home");
  });

  await section("the next step follows the topics as the trainee sees them (loop 9)", async function () {
    var r = await as("admin", "POST", "/api/users", {username: "ns.home", display_name: "שי טל", start_date: "2026-12-01", password: "ns-home"});
    eq(r.status, 200, "a trainee for this section");
    eq((await as("ns.home", "GET", "/api/my")).json.next.id, "start", "a new trainee starts at the first chapter");
    var ol = (await call("GET", "/api/outline")).json, plan = ol.chapters.filter(function (c) { return c.week; });
    var upto = plan.map(function (c) { return c.id; }).indexOf("ucs"), sendFail = 0;
    for (var c of plan.slice(0, upto + 1)) {
      await call("POST", "/api/my/read/" + c.id, {read: true});
      for (var t of (await call("GET", "/api/chapter/" + c.id)).json.tasks)
        if ((await call("POST", "/api/submissions", {task_id: t.id, body: "תשובה"})).status !== 200) sendFail++;
    }
    eq(sendFail, 0, "every task up to UCS sent");
    var my = (await call("GET", "/api/my")).json;
    eq([my.next.id, my.progress.current_part], ["mds-lab", "Cisco MDS ו-Fabric"], "still in Cisco MDS, not a jump to a later topic");
    eq((await call("GET", "/api/outline")).json.current_part, "Cisco MDS ו-Fabric", "the plan page shows the same topic");
    var sub = (await call("POST", "/api/submissions", {task_id: "performance-1", body: "שוב"})).json;
    eq((await as("admin", "POST", "/api/submissions/" + sub.id + "/private_note", {private_note: " לשאול בעל פה "})).json.private_note, "לשאול בעל פה", "the mentor's own note saved");
    eq((await call("GET", "/api/submissions/" + sub.id)).json.private_note, "לשאול בעל פה", "the mentor sees it");
    eq((await as("ns.home", "POST", "/api/submissions/" + sub.id + "/private_note", {private_note: "x"})).status, 403, "a trainee can't write one");
    var mine = (await call("GET", "/api/submissions/" + sub.id)).json;
    ok(!("private_note" in mine) && !("private_note_prev" in mine), "the trainee never gets it");
    eq((await as("admin", "POST", "/api/submissions/" + sub.id + "/review", {decision: "needs_work", comment: "לתקן", private_note: "לבדוק שוב"})).status, 200, "with the decision");
    var v2 = (await as("ns.home", "POST", "/api/submissions", {task_id: "performance-1", body: "מתוקנת"})).json;
    var mv = (await as("admin", "GET", "/api/submissions/" + v2.id)).json;
    eq([mv.private_note, mv.private_note_prev], ["", "לבדוק שוב"], "the next version shows the note left before");
  });

  await section("plan order: week first, then the place on the page", async function () {
    var r = await as("admin", "POST", "/api/users", {username: "dor", display_name: "דור נחום", start_date: "2026-10-01", password: "dor"});
    eq(r.status, 200, "a trainee for this section");
    var ex = (await as("dor", "GET", "/api/my")).json.exams;
    eq(ex.map(function (e) { return e.id; }), EXAMS, "/api/my lists the exam parts in plan order");
    await passExams("dor", 8);   // MDS, PowerMax, NetApp and PowerFlex; OpenShift still open
    var my = (await as("dor", "GET", "/api/my")).json;
    eq([my.gate.task_id, my.gate.chapter_id, my.gate.parts, my.gate.status], ["ocp-exam-1", "ocp-exam", 2, null], "the gate: the OpenShift exam");
    // databases and kafka sit after ocp-exam on the page (ord 62, 63 > 61) but in week 8, before it in the plan
    for (var c of ["databases", "kafka", "ocp-lab"]) eq((await call("GET", "/api/chapter/" + c)).status, 200, c + " (week 8) opens before the OpenShift exam (week 9)");
    var OCP = "הפרק עדיין נעול. הוא נפתח אחרי שעוברים עם החופף את \"" + my.gate.chapter_title + "\". חוזרים על החומר ומבקשים מהחופף לבחון אותך.";
    for (c of ["journey", "connect", "cases", "gameday", "capstone"]) eq((await call("GET", "/api/chapter/" + c)).json.error, OCP, c + " (after the OpenShift exam) is locked");
    eq((await call("GET", "/api/chapter/ocp-exam")).status, 200, "the exam chapter itself is open");
    var ol = (await call("GET", "/api/outline")).json;
    eq(Object.keys(ol.locked).sort(), ["capstone", "cases", "connect", "gameday", "journey", "lab"], "exactly the chapters after it in the plan");
    eq(my.gate.locked_chapters, 6, "the gate counts them");
    r = await call("POST", "/api/my/exam/ocp-exam/request", {note: "מוכן"});
    eq((await call("GET", "/api/chapter/journey")).json.error,
       "הפרק עדיין נעול. הוא נפתח אחרי שעוברים עם החופף את \"" + my.gate.chapter_title + "\". הבקשה למבחן כבר אצל החופף.", "asked: waiting");
    eq((await call("GET", "/api/my")).json.gate.status, "submitted", "the gate waits for the manager");
    await as("admin", "POST", "/api/manager/exam/" + r.json.exam.requests[0].user_id + "/ocp-exam", {decision: "passed"});
    eq((await as("dor", "GET", "/api/notifications")).json.items[0].text, "עברת את " + my.gate.chapter_title + ". הנושא הבא נפתח.", "passed: the chapters after it open");
    eq((await call("GET", "/api/outline")).json.locked, {}, "nothing locked");
    eq((await call("GET", "/api/my")).json.gate, null, "no gate");
  });

  await section("trainee reads, hints and submits", async function () {
    var r = await as("admin", "POST", "/api/users", {username: "tal", display_name: "טל מור", start_date: "2026-12-01", password: "tal"});
    eq(r.status, 200, "a trainee for this section");
    await passExams("tal");
    r = await as("tal", "GET", "/api/outline");
    eq(r.status, 200, "outline");
    eq(r.json.chapters.length, 78, "78 chapters in outline");
    eq(r.json.locked, {}, "all exams passed: nothing locked");
    r = await call("GET", "/api/my");
    eq(r.json.gate, null, "no gate");
    var before = r.json.progress;
    ok(before.counts && typeof before.counts.read === "number", "/api/my counts");
    var ol = (await call("GET", "/api/outline")).json;
    var unread = ol.chapters.filter(function (c) { return c.week && ol.reads.indexOf(c.id) < 0; })[0];
    ok(unread, "an unread chapter exists");
    r = await call("POST", "/api/my/read/" + unread.id, {read: true});
    eq(r.status, 200, "mark read");
    r = await call("GET", "/api/my");
    eq(r.json.progress.counts.read, before.counts.read + 1, "read count +1");

    r = await call("GET", "/api/task/cases-1");
    ok(r.json.hints.length > 0 && r.json.hints[0].html === null, "hint html hidden before opening");
    r = await call("POST", "/api/my/task/cases-1/hint/0");
    ok(r.status === 200 && r.json.html, "open hint returns html");
    r = await call("GET", "/api/task/cases-1");
    ok(r.json.hints[0].html && (r.json.hints[1] === undefined || r.json.hints[1].html === null), "only the opened hint is shown");
    eq((await call("POST", "/api/my/task/cases-1/hint/99")).json.error, "אין רמז כזה", "bad hint number");

    var data = Buffer.from("mpatha (3600...) dm-2 EMC,SYMMETRIX\n").toString("base64");
    r = await call("POST", "/api/submissions", {task_id: "cases-1", body: "בדקתי את הנתיבים, שניים נפלו.", files: [{name: "paths.txt", mime: "text/plain", data: data}]});
    eq(r.status, 200, "submit");
    var sid = r.json.id;
    ok(sid, "submission id");
    r = await call("GET", "/api/submissions/" + sid);
    eq(r.json.files.length, 1, "file kept");
    var info = B.fileInfo(r.json.files[0].id);
    eq([info.name, info.size, info.dataBase64], ["paths.txt", Buffer.from(data, "base64").length, data], "fileInfo");
    r = await call("GET", "/api/files/" + r.json.files[0].id);
    ok(r.status === 200 && r.json.demo_file === true, "file route answers demo_file");

    // the manager sees it
    r = await as("admin", "GET", "/api/manager/queue");
    ok(r.json.items.some(function (x) { return x.id === sid && x.kind === "task"; }), "in the manager's queue");
    r = await call("GET", "/api/notifications");
    ok(r.json.items.some(function (n) { return n.link === "#/review/" + sid && !n.read_at && n.text.indexOf("הגשה חדשה מטל מור: ") === 0; }), "manager notified");
    r = await call("POST", "/api/submissions/" + sid + "/review", {decision: "needs_work", comment: "חסר הסבר למה דווקא שניים."});
    eq(r.status, 200, "return for fixes");
    r = await as("tal", "GET", "/api/notifications");
    ok(r.json.items.some(function (n) { return n.text.indexOf("הוחזרה לתיקון") >= 0 && n.link.indexOf(String(sid)) >= 0; }), "trainee notified of return");
    r = await call("GET", "/api/submissions/" + sid);
    eq(r.json.status, "needs_work", "status needs_work");
    ok(r.json.comments.some(function (c) { return c.body === "חסר הסבר למה דווקא שניים."; }), "review comment visible");

    r = await call("POST", "/api/submissions", {task_id: "cases-1", body: "שניים נפלו כי הפורט ב-MDS כבוי (fc1/5)."});
    eq(r.status, 200, "resubmit");
    var sid2 = r.json.id;
    var my1 = (await call("GET", "/api/my")).json.progress.counts;
    r = await as("admin", "POST", "/api/submissions/" + sid2 + "/review", {decision: "approved", comment: "מצוין", score: 5});
    eq(r.status, 200, "approve");
    eq((await call("POST", "/api/submissions/" + sid2 + "/review", {decision: "needs_work"})).json.error,
       "כשמחזירים לתיקון צריך לכתוב מה לתקן", "return needs a comment");
    var my2 = (await as("tal", "GET", "/api/my")).json.progress.counts;
    eq(my2.approved, my1.approved + 1, "approved count +1");
    eq((await call("POST", "/api/submissions", {task_id: "cases-1", body: "x"})).json.error,
       "המשימה כבר אושרה. אפשר להוסיף הערה בהגשה הקיימת.", "no submit after approval");
    eq((await call("POST", "/api/submissions/" + sid2 + "/comments", {body: "תודה!"})).status, 200, "comment");
  });

  await section("notes on a marked part, replies, handled, files both ways", async function () {
    var r = await as("admin", "POST", "/api/users", {username: "roni", display_name: "רוני גל", start_date: "2026-12-01", password: "roni"});
    eq(r.status, 200, "a trainee for this section");
    var body = "שלב 1: בדקתי את ה-FLOGI.\nשלב 2: יצרתי zone והפעלתי.\nשלב 3: rescan.";
    var file = Buffer.from("show flogi database\n").toString("base64");
    r = await as("roni", "POST", "/api/submissions", {task_id: "performance-1", body: body, files: [{name: "flogi.txt", mime: "text/plain", data: file}]});
    eq(r.status, 200, "submit with a file");
    var sid = r.json.id;
    var q = "יצרתי zone והפעלתי", st = body.indexOf(q);
    // validation, as in api._anchor and api.comment
    eq((await as("admin", "POST", "/api/submissions/" + sid + "/comments", {body: "x", quote: q, start: st, end: st + q.length + 1})).json.error,
       "הקטע המסומן לא נמצא בתשובה. מסמנים אותו שוב.", "an anchor that does not match the quote");
    eq((await call("POST", "/api/submissions/" + sid + "/comments", {body: "x", quote: q, start: "1", end: 4})).json.error,
       "הקטע המסומן לא נמצא בתשובה. מסמנים אותו שוב.", "anchor positions are numbers");
    eq((await call("POST", "/api/submissions/" + sid + "/comments", {body: "x", quote: "א".repeat(3001), start: 0, end: 3001})).json.error, "הקטע המסומן ארוך מדי", "quote too long");
    eq((await call("POST", "/api/submissions/" + sid + "/comments", {body: "", quote: q, start: st, end: st + q.length})).json.error, "ההערה ריקה", "a note needs text or a file");
    eq((await call("POST", "/api/submissions/" + sid + "/comments", {body: 5})).json.error, "ההערה צריך להיות טקסט", "body is text");
    eq((await call("POST", "/api/submissions/" + sid + "/comments", {body: "x", parent_id: 99999})).status, 404, "reply to a note that does not exist");
    eq((await call("POST", "/api/submissions/" + sid + "/comments", {body: "x", parent_id: true})).json.error, "התגובה לא תקין", "parent_id is an id");
    // a note with a file from the manager
    var back = Buffer.from("zoneset activate name ZS vsan 10\n").toString("base64");
    r = await call("POST", "/api/submissions/" + sid + "/comments", {body: "חסר activate של ה-zoneset", quote: q, start: st, end: st + q.length,
                                                                      files: [{name: "example.txt", mime: "text/plain", data: back}]});
    eq(r.status, 200, "the manager writes a note on a marked part, with a file");
    var nid = r.json.id;
    eq((await call("POST", "/api/submissions/" + sid + "/comments", {body: "רמז", parent_id: nid})).status, 200, "the manager can reply too");
    var rid = (await call("GET", "/api/submissions/" + sid)).json.comments.filter(function (c) { return c.parent_id === nid; })[0].id;
    eq((await call("POST", "/api/submissions/" + sid + "/comments", {body: "x", parent_id: rid})).json.error, "אין הערה כזו בהגשה", "replies are one level deep");
    r = await as("roni", "GET", "/api/notifications");
    eq(r.json.items.slice(0, 2).map(function (n) { return n.text; }),
       ["תשובה להערה שלך מדנה לוי: חשבון בסיס: IOPS ו-throughput", "הערה על קטע בתשובה שלך מדנה לוי: חשבון בסיס: IOPS ו-throughput"], "the trainee hears of the note and the reply");
    var my = (await call("GET", "/api/inbox")).json;
    eq(my.replies.map(function (x) { return [x.id, x.unread]; }), [[sid, 2]], "the trainee's inbox: new notes on a pending answer");
    eq((await call("GET", "/api/me")).json.waiting, 1, "and /api/me counts it");
    var sub = (await call("GET", "/api/submissions/" + sid)).json;
    eq([sub.unread, sub.open_notes], [2, 1], "two unread, one open note");
    eq((await call("GET", "/api/inbox")).json.replies, [], "opening it clears the inbox");
    var note = sub.comments.filter(function (c) { return c.id === nid; })[0];
    eq([note.quote, note.anchor_start, note.anchor_end, note.files.length], [q, st, st + q.length, 1], "the note as the trainee sees it");
    eq(sub.files.map(function (f) { return f.name; }), ["flogi.txt"], "the answer's own files leave out the note's");
    eq((await call("GET", "/api/files/" + note.files[0].id)).json.name, "example.txt", "the trainee opens the manager's file");
    // the trainee answers and marks it handled
    r = await call("POST", "/api/submissions/" + sid + "/comments", {body: "הוספתי activate", parent_id: nid, files: [{name: "fixed.txt", mime: "text/plain", data: file}]});
    eq(r.status, 200, "the trainee answers the note with a file");
    eq((await call("POST", "/api/comments/" + rid + "/resolve", {resolved: true})).json.error, "אין הערה כזו", "a reply can't be marked handled");
    eq((await call("POST", "/api/comments/" + nid + "/resolve", {resolved: "yes"})).json.error, "ערך לא תקין", "resolved is true or false");
    eq((await call("POST", "/api/comments/" + nid + "/resolve", {})).status, 200, "handled (the default)");
    eq((await call("GET", "/api/submissions/" + sid)).json.open_notes, 0, "no open notes");
    eq((await call("POST", "/api/comments/" + nid + "/resolve", {resolved: false})).status, 200, "opened again");
    eq((await call("GET", "/api/submissions/" + sid)).json.open_notes, 1, "open again");
    eq((await as("noam", "POST", "/api/comments/" + nid + "/resolve", {resolved: true})).status, 404, "another trainee can't reach it");
    eq((await call("GET", "/api/files/" + note.files[0].id)).status, 404, "nor its files");
    r = await as("admin", "GET", "/api/notifications");
    eq(r.json.items[0].text, "תשובה להערה מרוני גל על חשבון בסיס: IOPS ו-throughput", "the manager hears of the answer");
    // the manager returns it with a file; the trainee sends a new version; versions
    r = await call("POST", "/api/submissions/" + sid + "/review", {decision: "needs_work", comment: "ראה את ההערה", files: [{name: "ref.txt", mime: "text/plain", data: back}]});
    eq(r.status, 200, "return with a file");
    sub = (await as("roni", "GET", "/api/submissions/" + sid)).json;
    eq(sub.comments.filter(function (c) { return c.kind === "review_needs_work"; })[0].files.map(function (f) { return f.name; }), ["ref.txt"], "the decision carries the file");
    eq((await call("GET", "/api/inbox")).json.fixes.map(function (f) { return [f.id, f.open_notes]; }), [[sid, 1]], "a fix with its open note");
    r = await call("POST", "/api/submissions", {task_id: "performance-1", body: body + "\nשלב 4: zoneset activate."});
    var sid2 = r.json.id;
    sub = (await call("GET", "/api/submissions/" + sid2)).json;
    eq(sub.versions.map(function (v) { return [v.id, v.status]; }), [[sid, "needs_work"], [sid2, "pending"]], "two versions");
    eq((await call("GET", "/api/inbox")).json.fixes, [], "the new version takes it off the fixes");
    // files: the demo's own size cap, and bad files, with Hebrew errors; nothing is left behind
    var keys = function () { return Object.keys(store._store).filter(function (k) { return k.indexOf("onb-demo-file-") === 0; }).length; };
    var n0 = keys();
    var big = Buffer.alloc(400 * 1024 + 1, 65).toString("base64");
    r = await call("POST", "/api/submissions/" + sid2 + "/comments", {body: "x", files: [{name: "ok.txt", mime: "text/plain", data: file}, {name: "big.log", mime: "text/plain", data: big}]});
    eq([r.status, r.json.error], [413, "בהדגמה אפשר לצרף קבצים עד 400 KB, והקובץ big.log גדול יותר. במערכת המותקנת אפשר עד 10 MB."], "a file over the demo's cap");
    eq(keys(), n0, "a refused request stores no file");
    eq((await call("POST", "/api/submissions/" + sid2 + "/comments", {body: "x", files: [{name: "e.txt", data: "@@@"}]})).json.error, "קובץ פגום: e.txt", "a broken file");
    eq((await call("POST", "/api/submissions/" + sid2 + "/comments", {body: "x", files: [1, 2, 3, 4, 5, 6]})).json.error, "אפשר לצרף עד 5 קבצים", "at most five files");
    r = await call("POST", "/api/submissions/" + sid2 + "/comments", {files: [{name: "only.txt", mime: "text/plain", data: file}]});
    eq(r.status, 200, "a message with only a file");
    eq(keys(), n0 + 1, "its body is stored");
    // the browser is full: a Hebrew error, and the request leaves nothing
    var realSet = store.setItem;
    store.setItem = function (k, v) { if (k.indexOf("onb-demo-file-") === 0) throw new Error("QuotaExceededError"); return realSet.call(store, k, v); };
    var before = (await call("GET", "/api/submissions/" + sid2)).json.comments.length;
    r = await call("POST", "/api/submissions/" + sid2 + "/comments", {body: "x", files: [{name: "full.txt", mime: "text/plain", data: file}]});
    store.setItem = realSet;
    eq([r.status, r.json.error], [413, "אין מספיק מקום בדפדפן לשמור את הקובץ full.txt. אפשר לאפס את ההדגמה (בסרגל למטה) ולנסות שוב."], "no room in the browser");
    eq((await call("GET", "/api/submissions/" + sid2)).json.comments.length, before, "and no comment was added");
    r = await as("admin", "GET", "/api/admin/audit?action=submission.note_resolve");
    ok(r.json.items.some(function (a) { return a.detail.comment === nid && a.detail.resolved === false; }), "audit: note opened again");
    r = await call("GET", "/api/admin/audit?action=submission.comment");
    ok(r.json.items.some(function (a) { return a.detail.comment === nid && a.detail.note === true && a.detail.files === 1; }), "audit: the note, with its file");
  });

  await section("overview flags", async function () {
    var r = await as("admin", "GET", "/api/manager/overview");
    var flags = {};
    r.json.trainees.forEach(function (t) { flags[t.user.username] = t.flag; });
    eq([flags.uri, flags.noam, flags.omer], ["behind", "on_track", "on_track"], "flags");
    r = await call("GET", "/api/manager/trainee/" + userId("uri"));
    eq(r.status, 200, "trainee detail");
    r = await call("PATCH", "/api/manager/trainee/" + userId("uri"), {note: "שיחה ביום ראשון", mentor_id: 1});
    eq(r.status, 200, "patch note (an old mentor_id is ignored)");
    eq((await call("PATCH", "/api/manager/trainee/" + userId("uri"), {mentor_id: 1})).json.error, "אין מה לעדכן", "mentor_id alone: nothing to update");
    eq((await call("GET", "/api/manager/trainee/" + userId("uri"))).json.user.note, "שיחה ביום ראשון", "note saved");
    eq((await call("GET", "/api/activity")).status, 200, "activity");
  });

  await section("accounts: the manager opens trainees with a password", async function () {
    var r = await as("admin", "POST", "/api/users", {username: "gal", display_name: "גל שושן", start_date: "2026-12-01", password: "gal1"});
    eq([r.status, r.json], [200, {id: r.json.id}], "the manager creates a trainee: only the id comes back");
    var gid = r.json.id;
    eq((await call("POST", "/api/users", {username: "gal2", display_name: "x"})).json.error, "צריך להקליד סיסמה", "a password is required");
    eq((await call("POST", "/api/users", {username: "gal2", display_name: "x", password: "ab"})).json.error, "סיסמה צריכה להיות באורך 3 תווים לפחות", "at least 3 characters");
    eq((await call("POST", "/api/users", {username: "gal2", display_name: "x", password: 123})).json.error, "צריך להקליד סיסמה", "a password is text");
    eq((await call("POST", "/api/users", {username: "boss", display_name: "x", role: "admin", password: "abc"})).json.error, "אפשר לפתוח רק חשבונות של נחפפים", "no second manager");
    eq((await call("POST", "/api/users", {username: "dana", display_name: "x", role: "mentor", password: "abc"})).json.error, "אפשר לפתוח רק חשבונות של נחפפים", "no mentor accounts");
    eq((await call("POST", "/api/users", {username: "gal", display_name: "x", password: "abc"})).json.error, "שם המשתמש תפוס", "duplicate username");
    eq((await as("noam", "POST", "/api/users", {username: "x1", display_name: "x", password: "abc"})).status, 403, "a trainee can't open accounts");
    B.logout();
    r = await call("POST", "/api/login", {username: "gal", password: "gal1"});
    eq(r.status, 200, "the new trainee logs in with the typed password");
    eq((await call("GET", "/api/outline")).status, 200, "and goes straight on: no forced password change");
    eq((await call("POST", "/api/me/password", {current: "gal1", "new": "ab"})).json.error, "סיסמה צריכה להיות באורך 3 תווים לפחות", "own password: at least 3");
    eq((await call("POST", "/api/me/password", {current: "gal1", "new": "gal2"})).status, 200, "a trainee changes their own password");
    r = await as("admin", "GET", "/api/users");
    eq(r.json.items.map(function (u) { return u.role; }).filter(function (x, i, a) { return a.indexOf(x) === i; }), ["admin", "trainee"], "users: the manager, then trainees");
    ok(r.json.items.every(function (u) { return !("must_change" in u) && !("mentor_id" in u); }), "no must_change or mentor_id");
    // updates
    eq((await call("PATCH", "/api/users/" + gid, {display_name: "גל שושן-לוי", start_date: "2026-12-02"})).status, 200, "rename and start date");
    eq((await call("PATCH", "/api/users/" + gid, {role: "admin"})).json.error, "אין מה לעדכן", "role can't change");
    var aid = userId("admin");
    eq((await call("PATCH", "/api/users/" + aid, {active: false})).json.error, "את חשבון המנהל אי אפשר להשבית", "the manager stays active");
    eq((await call("PATCH", "/api/users/" + aid, {start_date: "2026-12-01"})).json.error, "תאריך התחלה יש רק לנחפף", "no start date for the manager");
    eq((await call("PATCH", "/api/users/" + aid, {display_name: "דנה לוי"})).status, 200, "the manager renames themselves");
    eq((await call("PATCH", "/api/users/" + gid, {active: "no"})).json.error, "הערך של active צריך להיות true או false", "active is a boolean");
    // the manager sets a forgotten password; the trainee's session ends
    B.loginAs("gal");
    B.loginAs("admin");
    store.setItem("onb-demo-session", "gal");
    B.loginAs("admin");
    r = await call("POST", "/api/users/" + gid + "/password", {password: "new-gal"});
    eq([r.status, r.json], [200, {ok: true}], "the manager sets a trainee's password");
    eq((await call("POST", "/api/users/" + gid + "/password", {password: "x"})).json.error, "סיסמה צריכה להיות באורך 3 תווים לפחות", "set password: at least 3");
    eq((await call("POST", "/api/users/" + aid + "/password", {password: "abcd"})).json.error, "המשתמש אינו נחפף", "only a trainee's password is set here");
    eq((await call("POST", "/api/users/" + aid + "/password", {password: "abcd"})).status, 404, "404 for the manager's account");
    eq((await call("POST", "/api/login", {username: "gal", password: "gal2"})).status, 401, "the old password no longer works");
    eq((await call("POST", "/api/login", {username: "gal", password: "new-gal"})).status, 200, "the new one does");
    store.setItem("onb-demo-session", "gal");
    await as("admin", "POST", "/api/users/" + gid + "/password", {password: "again"});
    eq(store.getItem("onb-demo-session"), "admin", "the manager's own session stays");
    store.setItem("onb-demo-session", "gal");
    B.loginAs("admin");
    eq((await call("PATCH", "/api/users/" + gid, {active: false})).status, 200, "deactivate a trainee");
    eq((await call("POST", "/api/login", {username: "gal", password: "again"})).status, 401, "a deactivated trainee can't log in");
    ok(!B.demoUsers().some(function (u) { return u.username === "gal"; }), "nor appears in the demo bar");
    eq((await call("PATCH", "/api/users/" + gid, {active: true})).status, 200, "reactivate");
    r = await call("GET", "/api/admin/audit?action=user.");
    ok(r.json.items.some(function (a) { return a.action === "user.reset_password" && a.detail.username === "gal"; }), "audit: password set");
    ok(r.json.items.some(function (a) { return a.action === "user.create" && a.detail.username === "gal" && !("role" in a.detail); }), "audit: user created");
    // the manager changes their own password and back
    eq((await call("POST", "/api/me/password", {current: "123", "new": "456"})).status, 200, "the manager changes their password");
    eq((await call("POST", "/api/login", {username: "admin", password: "456"})).status, 200, "and logs in with it");
    eq((await call("POST", "/api/me/password", {current: "456", "new": "123"})).status, 200, "and back to 123");
  });

  await section("targets and deny list", async function () {
    var r = await as("admin", "GET", "/api/admin/targets");
    eq(r.json.items.map(function (t) { return t.name; }).sort(), ["lab-mds-a", "lab-ocp", "lab-ontap", "lab-pflex", "lab-pmax", "lab-vcenter"], "seeded targets");
    eq(r.json.kinds.map(function (k) { return k.kind; }), ["mds", "ontap", "pflex", "pmax", "ocp", "vcenter"], "target kinds, PowerMax among them");
    ok(r.json.deny_list && r.json.deny_list.length, "deny list in targets view");
    var pm = r.json.items.filter(function (t) { return t.kind === "pmax"; })[0];
    eq([pm.identity, pm.options, pm.allowed_objects], ["000197900123", {sid: "000197900123", api_version: "100"}, ["storage_group=gd_lab_*"]], "the seeded PowerMax target");
    eq((await call("POST", "/api/admin/targets/" + pm.id + "/probe")).json, {ok: true, identity: "000197900123", match: true, demo: true}, "its probe");
    // a PowerMax target needs a 12-digit sid and a numeric api_version in its options; the probe says what is missing
    r = await call("POST", "/api/admin/targets", {name: "lab-pmax-b", kind: "pmax", base_url: "https://unisphere-lab-b.example.internal:8443",
      identity: "000197900999", secret_ref: "gd-lab-pmax-b", options: {sid: "1234"}, allowed_objects: ["storage_group=gd_b_*"]});
    eq(r.status, 200, "a pmax target with a short sid is saved");
    var pb = r.json.id;
    eq((await call("POST", "/api/admin/targets/" + pb + "/probe")).json, {ok: false, error: "ב-options של ה-target חסר sid: ה-Symmetrix ID של מערך ה-lab, 12 ספרות."}, "probe: sid missing");
    eq((await call("PATCH", "/api/admin/targets/" + pb, {options: {sid: "000197900999", api_version: "v1"}})).status, 200, "fix the sid, a bad api_version");
    eq((await call("POST", "/api/admin/targets/" + pb + "/probe")).json.error, "api_version ב-options לא תקין. למשל 100 ל-Unisphere 10.0.", "probe: api_version");
    eq((await call("PATCH", "/api/admin/targets/" + pb, {options: {sid: "000197900999"}})).status, 200, "api_version left out: 100");
    eq((await call("POST", "/api/admin/targets/" + pb + "/probe")).json.ok, true, "probe ok");
    eq((await call("DELETE", "/api/admin/targets/" + pb)).status, 200, "delete it");
    r = await call("POST", "/api/admin/targets", {name: "lab-mds-b", kind: "mds", base_url: "https://mds-lab-b.example.internal", identity: "mds-lab-b",
      secret_ref: "gd-lab-mds-b", allowed_objects: ["vsan=30", "zone=z_*"]});
    eq(r.status, 200, "create target");
    var tid = r.json.id;
    eq((await call("PATCH", "/api/admin/targets/" + tid, {enabled: 0})).status, 200, "disable target");
    r = await call("POST", "/api/admin/targets/" + tid + "/probe");
    eq(r.status, 200, "probe");
    eq((await call("DELETE", "/api/admin/targets/" + tid)).status, 200, "delete target");
    ok(!(await call("GET", "/api/admin/targets")).json.items.some(function (t) { return t.id === tid; }), "deleted");
    eq((await call("PUT", "/api/admin/deny", {items: "prod\n*-prd-*\nprd-*\nz_esx09*"})).status, 200, "update deny list");
    r = await as("admin", "POST", "/api/gameday/plan", {scenario: "01-mds-zone-member", target_id: 1, action: "break",
      params: {vsan: "20", zone: "z_esx09_pmax", member_type: "device-alias", member: "esx01_hba1"}});
    eq([r.status, r.json.status], [200, "refused"], "denied object refuses the plan");
    ok(r.json.output.some(function (l) { return l.t.indexOf("z_esx09") >= 0; }), "refusal names the object");
  });

  await section("gameday flow", async function () {
    var r = await as("admin", "GET", "/api/gameday");
    eq(r.json.scenarios.length, 11, "11 scenarios");
    eq(r.json.apply_enabled, true, "apply enabled in demo");
    eq((await as("noam", "POST", "/api/gameday/plan", {})).status, 403, "trainee can't plan");
    var p = {vsan: "20", zone: "z_esx02_pmax", member_type: "fcalias", member: "lab_esx02_hba2"};
    r = await as("admin", "POST", "/api/gameday/plan", {scenario: "01-mds-zone-member", target_id: 1, action: "break", params: p});
    eq([r.status, r.json.status], [200, "ok"], "plan ok");
    var text = r.json.output.map(function (l) { return l.t; }).join("\n");
    ok(text.indexOf("lab_esx02_hba2") >= 0 && text.indexOf("z_esx02_pmax") >= 0 && text.indexOf("lab_esx02_hba1") < 0 && text.indexOf("member fcalias") >= 0, "plan uses the typed values");
    var dry = r.json.id;
    r = await call("POST", "/api/gameday/apply", {dry_run_id: dry, confirm: "wrong"});
    eq(r.status, 400, "wrong confirmation refused");
    r = await call("POST", "/api/gameday/apply", {dry_run_id: dry, confirm: "lab_esx02_hba2"});
    eq(r.status, 200, "apply break");
    var run = (await call("GET", "/api/gameday/runs/" + r.json.id)).json;
    eq([run.status, run.demo], ["ok", true], "break run ok and marked demo");
    ok(/^הדגמה: לא נשלחה שום פקודה/.test(run.output[0].t) && run.output[1].t.indexOf("מתחבר ל-") === 0, "a demo line before the simulated log");
    r = await call("GET", "/api/gameday");
    ok(r.json.faults.some(function (f) { return f.break_run_id === run.id; }), "fault listed");
    r = await call("POST", "/api/gameday/plan", {scenario: "01-mds-zone-member", target_id: 1, action: "break", params: p});
    eq(r.json.status, "refused", "second break on the same object refused");
    r = await call("POST", "/api/gameday/plan", {scenario: "01-mds-zone-member", target_id: 1, action: "restore", params: p});
    eq(r.json.status, "ok", "restore plan");
    r = await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "lab_esx02_hba2"});
    eq(r.status, 200, "apply restore");
    r = await call("GET", "/api/gameday");
    ok(!r.json.faults.some(function (f) { return f.break_run_id === run.id; }), "fault cleared");
    eq((await call("POST", "/api/gameday/plan", {scenario: "02-mds-port-shut", target_id: 1, action: "break", params: {interface: "eth0"}})).json.status,
       "refused", "bad parameter refused");
  });

  await section("gameday scenarios of 1.0.2", async function () {
    var g = (await as("admin", "GET", "/api/gameday")).json;
    var keys = ["01-mds-zone-member", "02-mds-port-shut", "03-ontap-fc-lif-down", "04-ontap-qos-throttle", "05-ontap-nvme-hostnqn",
                "06-pflex-sdc-iops-limit", "07-ocp-pvc-wrong-sc", "08-ocp-pvc-access-mode", "09-vc-vm-disk-iops-limit", "10-vc-vm-leftover-snapshot",
                "11-pmax-sg-host-io-limit"];
    var TASK = function (k, i) { return i === 10 ? "gameday-15" : "gameday-" + (i + 1); };
    eq(g.scenarios.map(function (x) { return x.key; }), keys, "scenario keys");
    eq(g.scenarios.map(function (x) { return x.task_id; }), keys.map(TASK), "scenario N is gameday-N; PowerMax is gameday-15");
    ok(g.scenarios.every(function (x) { return x.task_title && x.kind_label; }), "task titles and kind labels");
    var hands = {};
    g.tasks.forEach(function (t) { if (t.kind === "gameday_hands") hands[t.id] = t.scenario; });
    keys.forEach(function (k, i) { eq(hands[TASK(k, i)], k, "content maps " + TASK(k, i)); });
    var am = g.scenarios[7].params.filter(function (x) { return x.name === "access_mode"; })[0];
    eq([am.choices, am.example, am.required], [["ReadWriteMany", "ReadOnlyMany"], "ReadWriteMany", true], "08 access_mode choices");
    var tgt = {};
    g.targets.forEach(function (t) { tgt[t.kind] = t.id; });
    eq(Object.keys(tgt).sort(), ["mds", "ocp", "ontap", "pflex", "pmax", "vcenter"], "a target per kind");
    var s11 = g.scenarios[10];
    eq([s11.kind, s11.confirm, s11.params.map(function (x) { return x.name; })], ["pmax", "storage_group", ["storage_group", "iops"]], "11: PowerMax storage group");

    // every scenario, with the recorded default values: plan -> break -> fault -> restore, output = the real recorded output
    var GD = sh.gameday;
    function fillT(x, v) { return x.replace(/\u27e6([^\u27e7]+)\u27e7/g, function (m, k) { return v[k] === undefined ? "" : v[k]; }); }
    for (var i = 0; i < g.scenarios.length; i++) {
      var sc = g.scenarios[i], rec = GD.templates[sc.key], t = GD.targets.filter(function (x) { return x.kind === sc.kind; })[0];
      var r = await call("POST", "/api/gameday/plan", {scenario: sc.key, action: "break", target_id: tgt[sc.kind], params: rec.defaults});
      eq([r.status, r.json.status], [200, "ok"], sc.key + " plan break");
      var conf = r.json.confirm_value;
      eq(conf, rec.defaults[sc.confirm], sc.key + " confirm value");
      r = await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: conf});
      eq([r.status, r.json.status], [200, "ok"], sc.key + " apply break");
      var v = Object.assign({"@target": t.name, "@url": t.base_url, "@identity": t.identity}, rec.fill_defaults || {}, rec.defaults);
      if (v.host_nqn) v["@wrong_nqn"] = "nqn.2014-08.org.nvmexpress:uuid:4c4c4544-0031-3910-8031-b4c04f4a3330";
      if (v.storageclass) v["@wrong_sc"] = "gd-powerflxe-immediate";
      eq(r.json.output.slice(1).map(function (l) { return l.t; }),
         rec.apply.break.map(function (l) { return fillT(l.t, v); }), sc.key + " break log = recorded real log");
      ok(r.json.output.every(function (l) { return (l.t + (l.d || "")).indexOf("\u27e6") < 0; }), sc.key + " no token left in the log");
      var bid = r.json.id;
      ok((await call("GET", "/api/gameday")).json.faults.some(function (f) { return f.break_run_id === bid && f.scenario === sc.key; }), sc.key + " fault open");
      r = await call("POST", "/api/gameday/plan", {scenario: sc.key, action: "restore", target_id: tgt[sc.kind], params: {}});
      eq([r.status, r.json.status], [200, "ok"], sc.key + " plan restore");
      r = await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: conf});
      eq([r.status, r.json.status, r.json.output.length], [200, "ok", rec.apply.restore.length + 1], sc.key + " apply restore (demo line + recorded log)");
      ok(!(await call("GET", "/api/gameday")).json.faults.some(function (f) { return f.scenario === sc.key; }), sc.key + " fault cleared");
    }

    // ONTAP QoS on a volume, other values
    var r = await call("POST", "/api/gameday/plan", {scenario: "04-ontap-qos-throttle", action: "break", target_id: tgt.ontap,
      params: {vserver: "lab_svm1", volume: "lab_vol1", iops: "250"}});
    ok(r.json.output.some(function (l) { return l.t === "POST /api/storage/qos/policies {name: gd_throttle, fixed.max_throughput_iops: 250}"; }), "04 plan has the typed IOPS");
    var b04 = await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "lab_vol1"});
    ok(b04.json.output.some(function (l) { return l.t.indexOf('"max_throughput_iops": 250}') >= 0; }), "04 break log has the typed IOPS");
    eq((await call("POST", "/api/gameday/plan", {scenario: "04-ontap-qos-throttle", action: "break", target_id: tgt.ontap,
      params: {vserver: "lab_svm1", volume: "lab_vol1", iops: "300"}})).json.output.slice(-1)[0].t,
      "התקלה הזו כבר פעילה על lab-ontap. מריצים restore קודם.", "04 second break refused");
    r = await call("POST", "/api/gameday/plan", {scenario: "04-ontap-qos-throttle", action: "restore", target_id: tgt.ontap, params: {}});
    eq(r.json.params, {vserver: "lab_svm1", volume: "lab_vol1", iops: "250"}, "04 restore uses the break's values");
    eq((await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "lab_vol1"})).json.status, "ok", "04 restore");
    r = await call("POST", "/api/gameday/plan", {scenario: "04-ontap-qos-throttle", action: "break", target_id: tgt.ontap,
      params: {vserver: "lab_svm1", volume: "lab_vol2", iops: "250"}});
    eq([r.json.status, r.json.output.slice(-1)[0].t], ["refused", "הערך volume=lab_vol2 לא ב-allow list של lab-ontap"], "04 allow list");
    r = await call("POST", "/api/gameday/plan", {scenario: "04-ontap-qos-throttle", action: "break", target_id: tgt.ontap,
      params: {vserver: "lab_svm1", volume: "lab_vol1", iops: "5"}});
    eq(r.json.output.slice(-1)[0].t, "IOPS צריך להיות בין 10 ל-100000", "04 IOPS range");
    r = await call("POST", "/api/gameday/plan", {scenario: "04-ontap-qos-throttle", action: "break", target_id: tgt.mds,
      params: {vserver: "lab_svm1", volume: "lab_vol1", iops: "100"}});
    eq(r.json.output.slice(-1)[0].t, "התרחיש מיועד ל-ontap וה-target הוא mds", "04 wrong target kind");

    // OpenShift PVC access mode: the other choice, a size, a bad choice
    var p08 = {namespace: "gd-lab", storageclass: "gd-powerflex-immediate", pvc: "gd-ro-data", access_mode: "ReadOnlyMany", size: "5Gi"};
    r = await call("POST", "/api/gameday/plan", {scenario: "08-ocp-pvc-access-mode", action: "break", target_id: tgt.ocp, params: p08});
    eq(r.json.status, "ok", "08 plan with ReadOnlyMany");
    ok(r.json.output.some(function (l) { return l.t === "POST PVC gd-ro-data: class gd-powerflex-immediate, mode ReadOnlyMany, volumeMode Filesystem, labels gameday=true, gameday-scenario=08-ocp-pvc-access-mode"; }), "08 plan has the chosen mode");
    ok(r.json.output.some(function (l) { return l.k === "warn" && l.t.indexOf("מסרב ל-ReadOnlyMany") >= 0; }), "08 plan warns");
    var b08 = await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "gd-ro-data"});
    eq(b08.json.status, "ok", "08 break");
    var body = b08.json.output.filter(function (l) { return l.k === "change"; })[0].t;
    var pvc = JSON.parse(body.slice(body.indexOf("\n") + 1));
    eq([pvc.metadata.name, pvc.spec.accessModes, pvc.spec.resources.requests.storage, pvc.spec.storageClassName, pvc.spec.volumeMode],
       ["gd-ro-data", ["ReadOnlyMany"], "5Gi", "gd-powerflex-immediate", "Filesystem"], "08 PVC body");
    ok((await call("GET", "/api/gameday")).json.faults.some(function (f) { return f.scenario === "08-ocp-pvc-access-mode" && f.object_key === "namespace=gd-lab|pvc=gd-ro-data"; }), "08 fault object key");
    r = await call("POST", "/api/gameday/plan", {scenario: "08-ocp-pvc-access-mode", action: "restore", target_id: tgt.ocp, params: {}});
    eq(r.json.params, p08, "08 restore keeps the break's values");
    var r08 = await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "gd-ro-data"});
    ok(r08.json.output.some(function (l) { return l.t === "DELETE /api/v1/namespaces/gd-lab/persistentvolumeclaims/gd-ro-data"; }), "08 restore deletes the PVC");
    r = await call("POST", "/api/gameday/plan", {scenario: "08-ocp-pvc-access-mode", action: "break", target_id: tgt.ocp,
      params: Object.assign({}, p08, {access_mode: "ReadWriteOnce"})});
    eq(r.json.output.slice(-1)[0].t, "ערך לא תקין ב-Access mode: ReadWriteOnce", "08 bad access mode");
    r = await call("POST", "/api/gameday/plan", {scenario: "08-ocp-pvc-access-mode", action: "break", target_id: tgt.ocp,
      params: {namespace: "gd-lab", storageclass: "gd-powerflex-immediate", pvc: "gd-x", access_mode: "ReadWriteMany"}});
    var b08b = await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "gd-x"});
    ok(b08b.json.output.some(function (l) { return l.t.indexOf('"storage": "1Gi"') >= 0; }), "08 empty size is 1Gi");
    r = await call("POST", "/api/gameday/plan", {scenario: "08-ocp-pvc-access-mode", action: "restore", target_id: tgt.ocp, params: {}});
    eq((await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "gd-x"})).json.status, "ok", "08 restore 2");
    r = await call("POST", "/api/gameday/plan", {scenario: "08-ocp-pvc-access-mode", action: "break", target_id: tgt.ocp,
      params: {namespace: "apps-prod", storageclass: "gd-powerflex-immediate", pvc: "gd-x", access_mode: "ReadWriteMany"}});
    eq(r.json.output.slice(-1)[0].t, "ה-target או אחד הערכים תואם לשורה ברשימת החסימה של הייצור (prod)", "08 prod namespace denied");

    // OpenShift wrong StorageClass: the misspelled name
    r = await call("POST", "/api/gameday/plan", {scenario: "07-ocp-pvc-wrong-sc", action: "break", target_id: tgt.ocp,
      params: {namespace: "gd-lab", storageclass: "thin-csi", pvc: "gd-app-data"}});
    ok(r.json.output.some(function (l) { return l.t.indexOf("storageClassName: thi-csi ") >= 0; }), "07 plan misspells the typed class (a dash: drops one letter)");
    var cerr = console.error;
    console.error = function () {};   // the backend logs the 500 on purpose
    r = await call("POST", "/api/gameday/plan", {scenario: "07-ocp-pvc-wrong-sc", action: "break", target_id: tgt.ocp,
      params: {namespace: "gd-lab", storageclass: "ab", pvc: "gd-app-data"}});
    console.error = cerr;
    eq(r.status, 500, "07 two-letter class: 500 like the real server (IndexError in misspell)");

    // vCenter disk IOPS limit, other values
    r = await call("POST", "/api/gameday/plan", {scenario: "09-vc-vm-disk-iops-limit", action: "break", target_id: tgt.vcenter,
      params: {vm: "gd-lab-vm07", disk: "Hard disk 3", iops: "200"}});
    eq(r.json.status, "ok", "09 plan");
    ok(r.json.output.some(function (l) { return l.t === "ReconfigVM_Task: Hard disk 3, storageIOAllocation.limit = 200"; }), "09 plan has the values");
    var b09 = await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "gd-lab-vm07"});
    ok(b09.json.output.some(function (l) { return l.t === "ReconfigVM_Task gd-lab-vm07: Hard disk 3 limit -> 200 IOPS"; }), "09 break log");
    ok(b09.json.output.some(function (l) { return (l.d || "").indexOf("gd-lab-vm07/gd-lab-vm07_1.vmdk") >= 0; }), "09 disk file named after the VM");
    r = await call("POST", "/api/gameday/plan", {scenario: "09-vc-vm-disk-iops-limit", action: "restore", target_id: tgt.vcenter, params: {}});
    ok(r.json.output.some(function (l) { return l.t === "ReconfigVM_Task: Hard disk 3, storageIOAllocation.limit = -1 (ללא הגבלה)"; }), "09 restore plan");
    var r09 = await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "gd-lab-vm07"});
    ok(r09.json.status === "ok" && r09.json.output.some(function (l) { return l.t === "ReconfigVM_Task gd-lab-vm07: Hard disk 3 limit -> -1"; }), "09 restore log");
    eq((await call("POST", "/api/gameday/plan", {scenario: "09-vc-vm-disk-iops-limit", action: "break", target_id: tgt.vcenter,
      params: {vm: "gd-lab-vm07", disk: "Hard disk 3", iops: "10"}})).json.output.slice(-1)[0].t, "IOPS צריך להיות בין 16 ל-100000", "09 range");
    eq((await call("POST", "/api/gameday/plan", {scenario: "10-vc-vm-leftover-snapshot", action: "break", target_id: tgt.vcenter,
      params: {vm: "gd-lab-vm01", snapshot: "before-patch"}})).json.output.slice(-1)[0].t, "ערך לא תקין ב-שם ה-snapshot: before-patch", "10 name starts with gd-");

    // PowerMax host I/O limit: the limit is a multiple of 100; the array refuses before any change
    r = await call("POST", "/api/gameday/plan", {scenario: "11-pmax-sg-host-io-limit", action: "break", target_id: tgt.pmax,
      params: {storage_group: "gd_lab_sg1", iops: "250"}});
    eq(r.json.status, "ok", "11 plan with 250");
    var b11 = await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "gd_lab_sg1"});
    eq([b11.status, b11.json.status], [200, "refused"], "11 break refused");
    eq(b11.json.output.slice(-1)[0].t, "נעצר, לא שונה כלום: ב-PowerMax מגבלת IOPS היא כפולה של 100. למשל 300.", "11 refusal line");
    ok(!b11.json.output.some(function (l) { return l.k === "change"; }), "11 nothing changed");
    ok(!(await call("GET", "/api/gameday")).json.faults.some(function (f) { return f.scenario === "11-pmax-sg-host-io-limit"; }), "11 no fault left");
    r = await call("POST", "/api/gameday/plan", {scenario: "11-pmax-sg-host-io-limit", action: "break", target_id: tgt.pmax,
      params: {storage_group: "sg_app01", iops: "300"}});
    eq([r.json.status, r.json.output.slice(-1)[0].t], ["refused", "הערך storage_group=sg_app01 לא ב-allow list של lab-pmax"], "11 allow list");

    // drills for the new scenarios
    r = await call("POST", "/api/drills", {trainee_id: userId("omer"), task_id: "gameday-8", target_id: tgt.mds});
    eq([r.status, r.json.error], [400, "ה-target לא מתאים לסוג התרחיש"], "drill: target kind must match");
    r = await call("POST", "/api/drills", {trainee_id: userId("omer"), task_id: "gameday-8", target_id: tgt.ocp});
    eq(r.status, 200, "drill on gameday-8");
    eq((await call("GET", "/api/drills/" + r.json.id)).json.scenario, "08-ocp-pvc-access-mode", "drill takes the task's scenario");
    eq((await call("POST", "/api/drills/" + r.json.id + "/state", {state: "closed"})).status, 200, "close the planned drill");
  });

  await section("state of an older demo is reseeded", async function () {
    var old = sh.makeStorage();
    var st = JSON.parse(store.getItem("onb-demo-state-v1"));
    st.v = 5; st.targets = st.targets.filter(function (t) { return t.kind !== "pmax"; });   // a demo from before submissions with marked notes
    old.setItem("onb-demo-state-v1", JSON.stringify(st));
    var B4 = sh.boot(old);
    eq(B4.version, 7, "state version 7");
    eq(B4.demoUsers().map(function (u) { return u.role; }).indexOf("mentor"), -1, "reseeded without mentors");
    B4.loginAs("admin");
    var r = await B4.handle("GET", "/api/admin/targets");
    eq(r.json.items.map(function (t) { return t.name; }).sort(), ["lab-mds-a", "lab-ocp", "lab-ontap", "lab-pflex", "lab-pmax", "lab-vcenter"], "reseeded with the PowerMax target");
    eq((await B4.handle("GET", "/api/manager/queue")).json.items.filter(function (x) { return x.kind === "exam"; }).length, 1, "and the seeded exam request");
  });

  await section("drills", async function () {
    var r = await as("admin", "POST", "/api/drills", {trainee_id: userId("yael"), task_id: "gameday-2", target_id: 1});
    eq(r.status, 200, "create drill");
    var did = r.json.id;
    r = await call("GET", "/api/drills/" + did);
    eq(r.json.state, "planned", "planned");
    eq((await call("POST", "/api/drills/" + did + "/state", {state: "live"})).status, 400, "scripted drill starts from a break");
    r = await call("POST", "/api/gameday/plan", {scenario: "02-mds-port-shut", target_id: 1, action: "break", params: {interface: "fc1/9", port_type: "array"}, drill_id: did});
    eq(r.json.status, "ok", "drill plan");
    eq((await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "fc1/9"})).status, 200, "drill break");
    eq((await call("GET", "/api/drills/" + did)).json.state, "live", "drill live after break");
    r = await as("yael", "GET", "/api/drills");
    ok(r.json.items.some(function (d) { return d.id === did; }), "trainee sees own drill");
    ok((await call("GET", "/api/notifications")).json.items.some(function (n) { return n.link === "#/drill/" + did; }), "trainee notified");
    r = await as("admin", "POST", "/api/drills/" + did + "/state", {state: "solved", outcome: "מצאה את הפורט"});
    eq(r.status, 200, "solved");
    eq((await call("POST", "/api/drills/" + did + "/state", {state: "closed"})).status, 400, "can't close with open fault");
    // one click ends it; with the fault open it waits for the restore, and the restore closes it
    r = await call("GET", "/api/drills/" + did);
    eq([r.json.sc.key, r.json.apply_enabled, r.json.last_params.interface], ["02-mds-port-shut", true, "fc1/9"], "drill page has the scenario and the last values");
    eq((await call("POST", "/api/drills/" + did + "/end", {result: "maybe"})).status, 400, "end: solved or unsolved only");
    r = await call("POST", "/api/drills/" + did + "/end", {result: "solved", outcome: "מהר"});
    eq([r.status, r.json.state], [200, "solved"], "end with the fault open: waits for the restore");
    r = await call("POST", "/api/gameday/plan", {scenario: "02-mds-port-shut", target_id: 1, action: "restore", params: {}, drill_id: did});
    eq((await call("POST", "/api/gameday/apply", {dry_run_id: r.json.id, confirm: "fc1/9"})).status, 200, "drill restore");
    r = await call("GET", "/api/drills/" + did);
    eq([r.json.state, r.json.result, r.json.outcome], ["closed", "solved", "מהר"], "the restore closes an ended drill");
    r = await as("yael", "GET", "/api/drills/" + did);
    ok(!("sc" in r.json) && !("last_params" in r.json) && !("result" in r.json), "the trainee gets no scenario, values or result");
    eq((await as("yael", "POST", "/api/drills/" + did + "/end", {result: "solved"})).status, 403, "trainee can't end a drill");
    eq((await call("POST", "/api/drills", {trainee_id: userId("yael"), task_id: "gameday-2", target_id: 1})).status, 403, "trainee can't create a drill");
    eq((await call("POST", "/api/gameday/plan", {scenario: "02-mds-port-shut", target_id: 1, action: "break", params: {interface: "fc1/9"}})).status, 403, "trainee can't dry run");
    // SANset practice: no drill, the trainee opens and submits it alone
    r = await as("admin", "POST", "/api/drills", {trainee_id: userId("yael"), task_id: "gameday-11"});
    eq(r.status, 400, "SANset practice is never a drill");
    ok((await call("GET", "/api/gameday")).json.tasks.every(function (t) { return t.kind === "gameday_hands" && t.scenario; }), "the drill dialog offers lab drills only");
    var seeded = (await call("GET", "/api/drills")).json.items.filter(function (d) { return d.state === "planned"; });
    ok(seeded.length >= 1, "seeded planned drill for noam");
  });

  await section("admin content and audit", async function () {
    var r = await as("admin", "GET", "/api/admin/export");
    eq([r.status, r.json.chapters.length, r.json.tasks.length], [200, 78, sh.content.tasks.length], "export");
    eq(r.json.tasks.filter(function (t) { return t.kind === "exam"; }).length, 10, "export has the exam parts");
    var exp = r.json;
    r = await call("POST", "/api/admin/import", {content: exp});
    ok(r.status === 200 && r.json.stats, "import preview");
    eq([r.json.stats.chapters, r.json.stats.tasks, r.json.stats.exams], [78, sh.content.tasks.length, 10], "import preview counts exams");
    eq(r.json.diff.changed, [], "import preview: the exported file changes nothing");
    var edited = JSON.parse(JSON.stringify(exp));
    edited.tasks[0].title = "כותרת אחרת";
    r = await call("POST", "/api/admin/import", {content: edited});
    eq([r.json.diff.changed.length, r.json.diff.changed[0].id, r.json.diff.changed[0].lines[1]], [1, edited.tasks[0].id, ["+", "title: כותרת אחרת"]], "import preview: shows the edited text");
    // the import path applies the exam rule: mode "exam" makes an exam part, an optional part stays a task
    var mini = {chapters: [{id: "c1", ord: 0, part: "p", title: "פרק", html: "<p>x</p>", week: 1}],
                tasks: [{id: "c1-1", chapter_id: "c1", ord: 1, level: 1, title: "מעשי", body_html: "x", kind: "task", mode: "exam"},
                        {id: "c1-2", chapter_id: "c1", ord: 2, level: 1, title: "חקירה (רשות)", body_html: "x", mode: "exam"},
                        {id: "c1-3", chapter_id: "c1", ord: 3, level: 1, title: "בעל פה", body_html: "x", kind: "exam", optional: true},
                        {id: "c1-4", chapter_id: "c1", ord: 4, level: 1, title: "רגיל", body_html: "x", mode: "lab"}]};
    r = await call("POST", "/api/admin/import", {content: mini});
    eq([r.status, r.json.stats.exams], [200, 1], "import: one exam part (mode exam); optional ones stay tasks");
    mini.tasks[3].mode = 7;
    eq((await call("POST", "/api/admin/import", {content: mini})).json.error, "משימה c1-4: mode לא תקין", "import: mode must be text");
    mini.tasks[3].mode = "x".repeat(21);
    eq((await call("POST", "/api/admin/import", {content: mini})).json.error, "משימה c1-4: mode לא תקין", "import: mode up to 20 characters");
    r = await call("POST", "/api/admin/import", {content: exp, apply: true});
    eq([r.status, r.json.error], [400, "בהדגמה אי אפשר להחליף את התוכן. במערכת המותקנת זה עובד מהמסך הזה."], "apply blocked");
    eq((await call("POST", "/api/admin/import", {html: "<html></html>"})).status, 400, "html blocked");
    var names = ["login", "submission.create", "submission.review", "user.create", "gameday.apply.start", "drill.state", "deny_list.update"];
    for (var i = 0; i < names.length; i++) {   // one page is the newest 100: ask for each action by name
      r = await call("GET", "/api/admin/audit?action=" + names[i]);
      ok(r.json.items.some(function (a) { return a.action === names[i]; }), "audit has " + names[i]);
    }
    eq((await call("GET", "/api/search?q=zone")).status, 200, "search");
  });

  await section("self-check marks and the review page", async function () {
    B.loginAs("noam");
    var r = await call("GET", "/api/my/review");
    eq(r.status, 200, "review");
    ok(r.json.items.length > 0 && r.json.items.length <= 8, "a round of up to 8");
    var x = r.json.items[0];
    ok(x.q && x.a && !/^\d/.test(x.q), "question without its number, and the answer");
    eq((await call("POST", "/api/my/selfcheck", {marks: [{chapter: x.chapter, i: x.i, v: "n"}]})).json.saved, 1, "saved");
    eq((await call("GET", "/api/chapter/" + x.chapter)).json.self_marks[x.i], "n", "shown in the chapter");
    var again = (await call("GET", "/api/my/review")).json;
    eq(again.again, 1, "counted");
    ok(!again.items.some(function (y) { return y.chapter === x.chapter && y.i === x.i; }), "not again right away");
    eq((await call("POST", "/api/my/selfcheck", {marks: []})).status, 400, "empty list refused");
    eq((await as("admin", "GET", "/api/my/review")).status, 403, "not for the mentor");
  });

  await section("skips: the mentor lets one trainee skip; the trainee can't", async function () {
    var nid = userId("noam"), base = "/api/manager/trainee/" + nid;
    // the trainee has no way to skip, for themselves or anyone
    eq((await as("noam", "POST", base + "/skip", {task_ids: ["cases-1"]})).status, 403, "a trainee gets 403 on skip");
    eq((await call("POST", base + "/unskip", {task_ids: ["cases-1"]})).status, 403, "a trainee gets 403 on unskip");
    eq((await call("DELETE", base + "/skip", {task_ids: ["cases-1"]})).status, 403, "a trainee gets 403 on DELETE skip");
    eq((await call("GET", base)).status, 403, "nor the mentor's trainee page");
    eq(JSON.parse(store.getItem("onb-demo-state-v1")).skips, [], "nothing was saved");
    // bad input
    B.loginAs("admin");
    eq((await call("POST", base + "/skip", {task_ids: ["no-such-task"]})).status, 404, "an unknown task");
    eq((await call("POST", base + "/skip", {task_ids: []})).status, 400, "no tasks");
    eq((await call("POST", base + "/skip", {task_ids: "cases-1"})).status, 400, "task_ids must be a list");
    eq((await call("POST", base + "/skip", {chapter_id: "nope"})).status, 404, "an unknown chapter");
    eq((await call("POST", base + "/skip", {task_ids: ["cases-1"], note: "x".repeat(1001)})).status, 400, "a long note");
    eq((await call("POST", "/api/manager/trainee/" + userId("admin") + "/skip", {task_ids: ["cases-1"]})).status, 404, "only a trainee");
    // one task: an open one noam has not touched
    var ol = (await as("noam", "GET", "/api/outline")).json;
    var ch = ol.chapters.filter(function (c) { return c.week && c.tasks && !ol.locked[c.id]; });
    var tid = null;
    ch.some(function (c) { return sh.content.tasks.some(function (t) { if (t.chapter_id === c.id && (t.kind || "task") === "task" && t.mode !== "exam" && !ol.status[t.id]) { tid = t.id; return true; } return false; }); });
    ok(!!tid, "an open task to skip");
    var before = (await call("GET", "/api/my")).json.progress;
    var r = await as("admin", "POST", base + "/skip", {task_ids: [tid], note: "עשית את זה בעבודה הקודמת"});
    eq([r.status, r.json.skipped], [200, [tid]], "the mentor skips one task");
    var row = null;
    r.json.plan.forEach(function (c) { c.tasks.forEach(function (t) { if (t.id === tid) row = t; }); });
    eq([row.status, row.skip.note, row.skip.by], ["skipped", "עשית את זה בעבודה הקודמת", "דנה לוי"], "the plan shows it skipped, with the note");
    var tv = (await as("noam", "GET", "/api/task/" + tid)).json;
    eq([tv.status, tv.skip.note], ["skipped", "עשית את זה בעבודה הקודמת"], "the trainee opens it and reads it as skipped, with the note");
    var my = (await call("GET", "/api/my")).json;
    ok(!(my.next && my.next.task && my.next.task.id === tid), "not the next step");
    eq(my.progress.counts.skipped, before.counts.skipped + 1, "counted as skipped");
    ok(my.progress.pct >= before.pct, "progress does not go down");
    var part = sh.content.chapters.filter(function (c) { return c.id === sh.content.tasks.filter(function (t) { return t.id === tid; })[0].chapter_id; })[0].part;
    var pb = before.parts.filter(function (x) { return x.part === part; })[0], pa = my.progress.parts.filter(function (x) { return x.part === part; })[0];
    eq(pa.skipped, pb.skipped + 1, "the topic counts it");
    ok(pa.pct > pb.pct, "and its percent goes up");
    ol = (await call("GET", "/api/outline")).json;
    eq(ol.status[tid], "skipped", "the outline shows it");
    ok(ol.skipped[tv.chapter_id] === 1, "the chapter list counts it");
    var n = (await call("GET", "/api/notifications")).json.items[0];
    eq(n.kind, "skip", "the trainee is told");
    ok(n.text.indexOf("עשית את זה בעבודה הקודמת") >= 0, "with the note");
    eq((await as("admin", "GET", "/api/manager/queue")).json.items.filter(function (x) { return x.task_id === tid; }).length, 0, "nothing waits for review");
    eq((await call("GET", "/api/admin/audit?action=skip.add")).json.items.length, 1, "audit log");
    eq((await as("yael", "GET", "/api/task/" + tid)).json.skip, null, "per trainee: yael still has it");
    // the trainee may still answer: then the answer counts
    r = await as("noam", "POST", "/api/submissions", {task_id: tid, body: "בכל זאת"});
    eq(r.status, 200, "the trainee may still submit");
    eq((await call("GET", "/api/task/" + tid)).json.status, "submitted", "then it shows as submitted");
    eq((await as("admin", "GET", "/api/manager/queue")).json.items.filter(function (x) { return x.task_id === tid; }).length, 1, "and waits for review");
    // a skipped exam opens the next topic, shown as "פטור"
    ol = (await as("noam", "GET", "/api/outline")).json;
    ok(!!ol.locked["ontap-family"], "ontap-family is locked behind the PowerMax exam");
    r = await as("admin", "POST", base + "/skip", {task_ids: ["pmax-exam-1", "pmax-exam-2"]});
    eq(r.status, 200, "the mentor skips the PowerMax exam");
    ol = (await as("noam", "GET", "/api/outline")).json;
    ok(!ol.locked["ontap-family"], "the next topic opens");
    eq((await call("GET", "/api/chapter/ontap-family")).status, 200, "the trainee can open it");
    var ex = (await call("GET", "/api/chapter/pmax-exam")).json.exam;
    eq([ex.status, ex.pending], ["skipped", false], "the exam reads skipped");
    eq((await call("POST", "/api/my/exam/pmax-exam/request", {note: ""})).status, 400, "nothing to ask for");
    var mt = (await as("admin", "GET", base)).json;
    eq(mt.exam_topics.filter(function (e) { return e.chapter_id === "pmax-exam"; })[0].status, "skipped", "the mentor's exam list shows it");
    // a whole chapter, then undo
    r = await call("POST", base + "/skip", {chapter_id: "pmax-exam"});
    eq(r.json.skipped.sort(), ["pmax-exam-1", "pmax-exam-2", "pmax-exam-3"], "the whole chapter, the optional part too");
    r = await call("POST", base + "/unskip", {chapter_id: "pmax-exam"});
    eq([r.status, r.json.removed], [200, 3], "undo the chapter");
    ol = (await as("noam", "GET", "/api/outline")).json;
    ok(!!ol.locked["ontap-family"], "the lock comes back");
    eq((await call("GET", "/api/chapter/pmax-exam")).json.exam.status, "ready", "the exam reads ready again");
    r = await as("admin", "DELETE", base + "/skip", {task_ids: [tid]});
    eq([r.status, r.json.removed], [200, 1], "undo with DELETE");
    eq((await call("GET", "/api/admin/audit?action=skip.remove")).json.items.length, 2, "undo is in the audit log");
    eq(JSON.parse(store.getItem("onb-demo-state-v1")).skips, [], "nothing left");
    // an older saved state (version 7, before skips) gains the list without a reseed
    var old = sh.makeStorage(), st = JSON.parse(store.getItem("onb-demo-state-v1"));
    delete st.skips; old.setItem("onb-demo-state-v1", JSON.stringify(st));
    var B7 = sh.boot(old);
    B7.loginAs("admin");
    eq((await B7.handle("POST", base + "/skip", JSON.stringify({task_ids: [tid]}))).status, 200, "an older state can skip");
    eq((await B7.handle("GET", base)).json.user.id, nid, "and keeps its users");
  });

  await section("SANset practice: the trainee opens it alone, no drill", async function () {
    // the GameDay chapter opens in plan order (the exams before it); once open, nothing else is needed
    var exams = (await as("admin", "GET", "/api/admin/export")).json.tasks.filter(function (t) { return t.kind === "exam"; }).map(function (t) { return t.id; });
    eq((await call("POST", "/api/manager/trainee/" + userId("omer") + "/skip", {task_ids: exams})).status, 200, "the exams before GameDay are out of the way");
    eq((await as("omer", "GET", "/api/task/gameday-11")).status, 200, "trainee opens SANset practice with no drill");
    eq((await call("POST", "/api/submissions", {task_id: "gameday-11", body: "Case 01: ..."})).status, 200, "trainee submits SANset practice");
    eq((await call("GET", "/api/drills")).json.items.filter(function (d) { return d.task_id === "gameday-11"; }).length, 0, "no drill behind it");
    eq((await as("admin", "POST", "/api/manager/trainee/" + userId("omer") + "/unskip", {task_ids: exams})).status, 200, "undo the skips");
  });

  await section("persistence across reload", async function () {
    B.loginAs("noam");
    var before = (await call("GET", "/api/my")).json.progress.counts;
    var B2 = sh.boot(store);   // a new page reading the same localStorage
    eq(B2.currentUser().username, "noam", "session survives reload");
    var after = (await B2.handle("GET", "/api/my")).json.progress.counts;
    eq(after, before, "state survives reload");
    ok(B2.demoUsers().some(function (u) { return u.username === "gal"; }), "created user survives reload");
  });

  await section("storage unavailable", async function () {
    var broken = sh.makeStorage();
    broken.setItem = function () { throw new Error("QuotaExceededError"); };
    var B3 = sh.boot(broken);
    B3.loginAs("noam");
    var r = await B3.handle("GET", "/api/my");
    eq(r.status, 200, "works in memory");
    eq(B3.storageOk, false, "storageOk false");
  });

  await section("reset", async function () {
    B.reset();
    eq(B.currentUser(), null, "session cleared");
    ok(!B.demoUsers().some(function (u) { return u.username === "gal"; }), "created user gone");
    var r = await as("admin", "GET", "/api/gameday");
    eq(r.json.faults.length, 0, "no open faults after reset");
    r = await call("GET", "/api/manager/queue");
    eq(r.json.items.length, 3, "seeded queue (yael's exam request, noam, omer)");
    eq((await as("noam", "GET", "/api/chapter/cases")).status, 403, "locks back after reset");
    r = await as("admin", "GET", "/api/admin/targets");
    eq(r.json.items.length, 6, "6 targets");
  });

  console.log((failed ? "FAILED" : "OK") + ": " + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})();
