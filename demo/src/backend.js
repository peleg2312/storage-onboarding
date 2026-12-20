/* In-browser fake backend for the static DEMO of the onboarding app ("חפיפת צוות אחסון").
 *
 * The real app is a Python server (app/onboarding/api.py) with SQLite. This file implements the same
 * /api routes, with the same rules, Hebrew messages and JSON shapes, over one JSON state object kept
 * in localStorage. The frontend (static/*.js) is unchanged: the demo page routes its fetch() calls here.
 *
 *   DemoBackend.handle(method, url, bodyText) -> Promise<{status, json}>
 *
 * Course content is read from window.ONB_CONTENT (seed/content.json) and never copied into the state.
 * GameDay output comes from window.ONB_GAMEDAY (src/gameday-data.js), recorded from the real Python
 * scenarios against the fake lab; break and restore are simulated here and never contact anything.
 */
(function (root) {
  "use strict";

  var STATE_KEY = "onb-demo-state-v1";
  var SESSION_KEY = "onb-demo-session";
  var STATE_VERSION = 6;   // 6: submissions with marked notes, replies, handled, files both ways and sub_seen (an older state is reseeded)
  var MANAGER_PASSWORD = "123", TRAINEE_PASSWORD = "1234";
  var DEMO_IP = "127.0.0.1";
  var MAX_UPLOAD_MB = 10, MAX_FILES = 5;
  var DEMO_MAX_FILE = 400 * 1024;      // the demo keeps attachments in the browser, so it takes smaller ones
  var FILE_KEY = "onb-demo-file-";     // each attachment's body is its own localStorage key, a data URL
  var DRY_RUN_TTL = 15 * 60;
  var AUDIT_CAP = 3000, NOTIF_CAP = 600;
  var MANAGER = ["admin"];   // two roles: the manager (admin, the one and only חופף) and trainees
  var DRIVERS = ["mds", "ontap", "pflex", "pmax", "ocp", "vcenter"];   // gameday/drivers.py DRIVERS
  var DEMO_NOTE = "הדגמה: לא נשלחה שום פקודה לשום מערכת. השורות הבאות מדומות, כפי שהן נראות במערכת המותקנת.";
  var IMPORT_BLOCKED = "בהדגמה אי אפשר להחליף את התוכן. במערכת המותקנת זה עובד מהמסך הזה.";
  var APP_TITLE = "חפיפת צוות אחסון";

  /* ---------------------------------------------------------------- errors and Python-like helpers */

  function HttpError(status, message, extra) { this.status = status; this.message = message; this.extra = extra; }
  /* Python's ValueError/TypeError on a malformed number or field: the real server answers 400 */
  function ValueErr(msg) { this.message = msg; }
  function Refused(msg) { this.message = msg; }

  function need(cond, msg, status) { if (!cond) throw new HttpError(status || 400, msg); }
  function has(o, k) { return o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k); }
  function get(o, k, dflt) { return has(o, k) ? o[k] : (dflt === undefined ? null : dflt); }
  function isStr(v) { return typeof v === "string"; }
  function isInt(v) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v; }
  function isDict(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  /* Python truthiness of a JSON value ([] and {} are false in Python, true in JS) */
  function T(v) {
    if (Array.isArray(v)) return v.length > 0;
    if (isDict(v)) return Object.keys(v).length > 0;
    return !!v;
  }
  function s(v, maxlen) { return isStr(v) ? v.trim().slice(0, maxlen || 200) : ""; }
  function textField(v, what) { need(v === null || v === undefined || isStr(v), what + " צריך להיות טקסט"); return (v || "").trim(); }
  /* Python int(x) for a URL segment or query value */
  function pyInt(v) {
    if (typeof v === "boolean") return v ? 1 : 0;
    if (typeof v === "number" && isFinite(v)) return Math.trunc(v);
    if (isStr(v) && /^\s*[+-]?\d+(_\d+)*\s*$/.test(v)) return parseInt(v.replace(/_/g, ""), 10);
    throw new ValueErr("invalid int " + v);
  }
  function intId(v, what) {
    what = what || "מזהה";
    if (typeof v === "boolean") v = null;
    if (isStr(v) && /^[0-9]+$/.test(v.trim())) v = parseInt(v.trim(), 10);
    need(isInt(v) && v > 0 && v < Math.pow(2, 62), what + " לא תקין");
    return v;
  }
  function isdigit(x) { return /^[0-9]+$/.test(x); }
  /* Python's round(): half to even */
  function pyRound(x) {
    var f = Math.floor(x), d = x - f;
    if (Math.abs(d - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1;
    return Math.round(x);
  }
  function splitlines(t) { return t.split(/\r\n|\r|\n|\v|\f|\x1c|\x1d|\x1e|\x85|\u2028|\u2029/).filter(function (x, i, a) { return i < a.length - 1 || x !== ""; }); }
  function byKey(f) { return function (a, b) { var x = f(a), y = f(b); return x < y ? -1 : x > y ? 1 : 0; }; }
  function pick(o, keys) { var r = {}; keys.forEach(function (k) { r[k] = o[k] === undefined ? null : o[k]; }); return r; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function maxOf(arr, f) { var m = 0; arr.forEach(function (x) { var v = f(x); if (v > m) m = v; }); return m; }
  function asciiLower(x) { return x.replace(/[A-Z]/g, function (c) { return c.toLowerCase(); }); }

  /* fnmatch.fnmatchcase(name, pat): * ? [seq] [!seq], whole string */
  function fnmatchRe(pat) {
    var i = 0, n = pat.length, res = "";
    while (i < n) {
      var c = pat[i++];
      if (c === "*") res += "[\\s\\S]*";
      else if (c === "?") res += "[\\s\\S]";
      else if (c === "[") {
        var j = i;
        if (j < n && pat[j] === "!") j++;
        if (j < n && pat[j] === "]") j++;
        while (j < n && pat[j] !== "]") j++;
        if (j >= n) res += "\\[";
        else {
          var stuff = pat.slice(i, j).replace(/\\/g, "\\\\");
          i = j + 1;
          if (stuff[0] === "!") stuff = "^" + stuff.slice(1);
          else if (stuff[0] === "^" || stuff[0] === "[") stuff = "\\" + stuff;
          res += "[" + stuff.replace(/\]/g, "\\]") + "]";
        }
      } else res += c.replace(/[.*+?^${}()|[\]\\\/-]/g, "\\$&");
    }
    try { return new RegExp("^(?:" + res + ")$"); } catch (e) { return /(?!)/; }
  }
  function fnmatchcase(name, pat) { return fnmatchRe(pat).test(name); }

  /* sanitize.text(): plain text of an HTML fragment, for search */
  var ENT = {amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026",
    rarr: "\u2192", larr: "\u2190", times: "\u00d7", laquo: "\u00ab", raquo: "\u00bb", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c",
    middot: "\u00b7", bull: "\u2022", copy: "\u00a9", deg: "\u00b0", plusmn: "\u00b1", le: "\u2264", ge: "\u2265", ne: "\u2260", minus: "\u2212"};
  function unescapeHtml(t) {
    return t.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, function (m, e) {
      if (e[0] === "#") { var cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(cp); } catch (x) { return m; } }
      return has(ENT, e) ? ENT[e] : m;
    });
  }
  function htmlText(html) {
    var t = (html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
    return unescapeHtml(t).replace(/\s+/g, " ").trim();
  }

  /* ---------------------------------------------------------------- base64 (atob in browsers and node) */
  var B64 = /^[A-Za-z0-9+\/]*={0,2}$/;
  function b64Size(raw) {
    if (!B64.test(raw) || raw.length % 4 !== 0) return -1;
    var pad = raw.slice(-2) === "==" ? 2 : raw.slice(-1) === "=" ? 1 : 0;
    if (raw.replace(/=+$/, "").indexOf("=") >= 0) return -1;
    return raw.length / 4 * 3 - pad;
  }
  function b64FromUtf8(text) {
    var bytes = unescape(encodeURIComponent(text)), out = "";
    if (typeof btoa === "function") return btoa(bytes);
    /* no btoa (very old engine): encode by hand */
    var A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    for (var i = 0; i < bytes.length; i += 3) {
      var a = bytes.charCodeAt(i), b = bytes.charCodeAt(i + 1), c = bytes.charCodeAt(i + 2);
      var n = (a << 16) | ((b || 0) << 8) | (c || 0);
      out += A[(n >> 18) & 63] + A[(n >> 12) & 63] + (isNaN(b) ? "=" : A[(n >> 6) & 63]) + (isNaN(c) ? "=" : A[n & 63]);
    }
    return out;
  }

  /* SAFE_NAME of the real server: [^\w.\- ()\u0590-\u05FF]+ with Python's Unicode \w */
  var SAFE_NAME;
  try { SAFE_NAME = new RegExp("[^\\p{L}\\p{N}\\p{M}_.\\- ()\\u0590-\\u05FF]+", "gu"); }
  catch (e) { SAFE_NAME = /[^A-Za-z0-9_.\- ()\u0590-\u05FF\u00C0-\u024F]+/g; }
  var MIME = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}$/;

  /* ---------------------------------------------------------------- clock */
  var CLOCK = null;   // the seed sets this to place actions in the past
  function now() { return CLOCK !== null ? CLOCK : Date.now() / 1000; }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function isoDate(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function todayIso() { return isoDate(new Date()); }
  /* whole days between two YYYY-MM-DD dates (b - a), with no time-zone or DST effect */
  function daysBetween(a, b) {
    var x = a.split("-"), y = b.split("-");
    return Math.round((Date.UTC(+y[0], +y[1] - 1, +y[2]) - Date.UTC(+x[0], +x[1] - 1, +x[2])) / 86400000);
  }
  /* datetime.date.fromisoformat(v): YYYY-MM-DD and a real date */
  function validIso(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return false;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return +m[1] >= 1 && d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  }
  function parseDate(v) {
    if (!T(v)) return null;
    need(isStr(v) && validIso(v), "תאריך לא תקין (YYYY-MM-DD)");
    return v;
  }

  /* ---------------------------------------------------------------- storage */
  var mem = {};   // used when localStorage is missing or full
  function store() { try { return root.localStorage || null; } catch (e) { return null; } }
  function lsGet(k) {
    var ls = store();
    if (ls) { try { var v = ls.getItem(k); if (v !== null) return v; } catch (e) { /* fall through */ } }
    return has(mem, k) ? mem[k] : null;
  }
  function lsSet(k, v) {
    mem[k] = v;
    var ls = store();
    if (!ls) return false;
    try { ls.setItem(k, v); return true; } catch (e) { return false; }
  }
  function lsDel(k) {
    delete mem[k];
    var ls = store();
    if (ls) { try { ls.removeItem(k); } catch (e) { /* ignore */ } }
  }
  /* an attachment's body: false when the browser has no room left for it (with no localStorage at all it stays in memory) */
  var usable = null;
  function storageUsable(ls) {
    if (usable === null) { try { ls.setItem("onb-demo-probe", "1"); ls.removeItem("onb-demo-probe"); usable = true; } catch (e) { usable = false; } }
    return usable;
  }
  function fileSet(k, v) {
    var ls = store();
    if (!ls || !storageUsable(ls)) { mem[k] = v; return true; }
    try { ls.setItem(k, v); delete mem[k]; return true; } catch (e) { return false; }
  }
  function fileGet(k) { return lsGet(k); }
  /* every stored attachment body (a reset or a reseed removes them all) */
  function dropAllFiles() {
    Object.keys(mem).forEach(function (k) { if (k.indexOf(FILE_KEY) === 0) delete mem[k]; });
    var ls = store();
    if (!ls) return;
    try {
      var keys = [];
      for (var i = 0; i < ls.length; i++) { var k = ls.key(i); if (k && k.indexOf(FILE_KEY) === 0) keys.push(k); }
      keys.forEach(function (k) { ls.removeItem(k); });
    } catch (e) { /* ignore */ }
  }

  /* ---------------------------------------------------------------- content (read-only, from window.ONB_CONTENT) */
  var C = null;
  function content() {
    if (C) return C;
    var raw = root.ONB_CONTENT;
    if (!raw || !Array.isArray(raw.chapters)) throw new Error("window.ONB_CONTENT is not loaded");
    C = {raw: raw, weeks: raw.weeks.slice().sort(byKey(function (w) { return w.ord; })),
         chapters: raw.chapters.slice().sort(byKey(function (c) { return c.ord; })), ch: {}, tasks: raw.tasks, task: {}, byChapter: {}, text: {}};
    C.chapters.forEach(function (c, i) { C.ch[c.id] = c; c._i = i; C.byChapter[c.id] = []; });
    raw.tasks.forEach(function (t) { C.task[t.id] = t; if (C.byChapter[t.chapter_id]) C.byChapter[t.chapter_id].push(t); });
    Object.keys(C.byChapter).forEach(function (k) { C.byChapter[k].sort(byKey(function (t) { return t.ord; })); });
    return C;
  }
  function chapterRow(c) { return {id: c.id, ord: c.ord, part: c.part, title: c.title, week: c.week === undefined ? null : c.week,
                                   minutes: c.minutes === undefined ? null : c.minutes, html: c.html}; }
  function plainText(c) { var cc = content(); if (!has(cc.text, c.id)) cc.text[c.id] = htmlText(c.html); return cc.text[c.id]; }
  function taskWeek(t) { var c = content().ch[t.chapter_id]; return c ? c.week : null; }

  function gd() {
    var g = root.ONB_GAMEDAY;
    if (!g || !g.scenarios) throw new Error("window.ONB_GAMEDAY is not loaded");
    if (!g._by) { g._by = {}; g.scenarios.forEach(function (x) { g._by[x.key] = x; }); }
    return g;
  }
  function scenario(key) { var g = gd(); return isStr(key) && has(g._by, key) ? g._by[key] : null; }

  /* ---------------------------------------------------------------- state */
  var S = null;            // the state object
  var savedJson = null;    // last committed state (a failed request rolls back to it)
  var api = {storageOk: true};

  function emptyState() {
    return {v: STATE_VERSION, seeded_at: now(), seq: {}, users: [], reads: [], status: [], hints: [], subs: [], files: [],
            comments: [], seen: [], notifs: [], audit: [], targets: [], runs: [], faults: [], drills: [], settings: {}};
  }
  function nextId(table) { S.seq[table] = (S.seq[table] || 0) + 1; return S.seq[table]; }
  function commit() {
    savedJson = JSON.stringify(S);
    api.storageOk = lsSet(STATE_KEY, savedJson);
  }
  function rollback() { if (savedJson) S = JSON.parse(savedJson); }
  function load() {
    var raw = lsGet(STATE_KEY);
    if (raw) {
      try {
        var st = JSON.parse(raw);
        if (st && st.v === STATE_VERSION && Array.isArray(st.users)) { S = st; savedJson = raw; return true; }
      } catch (e) { /* reseed */ }
    }
    return false;
  }
  function ready() {
    if (S) return;
    content(); gd();
    if (!load()) { seed(); }
  }

  function audit(user, action, detail) {
    S.audit.push({id: nextId("audit"), at: now(), user_id: user ? user.id : null, username: user ? user.username : null,
                  action: action, detail: detail || {}, ip: DEMO_IP});
    if (S.audit.length > AUDIT_CAP) S.audit.splice(0, S.audit.length - AUDIT_CAP);
  }
  function notify(uid, kind, text, link) {
    S.notifs.push({id: nextId("notifs"), user_id: uid, kind: kind, text: text, link: link || "", created_at: now(), read_at: null});
    if (S.notifs.length > NOTIF_CAP) S.notifs.splice(0, S.notifs.length - NOTIF_CAP);
  }
  function setting(k, dflt) { return has(S.settings, k) ? clone(S.settings[k]) : dflt; }

  function userById(id) { for (var i = 0; i < S.users.length; i++) if (S.users[i].id === id) return S.users[i]; return null; }
  function userByName(n) {
    var l = asciiLower(n);
    for (var i = 0; i < S.users.length; i++) if (asciiLower(S.users[i].username) === l) return S.users[i];
    return null;
  }
  function subById(id) { for (var i = 0; i < S.subs.length; i++) if (S.subs[i].id === id) return S.subs[i]; return null; }
  function targetById(id) { for (var i = 0; i < S.targets.length; i++) if (S.targets[i].id === id) return S.targets[i]; return null; }
  function runById(id) { for (var i = 0; i < S.runs.length; i++) if (S.runs[i].id === id) return S.runs[i]; return null; }
  function drillById(id) { for (var i = 0; i < S.drills.length; i++) if (S.drills[i].id === id) return S.drills[i]; return null; }
  function statusRow(uid, tid) { for (var i = 0; i < S.status.length; i++) { var r = S.status[i]; if (r.user_id === uid && r.task_id === tid) return r; } return null; }
  function isManager(u) { return u.role === "admin"; }
  /* who hears about a trainee's work: the manager (every active admin account, normally one) */
  function managerIds() { return S.users.filter(function (u) { return u.role === "admin" && u.active; }).map(function (u) { return u.id; }); }
  function publicUser(u, manager) {
    var keys = ["id", "username", "display_name", "role", "start_date", "note", "active", "created_at", "last_seen"];
    var o = {};
    keys.forEach(function (k) { if (manager || k !== "note") o[k] = u[k] === undefined ? null : u[k]; });
    return o;
  }
  function getUser(uid) { var u = userById(uid); need(u, "אין משתמש כזה", 404); return u; }
  function getTrainee(uid) { var u = getUser(uid); need(u.role === "trainee", "המשתמש אינו נחפף", 404); return u; }
  var MIN_PASSWORD = 3;
  function passwordProblem(pw) {
    if (!isStr(pw) || Array.from(pw).length < MIN_PASSWORD) return "סיסמה צריכה להיות באורך " + MIN_PASSWORD + " תווים לפחות";
    if (Array.from(pw).length > 200) return "הסיסמה ארוכה מדי (עד 200 תווים)";
    return null;
  }
  /* a password the manager typed (for a new trainee or a reset) */
  function newPassword(v) {
    need(isStr(v), "צריך להקליד סיסמה");
    var prob = passwordProblem(v);
    need(!prob, prob || "");
    return v;
  }

  /* ---------------------------------------------------------------- session */
  function sessionUser() {
    var n = lsGet(SESSION_KEY);
    if (!n) return null;
    var u = userByName(n);
    return u && u.active ? u : null;
  }
  function setSession(u) { lsSet(SESSION_KEY, u.username); }
  function dropSessionsOf(uid) { var u = sessionUser(); if (u && u.id === uid) lsDel(SESSION_KEY); }

  /* ================================================================ routes (same order and rules as api.py) */
  var ROUTES = [];
  function route(method, pattern, fn, opts) {
    opts = opts || {};
    var names = [];
    var rx = new RegExp("^" + pattern.replace(/:(\w+)/g, function (m, n) { names.push(n); return "([^/]+)"; }) + "$");
    ROUTES.push({method: method, rx: rx, names: names, fn: fn, auth: opts.auth !== false, roles: opts.roles || null, name: opts.name || ""});
  }

  /* ---------- auth ---------- */
  route("POST", "/api/login", function (req) {
    var b = req.json();
    var username = s(get(b, "username"), 64), password = get(b, "password") || "";
    var u = null;
    S.users.forEach(function (x) { if (!u && x.active && asciiLower(x.username) === asciiLower(username)) u = x; });
    if (!u || password !== u.pw) {
      audit(null, "login.fail", {username: username});
      commit();   // the failed attempt is logged even though the request fails
      throw new HttpError(401, "שם משתמש או סיסמה שגויים");
    }
    var out = {user: publicUser(u, isManager(u))};
    u.last_seen = now();
    audit(u, "login", {});
    setSession(u);
    return out;
  }, {auth: false});

  route("POST", "/api/logout", function () { lsDel(SESSION_KEY); return {ok: true}; }, {name: "logout"});

  route("GET", "/api/me", function (req) {
    var u = req.user;
    var unread = S.notifs.filter(function (n) { return n.user_id === u.id && n.read_at === null; }).length;
    var out = {user: publicUser(u, isManager(u)), unread: unread, title: APP_TITLE, content: setting("content_info", {})};
    if (!isManager(u)) out.waiting = traineeFixes(u).length + replyRows(u).length;
    if (isManager(u)) { out.pending = queueRows().length; out.replies = replyRows(u).length; out.gameday_apply = true; }
    return out;
  }, {name: "me"});

  route("POST", "/api/me/password", function (req) {
    var b = req.json();
    var cur = get(b, "current") || "", nw = get(b, "new") || "";
    need(isStr(cur) && isStr(nw), "סיסמה צריכה להיות טקסט");
    var u = req.user;
    need(cur === u.pw, "הסיסמה הנוכחית שגויה");
    var prob = passwordProblem(nw);
    need(!prob, prob || "");
    need(nw !== cur, "הסיסמה החדשה צריכה להיות שונה מהנוכחית");
    u.pw = nw;
    audit(u, "password.change", {});
    return {ok: true};
  }, {name: "change_password"});

  /* ---------- exams: a chapter after an exam stays locked until the manager approves the exam ---------- */

  /* plan order (api.exams_for / api.chapter_locks): week first (no week = 9999), then the chapter's place on the page;
     a chapter may sit late on the page but in an early week */
  function planKey(week, ord) { return [week === null || week === undefined ? 9999 : week, ord]; }
  function planBefore(a, b) { return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]); }

  /* every exam task in plan order, with this trainee's status on it (ORDER BY COALESCE(c.week, 9999), c.ord, t.ord) */
  function examsFor(uid) {
    var cc = content(), rows = [];
    cc.chapters.forEach(function (c) {
      cc.byChapter[c.id].forEach(function (t) {
        if ((t.kind || "task") !== "exam") return;
        var st = statusRow(uid, t.id);
        rows.push({id: t.id, title: t.title, chapter_id: c.id, chapter_ord: c.ord, chapter_week: c.week === undefined ? null : c.week,
                   chapter_title: c.title, status: st ? st.status : null, passed: !!st && st.status === "approved", _tord: t.ord});
      });
    });
    rows.sort(function (a, b) {
      var ka = planKey(a.chapter_week, a.chapter_ord), kb = planKey(b.chapter_week, b.chapter_ord);
      return ka[0] - kb[0] || ka[1] - kb[1] || a._tord - b._tord;
    });
    rows.forEach(function (r) { delete r._tord; });
    return rows;
  }
  /* {chapter_id: lock} for the chapters this trainee may not open yet (api.chapter_locks): a chapter of the weekly plan
     that comes after an exam's chapter (plan order: week, then ord) is locked while that exam is not approved. An exam
     chapter may hold several parts; the lock names the earliest exam chapter that still holds the trainee back, and its
     first part that still needs sending (or, once all are sent, its first part waiting for the manager). Library
     chapters (no week) never lock. */
  function chapterLocks(uid, exams) {
    exams = exams || examsFor(uid);
    var pending = exams.filter(function (e) { return !e.passed; });
    if (!pending.length) return {};
    var out = {};
    content().chapters.filter(function (ch) { return ch.week !== null && ch.week !== undefined; })
      .sort(function (a, b) { return a.week - b.week || a.ord - b.ord; })
      .forEach(function (ch) {
        var kc = planKey(ch.week, ch.ord);
        var before = pending.filter(function (e) { return planBefore(planKey(e.chapter_week, e.chapter_ord), kc); });
        if (!before.length) return;
        var parts = before.filter(function (e) { return e.chapter_id === before[0].chapter_id; });
        var gate = parts.filter(function (e) { return e.status !== "submitted" && e.status !== "approved"; })[0] || parts[0];
        out[ch.id] = {exam_id: gate.id, exam_title: gate.title, exam_chapter: gate.chapter_id,
                      exam_chapter_title: gate.chapter_title, exam_parts: parts.length, exam_status: gate.status};
      });
    return out;
  }
  /* api.review: SELECT COUNT(*) of the chapter's exam tasks whose status for this trainee is not 'approved' */
  function examPartsLeft(uid, chapterId) {
    return (content().byChapter[chapterId] || []).filter(function (t) {
      if ((t.kind || "task") !== "exam") return false;
      var st = statusRow(uid, t.id);
      return !st || st.status !== "approved";
    }).length;
  }
  function lockMessage(lock) {
    var n = has(lock, "exam_parts") ? lock.exam_parts : 1;
    if (n > 1) {
      var msg = "הפרק עדיין נעול. הוא נפתח אחרי שהחופף מאשר את " + n + " החלקים של \"" + lock.exam_chapter_title + "\". ";
      if (lock.exam_status === "submitted") return msg + "כל החלקים הוגשו ומחכים לחופף.";
      return msg + "החלק הבא להגשה: \"" + lock.exam_title + "\".";
    }
    return "הפרק עדיין נעול. הוא נפתח אחרי שהחופף מאשר את הבוחן \"" + lock.exam_title + "\".";
  }
  /* a GameDay drill the manager started for this trainee opens its task (and the chapter it sits in), whatever the exams say */
  function drillOpens(uid, chapterId, taskId) {
    return S.drills.some(function (d) {
      if (d.trainee_id !== uid || d.started_at === null || d.state === "closed") return false;
      if (taskId) return d.task_id === taskId;
      var t = content().task[d.task_id];
      return !!t && t.chapter_id === chapterId;
    });
  }
  /* 403 when a trainee reaches into a chapter that an exam still locks */
  function needOpen(user, chapterId, taskId) {
    if (isManager(user)) return;
    var lock = chapterLocks(user.id)[chapterId];
    if (lock && !drillOpens(user.id, chapterId, taskId))
      throw new HttpError(403, lockMessage(lock), {locked: true, exam: {id: lock.exam_id, title: lock.exam_title, chapter_id: lock.exam_chapter}});
  }
  function examSummary(exams) {
    return exams.map(function (e) { return {id: e.id, title: e.title, chapter_id: e.chapter_id, chapter_title: e.chapter_title, status: e.status, passed: e.passed}; });
  }

  /* ---------- content ---------- */
  function outlineData() {
    var cc = content();
    var weeks = cc.weeks.map(function (w) { return {ord: w.ord, label: w.label, descr: w.descr}; });
    var chapters = cc.chapters.map(function (c) {
      return {id: c.id, ord: c.ord, part: c.part, title: c.title, week: c.week === undefined ? null : c.week,
              minutes: c.minutes === undefined ? null : c.minutes, tasks: cc.byChapter[c.id].length};
    });
    return {weeks: weeks, chapters: chapters};
  }
  function readsOf(uid) { return S.reads.filter(function (r) { return r.user_id === uid; }); }

  route("GET", "/api/outline", function (req) {
    var o = outlineData(), out = {weeks: o.weeks, chapters: o.chapters}, uid = req.user.id;
    if (req.user.role === "trainee" || req.query.user) {
      if (req.query.user) { need(isManager(req.user), "אין הרשאה", 403); uid = pyInt(req.query.user); }
      out.reads = readsOf(uid).map(function (r) { return r.chapter_id; });
      out.status = {};
      S.status.forEach(function (r) { if (r.user_id === uid) out.status[r.task_id] = r.status; });
      out.current_part = progress(uid).current_part;
      var exams = examsFor(uid);
      out.locked = chapterLocks(uid, exams);
      out.exams = examSummary(exams);
    }
    return out;
  });

  function taskView(t, user, forUid) {
    var staff = isManager(user);
    var v = {id: t.id, chapter_id: t.chapter_id, level: t.level, title: t.title, kind: t.kind || "task", body_html: t.body_html,
             hints: clone(t.hints || []), mode: t.mode === undefined ? null : t.mode};
    if (staff) { v.mentor_html = t.mentor_html || ""; v.scenario = t.scenario === undefined ? null : t.scenario; }
    var uid = forUid || (!staff ? user.id : null);
    if (uid) {
      var st = statusRow(uid, t.id);
      v.status = st ? st.status : null;
      v.hints_opened = S.hints.filter(function (h) { return h.user_id === uid && h.task_id === t.id; })
        .map(function (h) { return h.hint_no; }).sort(function (a, b) { return a - b; });
      v.submissions = S.subs.filter(function (x) { return x.user_id === uid && x.task_id === t.id; })
        .sort(function (a, b) { return b.id - a.id; }).map(function (x) { return pick(x, ["id", "status", "created_at", "reviewed_at"]); });
    }
    if (!staff) {
      /* a trainee gets a hint's text only once they open it */
      var opened = v.hints_opened || [];
      v.hints = v.hints.map(function (h, i) { return {label: h.label === undefined ? null : h.label, html: opened.indexOf(i) >= 0 ? (h.html === undefined ? null : h.html) : null}; });
    }
    return v;
  }

  route("GET", "/api/chapter/:cid", function (req, p) {
    var cc = content(), c = cc.ch[p.cid];
    need(c, "אין פרק כזה", 404);
    var forUid = null;
    if (req.query.user && isManager(req.user)) forUid = getTrainee(pyInt(req.query.user)).id;
    var uid = forUid || (req.user.role === "trainee" ? req.user.id : null);
    var locks = uid ? chapterLocks(uid) : {};
    if (!isManager(req.user) && has(locks, c.id)) needOpen(req.user, c.id);
    var tasks = cc.byChapter[c.id].map(function (t) { return taskView(t, req.user, forUid); });
    /* previous and next follow the plan order (week, then ord), as in the real app */
    var plan = cc.chapters.slice().sort(function (a, b) { return ((a.week || 9999) - (b.week || 9999)) || (a.ord - b.ord); });
    var at = plan.indexOf(c), prev = at > 0 ? plan[at - 1] : null, nxt = plan[at + 1] || null;
    function nb(x) { return x && {id: x.id, title: x.title, locked: has(locks, x.id)}; }
    var read = !!(uid && S.reads.some(function (r) { return r.user_id === uid && r.chapter_id === c.id; }));
    var out = {chapter: chapterRow(c), tasks: tasks, prev: nb(prev), next: nb(nxt), read: read};
    if (forUid && has(locks, c.id)) out.locked_for_trainee = locks[c.id];   // the manager sees the chapter, and that the trainee can't yet
    return out;
  });

  route("GET", "/api/task/:tid", function (req, p) {
    var t = content().task[p.tid];
    need(t, "אין משימה כזו", 404);
    needOpen(req.user, t.chapter_id, t.id);
    var forUid = null;
    if (req.query.user && isManager(req.user)) forUid = getTrainee(pyInt(req.query.user)).id;
    var v = taskView(t, req.user, forUid);
    v.chapter_title = content().ch[t.chapter_id].title;
    return v;
  });

  route("GET", "/api/search", function (req) {
    var term = s(req.query.q, 80);
    need(term.length >= 2, "צריך לפחות 2 תווים");
    var needle = asciiLower(term.replace(/[%_]/g, ""));
    var cc = content(), out = [], tasks = [];
    /* a trainee's search never reaches into chapters an exam still locks: not their text, not their tasks */
    var hidden = req.user.role === "trainee" ? chapterLocks(req.user.id) : {};
    cc.chapters.forEach(function (c) {
      if (out.length >= 40 || has(hidden, c.id)) return;
      if (asciiLower(c.title).indexOf(needle) < 0 && asciiLower(c.html).indexOf(needle) < 0) return;
      var plain = plainText(c), i = asciiLower(plain).indexOf(asciiLower(term));
      out.push({id: c.id, title: c.title, part: c.part, snippet: i >= 0 ? plain.slice(Math.max(0, i - 60), i + 100) : ""});
    });
    cc.tasks.forEach(function (t) {
      if (tasks.length >= 20 || has(hidden, t.chapter_id)) return;
      if (asciiLower(t.title).indexOf(needle) >= 0 || asciiLower(t.body_html).indexOf(needle) >= 0)
        tasks.push({id: t.id, chapter_id: t.chapter_id, title: t.title});
    });
    return {chapters: out, tasks: tasks};
  });

  /* ---------- trainee actions ---------- */
  function setStatus(uid, tid, status, onlyIfAbsent) {
    var cur = statusRow(uid, tid);
    if (cur && onlyIfAbsent) return;
    if (cur) { cur.status = status; cur.updated_at = now(); }
    else S.status.push({user_id: uid, task_id: tid, status: status, updated_at: now()});
  }

  route("POST", "/api/my/read/:cid", function (req, p) {
    need(content().ch[p.cid], "אין פרק כזה", 404);
    needOpen(req.user, p.cid);
    var b = req.json(), done = has(b, "read") ? b.read : true, uid = req.user.id;
    var i = -1;
    S.reads.forEach(function (r, k) { if (r.user_id === uid && r.chapter_id === p.cid) i = k; });
    if (T(done)) { if (i < 0) S.reads.push({user_id: uid, chapter_id: p.cid, read_at: now()}); }
    else if (i >= 0) S.reads.splice(i, 1);
    return {ok: true, read: T(done)};
  }, {roles: ["trainee"]});

  route("POST", "/api/my/task/:tid/start", function (req, p) {
    var t = content().task[p.tid];
    need(t, "אין משימה כזו", 404);
    needOpen(req.user, t.chapter_id, p.tid);
    setStatus(req.user.id, p.tid, "in_progress", true);
    return {ok: true};
  }, {roles: ["trainee"]});

  route("POST", "/api/my/task/:tid/hint/:n", function (req, p) {
    var t = content().task[p.tid];
    need(t, "אין משימה כזו", 404);
    needOpen(req.user, t.chapter_id, p.tid);
    var n = isdigit(p.n) ? parseInt(p.n, 10) : -1, hints = t.hints || [];
    need(n >= 0 && n < hints.length, "אין רמז כזה");
    var uid = req.user.id;
    if (!S.hints.some(function (h) { return h.user_id === uid && h.task_id === t.id && h.hint_no === n; }))
      S.hints.push({user_id: uid, task_id: t.id, hint_no: n, opened_at: now()});
    setStatus(uid, t.id, "in_progress", true);
    return {ok: true, html: hints[n].html || ""};
  }, {roles: ["trainee"]});

  /* the demo keeps attachments in the browser: each file's body is its own localStorage key, as a data URL,
     and a file bigger than this is refused with a Hebrew message (the installed system takes up to MAX_UPLOAD_MB) */
  function checkFiles(files) {
    need(Array.isArray(files) && files.length <= MAX_FILES, "אפשר לצרף עד " + MAX_FILES + " קבצים");
    return files.map(function (f) {
      need(isDict(f), "קובץ מצורף לא תקין");
      var name = s(get(f, "name"), 120).replace(SAFE_NAME, "_").replace(/^[ .]+|[ .]+$/g, "") || "file";
      var raw = get(f, "data");
      need(isStr(raw) && raw, "הקובץ " + name + " ריק");
      var size = b64Size(raw);
      need(size >= 0, "קובץ פגום: " + name);
      need(size <= MAX_UPLOAD_MB * 1024 * 1024, "הקובץ " + name + " גדול מ-" + MAX_UPLOAD_MB + " MB");
      need(size > 0, "הקובץ " + name + " ריק");
      need(size <= DEMO_MAX_FILE, "בהדגמה אפשר לצרף קבצים עד " + (DEMO_MAX_FILE / 1024) + " KB, והקובץ " + name +
           " גדול יותר. במערכת המותקנת אפשר עד " + MAX_UPLOAD_MB + " MB.", 413);
      var mime = s(get(f, "mime"), 100).toLowerCase();
      if (!MIME.test(mime)) mime = "application/octet-stream";
      return {name: name, mime: mime, size: size, data: raw};
    });
  }
  /* api._save_files: every key written goes into req.written, so a failed request removes them (api._cleanup) */
  function saveFiles(req, subId, files, commentId) {
    files.forEach(function (f) {
      var id = nextId("files"), key = FILE_KEY + id;
      req.written.push(key);
      if (!fileSet(key, "data:" + f.mime + ";base64," + f.data))
        throw new HttpError(413, "אין מספיק מקום בדפדפן לשמור את הקובץ " + f.name + ". אפשר לאפס את ההדגמה (בסרגל למטה) ולנסות שוב.");
      S.files.push({id: id, submission_id: subId, name: f.name, mime: f.mime, size: f.size, comment_id: commentId || null});
    });
  }

  route("POST", "/api/submissions", function (req) {
    var b = req.json();
    var tid = s(get(b, "task_id"), 80), t = content().task[tid];
    need(t, "אין משימה כזו", 404);
    needOpen(req.user, t.chapter_id, tid);
    var body = textField(get(b, "body"), "התשובה");
    var files = checkFiles(get(b, "files") || []);
    need(body || files.length, "צריך לכתוב תשובה או לצרף קובץ");
    need(body.length <= 50000, "התשובה ארוכה מדי (עד 50,000 תווים)");
    var u = req.user, st = statusRow(u.id, tid);
    need(!st || st.status !== "approved", "המשימה כבר אושרה. אפשר להוסיף הערה בהגשה הקיימת.");
    var sid = nextId("subs");
    S.subs.push({id: sid, user_id: u.id, task_id: tid, body: body, status: "pending", created_at: now(), reviewed_by: null, reviewed_at: null, score: null});
    saveFiles(req, sid, files);
    setStatus(u.id, tid, "submitted");
    var what = (t.kind || "task") === "exam" ? "בוחן להגשה" : "הגשה חדשה";
    managerIds().forEach(function (mid) { notify(mid, "submission", what + " מ" + u.display_name + ": " + t.title, "#/review/" + sid); });
    audit(u, "submission.create", {id: sid, task: tid, files: files.length});
    markSeen(u.id, sid);
    return {id: sid};
  }, {roles: ["trainee"]});

  function subAccess(req, sid) {
    var sub = subById(sid);
    need(sub, "אין הגשה כזו", 404);
    if (req.user.role === "trainee") need(sub.user_id === req.user.id, "אין הגשה כזו", 404);
    return sub;
  }
  function seenAt(uid, sid) {
    for (var i = 0; i < S.seen.length; i++) if (S.seen[i].user_id === uid && S.seen[i].submission_id === sid) return S.seen[i].seen_at;
    return 0;
  }
  function markSeen(uid, sid) {
    for (var i = 0; i < S.seen.length; i++) if (S.seen[i].user_id === uid && S.seen[i].submission_id === sid) { S.seen[i].seen_at = now(); return; }
    S.seen.push({user_id: uid, submission_id: sid, seen_at: now()});
  }
  function commentsOf(sid) { return S.comments.filter(function (c) { return c.submission_id === sid; }).sort(function (a, b) { return a.id - b.id; }); }
  /* a note on a part of the answer that nobody marked as handled */
  function isOpenNote(c) { return c.quote !== null && c.quote !== undefined && (c.parent_id === null || c.parent_id === undefined) && !c.resolved_at; }
  /* api.sub_counts: what on this submission is new for the viewer (written by the other side since the last visit) */
  function unreadFor(sub, viewer) {
    var seen = seenAt(viewer.id, sub.id);
    return commentsOf(sub.id).filter(function (c) {
      var a = userById(c.author_id);
      if (!a || c.created_at <= seen) return false;
      return viewer.role === "trainee" ? a.role !== "trainee" : a.role === "trainee";
    }).length;
  }
  function fileRow(f) { return pick(f, ["id", "name", "mime", "size"]); }
  function subFull(sub, viewer) {
    var t = content().task[sub.task_id], u = userById(sub.user_id);
    var o = pick(sub, ["id", "user_id", "task_id", "body", "status", "created_at", "reviewed_by", "reviewed_at", "score"]);
    o.task = t ? {id: t.id, title: t.title, chapter_id: t.chapter_id, level: t.level, kind: t.kind || "task"} : {id: sub.task_id, title: "(משימה שהוסרה מהתוכן)"};
    o.trainee = u ? {id: u.id, display_name: u.display_name, username: u.username} : null;
    var mine = S.files.filter(function (f) { return f.submission_id === sub.id; });
    o.files = mine.filter(function (f) { return !f.comment_id; }).map(fileRow);
    o.comments = commentsOf(sub.id).filter(function (c) { return userById(c.author_id); }).map(function (c) {
      var a = userById(c.author_id);
      return {id: c.id, body: c.body, kind: c.kind, created_at: c.created_at, quote: c.quote === undefined ? null : c.quote,
              anchor_start: c.anchor_start === undefined ? null : c.anchor_start, anchor_end: c.anchor_end === undefined ? null : c.anchor_end,
              parent_id: c.parent_id === undefined ? null : c.parent_id, resolved_at: c.resolved_at || null,
              author: a.display_name, author_role: a.role, author_id: c.author_id,
              files: mine.filter(function (f) { return f.comment_id === c.id; }).map(fileRow)};
    });
    o.open_notes = o.comments.filter(isOpenNote).length;
    o.versions = S.subs.filter(function (x) { return x.user_id === sub.user_id && x.task_id === sub.task_id; })
      .sort(function (a, b) { return a.id - b.id; }).map(function (x) { return pick(x, ["id", "status", "created_at"]); });
    if (viewer) o.unread = unreadFor(sub, viewer);
    if (sub.reviewed_by) { var r = userById(sub.reviewed_by); o.reviewer = r ? r.display_name : null; }
    return o;
  }

  route("GET", "/api/submissions/:sid", function (req, p) {
    var sub = subAccess(req, intId(p.sid)), out = subFull(sub, req.user);
    out.seen_before = seenAt(req.user.id, sub.id);   // the page marks what arrived since the last visit
    markSeen(req.user.id, sub.id);
    req.dirty = true;
    return out;
  });

  route("GET", "/api/submissions", function (req) {
    var rows = S.subs.slice();
    if (req.user.role === "trainee") rows = rows.filter(function (x) { return x.user_id === req.user.id; });
    else if (req.query.user) { var uid = pyInt(req.query.user); rows = rows.filter(function (x) { return x.user_id === uid; }); }
    if (req.query.task) rows = rows.filter(function (x) { return x.task_id === req.query.task; });
    rows.sort(function (a, b) { return b.id - a.id; });
    return {items: rows.slice(0, 200).map(function (x) { return subFull(x, req.user); })};
  });

  function taskTitle(tid) { var t = content().task[tid]; return t ? t.title : tid; }

  /* api._anchor: a note on a part of the answer, the quoted text and where it sits in the answer */
  function anchor(sub, b) {
    var quote = get(b, "quote");
    if (quote === null || quote === "") return [null, null, null];
    need(isStr(quote) && quote.length <= 3000, "הקטע המסומן ארוך מדי");
    var start = get(b, "start"), end = get(b, "end");
    var okInts = isInt(start) && isInt(end);
    need(okInts && start >= 0 && start < end && end <= sub.body.length && sub.body.slice(start, end) === quote,
         "הקטע המסומן לא נמצא בתשובה. מסמנים אותו שוב.");
    return [quote, start, end];
  }
  function addComment(req, sub, u, body, kind, files, quote, start, end, parent) {
    var cid = nextId("comments");
    S.comments.push({id: cid, submission_id: sub.id, author_id: u.id, body: body, kind: kind, created_at: now(),
                     quote: quote === undefined ? null : quote, anchor_start: start === undefined ? null : start, anchor_end: end === undefined ? null : end,
                     parent_id: parent === undefined ? null : parent, resolved_at: null, resolved_by: null});
    if (files && files.length) saveFiles(req, sub.id, files, cid);
    return cid;
  }

  route("POST", "/api/submissions/:sid/comments", function (req, p) {
    var sub = subAccess(req, intId(p.sid)), b = req.json();
    var body = textField(get(b, "body"), "ההערה");
    need(body.length <= 20000, "ההערה ארוכה מדי");
    var files = checkFiles(get(b, "files") || []);
    need(body || files.length, "ההערה ריקה");
    var u = req.user, parent = get(b, "parent_id"), q = [null, null, null];
    if (parent !== null) {
      parent = intId(parent, "התגובה");
      var pr = null;
      S.comments.forEach(function (c) { if (c.id === parent && c.submission_id === sub.id) pr = c; });
      need(pr && (pr.parent_id === null || pr.parent_id === undefined), "אין הערה כזו בהגשה", 404);
    } else {
      q = anchor(sub, b);
      need(body || !q[0], "כותבים מה להעיר על הקטע המסומן");
    }
    var title = taskTitle(sub.task_id);
    var cid = addComment(req, sub, u, body, "comment", files, q[0], q[1], q[2], parent);
    if (u.role === "trainee") {
      var what = parent !== null ? "תשובה להערה" : "תגובה חדשה";
      managerIds().forEach(function (mid) { notify(mid, "comment", what + " מ" + u.display_name + " על " + title, "#/review/" + sub.id); });
    } else {
      var w = q[0] ? "הערה על קטע בתשובה שלך" : parent !== null ? "תשובה להערה שלך" : "תגובה חדשה על ההגשה שלך";
      notify(sub.user_id, "comment", w + " מ" + u.display_name + ": " + title, "#/sub/" + sub.id);
    }
    audit(u, "submission.comment", {id: sub.id, comment: cid, note: !!q[0], reply: parent !== null, files: files.length});
    markSeen(u.id, sub.id);   // your own message is not news to you
    return {ok: true, id: cid};
  });

  /* either side marks a note on the answer as handled, or opens it again */
  route("POST", "/api/comments/:cid/resolve", function (req, p) {
    var id = intId(p.cid), cm = null;
    S.comments.forEach(function (c) { if (c.id === id) cm = c; });
    need(cm && (cm.parent_id === null || cm.parent_id === undefined) && cm.quote !== null && cm.quote !== undefined, "אין הערה כזו", 404);
    var sub = subAccess(req, cm.submission_id);
    var b = req.json(), done = has(b, "resolved") ? b.resolved : true;
    need(typeof done === "boolean", "ערך לא תקין");
    cm.resolved_at = done ? now() : null;
    cm.resolved_by = done ? req.user.id : null;
    audit(req.user, "submission.note_resolve", {id: sub.id, comment: cm.id, resolved: done});
    return {ok: true};
  });

  route("POST", "/api/submissions/:sid/review", function (req, p) {
    var sub = subAccess(req, pyInt(p.sid));
    var b = req.json(), decision = get(b, "decision");
    need(decision === "approved" || decision === "needs_work", "החלטה לא תקינה");
    var text = textField(get(b, "comment"), "ההערה");
    need(text.length <= 20000, "ההערה ארוכה מדי");
    need(decision === "approved" || text, "כשמחזירים לתיקון צריך לכתוב מה לתקן");
    var score = get(b, "score");
    need(score === null || (isInt(score) && score >= 1 && score <= 5), "ציון בין 1 ל-5");
    var files = checkFiles(get(b, "files") || []);
    var u = req.user, latest = 0;
    S.subs.forEach(function (x) { if (x.user_id === sub.user_id && x.task_id === sub.task_id && x.id > latest) latest = x.id; });
    sub.status = decision; sub.reviewed_by = u.id; sub.reviewed_at = now(); sub.score = score;
    var label = decision === "approved" ? "אושרה" : "הוחזרה לתיקון";
    addComment(req, sub, u, text || "אושר", "review_" + decision, files);
    if (latest === sub.id) setStatus(sub.user_id, sub.task_id, decision);
    var tk = content().task[sub.task_id], exam = !!tk && (tk.kind || "task") === "exam", textN;
    /* parts of this exam chapter the trainee still needs approved (counted after this decision) */
    var left = tk ? examPartsLeft(sub.user_id, tk.chapter_id) : 0;
    if (exam && decision === "approved" && latest === sub.id && left)
      textN = "עברת את החלק הזה של הבוחן: " + tk.title + ". נשארו עוד " + (left === 1 ? "חלק אחד" : left + " חלקים") + " שהחופף צריך לאשר.";
    else if (exam && decision === "approved" && latest === sub.id) textN = "עברת את הבוחן: " + tk.title + ". הפרקים שאחריו נפתחו.";
    else if (exam && decision === "approved") textN = "הבוחן אושר: " + tk.title;
    else if (exam) textN = "הבוחן לא עבר הפעם: " + tk.title + ". ההערות של החופף מחכות לך, ואחרי התיקון מגישים שוב.";
    else textN = "ההגשה " + label + ": " + taskTitle(sub.task_id);
    notify(sub.user_id, "review", textN, "#/sub/" + sub.id);
    audit(u, "submission.review", {id: sub.id, decision: decision, score: score, files: files.length});
    markSeen(u.id, sub.id);
    return {ok: true};
  }, {roles: MANAGER});

  /* the real server streams the file; the demo page shows it from fileInfo() (demo.js) */
  route("GET", "/api/files/:fid", function (req, p) {
    var id = isdigit(p.fid) && p.fid.length < 18 ? parseInt(p.fid, 10) : -1, f = null;
    S.files.forEach(function (x) { if (x.id === id) f = x; });
    need(f, "אין קובץ כזה", 404);
    subAccess(req, f.submission_id);
    need(fileGet(FILE_KEY + f.id) !== null, "הקובץ חסר באחסון", 404);
    return {demo_file: true, id: f.id, name: f.name, mime: f.mime, size: f.size};
  });

  /* ---------- progress ---------- */
  /* progress per topic (a chapter's part), mirrors api.topic_progress */
  function topicProgress(o, reads, st) {
    var cc = content(), parts = [], idx = {};
    var chs = o.chapters.filter(function (c) { return c.week !== null; }).sort(function (a, b) { return a.ord - b.ord; });
    chs.forEach(function (ch) {
      var name = ch.part || "";
      if (!has(idx, name)) {
        idx[name] = parts.length;
        parts.push({part: name, first: ch.id, chapters: 0, read: 0, tasks: 0, approved: 0, submitted: 0, needs_work: 0, in_progress: 0});
      }
      var p = parts[idx[name]];
      p.chapters += 1; p.read += has(reads, ch.id) ? 1 : 0;
      cc.byChapter[ch.id].forEach(function (t) { p.tasks += 1; if (has(st, t.id)) p[st[t.id].status] += 1; });
    });
    parts.forEach(function (p) {
      var units = p.chapters + p.tasks;
      p.pct = units ? pyRound(100 * (p.read + p.approved) / units) : 0;
      p.complete = units > 0 && p.read === p.chapters && (p.approved + p.submitted) === p.tasks;
    });
    var current = null;
    chs.slice().sort(function (a, b) { return (a.week - b.week) || (a.ord - b.ord); }).some(function (ch) {
      var sent = cc.byChapter[ch.id].every(function (t) { return has(st, t.id) && (st[t.id].status === "submitted" || st[t.id].status === "approved"); });
      if (!has(reads, ch.id) || !sent) { current = ch.part || ""; return true; }
      return false;
    });
    return {parts: parts, current: current};
  }

  function progress(uid, startDate) {
    var cc = content(), o = outlineData();
    var reads = {}, st = {};
    readsOf(uid).forEach(function (r) { reads[r.chapter_id] = r.read_at; });
    S.status.forEach(function (r) { if (r.user_id === uid) st[r.task_id] = r; });
    var per = {}, order = [];
    o.weeks.forEach(function (w) {
      per[w.ord] = {week: w.ord, label: w.label, descr: w.descr, chapters: 0, read: 0, tasks: 0, approved: 0, submitted: 0, needs_work: 0, in_progress: 0};
      order.push(w.ord);
    });
    order.sort(function (a, b) { return a - b; });
    o.chapters.forEach(function (ch) {
      if (has(per, ch.week)) { per[ch.week].chapters += 1; per[ch.week].read += has(reads, ch.id) ? 1 : 0; }
    });
    cc.tasks.forEach(function (t) {
      var w = taskWeek(t);
      if (w === null || w === undefined || !has(per, w)) return;
      per[w].tasks += 1;
      if (has(st, t.id)) per[w][st[t.id].status] += 1;
    });
    var total = 0, done = 0;
    order.forEach(function (k) { var p = per[k]; total += p.chapters + p.tasks; done += p.read + p.approved; });
    total = total || 1;
    order.forEach(function (k) {
      var p = per[k], units = p.chapters + p.tasks;
      p.pct = units ? pyRound(100 * (p.read + p.approved) / units) : 0;
      p.complete = units > 0 && p.read === p.chapters && (p.approved + p.submitted) === p.tasks;
    });
    var current = null;
    for (var i = 0; i < order.length; i++) if (!per[order[i]].complete) { current = order[i]; break; }
    var expected = null;
    if (startDate && validIso(startDate)) {
      var days = daysBetween(startDate, todayIso());
      expected = days >= 0 ? Math.max(1, Math.min(order.length || 10, Math.floor(days / 7) + 1)) : 0;
    }
    var subsMax = maxOf(S.subs.filter(function (x) { return x.user_id === uid; }), function (x) { return x.created_at; });
    var hintMax = maxOf(S.hints.filter(function (x) { return x.user_id === uid; }), function (x) { return x.opened_at; });
    var last = Math.max(maxOf(Object.keys(reads), function (k) { return reads[k]; }), maxOf(Object.keys(st), function (k) { return st[k].updated_at; }), subsMax, hintMax) || null;
    var counts = {};
    ["chapters", "read", "tasks", "approved", "submitted", "needs_work", "in_progress"].forEach(function (k) {
      counts[k] = 0; order.forEach(function (w) { counts[k] += per[w][k]; });
    });
    var flag;
    if (current === null) flag = "done";
    else if (!last) flag = expected && expected > 1 ? "behind" : "not_started";
    else if (expected && current < expected) flag = "behind";
    else if (now() - last > 3 * 86400) flag = "idle";
    else flag = "on_track";
    var tp = topicProgress(o, reads, st);
    return {pct: pyRound(100 * done / total), weeks: order.map(function (k) { return per[k]; }), current_week: current,
            parts: tp.parts, current_part: tp.current, expected_week: expected, last_activity: last, flag: flag, counts: counts};
  }

  route("GET", "/api/my", function (req) {
    var u = req.user, p = progress(u.id, u.start_date), wk = p.current_week, nxt = null, cc = content();
    var exams = examsFor(u.id), locks = chapterLocks(u.id, exams);
    if (wk) {
      var readSet = {};
      readsOf(u.id).forEach(function (r) { readSet[r.chapter_id] = 1; });
      cc.chapters.some(function (c) {
        if (c.week === wk && !readSet[c.id] && !has(locks, c.id)) { nxt = {id: c.id, title: c.title, minutes: c.minutes === undefined ? null : c.minutes, part: c.part}; return true; }
        return false;
      });
      if (!nxt) {
        cc.chapters.some(function (c) {
          if (c.week !== wk || has(locks, c.id)) return false;
          return cc.byChapter[c.id].some(function (t) {
            var st = statusRow(u.id, t.id);
            if (st && (st.status === "submitted" || st.status === "approved")) return false;
            nxt = {task: {id: t.id, title: t.title, chapter_id: t.chapter_id, kind: t.kind || "task", part: c.part}}; return true;
          });
        });
      }
    }
    /* the exam that holds the trainee back right now: the one before the first locked chapter */
    var gate = null, lockedIds = Object.keys(locks);
    if (lockedIds.length) {
      var first = null;
      cc.chapters.slice().sort(function (a, b) { return ((a.week || 9999) - (b.week || 9999)) || (a.ord - b.ord); })
        .some(function (c) { if (has(locks, c.id)) { first = c.id; return true; } return false; });
      var g = locks[first];
      gate = {task_id: g.exam_id, title: g.exam_title, chapter_id: g.exam_chapter, status: g.exam_status,
              chapter_title: has(g, "exam_chapter_title") ? g.exam_chapter_title : null, parts: has(g, "exam_parts") ? g.exam_parts : 1,
              locked_chapters: lockedIds.length};
      if (!nxt && g.exam_status !== "submitted" && g.exam_status !== "approved")
        nxt = {task: {id: g.exam_id, title: g.exam_title, chapter_id: g.exam_chapter, kind: "exam"}};
    }
    if (nxt) { var nch = cc.ch[nxt.task ? nxt.task.chapter_id : nxt.id]; if (nch) p.current_part = nch.part; }
    var fixes = S.status.filter(function (r) { return r.user_id === u.id && r.status === "needs_work" && cc.task[r.task_id]; })
      .sort(function (a, b) { return b.updated_at - a.updated_at; })
      .map(function (r) { var t = cc.task[r.task_id]; return {task_id: r.task_id, title: t.title, chapter_id: t.chapter_id}; });
    var feedback = S.subs.filter(function (x) { return x.user_id === u.id && x.reviewed_at !== null; })
      .sort(function (a, b) { return b.reviewed_at - a.reviewed_at; }).slice(0, 5)
      .map(function (x) { var t = cc.task[x.task_id]; return {id: x.id, task_id: x.task_id, status: x.status, reviewed_at: x.reviewed_at, title: t ? t.title : null}; });
    var drills = S.drills.filter(function (d) { return d.trainee_id === u.id && d.state === "live"; }).sort(function (a, b) { return b.id - a.id; })
      .map(function (d) { return pick(d, ["id", "task_id", "state", "started_at"]); });
    return {progress: p, next: nxt, fixes: fixes, feedback: feedback, drills: drills, exams: examSummary(exams), gate: gate};
  }, {roles: ["trainee"]});

  /* ---------- the manager (the one חופף) ---------- */
  function latestIds() {
    var latest = {};
    S.subs.forEach(function (x) { var k = x.user_id + "|" + x.task_id; if (!latest[k] || x.id > latest[k]) latest[k] = x.id; });
    return latest;
  }
  /* submissions waiting for the manager: the latest attempt of each trainee at each task, oldest first */
  function queueRows() {
    var latest = latestIds();
    return S.subs.filter(function (x) { return x.status === "pending" && latest[x.user_id + "|" + x.task_id] === x.id && userById(x.user_id); })
      .sort(function (a, b) { return a.created_at - b.created_at; })
      .map(function (x) {
        var u = userById(x.user_id), t = content().task[x.task_id];
        return {id: x.id, user_id: x.user_id, task_id: x.task_id, created_at: x.created_at, trainee: u.display_name, title: t ? t.title : null,
                level: t ? t.level : null, kind: t ? (t.kind || "task") : null,
                files: S.files.filter(function (f) { return f.submission_id === x.id; }).length};
      });
  }
  /* api.reply_rows: submissions where the other side wrote since the viewer last opened them. For a trainee only the
     mentor's notes and messages count (a decision reaches them as a fix or as feedback); for the manager, the trainees'
     messages on submissions that are not waiting in the queue */
  function replyRows(viewer) {
    var trainee = viewer.role === "trainee";
    return S.subs.filter(function (x) { return userById(x.user_id) && (trainee ? x.user_id === viewer.id : x.status !== "pending"); })
      .map(function (x) {
        var seen = seenAt(viewer.id, x.id), cs = commentsOf(x.id), t = content().task[x.task_id];
        var unread = cs.filter(function (c) {
          var a = userById(c.author_id);
          if (!a || c.created_at <= seen) return false;
          return trainee ? a.role !== "trainee" && c.kind === "comment" : a.role === "trainee";
        }).length;
        return {id: x.id, user_id: x.user_id, task_id: x.task_id, status: x.status, trainee: userById(x.user_id).display_name,
                title: t ? t.title : null, kind: t ? (t.kind || "task") : null, unread: unread,
                last_at: cs.length ? maxOf(cs, function (c) { return c.created_at; }) : null};
      })
      .filter(function (r) { return r.unread; })
      .sort(function (a, b) { return (b.last_at || 0) - (a.last_at || 0); });
  }
  /* api.inbox for a trainee: the latest attempts returned for a fix, newest decision first, with their open notes */
  function traineeFixes(u) {
    var latest = latestIds();
    return S.subs.filter(function (x) { return x.user_id === u.id && x.status === "needs_work" && latest[x.user_id + "|" + x.task_id] === x.id; })
      .sort(function (a, b) { return (b.reviewed_at || 0) - (a.reviewed_at || 0); })
      .map(function (x) {
        var t = content().task[x.task_id];
        return {id: x.id, task_id: x.task_id, created_at: x.created_at, reviewed_at: x.reviewed_at, title: t ? t.title : null,
                kind: t ? (t.kind || "task") : null, open_notes: commentsOf(x.id).filter(isOpenNote).length};
      });
  }

  route("GET", "/api/manager/queue", function (req) { return {items: queueRows(), replies: replyRows(req.user)}; }, {roles: MANAGER});

  /* what waits for this person: for a trainee, answers to fix and new notes; for the manager, answers to check and replies */
  /* every task with its question, hints and the answer for the mentor, in course order (chapter ord, task ord) */
  route("GET", "/api/manager/answers", function () {
    var cc = content(), out = [];
    cc.chapters.forEach(function (c) {
      cc.byChapter[c.id].forEach(function (t) {
        out.push({id: t.id, chapter_id: c.id, chapter_title: c.title, part: c.part, chapter_ord: c.ord, ord: t.ord, title: t.title,
                  kind: t.kind || "task", mode: t.mode === undefined ? null : t.mode, level: t.level, body_html: t.body_html,
                  hints: clone(t.hints || []), mentor_html: t.mentor_html || ""});
      });
    });
    return {tasks: out};
  }, {roles: MANAGER});

  route("GET", "/api/inbox", function (req) {
    var u = req.user;
    if (isManager(u)) return {to_check: queueRows(), replies: replyRows(u)};
    var fixes = traineeFixes(u), ids = {};
    fixes.forEach(function (f) { ids[f.id] = 1; });
    return {fixes: fixes, replies: replyRows(u).filter(function (r) { return !ids[r.id]; })};
  });

  route("GET", "/api/manager/overview", function () {
    var trainees = S.users.filter(function (u) { return u.role === "trainee" && u.active; }).sort(byKey(function (u) { return u.display_name; }));
    var q = queueRows(), pend = {};
    q.forEach(function (r) { pend[r.user_id] = (pend[r.user_id] || 0) + 1; });
    var out = trainees.map(function (t) {
      var p = progress(t.id, t.start_date), exams = examsFor(t.id);
      return {user: publicUser(t, true), pct: p.pct, flag: p.flag,
              current_week: p.current_week, current_part: p.current_part, expected_week: p.expected_week, last_activity: p.last_activity, counts: p.counts,
              pending: pend[t.id] || 0, live_drills: S.drills.filter(function (d) { return d.trainee_id === t.id && d.state === "live"; }).length,
              exams: {passed: exams.filter(function (e) { return e.passed; }).length, total: exams.length,
                      waiting: exams.filter(function (e) { return e.status === "submitted"; }).length},
              weeks: p.weeks.map(function (w) { return {week: w.week, pct: w.pct, complete: w.complete}; })};
    });
    return {trainees: out, queue: q.length, faults: S.faults.length};
  }, {roles: MANAGER});

  function drillRow(d) {
    var t = content().task[d.task_id];
    var o = pick(d, ["id", "trainee_id", "mentor_id", "task_id", "scenario", "target_id", "state", "created_at", "started_at", "ended_at", "outcome"]);
    o.params = JSON.stringify(d.params || {});   // a raw column in the real "SELECT d.*"
    o.title = t ? t.title : null;
    return o;
  }

  route("GET", "/api/manager/trainee/:uid", function (req, p) {
    var t = getTrainee(pyInt(p.uid)), pr = progress(t.id, t.start_date), cc = content();
    var subs = S.subs.filter(function (x) { return x.user_id === t.id; }).sort(function (a, b) { return b.id - a.id; }).map(function (x) {
      var tk = cc.task[x.task_id], o = pick(x, ["id", "task_id", "status", "created_at", "reviewed_at", "score"]);
      o.title = tk ? tk.title : null; o.level = tk ? tk.level : null; o.kind = tk ? (tk.kind || "task") : null; return o;
    });
    var hints = S.hints.filter(function (h) { return h.user_id === t.id; }).sort(function (a, b) { return b.opened_at - a.opened_at; }).slice(0, 50).map(function (h) {
      var tk = cc.task[h.task_id]; return {task_id: h.task_id, hint_no: h.hint_no, opened_at: h.opened_at, title: tk ? tk.title : null};
    });
    var drills = S.drills.filter(function (d) { return d.trainee_id === t.id; }).sort(function (a, b) { return b.id - a.id; }).map(drillRow);
    var reads = readsOf(t.id).filter(function (r) { return cc.ch[r.chapter_id]; }).sort(function (a, b) { return b.read_at - a.read_at; }).slice(0, 30)
      .map(function (r) { return {chapter_id: r.chapter_id, read_at: r.read_at, title: cc.ch[r.chapter_id].title}; });
    var exams = examsFor(t.id), locks = chapterLocks(t.id, exams), ex = examSummary(exams);
    ex.forEach(function (e) {   // how many chapters each exam still holds closed for this trainee
      e.locks = Object.keys(locks).filter(function (k) { return locks[k].exam_id === e.id; }).length;
    });
    return {user: publicUser(t, true), progress: pr, submissions: subs, hints: hints,
            drills: drills, reads: reads, exams: ex, locked_chapters: Object.keys(locks).length};
  }, {roles: MANAGER});

  route("PATCH", "/api/manager/trainee/:uid", function (req, p) {
    var t = getTrainee(pyInt(p.uid)), b = req.json(), upd = {};
    if (has(b, "start_date")) upd.start_date = parseDate(b.start_date);
    if (has(b, "note")) upd.note = s(b.note, 4000);
    need(Object.keys(upd).length, "אין מה לעדכן");
    Object.keys(upd).forEach(function (k) { t[k] = upd[k]; });
    audit(req.user, "trainee.update", {id: t.id, fields: Object.keys(b).filter(function (k) { return k === "start_date" || k === "note"; })});
    return {ok: true};
  }, {roles: MANAGER});

  route("GET", "/api/activity", function () {
    var lim = 60, items = [], cc = content();
    S.subs.slice().sort(function (a, b) { return b.id - a.id; }).filter(function (x) { return userById(x.user_id); }).slice(0, lim).forEach(function (x) {
      var t = cc.task[x.task_id];
      items.push({at: x.created_at, kind: "submission", who: userById(x.user_id).display_name, text: "הגשה: " + (t ? t.title : x.task_id), link: "#/review/" + x.id});
    });
    S.comments.slice().sort(function (a, b) { return b.id - a.id; }).filter(function (c) { var sb = subById(c.submission_id); return userById(c.author_id) && sb && userById(sb.user_id); })
      .slice(0, lim).forEach(function (c) {
        var sb = subById(c.submission_id), who = userById(c.author_id).display_name, trainee = userById(sb.user_id).display_name, t = cc.task[sb.task_id];
        var map = {review_approved: "אישור ההגשה של %s", review_needs_work: "החזרה לתיקון להגשה של %s"};
        var what = map[c.kind] || "תגובה על ההגשה של %s";
        what = who === trainee && !map[c.kind] ? "תגובה על ההגשה" : what.replace("%s", trainee);
        items.push({at: c.created_at, kind: c.kind, who: who, text: what + (t ? ": " + t.title : ""), link: "#/review/" + c.submission_id});
      });
    S.reads.filter(function (r) { return userById(r.user_id) && cc.ch[r.chapter_id]; }).sort(function (a, b) { return b.read_at - a.read_at; }).slice(0, lim).forEach(function (r) {
      items.push({at: r.read_at, kind: "read", who: userById(r.user_id).display_name, text: "סיום קריאה: " + cc.ch[r.chapter_id].title, link: "#/ch/" + r.chapter_id});
    });
    items.sort(function (a, b) { return b.at - a.at; });   // Array.prototype.sort is stable, like Python's
    return {items: items.slice(0, lim)};
  }, {roles: MANAGER});

  /* ---------- notifications ---------- */
  route("GET", "/api/notifications", function (req) {
    return {items: S.notifs.filter(function (n) { return n.user_id === req.user.id; }).sort(function (a, b) { return b.id - a.id; }).slice(0, 50).map(clone)};
  });

  route("POST", "/api/notifications/read", function (req) {
    var ids = get(req.json(), "ids");
    need(ids === null || Array.isArray(ids), "ids צריך להיות רשימה");
    var uid = req.user.id, t = now();
    if (T(ids)) {
      ids = ids.filter(function (i) { return typeof i !== "boolean" && i !== null && typeof i !== "object" && isdigit(String(i)) && String(i).length < 18; })
        .map(function (i) { return parseInt(String(i), 10); }).slice(0, 200);
      S.notifs.forEach(function (n) { if (n.user_id === uid && n.read_at === null && ids.indexOf(n.id) >= 0) n.read_at = t; });
    } else S.notifs.forEach(function (n) { if (n.user_id === uid && n.read_at === null) n.read_at = t; });
    return {ok: true};
  });

  /* ---------- users ---------- */
  var USERNAME = /^[A-Za-z0-9._-]{2,40}$/;
  var ROLE_ORDER = function (u) { return u.role; };

  /* the manager account(s) and the trainees */
  route("GET", "/api/users", function () {
    var rows = S.users.filter(function (u) { return u.role === "admin" || u.role === "trainee"; }).sort(function (a, b) {
      var x = ROLE_ORDER(a), y = ROLE_ORDER(b);
      if (x !== y) return x < y ? -1 : 1;
      return a.display_name < b.display_name ? -1 : a.display_name > b.display_name ? 1 : 0;
    });
    return {items: rows.map(function (r) { return publicUser(r, true); })};
  }, {roles: MANAGER});

  /* a new trainee; the manager types the password, and nobody is asked to change it at first login */
  route("POST", "/api/users", function (req) {
    var b = req.json();
    var username = s(get(b, "username"), 40), name = s(get(b, "display_name"), 80);
    need((has(b, "role") ? b.role : "trainee") === "trainee", "אפשר לפתוח רק חשבונות של נחפפים");
    need(USERNAME.test(username), "שם משתמש: 2-40 תווים באנגלית, ספרות, נקודה, מקף או קו תחתון");
    need(name, "צריך שם תצוגה");
    var pw = newPassword(get(b, "password"));
    need(!userByName(username), "שם המשתמש תפוס");
    var startDate = parseDate(get(b, "start_date")), uid = nextId("users");
    S.users.push({id: uid, username: username, display_name: name, role: "trainee", pw: pw, active: 1,
                  start_date: startDate, note: s(get(b, "note"), 4000), created_at: now(), last_seen: null});
    audit(req.user, "user.create", {id: uid, username: username});
    return {id: uid};
  }, {roles: MANAGER});

  /* trainee: name, start date, active. The manager's own account: the name only */
  route("PATCH", "/api/users/:uid", function (req, p) {
    var u = getUser(pyInt(p.uid));
    need(u.role === "trainee" || u.id === req.user.id, "אין משתמש כזה", 404);
    var b = req.json(), upd = {};
    if (has(b, "display_name")) { need(s(b.display_name, 80), "צריך שם תצוגה"); upd.display_name = s(b.display_name, 80); }
    if (has(b, "active")) {
      need(u.role === "trainee", "את חשבון המנהל אי אפשר להשבית");
      need(typeof b.active === "boolean", "הערך של active צריך להיות true או false");
      upd.active = b.active ? 1 : 0;
    }
    if (has(b, "start_date")) {
      need(u.role === "trainee", "תאריך התחלה יש רק לנחפף");
      upd.start_date = parseDate(b.start_date);
    }
    need(Object.keys(upd).length, "אין מה לעדכן");
    Object.keys(upd).forEach(function (k) { u[k] = upd[k]; });
    if (b.active === false) dropSessionsOf(u.id);
    var fields = {};
    ["display_name", "active", "start_date"].forEach(function (k) { if (has(b, k)) fields[k] = clone(b[k]); });
    audit(req.user, "user.update", {id: u.id, fields: fields});
    return {ok: true};
  }, {roles: MANAGER});

  /* the manager sets a trainee's new password (forgotten password); the trainee is logged out everywhere */
  route("POST", "/api/users/:uid/password", function (req, p) {
    var u = getTrainee(pyInt(p.uid));
    var pw = newPassword(get(req.json(), "password"));
    u.pw = pw;
    dropSessionsOf(u.id);
    audit(req.user, "user.reset_password", {id: u.id, username: u.username});
    return {ok: true};
  }, {roles: MANAGER});

  /* ---------- content import / export (admin) ---------- */
  var CONTENT_ID = /^[A-Za-z0-9_.-]{1,80}$/;
  var TASK_KINDS = ["task", "exam", "gameday_hands", "gameday_theory"];
  function optInt(v, what) { need(v === null || v === undefined || (isInt(v) && v >= 0 && v < 100000), what + " צריך להיות מספר"); return v === undefined ? null : v; }

  /* importer.exam_kind: the stored kind of a task. "exam" for a required mentor exam (mode "exam"), except a part that
     is up to the examiner, which stays an ordinary task and never locks anything */
  var OPTIONAL_EXAM = /אופציונלי|רשות|לפי החלטת הבוחן/;
  function examKind(t) {
    var kind = T(t.kind) ? t.kind : "task";
    if (kind === "task" && t.mode === "exam") kind = "exam";
    if (kind === "exam" && (t.optional === true || OPTIONAL_EXAM.test(isStr(t.title) ? t.title : ""))) kind = "task";
    return kind;
  }
  /* _validate_content without the HTML sanitising (the demo never stores imported content) */
  function validateContent(c) {
    need(isDict(c) && Array.isArray(c.chapters) && Array.isArray(c.tasks), "מבנה תוכן לא תקין: צריך chapters ו-tasks");
    need(c.chapters.length, "לא נמצאו פרקים בקובץ");
    var ids = {}, tids = {};
    c.chapters.forEach(function (ch) {
      need(isDict(ch) && ["id", "ord", "part", "title", "html"].every(function (k) { return has(ch, k); }), "פרק חסר שדות חובה");
      need(isStr(ch.id) && CONTENT_ID.test(ch.id), "מזהה פרק לא תקין");
      need(!has(ids, ch.id), "מזהה פרק כפול: " + ch.id);
      need(isInt(ch.ord) && isStr(ch.part) && isStr(ch.title) && isStr(ch.html), "פרק " + ch.id + ": שדות מסוג לא נכון");
      ids[ch.id] = 1;
      optInt(ch.week, "שבוע"); optInt(ch.minutes, "זמן קריאה");
    });
    c.tasks.forEach(function (t) {
      need(isDict(t) && ["id", "chapter_id", "ord", "level", "title", "body_html"].every(function (k) { return has(t, k); }), "משימה חסרה שדות חובה");
      need(isStr(t.id) && CONTENT_ID.test(t.id), "מזהה משימה לא תקין");
      need(!has(tids, t.id), "מזהה משימה כפול: " + t.id);
      tids[t.id] = 1;
      need(isStr(t.chapter_id) && has(ids, t.chapter_id), "משימה " + t.id + " מפנה לפרק שלא קיים");
      need(isInt(t.ord) && isInt(t.level) && isStr(t.title) && isStr(t.body_html) && isStr(t.mentor_html || ""), "משימה " + t.id + ": שדות מסוג לא נכון");
      var hints = t.hints || [];
      need(Array.isArray(hints) && hints.every(function (h) { return isDict(h) && isStr(h.html || ""); }), "משימה " + t.id + ": רמזים לא תקינים");
      t.kind = T(t.kind) ? t.kind : "task";
      need(TASK_KINDS.indexOf(t.kind) >= 0, "משימה " + t.id + ": סוג לא מוכר");
      var mode = has(t, "mode") ? t.mode : null;
      need(mode === null || (isStr(mode) && Array.from(mode).length <= 20), "משימה " + t.id + ": mode לא תקין");
      t.kind = examKind(t);   // mode "exam" marks a mentor exam; an optional part stays a task
      var sc = has(t, "scenario") ? t.scenario : null;
      need(sc === null || (isStr(sc) && scenario(sc)), "תרחיש לא מוכר: " + (sc === null ? "None" : sc));
    });
    var weeks = has(c, "weeks") && T(c.weeks) ? c.weeks : [];
    need(Array.isArray(weeks), "weeks צריך להיות רשימה");
    var seen = {};
    weeks.forEach(function (w) {
      need(isDict(w) && isInt(w.ord) && !has(seen, w.ord) && isStr(w.label) && isStr(has(w, "descr") ? w.descr : ""), "שבוע לא תקין ברשימת השבועות");
      seen[w.ord] = 1;
    });
    return c;
  }
  function contentDiff(c) {
    var cc = content(), oldCh = {}, oldT = {}, newCh = {}, newT = {};
    cc.chapters.forEach(function (x) { oldCh[x.id] = 1; });
    cc.tasks.forEach(function (x) { oldT[x.id] = 1; });
    c.chapters.forEach(function (x) { newCh[x.id] = 1; });
    c.tasks.forEach(function (x) { newT[x.id] = 1; });
    function minus(a, b) { return Object.keys(a).filter(function (k) { return !has(b, k); }).sort(); }
    var goneT = minus(oldT, newT), used = {};
    S.status.forEach(function (r) { if (goneT.indexOf(r.task_id) >= 0) used[r.task_id] = 1; });
    return {chapters_added: minus(newCh, oldCh), chapters_removed: minus(oldCh, newCh), tasks_added: minus(newT, oldT),
            tasks_removed: goneT, removed_with_progress: Object.keys(used).sort()};
  }

  route("POST", "/api/admin/import", function (req) {
    var b = req.json();
    if (T(get(b, "html"))) {
      need(isStr(b.html), "html צריך להיות טקסט");
      throw new HttpError(400, IMPORT_BLOCKED);
    }
    var c = validateContent(get(b, "content"));
    var stats = isDict(c.stats) ? clone(c.stats) : {};
    stats.chapters = c.chapters.length; stats.tasks = c.tasks.length;
    stats.exams = c.tasks.filter(function (t) { return (t.kind || "task") === "exam"; }).length;
    var out = {stats: stats, diff: contentDiff(c), applied: false};
    if (T(get(b, "apply"))) throw new HttpError(400, IMPORT_BLOCKED);
    return out;
  }, {roles: ["admin"]});

  /* the real route answers with the file (Content-Disposition: attachment); here the same JSON as the body */
  route("GET", "/api/admin/export", function () {
    var cc = content();
    var tasks = cc.tasks.slice().sort(function (a, b) { return a.chapter_id < b.chapter_id ? -1 : a.chapter_id > b.chapter_id ? 1 : a.ord - b.ord; });
    return {format: "onboarding-content/1",
            weeks: cc.weeks.map(function (w) { return {ord: w.ord, label: w.label, descr: w.descr}; }),
            chapters: cc.chapters.map(chapterRow),
            tasks: tasks.map(function (t) {
              return {id: t.id, chapter_id: t.chapter_id, ord: t.ord, level: t.level, title: t.title, kind: t.kind || "task", body_html: t.body_html,
                      hints: t.hints || [], mentor_html: t.mentor_html || "", scenario: t.scenario === undefined ? null : t.scenario};
            })};
  }, {roles: ["admin"]});

  route("GET", "/api/admin/audit", function (req) {
    var before = pyInt(req.query.before || 0) || Math.pow(2, 62), action = s(req.query.action, 60);
    var rows = S.audit.filter(function (r) { return r.id < before && (!action || asciiLower(r.action).indexOf(asciiLower(action)) === 0); });
    rows.sort(function (a, b) { return b.id - a.id; });
    return {items: rows.slice(0, 100).map(clone)};
  }, {roles: ["admin"]});

  /* ---------- lab targets and settings (admin) ---------- */
  var TARGET_NAME = /^[A-Za-z0-9_.-]{2,64}$/;
  var TARGET_URL = /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._\/-]*)?$/;
  var SECRET_REF = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

  /* the characters of an fnmatch pattern that only match themselves (api._glob_literal) */
  function globLiteral(p) {
    var out = "", i = 0, n = p.length;
    while (i < n) {
      var c = p[i++];
      if (c === "*" || c === "?") continue;
      if (c === "[") {
        var j = i;
        if (j < n && p[j] === "!") j++;
        if (j < n && p[j] === "]") j++;
        while (j < n && p[j] !== "]") j++;
        if (j < n) { i = j + 1; continue; }
      }
      out += c;
    }
    return out;
  }
  function targetPayload(b, e) {
    e = e || {};
    function pickv(k, d) { return has(b, k) ? b[k] : (has(e, k) ? e[k] : d); }
    var name = s(pickv("name"), 64), kind = pickv("kind"), url = s(pickv("base_url"), 300).replace(/\/+$/, "");
    var ident = s(pickv("identity"), 200), ref = s(pickv("secret_ref"), 63);
    var opts = has(b, "options") ? b.options : (e.options || {});
    var allowed = has(b, "allowed_objects") ? b.allowed_objects : (e.allowed_objects || []);
    need(TARGET_NAME.test(name), "שם target: אנגלית, ספרות, נקודה, מקף, קו תחתון");
    need(DRIVERS.indexOf(kind) >= 0, "סוג מערכת לא מוכר");
    need(TARGET_URL.test(url), "הכתובת צריכה להיות https://host[:port]");
    need(ident, "צריך זהות מערכת (מה שהמערכת מדווחת על עצמה)");
    need(SECRET_REF.test(ref), "secret_ref: שם של Secret ב-OpenShift (אותיות קטנות, ספרות ומקף)");
    need(isDict(opts), "options צריך להיות אובייקט");
    if (isStr(allowed)) allowed = splitlines(allowed).map(function (x) { return x.trim(); }).filter(Boolean);
    need(Array.isArray(allowed) && allowed.every(function (x) { return isStr(x) && x.indexOf("=") >= 0; }), "allow list: שורה לכל ערך מותר, בצורה field=pattern");
    allowed.forEach(function (line) {
      var k = line.slice(0, line.indexOf("=")), v = line.slice(line.indexOf("=") + 1);
      need(k.trim(), "allow list: שורה לכל ערך מותר, בצורה field=pattern");
      need(globLiteral(v.trim()), "השורה " + line + " מתירה הכל. כל שורה צריכה לצמצם לאובייקט מסוים.");
    });
    var en = has(b, "enabled") ? b.enabled : (has(e, "enabled") ? e.enabled : 1);
    return {name: name, kind: kind, base_url: url, identity: ident, secret_ref: ref, options: clone(opts), allowed_objects: allowed.slice(), enabled: T(en) ? 1 : 0};
  }
  function oneTargetPerSystem(p, ownId) {
    if (!p.enabled) return;
    var other = null;
    S.targets.forEach(function (t) { if (!other && t.kind === p.kind && asciiLower(t.identity) === asciiLower(p.identity) && t.enabled && t.id !== (ownId || 0)) other = t; });
    need(!other, "ה-target " + (other ? other.name : "None") + " כבר מוגדר לאותה מערכת (אותה זהות). target אחד לכל מערכת.");
  }
  function targetOut(t) { return pick(t, ["id", "name", "kind", "base_url", "identity", "secret_ref", "options", "allowed_objects", "enabled", "created_at", "updated_at"]); }
  function denyList() { return (setting("deny_list", []) || []).filter(Boolean); }

  route("GET", "/api/admin/targets", function () {
    var g = gd();
    return {items: S.targets.slice().sort(byKey(function (t) { return t.name; })).map(function (t) { return clone(targetOut(t)); }),
            kinds: clone(g.kinds), apply_enabled: true, secrets_dir: g.secrets_dir, deny_list: setting("deny_list", []), deny_env: []};
  }, {roles: ["admin"]});

  route("POST", "/api/admin/targets", function (req) {
    var p = targetPayload(req.json());
    need(!S.targets.some(function (t) { return t.name === p.name; }), "השם תפוס");
    oneTargetPerSystem(p);
    p.id = nextId("targets"); p.created_at = now(); p.updated_at = now();
    S.targets.push(p);
    audit(req.user, "target.create", {id: p.id, name: p.name, kind: p.kind, base_url: p.base_url, identity: p.identity});
    return {id: p.id};
  }, {roles: ["admin"]});

  route("PATCH", "/api/admin/targets/:tid", function (req, prm) {
    var t = targetById(pyInt(prm.tid));
    need(t, "אין target כזה", 404);
    var p = targetPayload(req.json(), targetOut(t));
    need(!S.targets.some(function (x) { return x.name === p.name && x.id !== t.id; }), "השם תפוס");
    oneTargetPerSystem(p, t.id);
    if (p.kind !== t.kind) need(!S.faults.some(function (f) { return f.target_id === t.id; }), "יש תקלה פתוחה על ה-target. משחזרים לפני שמשנים סוג.");
    Object.keys(p).forEach(function (k) { t[k] = p[k]; });
    t.updated_at = now();
    audit(req.user, "target.update", {id: t.id, name: p.name, allowed_objects: p.allowed_objects.slice(), enabled: p.enabled});
    return {ok: true};
  }, {roles: ["admin"]});

  route("DELETE", "/api/admin/targets/:tid", function (req, prm) {
    var t = targetById(pyInt(prm.tid));
    need(t, "אין target כזה", 404);
    need(!S.faults.some(function (f) { return f.target_id === t.id; }), "יש תקלה פתוחה על ה-target. משחזרים קודם.");
    if (S.runs.some(function (r) { return r.target_id === t.id; }) || S.drills.some(function (d) { return d.target_id === t.id; })) {
      t.enabled = 0; t.updated_at = now();
      audit(req.user, "target.disable", {id: t.id, name: t.name, reason: "has history"});
      return {ok: true, disabled_instead: true};
    }
    S.targets.splice(S.targets.indexOf(t), 1);
    audit(req.user, "target.delete", {id: t.id, name: t.name});
    return {ok: true};
  }, {roles: ["admin"]});

  /* what the real driver refuses in the target's options before it connects (drivers.PowerMax: sid and api_version) */
  function driverError(t) {
    if (t.kind !== "pmax") return null;
    var o = t.options || {};
    function pystr(v) { return v === null ? "None" : typeof v === "boolean" ? (v ? "True" : "False") : String(v); }
    var sid = pystr(has(o, "sid") ? o.sid : "").trim(), ver = pystr(has(o, "api_version") ? o.api_version : "100").trim();
    if (!/^[0-9]{12}$/.test(sid)) return "ב-options של ה-target חסר sid: ה-Symmetrix ID של מערך ה-lab, 12 ספרות.";
    if (!/^[0-9]{2,3}$/.test(ver)) return "api_version ב-options לא תקין. למשל 100 ל-Unisphere 10.0.";
    return null;
  }

  /* identity probe: read-only in the real app; here the simulated system reports the configured identity */
  route("POST", "/api/admin/targets/:tid/probe", function (req, prm) {
    var t = targetById(pyInt(prm.tid));
    need(t, "אין target כזה");
    var pat = denied([t.name, t.base_url, t.identity]);
    need(!pat, "ה-target תואם לרשימת החסימה (" + pat + ")");
    var err = driverError(t);
    if (err) {
      audit(req.user, "gameday.identity_probe", {target: t.name, result: {ok: false, error: err}});
      return {ok: false, error: err};
    }
    var res = {ok: true, identity: t.identity, match: true, demo: true};
    audit(req.user, "gameday.identity_probe", {target: t.name, result: {ok: true, identity: t.identity, match: true}});
    return res;
  }, {roles: ["admin"]});

  route("PUT", "/api/admin/deny", function (req) {
    var items = get(req.json(), "items");
    if (isStr(items)) items = splitlines(items).map(function (x) { return x.trim(); });
    need(Array.isArray(items), "רשימה לא תקינה");
    items = items.map(function (x) { return s(x, 120); }).filter(Boolean);
    S.settings.deny_list = items;
    audit(req.user, "deny_list.update", {items: items});
    return {ok: true};
  }, {roles: ["admin"]});

  /* ================================================================ game day
     Plans are built from the real scenario plan text (recorded by tools/dump_gameday.py with ⟦tokens⟧ for every
     value); apply is simulated from the real apply logs recorded against the fake lab. Every guard the real
     runner applies before it would connect is applied here too (role, target, kind, deny list, allow list,
     one fault per object, dry run first, 15 minutes, same person, confirmation, restore needs the break). */

  function tok(n) { return "\u27e6" + n + "\u27e7"; }
  function fillTpl(text, vals) {
    return String(text).replace(/\u27e6([^\u27e7]+)\u27e7/g, function (m, k) { return has(vals, k) ? String(vals[k]) : ""; });
  }
  /* scenarios.wrong_nqn: the NQN with its last character changed */
  function wrongNqn(nqn) {
    var last = nqn.slice(-1), swap = {"0": "8", "1": "7", a: "e", e: "a"};
    return nqn.slice(0, -1) + (has(swap, last.toLowerCase()) ? swap[last.toLowerCase()] : (last !== "0" ? "0" : "1"));
  }
  /* scenarios.misspell: swap the two letters in the middle of a name; if they are equal (or a dash), drop one */
  function misspell(n) {
    var i = Math.max(1, Math.floor(n.length / 2) - 1), a = n[i], b = n[i + 1];
    if (b === undefined) throw new Error("misspell: string index out of range");   // Python's IndexError: the real server answers 500
    if (a !== b && a !== "-" && b !== "-") return n.slice(0, i) + b + a + n.slice(i + 2);
    return n.slice(0, i) + n.slice(i + 1);
  }

  /* runner._denied: a deny entry with * ? or [ is a wildcard over the whole value; any other blocks values that contain it */
  function denied(values) {
    var list = denyList();
    for (var i = 0; i < list.length; i++) {
      var p = list[i].toLowerCase(), wild = /[*?[]/.test(p);
      for (var j = 0; j < values.length; j++) {
        var v = values[j];
        if (!v && v !== 0) continue;
        var val = String(v).toLowerCase();
        if (wild ? fnmatchcase(val, p) : val.indexOf(p) >= 0) return list[i];
      }
    }
    return null;
  }
  function hostOf(url) { var m = /^[a-z]+:\/\/([^\/:?#]+)/i.exec(url || ""); return m ? m[1].toLowerCase() : ""; }

  function checkAllowlist(sc, t, params) {
    var rules = {};
    t.allowed_objects.forEach(function (line) {
      var i = line.indexOf("=");
      if (i < 0) return;
      var k = line.slice(0, i).trim();
      (rules[k] = rules[k] || []).push(line.slice(i + 1).trim());
    });
    sc.params.forEach(function (x) {
      if (!x.object || !has(params, x.name)) return;
      var pats = rules[x.name];
      if (!pats || !pats.length)
        throw new Refused("ב-allow list של " + t.name + " אין שורה ל-" + x.name + ". מנהל המערכת צריך להוסיף למשל " + x.name + "=" + params[x.name]);
      if (!pats.some(function (p) { return fnmatchcase(params[x.name], p); }))
        throw new Refused("הערך " + x.name + "=" + params[x.name] + " לא ב-allow list של " + t.name);
    });
  }
  function staticChecks(user, sc, t, params) {
    if (user.role !== "admin") throw new Refused("רק החופף יכול להריץ תרחישי game day");
    if (!t || !t.enabled) throw new Refused("ה-target לא קיים או מושבת");
    if (t.kind !== sc.kind) throw new Refused("התרחיש מיועד ל-" + sc.kind + " וה-target הוא " + t.kind);
    var vals = [t.name, t.base_url, hostOf(t.base_url), t.identity].concat(Object.keys(params).map(function (k) { return params[k]; }));
    var pat = denied(vals);
    if (pat) throw new Refused("ה-target או אחד הערכים תואם לשורה ברשימת החסימה של הייצור (" + pat + ")");
    checkAllowlist(sc, t, params);
  }
  function openFault(key, tid) { for (var i = 0; i < S.faults.length; i++) { var f = S.faults[i]; if (f.scenario === key && f.target_id === tid) return f; } return null; }

  /* scenarios.validate */
  function validateParams(sc, action, raw) {
    raw = raw || {};
    var names = sc.params.map(function (x) { return x.name; });
    if (action === "restore" && sc.restore_params) names = names.filter(function (n) { return sc.restore_params.indexOf(n) >= 0; });
    var out = {};
    sc.params.forEach(function (x) {
      if (names.indexOf(x.name) < 0) return;
      var rv = has(raw, x.name) ? raw[x.name] : "";
      var v = (T(rv) ? (typeof rv === "boolean" ? "True" : String(rv)) : "").trim();
      if (!v) { if (x.required) throw new Refused("חסר ערך: " + x.label); return; }
      if (!new RegExp(x.pattern).test(v) || v.indexOf("..") >= 0 || !v.replace(/^\.+|\.+$/g, "")) throw new Refused("ערך לא תקין ב-" + x.label + ": " + v);
      if (x.choices && x.choices.indexOf(v) < 0) throw new Refused("ערך לא תקין ב-" + x.label);
      if (x.range) { var n = parseInt(v, 10); if (!(x.range[0] <= n && n <= x.range[1])) throw new Refused(x.label + " צריך להיות בין " + x.range[0] + " ל-" + x.range[1]); }
      if (x.name === "member" && out.member_type === "pwwn") {
        if (!/^([0-9A-Fa-f]{2}:){7}[0-9A-Fa-f]{2}$/.test(v)) throw new Refused("member מסוג pwwn צריך להיות WWN מלא");
        v = v.toLowerCase();
      }
      out[x.name] = v;
    });
    var known = sc.params.map(function (x) { return x.name; });
    var extra = Object.keys(raw).filter(function (k) { return known.indexOf(k) < 0; }).sort();
    if (extra.length) throw new Refused("פרמטרים לא מוכרים: " + extra.join(", "));
    return out;
  }
  function objectKey(sc, p) { return sc.params.filter(function (x) { return x.object; }).map(function (x) { return x.name + "=" + (has(p, x.name) ? p[x.name] : ""); }).join("|"); }
  function digest(key, action, tid, params) {
    var keys = Object.keys(params).sort(), o = {};
    keys.forEach(function (k) { o[k] = params[k]; });
    return JSON.stringify([key, action, tid, o]);
  }
  function tplVals(sc, t, params) {
    var v = {"@target": t.name, "@url": t.base_url, "@identity": t.identity, "@confirm": has(params, sc.confirm) ? params[sc.confirm] : ""};
    var dflt = gd().templates[sc.key].fill_defaults || {};   // what the scenario uses for an empty optional value
    sc.params.forEach(function (x) { v[x.name] = has(params, x.name) && params[x.name] ? params[x.name] : (has(dflt, x.name) ? dflt[x.name] : ""); });
    if (has(params, "host_nqn")) v["@wrong_nqn"] = wrongNqn(params.host_nqn);
    if (has(params, "storageclass")) v["@wrong_sc"] = misspell(params.storageclass);
    return v;
  }
  function planLines(sc, action, t, params) {
    var g = gd(), tpl = g.templates[sc.key], vals = tplVals(sc, t, params);
    var present = sc.params.filter(function (x) { return !x.required && has(params, x.name) && params[x.name]; }).map(function (x) { return x.name; }).sort().join(",");
    var lines = (tpl.plan[action][present] || tpl.plan[action][""]);
    return [["info", fillTpl(g.plan_head, vals)]].concat(lines.map(function (l) { return [l[0], fillTpl(l[1], vals)]; }))
      .concat([["info", fillTpl(g.plan_tail, vals)]]);
  }

  function runOut(r, full) {
    var t = targetById(r.target_id), u = userById(r.user_id), sc = scenario(r.scenario);
    var o = pick(r, ["id", "scenario", "action", "mode", "target_id", "status", "created_at", "finished_at", "drill_id", "dry_run_id"]);
    o.params = clone(r.params || {}); o.target = t ? t.name : null; o.user = u ? u.display_name : null; o.title = sc ? sc.title : r.scenario;
    o.demo = true;
    if (full) {
      o.output = clone(r.output || []);
      if (sc) { o.confirm_field = sc.confirm; o.confirm_value = has(o.params, sc.confirm) ? o.params[sc.confirm] : ""; }
    }
    return o;
  }

  route("GET", "/api/gameday", function () {
    var g = gd(), cc = content();
    var scs = g.scenarios.map(function (sc) {
      var p = {}, t = cc.task[sc.task_id];
      Object.keys(sc).forEach(function (k) { if (k !== "kind_label") p[k] = clone(sc[k]); });
      p.task_title = t ? t.title : null;   // same key order as api.gameday: task_title, then kind_label
      p.kind_label = sc.kind_label;
      return p;
    });
    var targets = S.targets.filter(function (t) { return t.enabled; }).sort(byKey(function (t) { return t.name; }))
      .map(function (t) { return {id: t.id, name: t.name, kind: t.kind, allowed_objects: t.allowed_objects.slice()}; });
    var faults = S.faults.slice().sort(function (a, b) { return a.created_at - b.created_at; }).map(function (f) {
      var o = runOut(runById(f.break_run_id));
      o.object_key = f.object_key; o.break_run_id = f.break_run_id; o.since = f.created_at;
      return o;
    });
    var runs = S.runs.slice().sort(function (a, b) { return b.id - a.id; }).slice(0, 30).map(function (r) { return runOut(r); });
    var tasks = [];
    cc.chapters.forEach(function (c) {
      cc.byChapter[c.id].forEach(function (t) {
        if (t.kind === "gameday_hands" || t.kind === "gameday_theory") tasks.push({id: t.id, title: t.title, kind: t.kind, scenario: t.scenario === undefined ? null : t.scenario});
      });
    });
    return {apply_enabled: true, scenarios: scs, targets: targets, faults: faults, runs: runs, tasks: tasks};
  }, {roles: MANAGER});

  /* runner.plan: the dry run. A refusal is a recorded run with status "refused" (HTTP 200), like the real one. */
  function planRun(user, key, action, targetId, raw, drillId) {
    var sc = scenario(key);
    if (!sc || (action !== "break" && action !== "restore")) throw new Refused("תרחיש או פעולה לא מוכרים");
    var t = targetById(targetId);
    if (!t) throw new Refused("ה-target לא קיים או מושבת");
    var log = [], status = "ok", params = {}, refused = null, at = now();
    try {
      if (action === "restore") {
        var f = openFault(sc.key, targetId);
        if (!f) throw new Refused("אין תקלה פתוחה של התרחיש הזה על ה-target הזה. אין מה לשחזר.");
        params = clone(runById(f.break_run_id).params);
      } else params = validateParams(sc, "break", raw);
      staticChecks(user, sc, t, params);
      if (action === "break" && openFault(sc.key, targetId)) throw new Refused("התקלה הזו כבר פעילה על " + t.name + ". מריצים restore קודם.");
      planLines(sc, action, t, params).forEach(function (l) { log.push({k: l[0], t: l[1], at: at}); });
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      status = "refused"; refused = e.message;
      log.push({k: "error", t: refused, at: at});
    }
    var rid = nextId("runs");
    S.runs.push({id: rid, scenario: sc.key, action: action, mode: "dry_run", target_id: targetId, params: params,
                 params_digest: digest(sc.key, action, targetId, params), status: status, output: log, user_id: user.id,
                 drill_id: drillId, dry_run_id: null, created_at: at, finished_at: at});
    audit(user, "gameday.dry_run", {run: rid, scenario: sc.key, action: action, target: t.name, params: params, status: status, refused: refused});
    return rid;
  }

  route("POST", "/api/gameday/plan", function (req) {
    var b = req.json(), drill = get(b, "drill_id");
    var targetId = intId(get(b, "target_id"), "target");
    var params = has(b, "params") && T(b.params) ? b.params : {};
    need(isDict(params), "params צריך להיות אובייקט");
    need(b.action === "break" || b.action === "restore", "פעולה לא מוכרת");
    if (drill !== null) {
      drill = intId(drill, "תרגיל");
      var d = drillById(drill);
      need(d && ["planned", "live", "solved"].indexOf(d.state) >= 0, "התרגיל לא קיים או כבר נסגר");
      need(d.scenario === s(get(b, "scenario"), 80) && d.target_id === targetId, "התרגיל מוגדר לתרחיש אחר או ל-target אחר");
    }
    var rid;
    try { rid = planRun(req.user, s(get(b, "scenario"), 80), b.action, targetId, params, drill); }
    catch (e) { if (e instanceof Refused) throw new HttpError(400, e.message); throw e; }
    return runOut(runById(rid), true);
  }, {roles: MANAGER});

  /* synthetic durations for the simulated log (the fake lab answers instantly) */
  var STEP = {info: 0.3, read: 0.9, guard: 0.2, change: 2.1, verify: 1.2, warn: 0.2, error: 0.2};

  /* a scenario's own check on a value, made when it runs (scenarios.PmaxSgHostIo.run_break: IOPS in hundreds) */
  function runtimeRefusal(sc, action, params) {
    if (sc.key === "11-pmax-sg-host-io-limit" && action === "break" && parseInt(params.iops, 10) % 100)
      return "ב-PowerMax מגבלת IOPS היא כפולה של 100. למשל 300.";
    return null;
  }

  /* runner.apply + runner._execute, simulated: the same guards, then the recorded real log for this scenario */
  function applyRun(user, dryId, confirm) {
    if (user.role !== "admin") throw new Refused("רק החופף יכול להריץ תרחישי game day");
    var dr = runById(dryId);
    if (dr && dr.mode !== "dry_run") dr = null;
    if (!dr || dr.status !== "ok") throw new Refused("צריך dry run מוצלח לפני הרצה");
    if (dr.user_id !== user.id) throw new Refused("ה-dry run נעשה על ידי מישהו אחר. כל מי שמריץ עושה dry run בעצמו.");
    if (now() - dr.created_at > DRY_RUN_TTL) throw new Refused("ה-dry run ישן מ-15 דקות. מריצים dry run חדש וקוראים אותו שוב.");
    if (S.runs.some(function (r) { return r.dry_run_id === dryId; })) throw new Refused("ה-dry run הזה כבר שימש להרצה. מריצים dry run חדש.");
    var sc = scenario(dr.scenario);
    if (!sc) throw new Refused("התרחיש של ה-dry run הזה לא קיים בגרסה הזו. מריצים dry run חדש.");
    var params = dr.params, expected = has(params, sc.confirm) ? params[sc.confirm] : "";
    if (!isStr(confirm) || !expected || confirm.trim() !== expected) throw new Refused("האישור לא תואם. צריך להקליד בדיוק: " + expected);
    var t = targetById(dr.target_id);
    staticChecks(user, sc, t, params);
    if (digest(sc.key, dr.action, dr.target_id, params) !== dr.params_digest) throw new Refused("הערכים השתנו מאז ה-dry run");
    var f = openFault(sc.key, t.id);
    if (dr.action === "break" && f) throw new Refused("התקלה כבר פעילה על " + t.name);
    if (dr.action === "restore" && !f) throw new Refused("אין תקלה פתוחה לשחזר");
    if (dr.action === "restore" && f.created_at > dr.created_at) throw new Refused("התקלה הפתוחה נוצרה אחרי ה-dry run. מריצים dry run חדש של restore.");

    var start = now(), rid = nextId("runs");
    var run = {id: rid, scenario: sc.key, action: dr.action, mode: "apply", target_id: t.id, params: clone(params), params_digest: dr.params_digest,
               status: "running", output: [], user_id: user.id, drill_id: dr.drill_id, dry_run_id: dryId, created_at: start, finished_at: null};
    S.runs.push(run);
    if (dr.action === "break") S.faults.push({scenario: sc.key, target_id: t.id, break_run_id: rid, object_key: objectKey(sc, params), created_at: start});
    audit(user, "gameday.apply.start", {run: rid, dry_run: dryId, scenario: sc.key, action: dr.action, target: t.name, params: params});

    /* the simulated system reports the target's configured identity, so the identity check passes */
    var vals = tplVals(sc, t, params), at = start, tpl = gd().templates[sc.key].apply[dr.action];
    function line(l) {
      var o = {k: l.k, t: fillTpl(l.t, vals), at: at};
      if (has(l, "d")) o.d = fillTpl(l.d, vals);
      at += STEP[l.k] || 0.3;
      return o;
    }
    /* what the real run stops on before it changes anything: the driver refuses the target's options (LabError,
       "failed"), or the scenario refuses a value only it checks (Refused, "refused") */
    var lab = driverError(t), refuse = !lab && runtimeRefusal(sc, dr.action, params);
    if (lab || refuse) {
      run.output = [{k: "info", t: DEMO_NOTE, at: at}, line(tpl[0])];
      if (refuse) run.output.push(line(tpl[1]));
      run.output.push({k: "error", t: lab || "נעצר, לא שונה כלום: " + refuse, at: at});
      run.status = lab ? "failed" : "refused"; run.finished_at = at;
      if (dr.action === "break")   // nothing was changed: the break's fault goes
        S.faults = S.faults.filter(function (x) { return x.break_run_id !== rid; });
      audit(user, "gameday.apply.end", {run: rid, status: run.status, scenario: sc.key, target: t.name});
      return rid;
    }
    run.output = [{k: "info", t: DEMO_NOTE, at: at}].concat(tpl.map(line));
    run.status = "ok"; run.finished_at = at;
    if (dr.action === "restore") {
      S.faults = S.faults.filter(function (x) { return !(x.scenario === sc.key && x.target_id === t.id); });
    }
    if (run.drill_id) {
      var d = drillById(run.drill_id);
      if (d && dr.action === "break" && d.state === "planned") {
        d.state = "live"; d.started_at = now();
        notify(d.trainee_id, "drill", "תרגיל GameDay התחיל: יש תקלה לחקור", "#/drill/" + d.id);
      }
      if (d && dr.action === "restore" && (d.state === "live" || d.state === "solved")) { d.state = "restored"; d.ended_at = d.ended_at || now(); }
    }
    audit(user, "gameday.apply.end", {run: rid, status: "ok", scenario: sc.key, target: t.name});
    return rid;
  }

  route("POST", "/api/gameday/apply", function (req) {
    var b = req.json(), dry = get(b, "dry_run_id"), rid;
    try { rid = applyRun(req.user, T(dry) ? intId(dry, "dry run") : 0, get(b, "confirm")); }
    catch (e) {
      if (!(e instanceof Refused)) throw e;
      rollback();
      audit(req.user, "gameday.apply.refused", {dry_run: isInt(dry) || isStr(dry) ? dry : null, reason: e.message});
      commit();
      throw new HttpError(400, e.message);
    }
    return runOut(runById(rid), true);
  }, {roles: MANAGER});

  route("POST", "/api/gameday/faults/:rid/dismiss", function (req, p) {
    var id = intId(p.rid, "הרצה"), f = null;
    S.faults.forEach(function (x) { if (x.break_run_id === id) f = x; });
    need(f, "אין תקלה פתוחה כזו", 404);
    var note = s(get(req.json(), "note"), 300);
    need(note, "כותבים בקצרה מה נעשה במעבדה");
    var run = runById(f.break_run_id);
    need(!run || run.status !== "running", "ה-break עדיין רץ. מחכים שיסתיים.", 409);
    S.faults.splice(S.faults.indexOf(f), 1);
    if (run && run.drill_id) {
      var d = drillById(run.drill_id);
      if (d && (d.state === "live" || d.state === "solved")) { d.state = "restored"; d.ended_at = d.ended_at || now(); }
    }
    audit(req.user, "gameday.fault.dismiss", {run: f.break_run_id, scenario: f.scenario, target_id: f.target_id, note: note});
    return {ok: true};
  }, {roles: MANAGER});

  route("GET", "/api/gameday/runs/:rid", function (req, p) {
    var r = runById(intId(p.rid, "הרצה"));
    need(r, "אין הרצה כזו", 404);
    return runOut(r, true);
  }, {roles: MANAGER});

  route("GET", "/api/gameday/runs", function (req) {
    var before = pyInt(req.query.before || 0) || Math.pow(2, 62);
    return {items: S.runs.filter(function (r) { return r.id < before; }).sort(function (a, b) { return b.id - a.id; }).slice(0, 100).map(function (r) { return runOut(r); })};
  }, {roles: MANAGER});

  /* ---------- drills ---------- */
  function drillOut(d, staff) {
    var t = content().task[d.task_id], tr = userById(d.trainee_id);
    var o = pick(d, ["id", "task_id", "state", "created_at", "started_at", "ended_at", "trainee_id"]);
    o.title = t ? t.title : null;
    if (!staff && d.state === "live") o.title = "תרגיל תקלה";   // some titles name the cause
    o.body_html = t ? t.body_html : null;
    o.chapter_id = t ? t.chapter_id : null;
    o.trainee = tr ? tr.display_name : null;
    if (staff) {
      o.scenario = d.scenario; o.outcome = d.outcome; o.target_id = d.target_id; o.params = clone(d.params || {});
      var tg = d.target_id ? targetById(d.target_id) : null;
      o.target = d.target_id ? (tg ? tg.name : null) : d.target_id;
      o.fault_open = !!(d.scenario && d.target_id && openFault(d.scenario, d.target_id));
      o.runs = S.runs.filter(function (r) { return r.drill_id === d.id; }).sort(function (a, b) { return b.id - a.id; }).map(function (r) { return runOut(r); });
    }
    var sub = S.subs.filter(function (x) { return x.user_id === d.trainee_id && x.task_id === d.task_id && x.created_at >= d.created_at; })
      .sort(function (a, b) { return b.id - a.id; })[0];
    o.submission = sub ? {id: sub.id, status: sub.status} : null;
    return o;
  }
  var DRILL_ORDER = {live: 0, planned: 1, solved: 2};

  route("GET", "/api/drills", function (req) {
    var staff = isManager(req.user), rows;
    if (staff) rows = S.drills.slice().sort(function (a, b) {
      var x = has(DRILL_ORDER, a.state) ? DRILL_ORDER[a.state] : 3, y = has(DRILL_ORDER, b.state) ? DRILL_ORDER[b.state] : 3;
      return x !== y ? x - y : b.id - a.id;
    }).slice(0, 100);
    else rows = S.drills.filter(function (d) { return d.trainee_id === req.user.id && d.started_at !== null; }).sort(function (a, b) { return b.id - a.id; });
    return {items: rows.map(function (d) { return drillOut(d, staff); })};
  });

  route("GET", "/api/drills/:did", function (req, p) {
    var d = drillById(pyInt(p.did)), staff = isManager(req.user);
    need(d && (staff || (d.trainee_id === req.user.id && d.started_at !== null)), "אין תרגיל כזה", 404);
    return drillOut(d, staff);
  });

  route("POST", "/api/drills", function (req) {
    var b = req.json(), tr = getTrainee(intId(get(b, "trainee_id"), "נחפף"));
    var t = content().task[s(get(b, "task_id"), 80)];
    need(t && (t.kind === "gameday_hands" || t.kind === "gameday_theory"), "צריך לבחור תרחיש GameDay מהתוכן");
    var targetId = get(b, "target_id"), sc = t.scenario || null;
    if (sc) {
      need(T(targetId), "התרחיש הזה שובר משהו במעבדה, צריך לבחור target");
      targetId = intId(targetId, "target");
      var tg = targetById(targetId);
      need(tg && tg.enabled, "ה-target לא קיים או מושבת");
      need(scenario(sc), "התרחיש של המשימה הזו לא קיים בגרסה הזו");
      need(tg.kind === scenario(sc).kind, "ה-target לא מתאים לסוג התרחיש");
    }
    var id = nextId("drills");
    S.drills.push({id: id, trainee_id: tr.id, mentor_id: req.user.id, task_id: t.id, scenario: sc, target_id: sc && T(targetId) ? pyInt(targetId) : null,
                   params: {}, state: "planned", created_at: now(), started_at: null, ended_at: null, outcome: ""});
    audit(req.user, "drill.create", {id: id, trainee: tr.username, task: t.id});
    return {id: id};
  }, {roles: MANAGER});

  route("POST", "/api/drills/:did/state", function (req, p) {
    var d = drillById(pyInt(p.did));
    need(d, "אין תרגיל כזה", 404);
    var b = req.json(), nw = get(b, "state"), outcome = textField(get(b, "outcome"), "התוצאה").slice(0, 4000);
    var allowed = {planned: ["live", "closed"], live: ["solved", "closed"], solved: ["closed", "live"], restored: ["closed"], closed: []};
    need((allowed[d.state] || []).indexOf(nw) >= 0, "אי אפשר לעבור מ-" + d.state + " ל-" + (nw === null ? "None" : nw));
    if (nw === "live") need(!d.scenario || d.state === "solved", "בתרחיש עם סקריפט, התרגיל מתחיל כשה-break מצליח. מריצים אותו ממסך GameDay.");
    if (nw === "closed" && d.scenario && d.target_id && openFault(d.scenario, d.target_id))
      throw new HttpError(400, "התקלה עדיין פתוחה במעבדה. מריצים restore לפני שסוגרים את התרגיל.");
    var tm = now(), from = d.state;
    if (nw === "live") {
      d.state = "live"; d.started_at = d.started_at || tm;
      if (from === "planned") notify(d.trainee_id, "drill", "תרגיל GameDay התחיל: יש תקלה לחקור", "#/drill/" + d.id);
    } else if (nw === "solved") { d.state = "solved"; d.ended_at = tm; d.outcome = outcome; }
    else { d.state = "closed"; d.ended_at = d.ended_at || tm; if (outcome !== "") d.outcome = outcome; }
    audit(req.user, "drill.state", {id: d.id, from: from, to: nw});
    return {ok: true};
  }, {roles: MANAGER});

  /* ================================================================ seed: answers (short, about the real tasks) */
  var ANS_A = {   // noam
    "disks-1": "32Gbps חלקי 8 זה 4,000MB/s בתיאוריה (בפועל כ-3,200 אחרי קידוד).\n7.68TB = 7.68×10^12 בתים, חלקי 2^40 = כ-6.98TiB.\n50TiB = 50×2^40 = כ-54.98TB.\n500Gi פחות 500G = 536,870,912,000 פחות 500,000,000,000 = 36,870,912,000 בתים (כ-34GiB).",
    "disks-3": "lsblk: הדיסק המקומי sda: ROTA 0, LOG-SEC 512, PHY-SEC 4096, DISC-GRAN 4K. נתיב של ה-LUN sdb: ROTA 0, LOG-SEC 512, PHY-SEC 512, OPT-IO 128K, DISC-GRAN 128K. ה-device המאוחד mpatha: אותם ערכים כמו sdb.\nהדיסק המקומי הוא 512e: הלוגי 512 והפיזי 4096.\nsmartctl -a (מאחורי בקר RAID, עם -d megaraid,0): 21,340 שעות פעולה, 31°C, wear 6%.\nיישור: ה-partition הראשון מתחיל בסקטור 2048, כלומר 1,048,576 בתים. מתחלק גם ב-4096 וגם ב-1MiB, אז מיושר.\nההבדל ב-LUN: PHY-SEC 512 ו-OPT-IO של המערך, ו-ROTA 0 כי ה-PowerMax כולו flash. SMART על LUN לא אומר כלום: הוא לא דיסק פיזי, הדיסקים האמיתיים מאחורי ה-RAID של המערך.",
    "storage-types-3": "ה-LUN מ-PowerMax של ה-lab.\nחלק א: inode 131, גודל 22 בתים. filefrag: בלוק של 4096, physical_offset 24611. dd מהבלוק הזה הראה את השורה block-test עם ה-timestamp, ואחריה אפסים. LBA = 24611 × 8 = 196,888. הקובץ תופס 4KiB שלמים, כי זו יחידת ההקצאה הקטנה של XFS. עם partition הייתי מוסיף את סקטור ההתחלה שלו, ועם LVM גם את ה-offset של ה-PE.\nחלק ב: Dirty היה 1MB לפני. אחרי ה-dd הראשון (1.2GB/s) הוא קפץ ל-480MB: הדאטה עדיין בזיכרון. אחרי 40 שניות ירד ל-0: נכתב לדיסק. ה-dd עם oflag=direct רץ ב-310MB/s ו-Dirty לא זז. אם החשמל היה נופל אחרי ה-dd הראשון, 500MB היו הולכים. אפליקציה שאסור לה לאבד צריכה fsync או O_DSYNC. oflag=direct לבד לא מבטיח: הוא עוקף את ה-page cache, אבל לא שולח flush ל-cache של הדיסק.",
    "array-5": "1. ה-write pending מלא כי ה-destage לא עומד בקצב (דיסק איטי או rebuild): רואים WP קרוב לסף ו-latency כתיבה שקופץ.\n2. בקר אחד נפל וה-cache עבר ל-write-through: רואים אירוע בקר ו-mirroring כבוי.\n3. replication סינכרונית שהאטה: latency כתיבה = latency הלינק לאתר השני.",
    "scsi-1": "1. UNIT ATTENTION, 2A/09: capacity data changed. הגדילו את ה-LUN.\n2. ILLEGAL REQUEST, 25/00: LUN not supported. ה-LUN הוסר או ה-masking השתנה.\n3. 0x18: RESERVATION CONFLICT. מישהו אחר מחזיק reservation.\n4. 0x28: TASK SET FULL. התור במערך מלא, צריך להוריד queue depth.\n5. NOT READY, 04/0A: asymmetric access state transition. failover של ALUA באמצע.",
    "scsi-5": "נתיב 1 (sdc): sg_inq: NETAPP, LUN C-Mode, revision 9141. VPD 0x80: 81Nc4$Jk-ZnA. VPD 0x83: NAA 600a098038314e63244a6b2d5a6e4131, Target port group 1001, Relative target port 2. sg_rtpg: קבוצה 1001 active/optimized, קבוצה 1000 active/non-optimized.\nנתיב 2 (sde): אותו serial ואותו NAA, אבל Target port group 1000 ו-relative port 5. אותו LUN, אבל דרך LIF על ה-node השני.\nה-NAA: 6 (registered extended), OUI 00a098 של NetApp, ושאר החלק של היצרן הוא המספר הסידורי בתווי ASCII ב-hex (81Nc4$Jk... = 38314e63244a6b...).\nlbpv: LBPU=1, כלומר UNMAP נתמך. VPD bl: Maximum unmap LBA count 8192.\nI/O צריך ללכת בנתיב הראשון, ה-AO, דרך ה-node שמחזיק את ה-LUN. השני עובר דרך ה-cluster interconnect.",
    "scsi-4": "כנראה failover של בקר או של ALUA (שדרוג או נפילה של בקר). השרת היה צריך לקרוא מחדש את מצב ה-ALUA אחרי ה-UNIT ATTENTION, להעביר I/O לנתיבים AO, ולנסות שוב על NOT READY. אם היו שגיאות I/O לאפליקציה או נתיבים שנשארו failed אחרי השקט, משהו לא עבד.",
    "performance-1": "25,000 × 16KB = 400MB/s.\n1.2GB/s חלקי 512KB = כ-2,400 IOPS.\n8 threads, 2ms: כל thread עושה 500 פעולות בשנייה, סה\"כ 4,000 IOPS.\n0.5ms: 2,000 לכל thread, סה\"כ 16,000 IOPS.",
    "performance-2": "ממוצע: (297,000×0.5 + 3,000×200) / 300,000 = 2.5ms.\np99: הפעולה ה-297,000 היא עדיין 0.5ms, ומ-p99 ומעלה זה 200ms. אז p99 על הגבול, p99.5 כבר 200ms.\nהמשתמש מרגיש תקיעות של 200ms באחת מכל מאה פעולות.\nגרף ממוצעים של 5 דקות יראה 2.5ms, נראה תקין לגמרי.",
    "performance-4": "DB תפעולי: בלוקים קטנים (8K), הרבה IOPS, 70% קריאה.\nיעד גיבוי: בלוקים גדולים (256K+), כמעט רק כתיבה, בלילה.\nלוג של DB: כתיבה רציפה, בלוקים קטנים, latency רגיש.\nDatastore של VMs: מעורבב, בלוק ממוצע בינוני, IOPS יציבים.\nזיהיתי לפי גודל הבלוק ויחס קריאה/כתיבה.",
    "performance-5": "1. תורים בשרת: לפי Little's law, עם הרבה I/O בתור בשרת ה-latency שהאפליקציה רואה גדל.\n2. אחוזונים: ממוצע 0.5ms יכול להסתיר p99 של 50ms.\n3. האפליקציה עושה כמה I/O לכל פעולה (למשל 20 קריאות סדרתיות).\n4. השהיה מחוץ לאחסון: CPU, נעילות ב-DB, רשת.",
    "performance-6": "VM app-crm01, Hard disk 2. שלוש נקודות:\n10:02: קריאה 820 IOPS / 6,560KBps / 0.9ms, כתיבה 310 IOPS / 2,480KBps / 1.4ms.\n10:07: קריאה 790 / 6,320 / 1.0ms, כתיבה 330 / 2,640 / 1.3ms.\n10:12: קריאה 1,210 / 9,680 / 2.8ms, כתיבה 340 / 2,720 / 1.5ms.\nגודל I/O: 8KB בקריאה ובכתיבה. יחס 72/28. Little: בנקודה הראשונה 820 × 0.0009 + 310 × 0.0014 = כ-1.2 I/O בטיסה, בשלישית כ-3.9. מונה ה-outstanding הראה 1 ו-4, תואם.\nזה עומס OLTP: בלוקים של 8K, הרבה קריאות אקראיות.\nבטווח Last day השיא של 2.8ms נבלע: נקודה של 5 דקות מראה 1.3ms, כי היא ממוצע של 15 דגימות.\nאם ה-latency יוכפל וה-concurrency יישאר, ה-IOPS ירדו בחצי. כשבעל ה-VM אומר איטי, מסתכלים קודם על ה-latency של הדיסק באותן דקות.",
    "protection-6": "ה-snapshots לא היו consistent: 3 שניות בין דאטה ללוגים, אז הלוג לא תואם לקבצי הדאטה. היה צריך consistency group (snapshot אחד לשני ה-volumes באותו רגע) או quiesce של ה-DB לפני. רפליקציה אסינכרונית עם consistency group שומרת על סדר הכתיבות בין ה-volumes, אז ה-DB עולה כמו אחרי נפילת חשמל.",
    "protection-7": "cluster ontap-lab1, aggregate aggr1_lab1_01 (raidtype raid_dp, maxraidsize 24, 46 דיסקים).\nshow-status: שני RAID groups, rg0 עם 21 data, parity ו-dparity, rg1 אותו דבר.\nraid_dp מקביל ל-RAID 6: כל RAID group שורד שני כשלי דיסק.\nשמיש: 21/23 = 91%. ה-aggregate מציג 61.3TB מול 46 × 1.75TB = 80.5TB גולמי, ההפרש הוא ה-parity, ה-WAFL reserve וה-partitions.\nכל שורה היא partition: Usable Size 1.74TB מול Physical Size 3.49TB (root-data-data partitioning).\nspares: partition אחד לכל node. אם דיסק נשבר, ה-rebuild נכתב ל-spare של אותו node, ורואים אותו ב-show-status (reconstructing) וב-event log.\nה-write penalty כמעט לא קורה כי WAFL כותב stripes שלמים למקום חדש, וה-parity מחושב פעם אחת לכל stripe.",
    "capacity-1": "subscription = 1,100 / 300 = 367%.\nDRR = 420 / 160 = 2.6:1.\nה-pool מלא 160 / 300 = 53%.\n7:1 כנראה סופר גם thin (מקום שהוקצה ולא נכתב) וגם snapshots, לא רק דחיסה ו-dedupe.",
    "capacity-3": "מערכת הקבצים: discard לא מופעל ואין fstrim. בודקים mount options ו-fstrim -v.\nLVM: issue_discards. בודקים lvm.conf.\nmultipath/SCSI: ה-LUN לא מצהיר על UNMAP. בודקים lsblk -D.\nהמערך: UNMAP כבוי ב-volume או בתהליך ברקע. בודקים בממשק של המערך.\nsnapshots: המקום עדיין מוחזק על ידי snapshot.",
    "capacity-4": "1. snapshots שנשמרים יותר מדי זמן: בודקים צריכת snapshots לכל volume.\n2. מחיקות בלי UNMAP: מערכות קבצים ירדו אבל המערך לא יודע.\n3. דחיסה/dedupe שירדו בגלל דאטה מוצפן חדש: בודקים DRR לאורך זמן.\n4. רפליקציה או clone חדשים: בודקים volumes שנוצרו לאחרונה.",
    "capacity-5": "symcfg list -srp -detail -gb: SRP_1, שמיש 412,650GB, בשימוש 268,100GB (65%), פנוי 144,550GB, subscribed 1,031,600GB (250%), data reduction 3.1:1.\nSG בחרתי: SG_ESX_PROD01: 64 devices, 32,768GB בסך הכל, 9,420GB בשימוש, DRR 2.9:1.\nלפי ארבעת המספרים: 32,768GB הוקצה, 9,420GB נצרך (אחרי דחיסה), ה-SRP הוא הקיבולת. את מה שנכתב (לפני דחיסה) לא מצאתי ל-SG: הבלוקים משותפים בין SGs ב-dedupe, אז קשה לשייך אותם.\nsubscription בחישוב: 1,031,600 / 412,650 = 250%, כמו המסך.\nבמסך יש DRR של 3.1:1 ו-efficiency של 8.4:1. ה-efficiency סופר גם thin ו-snapshots. מתכננים לפי DRR.\nכדי שהמספר של ה-SG ירד אחרי מחיקה, השרת צריך לשלוח UNMAP (fstrim, או UNMAP אוטומטי ב-VMFS).",
    "multipath-1": "ל-LUN יש 4 נתיבים. 2 כרטיסים (host1 ו-host2). כל כרטיס רואה 2 targets. המזהה הוא ה-WWID בסוגריים (360000970...). אם sdc ו-sde ייפלו נשארים 2 נתיבים, אחד מכל כרטיס, וה-device של האפליקציה ממשיך לעבוד.",
    "multipath-2": "2 × 4 = 8 נתיבים לכל LUN. 300 × 8 = 2,400, בסדר מתחת ל-4,096. עם 8 פורטים: 16 נתיבים × 300 = 4,800, עובר את המגבלה. צריך zoning מצומצם יותר.",
    "multipath-5": "1. policy של failover במקום round-robin/service-time.\n2. ALUA: רק נתיב אחד AO והשאר ANO.\n3. path grouping שגוי (כל נתיב בקבוצה משלו).\n\"active\" אומר שהנתיב תקין ומוכן. \"I/O עובר בו\" רק אם הוא בקבוצה הפעילה וה-selector בוחר בו.",
    "multipath-6": "features='3 queue_if_no_path pg_init_retries 50': ב-multipath -ll. queue_if_no_path שומר I/O בתור כשאין נתיב, pg_init_retries כמה פעמים לנסות להפעיל path group.\nhwhandler='1 alua': ב-multipath -ll. multipath לומד את מצב הנתיבים מה-ALUA של המערך.\nprio=50 / prio=10: ב-multipath -ll. AO מקבל 50, ANO מקבל 10.\nservice-time 0: ב-multipath -ll. שולח I/O לנתיב עם הכי פחות עבודה פתוחה.\ngroup_by_prio, tur, failback immediate, no_path_retry queue: ב-multipathd show config, בבלוק של NETAPP. אצלנו זהה לפסקה.\nfast_io_fail_tmo 5 ו-dev_loss_tmo infinity: ב-/sys/class/fc_remote_ports/rport-*/.\nאם כל הנתיבים נופלים ל-10 דקות: בגלל no_path_retry queue האפליקציה תקועה בלי שגיאה כל הזמן הזה, וכשהנתיבים חוזרים ה-I/O ממשיך. עם no_path_retry 12 (בדיקה כל 5 שניות) אחרי דקה ה-I/O ייכשל עם שגיאה לאפליקציה.",
    "fc-phys-2": "צד B מקבל טוב (−2.9), אבל צד A מקבל −9.6, ממש על סף האזהרה. הבעיה בכיוון B→A. ה-Tx של B תקין (−2.4), אז החשודים הם הסיב בכיוון הזה, מחבר מלוכלך או ה-patch panel. שגיאות CRC יופיעו בצד A, הצד המקבל.",
    "fc-phys-3": "fc1/5 (PowerMax 1D:4): SW, 8/16/32G, עלה ב-32G. Tx −2.3, Rx −3.1, סף warning −12.0. מרווח 8.9dB. CRC 0, ITW 0, link failures 1, sync loss 2, מאז ה-reset לפני 214 ימים. אחרי חצי שעה: אין שינוי. תקין.\nfc3/1 (member של port-channel 11 מול FI-A): SW, 16/32G, 32G. Tx −2.1, Rx −7.9, סף −12.0. מרווח 4.1dB. CRC 3, ITW 112. אחרי חצי שעה: +0 CRC, +2 ITW. לעקוב: Rx נמוך יחסית ו-ITW שעולה. לנקות מחבר בחלון.\nISL: אין אצלנו ISLs ב-fabric הזה, הכל port-channels מול FIs.",
    "fc-names-2": "0x0a1b00: domain 0x0a (10), area 0x1b, port 00. 0x0a1b02: אותו domain ואותו area, port 02. 0x140300: domain 0x14 (20).\nשני ה-devices באותו area ובאותו פורט פיזי: NPIV או NPV (כמה logins על פורט אחד).",
    "fc-names-5": "1. vMotion של VM עם NPIV.\n2. שני שרתים עם אותו WWPN (שכפול של service profile).\nהסכנה: שני devices עם אותו WWPN מקבלים גישה לאותם LUNs ומשחיתים דאטה. לפי ה-OUI רואים יצרן (Cisco UCS או VMware), ולפי ה-FCID רואים לאיזה סוויץ' ופורט הוא מחובר בכל פעם.",
    "fc-names-6": "VSAN 10 ב-core של A. domain-list: 0x0a (ה-core, principal), אין עוד domains כי ה-edges ב-NPV.\nשש השורות: PowerMax 1D:4: 50:00:09:73:00:12:34:05, NAA 5, OUI 000973 (EMC), FCID 0x0a0a00. PowerMax 2D:4: 50:00:09:73:00:12:34:45, 0x0a0b00. על port-channel 11: 20:00:00:25:b5:0a:00:03 (NAA 2, OUI 0025b5 Cisco UCS), 0x0a1402, ו-20:00:00:25:b5:0a:00:07, 0x0a1407. NetApp: 20:01:00:a0:98:5b:3c:11, NAA 2, OUI 00a098, 0x0a0c01. FI-A עצמו: 20:0b:00:2a:6a:1f:3e:c0, 0x0a1400.\n(1) כן: fc1/5 ו-fc2/5 קיבלו areas לפי הקצאה ולא לפי מספר פורט, אז area = פורט לא תמיד נכון ב-MDS.\n(2) כל ה-FCIDs על ה-port-channel חולקים domain ו-area (0x0a14), ושונים בבית ה-port: NPIV.\n(3) כן, שני פורטי NetApp עם אותו WWNN: אותו node, שני LIFs.",
    "fc-login-3": "1. zoning: האם השרת וה-target באותו zone בזונסט הפעיל.\n2. ב-fcns: האם השרת רואה את ה-target (GID_FT).\n3. masking במערך: האם ה-initiator ב-host/IG ונמצא ב-masking view.\n4. במערך: האם ה-initiator מחובר (logged in).\n5. בשרת: rescan, ולבדוק שה-HBA רואה את ה-target ב-/sys/class/fc_remote_ports.",
    "fc-login-4": "esx07, vmhba2 ל-fabric A: WWNN 20:00:00:25:b5:0a:00:07, WWPN 20:00:00:25:b5:0a:00:17. ב-Paths: 2 targets, 50:00:09:73:00:12:34:05 ו-50:00:09:73:00:12:34:45.\nMDS: על port-channel 11, VSAN 10, FCID 0x0a1407. ה-port-channel עם 41 WWPNs, כלומר FI. fcns: FC4 type scsi-fcp:init, symbolic name עם שם ה-host והדרייבר nfnic.\nהמערך: 50:00:09:73:00:12:34:05 על fc1/5, FCID 0x0a0a00, scsi-fcp:target.\nבשלבים: FLOGI ו-FCID = שלב 1, רישום ב-FCNS = שלב 2, ה-targets ב-Paths = PLOGI ו-PRLI שהצליחו (שלבים 4-5).\nב-fcns רשומים 18 targets, ה-host רואה 2: הוא רואה רק את מי שב-zone שלו.\nאין בסוויץ' טבלה של PLOGI ו-PRLI כי הם עוברים בין ה-host למערך בלבד. רואים אותם ב-Paths של vCenter ובמערך (ה-initiator logged in).\nאם ה-host היה נעצר בשלב 3: FLOGI ו-FCNS תקינים, אבל ב-Paths אפס targets ובמערך ה-initiator לא logged in.",
    "fc-flow-4": "(20%, 40%): slow drain. מוצאים את המכשיר בצד השני.\n(98%, 35%): over-utilization. מוסיפים רוחב פס או מפזרים עומס.\n(5%, 0%): תקין.\n(60%, 2%): תקין עם עומס בינוני, ממשיכים לעקוב.",
    "fc-flow-6": "מכשיר אחד (שרת או target) לא מחזיר credits מהר. ה-frames אליו נתקעים בתור של הסוויץ' שלו, ה-ISL נשאר בלי credits לכיוון הזה, וכל התנועה שעוברת באותו ISL ממתינה. השרתים בצד השני לא חוצים את ה-ISL הזה, אז הם תקינים.",
    "fc-flow-7": "fc1/5 (PowerMax): transmit B2B 32, receive 32. ירידות ל-0: 0. TxWait 0. ניצולת 18% יוצא, 9% נכנס. link resets 0. אחרי 10 דקות: אין שינוי. תקין.\nfc3/1 (member של port-channel 11 מול FI-A): transmit 64, receive 64. ירידות ל-0: 3,120, ועלו ב-40 בעשר דקות. TxWait 2.1%. ניצולת 22%. תקין, לעקוב.\nאין ISL ב-fabric.\n(1) השכן קובע כמה credits הוא נותן: המערך נותן 32, ה-FI נותן 64.\n(2) 10 ק\"מ ב-32G: בערך 8 credits לק\"מ, כלומר כ-80 נדרשים. 64 לא היה מספיק.\n(3) fc1/5 תקין, fc3/1 תקין עם TxWait קטן.\n(4) creditmon: אין אירועים. אירוע כזה אומר שהסוויץ' חיכה שנייה בלי credits ואיפס את הלינק כדי להחזיר אותם.",
    "fc-flow-8": "show npiv status: enabled. על port-channel 101: 48 logins, FCIDs 0x0a1400 עד 0x0a1431. ה-login 0x0a1400 עם OUI 002a6a הוא ה-NP port של ה-FI, השאר vHBAs של blades (OUI 0025b5).\nאין אצלנו edge NPV פיזי, ה-FI הוא ה-NPV.\nה-FI נכנס עם FLOGI, ה-vHBAs עם FDISC. לכולם domain של ה-core כי ה-core מחלק את הכתובות. ה-FI לא ב-domain-list כי ב-NPV הוא לא מצטרף ל-fabric.\nאם uplink בודד (לא port-channel) נופל: כל ה-logins שהוצמדו אליו נופלים ועושים login מחדש דרך uplink אחר, וה-hosts מרגישים כמה שניות בלי נתיב ב-fabric הזה. אם member אחד של port-channel נופל: ה-logins נשארים, רק רוחב הפס קטן.",
    "fc-flow-9": "FLOGI: ה-login הראשון לסוויץ'. show flogi database.\nFCID: הכתובת שהסוויץ' נותן. עמודת FCID ב-flogi database.\nFCNS: ה-name server של ה-fabric. show fcns database.\nscsi-fcp:init: ה-device רשום כ-initiator. FC4-TYPE:FEATURE ב-show fcns database detail.\nFDISC: login נוסף על אותו פורט. אין לו טבלה נפרדת, רואים כמה WWPNs על port-channel 101 ב-flogi database.\nNPIV: מאפשר כמה logins על פורט אחד. show npiv status.\nport-channel: כמה כבלים כלינק אחד. show port-channel summary.\nPLOGI ו-PRLI: login בין ה-host למערך. בסוויץ' לא רואים, רואים ב-Paths של vCenter.\nRSCN: הודעה על שינוי ב-fabric. show rscn statistics vsan 10.\nzone: מי מורשה לדבר עם מי. show zoneset active.\nTxWait: זמן שהפורט חיכה ל-credit. show interface port-channel 101 counters detailed, ו-txwait-history.\nBB_credit: כמה frames מותר לשלוח בלי אישור. show interface fc3/1 bbcredit.\ncredit loss recovery: איפוס לינק כשאין credits שנייה. show process creditmon credit-loss-events.",
    "fc-design-1": "fabric A: alias esx01_hba1, pmax_c1p1, pmax_c2p1. zones: z_esx01_hba1_pmax_c1p1, z_esx01_hba1_pmax_c2p1.\nfabric B: alias esx01_hba2, pmax_c1p2, pmax_c2p2. zones: z_esx01_hba2_pmax_c1p2, z_esx01_hba2_pmax_c2p2.\nסה\"כ 4 נתיבים לכל LUN.",
    "fc-design-2": "בעיות: כל RSCN מגיע ל-132 מכשירים, hosts רואים זה את זה ויכולים להפריע, אין הפרדה ביטחונית, ושגיאה במכשיר אחד משפיעה על כולם.\nמעבר: מוסיפים zones של SIST לכל host לפי סדר (בלי להסיר כלום), מפעילים, מאמתים נתיבים, ורק בסוף מוציאים hosts מה-zone הגדול. fabric אחד בכל פעם.",
    "ip-storage-3": "MTU לא אחיד: השרת והמערך עם 9000 ומתג באמצע עם 1500. קבצים קטנים נכנסים ב-frame רגיל, גדולים צריכים jumbo והם נזרקים. מוכיחים עם ping -M do -s 8972 בין השרת למערך: נכשל, ועם 1472 עובר.",
    "linux-1": "השרת lab-lnx01. שני כרטיסים: host1 (21:00:00:24:ff:4c:aa:01) ו-host2 (21:00:00:24:ff:4c:aa:02), שניהם online ב-16Gb. LUN אחד: mpatha, 50G, 4 נתיבים (sdb, sdc, sdd, sde), מערך PowerMax. מצורפת הטבלה.",
    "linux-2": "סרקתי עם rescan-scsi-bus.sh, ומצאתי sdf עד sdi בגודל 10G. ה-NAA 600009700001979001235330303041 תואם למה שהחופף נתן. multipath -ll: 4 נתיבים active.\nיצרתי XFS, mount ל-/data-test, והוספתי ל-fstab: /dev/mapper/mpathb /data-test xfs defaults,nofail 0 0.\nאחרי שהחופף הגדיל ל-15GB: rescan לכל נתיב (echo 1 > /sys/block/sdX/device/rescan), multipathd resize map mpathb, ואז xfs_growfs /data-test. df -h: לפני 10G, אחרי 15G, בלי umount.",
    "linux-3": "umount, הוצאתי מ-fstab, multipath -f mpathb, ואז echo 1 > /sys/block/sdX/device/delete לכל 4 הנתיבים. רק אז החופף הסיר במערך.\nבהפוך: אחרי שה-LUN הוסר במערך הנתיבים נשארו failed ב-multipath -ll. ניקיתי עם multipath -f ו-delete לכל נתיב. אין שגיאות I/O כי לא עשיתי mount.",
    "linux-10": "4K randread: כ-48,000 IOPS, 0.3ms. 1M read: כ-1,450MB/s. 4K randwrite: 31,000 IOPS. 1M write: 1,200MB/s.\nבעקומת התור: עד iodepth 16 ה-IOPS עולים כמעט לינארית, אחרי 32 ה-IOPS נשארים וה-latency רק גדל.",
    "linux-11": "אחרי mkfs: df 0%, במערך כמעט 0. אחרי כתיבת 50GB: df 50%, במערך 50GB. אחרי מחיקה: df 0%, במערך עדיין 50GB. אחרי fstrim -v: \"/data: 50 GiB trimmed\", ובמערך ירד לכמה MB. בלי fstrim המקום לא חוזר.",
    "linux-14": "שמות sdX נקבעים לפי סדר הגילוי ב-boot, וזה משתנה. ב-lab: lsblk מראה את mpatha, וב-/dev/disk/by-id יש dm-uuid-mpath-36000097... שתמיד מצביע על אותו LUN. התיקון: ב-fstab לפי UUID של מערכת הקבצים או /dev/mapper/mpatha.",
    "virt-1": "ה-VM lab-app01 רצה ב-vcsa-lab, datacenter DC-LAB, cluster CL-LAB-01, host esx01. הדיסקים על ds-pmax-lab-01. אין RDM. ב-Monitor > Performance ה-latency של הדיסק סביב 0.6ms.",
    "virt-4": "VMs ירוצו בסדר על 14 ה-hosts. vMotion או HA ל-2 ה-hosts האחרים ייכשלו (או DRS לא יעביר לשם). מגלים בדרך כלל רק בתקלה, כש-HA מנסה להעלות VM על host שלא רואה את ה-datastore. יותר מסוכן כי זה נראה תקין עד הרגע הכי גרוע.",
    "virt-6": "CL-PROD-02: N = 12, אחד ב-maintenance (esx-p2-09). 23 datastores משותפים, בדקתי 15 ראשונים.\n13 מתוך 15 מחוברים ל-12 hosts (כולל זה שב-maintenance).\nds-pmax-p2-07: 11 מתוך 12, חסר esx-p2-11. ה-device לא קיים בו ב-Storage Devices: כנראה ה-host לא ב-masking view במערך.\nds-ntap-p2-03: 10 מתוך 12, חסרים esx-p2-11 ו-esx-p2-12. ה-device קיים בשניהם אבל לא mounted: כנראה הוסיפו את שני ה-hosts אחרי יצירת ה-datastore ולא עשו rescan.\nהעברתי את שני הממצאים לחופף.",
    "k8s-basics-1": "6 nodes: 3 masters ו-3 workers, OpenShift 4.14. ב-namespace lab-db יש StatefulSet בשם pg עם 3 פודים, על worker-1, worker-2, worker-3. ב-describe ראיתי את ה-PVC, את ה-image ואת ה-events: Scheduled, Pulled, Started.",
    "k8s-basics-5": "הפוד תקוע ב-Terminating כי יש לו finalizer שאף controller לא מטפל בו. ב-oc get pod -o yaml רואים את metadata.finalizers. הסרתי עם oc patch pod stuck-pod --type=merge -p '{\"metadata\":{\"finalizers\":null}}' והוא נמחק מיד. בפרודקשן לא עושים את זה בלי להבין קודם מי היה אמור לטפל ב-finalizer.",
    "mds-intro-4": "edge ב-NPV לא מקבל domain ID ולא משתתף ב-fabric services: הוא מעביר את ה-FLOGI של השרתים ל-core כ-FDISC (NPIV). מרוויחים: פחות domains, zoning במקום אחד בלבד, ואין interop בין יצרנים (ה-FI של Cisco UCS לא צריך לדבר FSPF עם ה-core). מפסידים: ה-edge תלוי ב-core, ותנועה בין שני שרתים באותו edge עוברת דרך ה-core. אם כל MDS קטן היה סוויץ' מלא, כל אחד היה מחזיק עותק של ה-zoneset, כל activate היה מופץ לכולם, והסיכוי ל-merge שנכשל היה גדל.",
    "mds-intro-5": "השערות: 1. reset או נפילה של ה-line card עצמו (רואים ב-show module ו-show logging onboard של המודול). 2. בעיה ב-fabric module או ב-crossbar שמשרת את הסלוט הזה. 3. switchover של supervisor, אבל אז כל הכרטיסים היו נפגעים, אז פחות סביר.\nאיפה מחפשים: show logging log סביב הזמן, show module, show logging onboard module X, show interface counters של הפורטים בכרטיס, ו-show system reset-reason.",
    "mds-concepts-2": "מיד אחרי ההחלפה: ב-FLOGI database של A מופיע ה-WWPN החדש על הפורט של השרת. ב-active zoneset ה-member של השרת (ה-device-alias) בלי *, כי הוא עדיין מצביע על ה-WWPN הישן שכבר לא מחובר. לכן אין לשרת גישה דרך A.\nב-enhanced: ה-zone מכיל את השם עצמו. מספיק לשנות את ה-WWPN מאחורי ה-device-alias ולעשות device-alias commit. ה-zoning מתעדכן לבד, בלי activate.\nב-basic: ה-zone שומר את ה-WWPN עצמו, אז שינוי ה-alias לא מספיק. צריך גם לעדכן את ה-member ב-zone, להפעיל את ה-zoneset ולעשות zone commit.\nבשני המקרים צריך גם לעדכן את ה-host במערך ל-WWPN החדש.",
    "mds-concepts-4": "השערות: 1. ה-uplink port-channel של ה-edge ל-core נפל או איבד member, ובזמן ה-re-login כל השרתים איבדו נתיב. 2. ה-edge עצמו עשה reload או שדרוג. 3. שינוי ב-VSAN או ב-allowed VSANs על ה-port-channel.\nמה לבדוק: ב-core, show logging log סביב הזמן ו-show port-channel summary; ב-edge, show npv status ו-show system uptime; ובכל השרתים, האם כולם עשו FDISC מחדש באותה שנייה.",
    "mds-1": "fabric A: 2 VSANs (10, 4094 ריק), 412 zones פעילים מתוך 418 מוגדרים, 236 FLOGIs, 4 port-channels מול FIs, כולם עם 4 members up, NX-OS 9.3(9) בכל הסוויצ'ים, domain 0x0a.\nfabric B: אותו דבר, עם 409 zones פעילים ו-domain 0x14.\nההבדל: 3 zones שקיימים ב-A ולא ב-B (שרתים שנחשפו רק בצד אחד). צירפתי את הרשימה.",
    "mds-2": "fc1/5 (esx01 hba1): FCID 0x0a0500, WWPN 21:00:00:24:ff:4c:aa:01, 16G, credits 32/32, ניצולת 3%, 0 שגיאות.\nfc2/1 (PowerMax dir 1D port 4): FCID 0x0a0a00, ניצולת 21% Rx, 0 CRC.\nport-channel 11 (FI-A): 4 members של 32G, ניצולת 12%, אין TxWait.\nצירפתי את הפלט המלא עם ההסבר לכל שורה.",
    "mds-4": "עשיתי write erase ו-reload, ואז setup dialog. ב-core: feature npiv ו-feature fport-channel-trunk. ב-edge: feature npv (עושה reload), port-channel 20 מ-fc1/1 ו-fc1/2 במצב NP, trunk עם VSAN 10.\nshow npv status ב-edge: ה-uplink up, external interface port-channel 20, VSAN 10.\nshow flogi database interface port-channel 20 ב-core: ה-NP port ועוד FDISC אחד של ה-host שחיברנו.",
    "mds-5": "ב-VSAN 10: 6 zones עם member בלי * (4 שרתים שהוחזרו, 2 פורטים של מערך ישן), 2 zones עם יותר מ-initiator אחד (משנים קודמות), 11 aliases שלא בשום zone, ו-3 hosts עם zone רק ב-fabric A.\nבטבלה: לכל ממצא למה זה בעיה ומה הסיכון בהסרה. העיקר: ב-zones בלי *, member יכול להיות שרת שכבוי לתחזוקה ולא שרת שהוחזר. לפני הסרה בודקים מול CMDB ומול הבעלים.",
    "mds-6": "port-channel 11 מול FI-A. Port mode TF: trunking מופעל כי ה-FI מעביר כמה VSANs.\nTrunk vsans (admin allowed and active): 1, 10. (up): 10. (isolated): 1. VSAN 1 מותר אבל לא up כי ב-FI אין עליו vHBAs. אין (initializing).\n4 members: fc1/13, fc1/14, fc3/13, fc3/14. על שני כרטיסים, 4 × 32G = 128G.\nFLOGIs: 41, כלומר 40 vHBAs ועוד ה-FI עצמו.\nב-fabric B: port-channel 21, אותם 4 members על אותם מספרים, 41 FLOGIs.\n(א) member נופל: רוחב הפס יורד ל-96G, ה-logins נשארים, ה-hosts לא מרגישים.\n(ב) VSAN 10 יורד מה-allowed: כל ה-vHBAs ב-A נופלים, ה-hosts נשארים רק עם B.\n(ג) כרטיס נופל: שני members נופלים, 64G נשארים.\nממצא לחופף: VSAN 1 מותר ב-trunk בלי סיבה. כדאי להוריד אותו מה-allowed בחלון.",
    "congestion-1": "התחלתי מ-show logging onboard txwait, שהראה 14 פורטים. 10 הראשונים בטבלה המצורפת. שניים בולטים: fc3/14 (שרת backup) עם TxWait של 38% וניצולת 22%: slow drain. ו-port-channel 11 של FI-A עם TxWait 9% וניצולת 91% בשעות הגיבוי: over-utilization.",
    "congestion-2": "ב-congestion של slow drain ה-host מבקש יותר דאטה (קריאות) ממה שהוא מספיק לקלוט. ה-target שולח, וה-frames נתקעים בפורט היציאה אל ה-host. DIRL מגביל את קצב הבקשות שה-host שולח (ה-ingress של הפורט שלו), ולכן גם את כמות הדאטה שתחזור אליו, בלי לזרוק frames.\nאם ה-host עושה בעיקר כתיבות גדולות, הדאטה זורם ממנו החוצה, ה-egress אליו לא עמוס, והגבלת ה-ingress רק תאט את הכתיבות שלו בלי לפתור כלום.",
    "congestion-3": "core-a1 (8.2(1)): מדיניות פעילה fabricmon_edge_policy ל-edge ו-default ל-core. counters: credit-loss-reco: 1 אירוע ב-poll של שנייה, warning. tx-credit-not-available: 10% מהזמן בחלון של שנייה, warning. tx-wait: 30% מהזמן, warning. invalid-crc: 5 ב-60 שניות, warning. link-loss: 5 ב-60 שניות, portguard flap. tx-discards ו-timeout-discards: 200 ב-60 שניות, warning. congestion-drop timeout 200ms ל-edge.\ncore-b1 (9.4(1)): אותה מדיניות ועוד tx-datarate 80% ו-rx-datarate 80%, ו-feature fpm מופעל, אבל בלי counter עם DIRL או cong-isolate.\nהמדיניות של edge חלה על F ports (hosts ומערכים), ושל core על E ו-TE. זה חשוב כי slow drain מתחיל ב-edge.\nבלי DIRL host שעושה slow drain היום רק מייצר התראות. אף אחד לא מאט אותו אוטומטית.\nחמשת אירועי PMON האחרונים: tx-wait על fc3/14 (שרת backup, bkp-srv02), שלוש פעמים בין 02:00 ל-03:00, ו-invalid-crc פעמיים על fc1/22.",
    "congestion-4": "fc3/14, bkp-srv02 (ה-device לפי FLOGI ו-symbolic name: QLE2772, driver qla2xxx).\nמתי: txwait-history של 72 שעות מראה עמודה כל לילה בין 01:50 ל-03:10. OBFL מאשר את אותן שעות.\nכמה: output rate של 5 דקות 2.1Gbps חלקי 32G = 7%. TxWait 38%. slow drain.\nחומרה: 0 timeout discards, 0 credit loss, 0 link resets.\nב-fabric B אותו host על fc3/14 עם TxWait של 35% באותן שעות: הבעיה בשרת, לא בכבל.\nשכבה פיזית: Rx −2.6dBm, 0 CRC. תקין.\nמסקנה: slow drain של bkp-srv02 בחלון הגיבוי, בשני ה-fabrics. החומרה בינונית, אין discards. על core-a1 יש רק התראה. פנייה לצוות המחשוב: השרת לא קולט בקצב שהוא מבקש בין 01:50 ל-03:10, לבדוק את ה-queue depth וה-driver של ה-HBA.",
    "congestion-5": "port-monitor: המנגנון שבודק מונים מול ספים. show port-monitor active.\nTxWait: זמן שהפורט חיכה ל-credit. show interface ... counters detailed.\nTF port-channel: port-channel עם trunking מול FI. show interface port-channel 101, Port mode TF.\ntrunk VSANs (up): ה-VSANs שעובדים בפועל על ה-trunk. show interface port-channel 101 trunk vsan.\ntx-credit-not-available: מונה של זמן בלי credits לשידור. counters detailed.\ntimeout discards: frames שנזרקו כי חיכו יותר מדי. counters detailed, ב-fc1/5.\nOBFL: לוג שנשמר על הכרטיס. show logging onboard.\ncredit loss recovery: איפוס לינק כשאין credits. show process creditmon credit-loss-events.\nenhanced: מצב zoning עם session ו-commit. show zone status vsan 10.\ndefault-zone deny: מי שלא ב-zone לא מדבר. show zone status vsan 10.\ndevice-alias: שם ל-WWPN בכל ה-fabric. show device-alias database.\nDIRL ו-FPM: הגבלת קצב אוטומטית. show feature | include fpm, מופעל רק ב-core של 9.4.\ncongestion-drop timeout: זמן מקסימלי של frame בתור. show running-config | include drop.\nportguard: פעולה על פורט אחרי סף. בשורות המדיניות ב-show port-monitor active.",
    "ucs-1": "service profile של esx03: vHBA-A עם WWPN 20:00:00:25:b5:0a:00:03 ב-fabric A, VSAN 10, יוצא ב-port-channel 11 (FI-A) ב-core A, zones z_esx03_a_pmax_1d4 ו-z_esx03_a_pmax_2d4. vHBA-B: 20:00:00:25:b5:0b:00:03, fabric B, VSAN 20, port-channel 21, שני zones מקבילים. הטבלה מצורפת.",
    "ucs-3": "1. ב-UCS: ה-VSAN של vHBA-B ב-service profile. מאשר אם הוא VSAN שלא מותר על ה-uplink של FI-B.\n2. ב-core B: show interface port-channel 21 trunk vsan. מאשר אם ה-VSAN לא ב-allowed.\n3. ב-UCS: WWPN pool. מאשר אם אותו WWPN כבר בשימוש ב-profile אחר (conflict).\n4. ב-FI-B: show npv flogi-table, האם ה-vHBA בכלל ניסה להתחבר.\n5. מצוות המחשוב: שה-OS עלה וה-driver טעון. vHBA \"up\" ב-UCS לא אומר שה-OS שלח FLOGI.",
    "mds-lab-1": "show device-alias status: Mode Enhanced, Fabric Distribution Enabled.\nהגדרתי device-alias esx-lab02_hba1 ל-21:00:00:24:ff:4c:ab:01. לפני ה-commit החופף ניסה מחשבון אחר וקיבל: Device-alias: Lock already held by another user. אחרי device-alias commit הוא הצליח.\nzone z_esx-lab02_hba1_pmax_1d4 עם esx-lab02_hba1 ו-pmax_1d4, הוספה ל-ZS_LAB_A, activate, zone commit. בשני ה-members יש *.\nהחלפת כרטיס: באותו session מחקתי את ה-alias והגדרתי אותו מחדש עם 21:00:00:24:ff:4c:ab:09, commit. ב-show zoneset active ה-member עדיין esx-lab02_hba1, עם * (החלופי מחובר), וב-show zone name אותו zone בלי שינוי. לא הייתי צריך לגעת ב-zone.\nהחזרתי את ה-WWPN המקורי, commit, ו-* חזר.\nב-basic היה צריך גם לשנות את ה-member ב-zone, להפעיל את ה-zoneset ולעשות zone commit, כי שם ה-zone שומר WWPN.",
    "mds-lab-2": "לפני: Full Zoning Database: Zones 14, Aliases 0.\nיצרתי fcalias esx-lab02_fa_srv_hba1 ו-zone esx-lab02_z_fa_test עם ה-fcalias ו-pmax_1d4. activate ו-commit, * בשניהם.\nה-fcalias מופיע ב-show fcalias vsan 20, המונה Aliases עלה ל-1, ולא מופיע ב-show device-alias database. הנעילה היא של ה-zoning: ה-fcalias הוא חלק מה-zone session.\nהמרה: הוספתי את esx-lab02_hba1 (device-alias) ל-zone, activate ו-commit, ה-* נשארו. אחר כך הסרתי את ה-member של ה-fcalias, activate ו-commit. מחקתי את ה-fcalias ו-commit. אחרי כל שלב רשמתי show zone name.\nמונה Aliases: 0, 1, 0.\nבסוף הסרתי את ה-zone לפי הסדר של \"הסרה נקייה\".",
    "mds-lab-3": "fabric A: השרת על fc1/9 (0x140200), פורטי המערך pmax_1d4 על fc1/1 ו-pmax_2d4 על fc1/2. ב-fcns: השרת scsi-fcp:init, שני פורטי המערך scsi-fcp:target.\nshow zone status: אין הפרש בין full ל-active.\nzone z_esx-lab02_hba1_pmax עם esx-lab02_hba1, pmax_1d4, pmax_2d4. הוספה ל-ZS_LAB_A, activate, zone commit. ב-show zoneset active שלושתם עם *, show zone member pwwn מראה את ה-zone, session none, ומספר ה-zones עלה מ-14 ל-15.\nאחרי האימות אותו דבר ב-B, עם pmax_3d4 ו-pmax_4d4.\nב-zone שבניתי 3 זוגות מורשים (כולל target-target המיותר). בשיטה של target אחד ל-zone הייתי צריך 2 zones לכל fabric, ועם smart zoning 2 זוגות ב-zone אחד.\nבייצור: שלושת ה-zones של ESXi שבדקתי בנויים כ-initiator אחד עם כל ה-targets שלו באותו fabric.",
    "mds-lab-4": "esx-lab02 (blade). vmhba2: Cisco VIC FCoE, Online, WWNN 20:00:00:25:b5:aa:00:02, WWPN 20:00:00:25:b5:aa:01:02. vmhba3: WWPN 20:00:00:25:b5:bb:01:02. השוויתי ל-vHBAs ב-MCP של UCS: vHBA-A = vmhba2, vHBA-B = vmhba3.\nב-flogi database: vmhba2 ב-A על port-channel 11, VSAN 20. vmhba3 ב-B על port-channel 21, VSAN 21.\nתחזית: 2 נתיבים דרך A, 4 אחרי B.\nfabric A: device-alias, commit, zone z_esx-lab02_vmhba2_pmax עם pmax_1d4 ו-pmax_2d4, ZS_LAB_A, activate, zone commit, * לכולם. rescan: ב-vmhba2 שני נתיבים, ה-targets בדיוק פורטי ה-zone.\nאחר כך B ו-rescan: ב-Storage Devices, ה-LUN עם 4 נתיבים. כמו התחזית.\nהטבלה מצורפת.",
    "mds-lab-5": "הסדר שהחופף בחר: הוא הסיר קודם את ה-LUN במערך, עשיתי rescan, ואז zoning.\nfabric A: הוצאתי את ה-zone מ-ZS_LAB_A, מחקתי אותו, activate, zone commit. אחר כך no device-alias name esx-lab02_vmhba2 ו-device-alias commit.\nאימות: show zone member pwwn לא מחזיר zone, show device-alias name לא מוצא, session none, 14 zones כמו בהתחלה. rescan: אין נתיבים ב-vmhba2. אחר כך B, אותו דבר.\nה-alias אחרון כי zone שמפנה ל-alias שנמחק נשאר עם שם שלא מתורגם. מוציאים מה-zoneset לפני המחיקה כי zone שחבר ב-zoneset לא נמחק נקי. אם מחקתי ועשיתי commit בלי activate, ה-active עדיין מכיל את ה-zone והגישה נשארת עד ההפעלה הבאה, של מישהו אחר.",
    "mds-lab-6": "המצב הקיים: fabricmon_edge_policy פעילה ל-edge.\nיצרתי noam-pm-lab עם counter state-change. ההפעלה נכשלה: Another policy is already active for this port type. הורדתי את fabricmon_edge_policy ורשמתי את שמה, והפעלתי את שלי.\nלשרת יש נתיבים דרך B. shutdown על fc1/9, 10 שניות, no shutdown.\nהודעות: 09:41:20 PMON-SLOT1-3-RISING_THRESHOLD_REACHED: State Change has reached the rising threshold (port=fc1/9 [0x1008000], value=2). 09:42:20 PMON-SLOT1-5-FALLING_THRESHOLD_REACHED, value=0. באותן שעות ב-Splunk.\nהחזרתי: הסרתי את המדיניות שלי והפעלתי את fabricmon_edge_policy. show port-monitor active זהה לרישום.\nההודעה מגיעה עד דקה אחרי כי הבדיקה כל poll-interval של 60 שניות. עם falling שווה ל-rising ההתראה הייתה מהבהבת. אין portguard כי לא רוצים שהמדיניות תוריד פורט של שרת.",
    "mds-lab-7": "fc3/14, 24 השעות עד 16/12 08:00.\nCLI: txwait-history, דקה/שעה/72 שעות. שיא 02:10, 38%. השעון UTC+2.\nSANset: נקודה כל 5 דקות, שעון ישראל. הפורט כתום (slow drain), שיא 02:10, אבל 24% ולא 38%.\nSplunk: 3 אירועי PMON RISING על tx-wait בין 02:05 ל-02:40.\nNDFC: נקודה כל 5 דקות, שעון UTC: השיא מופיע ב-00:10.\nהפערים: SANset מראה ממוצע של 5 דקות, אז השיא נמוך יותר. NDFC ב-UTC, אז שעתיים הפרש.\nמה קרה: בחלון הגיבוי bkp-srv02 עשה slow drain של כחצי שעה.",
    "mds-lab-8": "30 ימים, שני ה-fabrics, מ-Splunk.\n1. fc3/14 ב-A וב-B (bkp-srv02): tx-wait כל לילה 02:00. דפוס ידוע, גיבוי. להעביר לצוות הגיבוי עם המספרים.\n2. fc1/22 ב-A (esx-p1-09): invalid-crc 11 פעמים בשעות שונות, רק ב-A. תקלה אמיתית: SFP או כבל. לפתוח טיפול.\n3. port-channel 11 ב-A: IF_DOWN של member אחד, 2 פעמים, באותה דקה כמו שדרוג של FI-A. תחזוקה.\n4. fc2/7 ב-B (esx-p2-04): IF_DOWN 4 פעמים, תואם ל-Enter maintenance mode ב-vCenter. תחזוקה.\n5. fc1/30 ב-A (ntap-02 0e): tx-datarate 80% כל יום ב-10:00. רעש, הסף נמוך לפורט מערך. להציע סף אחר.",
    "mds-lab-9": "esx-p1-04, LUNs על PowerMax בלבד. vmhba2 ב-A, vmhba3 ב-B. ב-Paths של LUN אחד: 4 נתיבים, כולם Active, targets 1D:4 ו-2D:4 (A), 3D:4 ו-4D:4 (B).\nMDS A: zone z_esx-p1-04_hba2_pmax עם 1D:4 ו-2D:4, כולם עם *. MDS B: zone מקביל עם 3D:4 ו-4D:4, כולם עם *.\nSANset: 4 נתיבים.\nצפוי לפי ה-zoning: 2 לכל vmhba, 4 בסך הכל. תואם, אין פערים.",
    "mds-lab-10": "show accounting log מגיע 9 ימים אחורה ב-core-a1 ו-12 ב-core-b1.\nציר הזמן:\n10/12 11:05, A, VSAN 10: zone חדש ל-esx-p1-13. 10/12 11:20, B, VSAN 20: ה-zone המקביל.\n13/12 14:40, A ו-B: הסרת zones של sql-old03 בשני ה-fabrics.\n15/12 09:30, A בלבד: device-alias commit ששינה את ה-WWPN של esx-p2-06_hba2. ב-B אין שינוי מקביל, אבל זה תואם להחלפת כרטיס רק בצד A.\n16/12 13:10, B בלבד: zoneset activate בלי שינוי ב-zones. לא מצאתי הסבר. שורה לחופף.\nSplunk ו-SANset תואמים לסוויצ'ים.",
    "mds-lab-11": "Splunk: איפה שה-syslog של ה-MDS נאסף. חיפוש index=network host=core-b1 PMON.\nsyslog: הלוג שהסוויץ' שולח. show logging server.\nPMON: הודעה של port-monitor. show logging log | include PMON.\nRISING_THRESHOLD_REACHED ו-FALLING_THRESHOLD_REACHED: המונה עבר את הסף כלפי מעלה, וחזר מתחת לסף התחתון. באותו חיפוש.\nlogical-type edge: המדיניות חלה על F ports. show port-monitor active.\ntxwait-history: גרף של TxWait לאורך זמן. show interface fc3/14 txwait-history.\nslow drain: TxWait גבוה עם ניצולת נמוכה. מפת הפורטים ב-SANset, בצבע כתום.\nImpact if down: מה ייפגע אם הפורט ייפול. מסך הפורט ב-SANset.\nNexus Dashboard Fabric Controller ו-SAN Insights: אין אצלנו NDFC, אז דילגתי על שני המונחים. גם ECT (זמן ההשלמה של פעולה) מגיע משם.\naccounting log: מי שינה מה. show accounting log.",
    "vmware-1": "datastore ds-pmax-lab-01, NAA 60000970000197900123533030303441. ב-esx01: LUN ID 12, 500GB, Attached, Hardware Acceleration Supported. 4 נתיבים: שניים Active (I/O) ושניים Active, דרך vmhba1 ו-vmhba2. ב-esx02: אותו LUN ID, אותם 4 נתיבים.\nלא כל הנתיבים Active (I/O): ב-PowerMax כל הנתיבים בדרך כלל AO, אז בדקתי שוב. מסתבר שה-PSP הוא MRU ולא Round Robin, ולכן I/O עובר רק בנתיב אחד לכל כרטיס. שאלה לחופף: זה מכוון?",
    "vmware-3": "הזמן הולך בתוך ה-host: KAVG של 10.5ms, וכמעט כולו Queue latency של 10ms. ה-device עצמו (DAVG 1.5ms) מהיר.\nזה אומר ש-I/O מחכה בתור של ה-host לפני שהוא יוצא למערך. ה-queue depth של ה-device או של ה-HBA מלא.\nמה לא לעשות: לא לפתוח טיפול במערך או ב-fabric, הם בסדר.\nלצוות VMware: לבדוק את ה-queue depth של ה-device וה-HBA, SIOC אם מופעל, ואם יש VM רועשת על אותו datastore. אצרף את גרף Disk של ה-host עם ארבעת המדדים באותו זמן.",
    "vmware-4": "datastore ds-pmax-p1-11, NAA 60000970000197900123533030303441, CL-PROD-01 עם 13 hosts.\nהטבלה: 12 hosts עם 4 נתיבים, 4 Active, 0 Dead, אותם 4 targets.\nesx-p1-09: 3 נתיבים, 1 Dead. ב-Events: Lost path redundancy ב-12/12 03:14. ב-Storage Adapters, vmhba2 רואה target אחד במקום שניים.\nצפוי: 1 vmhba בכל fabric × 2 פורטי מערך = 2 לכל fabric, 4 בסך הכל.\nהמשך ב-MDS A: ה-WWPN של vmhba2 על fc1/22, ב-zone עם 1D:4 ו-2D:4, שניהם עם *. הנתיב החסר קשור כנראה ל-CRC שראיתי על fc1/22 בניתוח של 30 הימים. העברתי לחופף.\nהשוויתי את esx-p1-02 ללשונית Paths ב-UI: 4 נתיבים, 2 Active (I/O) ו-2 Active, ובטבלה 4 Active. תואם.",
    "vmware-ops-3": "במערך: 4 ה-LUNs ממופים לשני ה-hosts (וכל host שה-VMs יכולות לרוץ עליו), באותו LUN ID בכל host.\nב-VM, Edit Settings: בקר SCSI נפרד (PVSCSI) עם SCSI Bus Sharing Physical, וכל RDM ב-Physical compatibility mode. בשנייה מוסיפים את אותם קבצי mapping (Existing Hard Disk).\nמצוות VMware: להגדיר perennially reserved על 4 ה-devices בכל ה-hosts, ו-DRS rule שמפריד את שתי ה-VMs.\nבלי perennially reserved: ב-reboot ה-host מנסה לסרוק את ה-LUNs, נתקל ב-SCSI reservation של ה-WSFC על כל אחד, ומחכה ל-timeout. ה-boot וה-rescan לוקחים הרבה מאוד זמן.",
    "vmware-ops-4": "קופה ראשית החזירה 23 LUNs unused. בדקתי 5:\n1. naa.60000970000197900123533030303512: esx-p1-01 עד 13. עמודת Datastore ריקה, RDM של VM כבויה sql-old03. לא למחוק בלי בעל ה-VM.\n2. ...3513: אותם hosts. ריק, לא RDM. במערך לבדוק masking view ו-I/O.\n3. ...3520: רק esx-p2-11. ריק. כנראה מאותו masking view של host פיזי. לבדוק במערך אם יש host פיזי ב-IG.\n4. naa.600a098038314e63244a6b2d5a6e5a10 (NetApp): esx-p2-01 עד 12. ריק, לא RDM. לבדוק igroup ו-I/O.\n5. ...3530: esx-p1-01 עד 13. ריק, לא RDM. לבדוק snapshots ורפליקציה.\nלכל אחד במערך: לאיזה masking view או igroup, I/O בשבוע האחרון, snapshots ורפליקציה.",
    "vmware-ops-7": "VM sql-clu01-n1: Hard disk 3, Physical, Physical LUN naa.60000970000197900123533030303601, Disk File [ds-pmax-p1-05] sql-clu01-n1/sql-clu01-n1_2.vmdk, SCSI(1:0). SCSI Bus Sharing: Physical.\nקובץ ה-mapping על ds-pmax-p1-05, אותו datastore של שאר קבצי ה-VM.\nב-esx-p1-03: LUN ID 31, 500GB, עמודת Datastore ריקה, 4 נתיבים.\nבסקריפט: 13 ה-hosts רואים את ה-NAA, כולם LUN ID 31, 4 נתיבים.\n(א) ה-VM תאבד את הדיסק: קובץ ה-mapping הוא מה שמחבר אותה ל-LUN.\n(ב) ה-vMotion ייכשל בבדיקת התאימות.\n(ג) הגדלה במערך, Rescan Storage בכל ה-hosts, ואז בתוך ה-guest rescan והגדלת ה-filesystem. ב-pRDM לא צריך לשנות כלום ב-Edit Settings.\n(ד) Physical: שתי VMs על hosts שונים חולקות את הדיסק (WSFC). לצוות VMware מעבירים את רשימת ה-NAAs להגדרת perennially reserved.",
    "vmware-ops-8": "Rescan Storage: סריקה של ה-adapters. Host > Configure > Storage Adapters, או קליק ימני על הקלאסטר.\nStorage Devices: רשימת ה-LUNs. Host > Configure > Storage Devices.\nIncrease Datastore Capacity ו-Expandable: האשף מקליק ימני על ה-datastore, עמודת Expandable.\nVMFS6: Datastore > Summary, Type.\nDevice Backing ו-extent: Datastore > Configure > Device Backing.\nNAA: באותו מסך, ובעמודת Name של Storage Devices.\nHardware Acceleration: עמודה ב-Storage Devices.\nATS, XCOPY, UNMAP: אין להם שדה. ההשפעה: Hardware Acceleration Supported, ו-Space Reclamation ב-Datastore > Configure > General.\nLost path redundancy: Host > Monitor > Events.\nPaths ו-Dead: Storage Devices > Paths, עמודת Status.\nPhysical device command latency ו-Kernel command latency: Host > Monitor > Performance > Advanced > Disk.\nSIOC: Datastore > Configure > General, Storage I/O Control.\nמה קרה: DAVG נמוך ו-KAVG גבוה, אז ה-I/O חיכה בתור ב-host. עם נתיב Dead אחד ובלי SIOC, כנראה פחות נתיבים לאותו עומס והתור התמלא.",
    "vmware-lab-1": "לפני: esx-lab01 עם 14 devices, esx-lab02 עם 14. ה-NAA שקיבלתי לא נמצא. תחזית: אחרי rescan יופיעו שני devices של 50GB בכל host.\nRescan Storage על CL-LAB: Rescan all HBAs ו-Rescan VMFS על 4 ה-hosts.\nאחרי: 16 devices בכל host. naa.60000970000197900123533030304130: LUN ID 21, 50GB, Supported, 4 נתיבים. naa.60000970000197900123533030304131: LUN ID 22, אותו דבר.\nNew Datastore דרך esx-lab01, בחרתי לפי ה-NAA: ds-pmax-lab-50-lab, VMFS6, כל המקום.\nאימות: 4 hosts, extent אחד על ה-NAA הנכון, mounted בכולם. Events: Created VMFS datastore על esx-lab01, ו-Mounted על השאר.\n(א) vCenter מריץ rescan VMFS על שאר ה-hosts, והם מוצאים את ה-VMFS על אותו LUN. (ב) רק host אחד היה רואה את ה-datastore. (ג) הייתי מגלה רק ב-Device Backing, שה-NAA לא תואם.",
    "kupa-2": "esx07, vmhba2, PWWN 20:00:00:25:b5:0a:00:17.\nPWWN To ESX: esx07.prod.local, vcsa-prod01, fabric A.\nMDS A: show flogi database: port-channel 11, VSAN 10.\nמסך ESX Hosts: esx07 ב-CL-PROD-01, אותם WWPNs.\nשלושתם מסכימים. ההבדל היחיד: PWWN To ESX לא יודע על ה-port-channel, רק על ה-fabric.",
    "kupa-3": "esx-lab03. צפי: device-alias חדש esx-lab03_hba1 ב-A ו-esx-lab03_hba2 ב-B, zone אחד לכל fabric עם שני פורטי המערך, הוספה ל-ZS_LAB_A ו-ZS_LAB_B, activate ו-commit. במערך: initiator group חדש ו-masking view, בלי LUNs.\nהרצנו. אימות: show device-alias name, show zoneset active עם *, show zone status: session none. במערך: ה-IG וה-MV קיימים.\nמה היה שונה: הכלי יצר zone לכל target (שני zones לכל fabric) ולא zone אחד עם שני targets.",
    "kupa-4": "כל שלושת הכלים מציגים צילום שנאסף במחזור האחרון של ה-collector, לא מצב חי. אם המחזור רץ לפני 30 דקות, ה-datastore עדיין שם.\nזה מסוכן כשמחליטים על פעולה הרסנית (למשל מחיקת LUN או zone) לפי הצילום: אולי משהו כבר השתנה.\nמוודאים מצב נוכחי בכלי המקור: vCenter עבור ה-datastore, המערך עבור ה-LUN וה-masking, ה-MDS עבור ה-zoning. ובודקים את זמן הצילום שמופיע בכל מסך.",
    "kupa-5": "vcsa-prod01, צילומים מ-14/12 ומ-15/12. diff: נוסף ds-pmax-p1-24, נעלם RDM אחד של sql-old03, 6 VMs עברו datastore, esx-p1-13 נוסף ל-CL-PROD-01.\nראיות: Create VMFS datastore על esx-p1-02, 14/12 15:42, ע\"י משתמש של הצוות. Relocate virtual machine ×6, 15/12 01:10, ע\"י חשבון השירות של DRS. Add host, 15/12 10:05.\nה-LUN של ds-pmax-p1-24: לפי ה-NAA במערך, ממופה ל-masking view של CL-PROD-01, 4 נתיבים בכל 13 ה-hosts, כולל esx-p1-13.\nב-Tasks מצאתי Create snapshot שנמחק אחרי 20 דקות. הוא לא ב-diff כי ה-collector רואה רק מצבים, לא מה שקרה ביניהם.",
    "sanset-2": "VM app-erp02 על ds-pmax-p1-11. SANset: host esx-p1-04, vmhba2 20:00:00:25:b5:0a:00:24 (A) ו-vmhba3 20:00:00:25:b5:0b:00:24 (B), FI-A ו-FI-B, port-channel 11 ב-A ו-21 ב-B, targets 1D:4 ו-2D:4 ב-A, 3D:4 ו-4D:4 ב-B.\nvCenter: אותם WWPNs.\nMDS A: flogi על port-channel 11, VSAN 10. zone z_esx-p1-04_hba2_pmax עם 1D:4 ו-2D:4, כולם עם *.\nMDS B: flogi על port-channel 21, VSAN 20. zone מקביל עם 3D:4 ו-4D:4.\nהכל תואם. החלק של המערך בשבוע של PowerMax.",
    "sanset-5": "מאשר שזה המערך: DAVG גבוה (למשל 15ms) ו-KAVG נמוך, באותו זמן latency גבוה של ה-SG במערך, ופורטי ה-FA עם ניצולת או queue גבוהים. ב-MDS אין TxWait על פורטי המערך או ה-host.\nמפריך: ה-SG במערך עם latency נמוך בזמן ש-DAVG גבוה. אז הזמן הולך בדרך.\nמראה על ה-fabric: TxWait גבוה בפורט של ה-host או ב-port-channel של ה-FI, ניצולת קרובה ל-100% ב-port-channel, או שגיאות CRC. ואם התופעה רק ב-fabric אחד, זה כבל, SFP או HBA בצד הזה.\nבכל שכבה משווים את אותן דקות, באותו אזור זמן.",
    "paas-1": "ds-pmax-p1-11. Claude ענה: NAA 60000970000197900123533030303441, PowerMax 0123, device 0041A, ב-SG_ESX_PROD01. הכלים שהוא השתמש בהם: kupa datastores ו-pmax device lookup, והוא הראה את הפלט.\nאימות: vCenter, Device Backing: אותו NAA. Unisphere: device 0041A עם אותו WWN, ב-SG_ESX_PROD01. תואם.",
    "paas-5": "SANset צודק לחכות. סדר הבדיקות: 1. vCenter, Storage Devices בכל ה-hosts שרואים אותו: אין datastore ואין RDM? 2. VMs כבויות עם RDM ל-NAA הזה (kupa RDMs, או Edit Settings). 3. במערך: לאיזה masking view הוא ממופה. אם יש שם host פיזי או קלאסטר אחר, הוא כנראה בשימוש. 4. במערך: יש עליו I/O בשבוע האחרון? 5. snapshots או רפליקציה עליו.\nאם הכל ריק, אז הוא באמת לא בשימוש. אם אחת מהבדיקות מראה שימוש, ה-unused של קופה ראשית פספס משהו שהוא לא רואה.",
    "gameday-2": "המסלול: ב-ESXi ראיתי שחצי מהנתיבים ל-datastore נפלו, כולם דרך vmhba1. ב-MDS A: show interface fc1/5 מראה down (Administratively down). show flogi database: אין login של ה-HBA. show logging: shutdown על fc1/5 מהבוקר.\nמסקנה: הפורט של ה-HBA הראשון של esx01 נסגר ידנית. התיקון: no shutdown על fc1/5, ואז לוודא FLOGI ושהנתיבים חזרו ב-vCenter."
  };
  var ANS_B = {   // yael
    "disks-1": "4,000MB/s (32,000Mbps חלקי 8).\n7.68TB הם בערך 6.98TiB.\n50TiB הם בערך 54.98TB.\nההפרש בין 500Gi ל-500G הוא 36,870,912,000 בתים.",
    "array-5": "השערה 1: ה-cache מלא בכתיבות שמחכות ל-destage (WP גבוה).\nהשערה 2: rebuild של RAID מאט את ה-destage.\nהשערה 3: cache mirroring כבוי בגלל תקלה בבקר, אז כל כתיבה הולכת ישר לדיסק.\nבכל אחת הייתי מסתכלת על WP, latency כתיבה ולוג האירועים.",
    "scsi-1": "1. 6/2A/09: ה-capacity השתנה, הגדלה של LUN.\n2. 5/25/00: LUN לא קיים, כנראה הוסר מה-masking.\n3. 0x18: reservation conflict.\n4. 0x28: התור במערך מלא.\n5. 2/04/0A: מעבר מצב ALUA, failover של בקר.",
    "scsi-4": "המערך עשה failover של בקר. השרת היה צריך לעדכן את מצב ה-ALUA ולהעביר I/O לנתיבים הפעילים, ולעשות retry על NOT READY. אם נשארו נתיבים failed או שהאפליקציה קיבלה שגיאות, הייתה בעיה.",
    "performance-1": "400MB/s. 2,400 IOPS. 4,000 IOPS (8 חלקי 2ms). 16,000 IOPS (8 חלקי 0.5ms).",
    "performance-2": "ממוצע 2.5ms. p99 בערך 0.5ms (בדיוק על הגבול), p99.9 = 200ms. המשתמש מרגיש קפיצות של 200ms. בגרף של ממוצעים של 5 דקות רואים 2.5ms ונראה שהכל בסדר.",
    "performance-4": "לפי גודל הבלוק ויחס קריאה/כתיבה זיהיתי: ה-DB עם בלוקים קטנים והרבה IOPS, הגיבוי עם בלוקים גדולים וכתיבה בלילה, הלוג עם כתיבה רציפה, וה-datastore עם עומס מעורבב לאורך היום.",
    "performance-5": "1. תור בשרת (Little's law: latency = תור חלקי throughput).\n2. ממוצע מסתיר אחוזונים גבוהים.\n3. כמה I/O סדרתיים לכל פעולה של האפליקציה.\n4. זמן שהולך על CPU או נעילות ולא על אחסון.",
    "protection-6": "שני snapshots בזמנים שונים, אז הדאטה והלוג לא באותה נקודה. צריך consistency group או לעשות quiesce ל-DB. ברפליקציה אסינכרונית עם consistency group סדר הכתיבות נשמר, אז זה כמו crash consistent.",
    "capacity-1": "subscription 367%. DRR 2.6:1. ה-pool מלא 53%. ה-7:1 כנראה כולל thin provisioning ו-snapshots.",
    "capacity-3": "טבלה:\nמערכת קבצים: אין discard/fstrim → fstrim -v.\nLVM: discards כבוי → lvm.conf.\nSCSI: אין תמיכה ב-UNMAP → lsblk -D.\nמערך: UNMAP כבוי או רץ ברקע → ממשק המערך.\nsnapshot מחזיק את הבלוקים → רשימת snapshots.",
    "capacity-4": "1. snapshots שמצטברים.\n2. אין UNMAP אחרי מחיקות.\n3. דאטה מוצפן או דחוס שמוריד את יחס הדחיסה.\n4. volumes או clones חדשים שנוצרו.\nבכל אחד בודקים את הדוח המתאים במערך לאורך השבועיים.",
    "multipath-1": "מצרפת את הפלט מהשרת ב-lab (multipath-ll.txt) בנוסף לדוגמה בפרק.\nל-mpatha יש 4 נתיבים, דרך 2 כרטיסים (host1 ו-host2), וכל כרטיס רואה 2 targets. המזהה: 360000970000197900123533030303441.\nאם sdc ו-sde ייפלו נשארים sdb ו-sdd, אחד מכל כרטיס, וה-device ממשיך לעבוד עם חצי מהנתיבים.\nב-mpathb (NetApp) רואים שתי קבוצות: prio 50 ל-AO ו-prio 10 ל-ANO.",
    "multipath-2": "8 נתיבים לכל LUN, 2,400 סה\"כ, בסדר. עם 8 פורטים לכרטיס זה 16 נתיבים ו-4,800 סה\"כ, מעל המגבלה.",
    "multipath-5": "השערות: policy של failover, רק נתיב אחד AO, או קבוצות נתיבים שגויות. active זה מצב הנתיב, אבל I/O עובר רק בנתיבים שבקבוצה הפעילה."
  };
  var ANS_C = {   // yael, from week 2 on: short and to the point
    "fc-phys-2": "הבעיה בכיוון B→A: ה-Rx של A הוא −9.6, כמעט בסף. ה-Tx של B תקין, אז החשודים: הסיב בכיוון הזה, מחבר מלוכלך או ה-patch panel. CRC יופיעו בצד A.",
    "fc-names-2": "0x0a1b00 ו-0x0a1b02: domain 10, area 0x1b. 0x140300: domain 20. שני ה-devices הראשונים על אותו פורט פיזי, כלומר NPIV או NPV.",
    "fc-names-5": "יכול להיות vMotion של VM עם NPIV, או שני שרתים עם אותו WWPN (service profile שוכפל). הסכנה: שני devices עם גישה לאותם LUNs. ה-OUI מראה יצרן, וה-FCID מראה סוויץ' ופורט.",
    "fc-login-3": "1. zone פעיל עם השרת וה-target. 2. ב-fcns השרת רואה את ה-target. 3. masking במערך כולל את ה-initiator. 4. במערך ה-initiator מחובר. 5. rescan בשרת.",
    "fc-flow-4": "(20%, 40%): slow drain, מחפשים את המכשיר בצד השני. (98%, 35%): over-utilization, צריך עוד רוחב פס. (5%, 0%): תקין. (60%, 2%): תקין, ממשיכים לעקוב.",
    "fc-flow-6": "מכשיר אחד לא מחזיר credits. ה-frames אליו נתקעים בסוויץ' שלו, ה-ISL נשאר בלי credits לכיוון הזה, וכל מי שעובר בו מחכה.",
    "fc-design-1": "A: aliases srv_hba1, arr_c1p1, arr_c2p1; zones z_srv_hba1_arr_c1p1, z_srv_hba1_arr_c2p1. B: srv_hba2, arr_c1p2, arr_c2p2 ושני zones מקבילים. 4 נתיבים לכל LUN.",
    "fc-design-2": "בעיות: RSCN לכולם, hosts רואים זה את זה, אין הפרדה, תקלה אחת משפיעה על כולם. מעבר: מוסיפים SIST לכל host, מפעילים, מאמתים נתיבים, ורק בסוף מוציאים מה-zone הגדול. fabric אחד בכל פעם.",
    "ip-storage-3": "MTU לא אחיד בדרך: jumbo בשרת ובמערך, 1500 במתג באמצע. frames גדולים נזרקים. מוכיחים עם ping -M do -s 8972 (נכשל) מול 1472 (עובר).",
    "linux-1": "lab-lnx01: host1 ו-host2, שניהם online ב-16Gb. LUN אחד, mpatha, 50G, 4 נתיבים, PowerMax. הטבלה מצורפת.",
    "linux-2": "rescan, מצאתי 4 נתיבים של 10G, ה-NAA אומת מול החופף. XFS, mount ל-/data-test, ב-fstab לפי /dev/mapper/mpathb עם nofail. אחרי ההגדלה ל-15GB: rescan לכל נתיב, multipathd resize map ו-xfs_growfs, בלי umount.",
    "linux-3": "umount, fstab, multipath -f ו-delete לכל נתיב, ורק אז הסרה במערך. בהפוך: הנתיבים נשארו failed, ניקיתי עם multipath -f ו-delete.",
    "linux-10": "4K randread כ-45,000 IOPS ב-0.35ms, 1M read כ-1,400MB/s, 4K randwrite כ-30,000, 1M write כ-1,150MB/s. מעל iodepth 32 ה-IOPS לא עולים וה-latency רק גדל.",
    "linux-11": "mkfs: 0 במערך. אחרי 50GB: 50GB במערך. אחרי מחיקה: עדיין 50GB. אחרי fstrim -v: ירד לכמה MB. בלי fstrim המקום לא חוזר.",
    "linux-14": "sdX נקבע לפי סדר הגילוי ב-boot. ב-lab ה-WWID ב-/dev/disk/by-id נשאר קבוע. התיקון: fstab לפי UUID או /dev/mapper.",
    "virt-1": "VM lab-app02: vcsa-lab, DC-LAB, CL-LAB-01, esx02. דיסקים על ds-netapp-lab-01, בלי RDM. latency סביב 0.8ms.",
    "virt-4": "VMs ירוצו, אבל HA ו-vMotion ל-2 ה-hosts האחרים ייכשלו. מגלים רק בתקלה, ולכן זה מסוכן יותר מ-datastore שלא מוצג בכלל.",
    "k8s-basics-1": "6 nodes (3 masters, 3 workers), OpenShift 4.14. StatefulSet pg ב-lab-db, 3 פודים על שלושת ה-workers. events: Scheduled, Pulled, Started.",
    "k8s-basics-5": "יש לו finalizer שאף controller לא מטפל בו. oc patch עם finalizers: null והוא נמחק. בפרודקשן קודם מבינים של מי ה-finalizer.",
    "mds-intro-4": "NPV: ה-edge לא מקבל domain ומעביר את ה-logins ל-core. מרוויחים zoning במקום אחד, פחות domains ובלי interop עם ה-FIs. מפסידים תלות ב-core. בלי NPV כל סוויץ' היה מחזיק zoneset, וכל activate היה מופץ לכולם.",
    "mds-intro-5": "line card שעשה reset, או fabric module שמשרת את הסלוט. בודקים show module, show logging log סביב הזמן ו-show logging onboard של המודול.",
    "mds-concepts-2": "אחרי ההחלפה ה-member של השרת ב-active בלי *, אין גישה דרך A. ב-enhanced: משנים את ה-WWPN מאחורי ה-device-alias ו-device-alias commit, בלי לגעת ב-zone. ב-basic: גם לעדכן את ה-member ב-zone, activate ו-zone commit. ובשניהם לעדכן את ה-host במערך.",
    "mds-concepts-4": "ה-port-channel של ה-edge ל-core איבד member או נפל, או שה-edge עשה reload. בודקים logging ב-core, show port-channel summary, ו-uptime של ה-edge.",
    "mds-1": "A: 412 zones פעילים מתוך 418, 236 FLOGIs, 4 port-channels תקינים, NX-OS 9.3(9), domain 0x0a. B: 409 zones, domain 0x14. 3 zones רק ב-A.",
    "mds-2": "שרת: fc1/5, 0x0a0500, 16G, 0 שגיאות. מערך: fc2/1, 0x0a0a00, ניצולת 21%. port-channel 11 של FI-A: 4 members, 12%. הפלט עם ההסברים מצורף.",
    "mds-4": "feature npiv ו-fport-channel-trunk ב-core, feature npv ב-edge, port-channel 20 במצב NP עם VSAN 10. show npv status תקין, וב-core רואים את ה-FDISC של ה-host.",
    "mds-5": "ב-VSAN 10: 6 zones עם member בלי *, 2 zones עם שני initiators, 11 aliases לא בשימוש, 3 hosts רק ב-A. לפני הסרה בודקים מול הבעלים: member בלי * יכול להיות שרת כבוי.",
    "congestion-1": "14 פורטים ב-onboard txwait. בולטים: שרת backup עם TxWait 38% וניצולת 22% (slow drain), ו-port-channel של FI-A עם 91% ניצולת בגיבויים (over-utilization).",
    "congestion-2": "ה-host מבקש בקריאות יותר ממה שהוא קולט. DIRL מגביל את הבקשות שלו, ולכן גם את הדאטה שחוזר אליו. בכתיבות גדולות הבעיה לא ב-egress אליו, אז DIRL לא יעזור.",
    "ucs-1": "esx04: vHBA-A ב-fabric A, VSAN 10, port-channel 11, שני zones. vHBA-B ב-fabric B, VSAN 20, port-channel 21, שני zones. הטבלה מצורפת.",
    "ucs-3": "1. VSAN של vHBA-B מול allowed VSANs על ה-uplink של FI-B. 2. WWPN כפול ב-pool. 3. show npv flogi-table ב-FI-B. 4. מצוות המחשוב: שה-OS עלה וה-driver טעון."
  };
  /* what each trainee sends after each part of the MDS exam */
  var EXAM_ANS = {
    "noam": {
      "mds-exam-1": "המבחן המעשי עם דנה, בבוקר. host: esx-lab04, מערך PowerMax של ה-lab.\nWWPNs מ-vCenter, ולפי FLOGI: vmhba2 ב-A (fc1/9, VSAN 20), vmhba3 ב-B. אמרתי מראש: 4 נתיבים, 2 בכל fabric.\nהתקלה: ב-A ה-member של pmax_2d4 נשאר בלי * אחרי ה-activate, למרות שהפורט up. השוויתי show device-alias name pmax_2d4 ל-show flogi database interface fc1/2: ה-pWWN ב-alias שגוי בספרה אחת. תיקנתי את ה-alias ו-commit, ה-* חזר.\nאחרי אימות ב-A עברתי ל-B. rescan: 4 נתיבים. הסרתי את ה-zone הישן ואת ה-alias שלו. בסוף session none בשני ה-fabrics, בלי נעילה. 62 דקות.",
      "mds-exam-2": "המבחן בעל פה, אחרי הצהריים, כשעה. עברנו על כל השאלות ברשימה. ציירתי את ה-activate מה-full ל-active עם ה-RSCN, ואת ההבדל בין FLOGI ל-FCNS. בשאלה על smart zoning התבלבלתי בהתחלה בספירת הזוגות ותיקנתי.",
      "mds-exam-3": "החקירה בייצור, למחרת בבוקר, בקריאה בלבד. דנה נתנה את esx-p1-09.\nסיכום: 1. ה-host עם 4 נתיבים ב-zoning, אבל ב-vCenter רק 3. 2. החריג: fc1/22 ב-A עם 11 אירועי invalid-crc ב-30 יום ו-Rx של −9.8dBm, קרוב לסף. 3. הראיה: counters detailed ו-transceiver details, ו-Lost path redundancy ב-12/12 03:14. 4. B סימטרי ותקין. 5. המלצה לצוות התפעול: להחליף SFP או כבל ב-fc1/22, בחלון."
    },
    "yael": {
      "mds-exam-1": "המבחן המעשי עם דנה, בבוקר. host: esx-lab03.\nאמרתי מראש 4 נתיבים. ב-A לא היה FLOGI ל-vmhba2 ב-VSAN 20. ב-show interface fc1/11 ראיתי Port vsan is 1: הפורט היה ב-VSAN הלא נכון. שאלתי את דנה לפני ששיניתי, והעברתי ל-VSAN 20. ה-FLOGI הופיע, והמשכתי לפי התהליך.\nאחרי אימות * ב-A עברתי ל-B. rescan: 4 נתיבים. הסרתי את ה-zone של \"בדיקה\" ואת ה-alias שלו. session none בשני ה-fabrics. 70 דקות.",
      "mds-exam-2": "בעל פה, באותו יום אחרי הצהריים. עניתי על כל השאלות. ציירתי את שלבי ה-login ואת התהליך שלנו לחשיפת host. בשאלה על TxWait בשני ה-fabrics לעומת אחד היה לי צריך רמז קטן על הכיוון.",
      "mds-exam-3": "חקירה בייצור, למחרת, קריאה בלבד. פורט: fc3/14 ב-A.\nסיכום: 1. bkp-srv02, slow drain. 2. TxWait של 38% עם ניצולת 7%, כל לילה 01:50 עד 03:10. 3. אותו דפוס ב-B, אז זה ה-host. 4. אין discards ואין credit loss. 5. המלצה לצוות המחשוב: לבדוק queue depth ו-driver של ה-HBA, עם הגרפים מצורפים."
    }
  };
  var REVIEW_OK = ["מצוין, מדויק.", "יפה. נכון וקצר.", "טוב מאוד.", "נכון. בפעם הבאה תוסיף גם איך היית מאמת את זה במערכת.", "עבודה מסודרת.",
                   "בדיוק. זה גם מה שרואים אצלנו בפועל.", "נכון, ונימוק טוב.", "", "", "מעולה. שווה לשמור את זה בצד לתחקירים."];

  /* uri's first answer to the MDS lab's removal task: brief, with the parts the manager marks */
  var URI_LAB5 = "fabric A: הוצאתי את ה-zone מ-ZS_LAB_A ומחקתי אותו, ואז zone commit.\nאחר כך מחקתי את ה-device-alias esx03_vmhba2 ו-device-alias commit.\nב-B עשיתי אותו דבר.\nה-alias נמחק אחרון כי ככה כתוב במשימה.";
  var ZONE_STATUS = "mds-lab-a# show zone member pwwn 20:00:00:25:b5:0a:00:13 vsan 20\nmds-lab-a# show device-alias name esx03_vmhba2\nDevice Alias esx03_vmhba2 not present\n" +
    "mds-lab-a# show zone status vsan 20 | include session|zones|aliases\n    session: none\n    zones: 14 zone members: 31\n    aliases: 0 alias members: 0\n";
  var MULTIPATH_PROD = "mpathk (360000970000197900456533030304235) dm-11 EMC,SYMMETRIX\nsize=2.0T features='1 queue_if_no_path' hwhandler='1 alua' wp=rw\n" +
    "|-+- policy='service-time 0' prio=50 status=active\n| |- 1:0:0:4 sdq 65:0   active ready running\n| |- 1:0:1:4 sdr 65:16  active ready running\n" +
    "| |- 2:0:0:4 sds 65:32  active ready running\n| `- 2:0:1:4 sdt 65:48  active ready running\n`-+- policy='service-time 0' prio=10 status=enabled\n" +
    "  |- 1:0:2:4 sdu 65:64  active ready running\n  |- 1:0:3:4 sdv 65:80  active ready running\n  |- 2:0:2:4 sdw 65:96  active ready running\n  `- 2:0:3:4 sdx 65:112 active ready running\n";
  var MULTIPATH_LL = "[root@lab-lnx01 ~]# multipath -ll\n" +
    "mpatha (360000970000197900123533030303441) dm-2 EMC,SYMMETRIX\n" +
    "size=50G features='1 queue_if_no_path' hwhandler='1 alua' wp=rw\n" +
    "`-+- policy='service-time 0' prio=50 status=active\n" +
    "  |- 1:0:0:1 sdb 8:16  active ready running\n" +
    "  |- 1:0:1:1 sdc 8:32  active ready running\n" +
    "  |- 2:0:0:1 sdd 8:48  active ready running\n" +
    "  `- 2:0:1:1 sde 8:64  active ready running\n" +
    "mpathb (3600a098038314c4a6f5d4f4a6b4e5a31) dm-3 NETAPP,LUN C-Mode\n" +
    "size=200G features='3 queue_if_no_path pg_init_retries 50' hwhandler='1 alua' wp=rw\n" +
    "|-+- policy='service-time 0' prio=50 status=active\n" +
    "| |- 1:0:2:0 sdf 8:80  active ready running\n" +
    "| `- 2:0:2:0 sdg 8:96  active ready running\n" +
    "`-+- policy='service-time 0' prio=10 status=enabled\n" +
    "  |- 1:0:3:0 sdh 8:112 active ready running\n" +
    "  `- 2:0:3:0 sdi 8:128 active ready running\n";

  /* ================================================================ seed
     The demo data is created by calling the routes above as each user, with the clock set to the past,
     so every row, notification and audit entry is what the real actions would have produced. */

  function rng(seed) {   // mulberry32: the same seed gives the same demo every time
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function dayStart(daysAgo) { var d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysAgo).getTime() / 1000; }
  function at(daysAgo, hh, mm) { return dayStart(daysAgo) + (hh || 0) * 3600 + (mm || 0) * 60; }
  function isoDaysAgo(n) { var d = new Date(); return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)); }
  /* n increasing times on work days (Sunday-Thursday, 08:40-16:50) between two days ago, inclusive */
  function spread(fromDays, toDays, n, r) {
    var days = [];
    for (var k = fromDays; k >= toDays; k--) { var wd = new Date(dayStart(k) * 1000).getDay(); if (wd !== 5 && wd !== 6) days.push(k); }
    if (!days.length) for (k = fromDays; k >= toDays; k--) days.push(k);
    var out = [], span = 8.2 * 3600;
    for (var i = 0; i < n; i++) {
      var pos = (i + 0.15 + 0.7 * r()) / n * days.length;
      var di = Math.min(days.length - 1, Math.floor(pos));
      out.push(at(days[di], 8, 40) + (pos - di) * span);
    }
    for (i = 1; i < out.length; i++) if (out[i] <= out[i - 1]) out[i] = out[i - 1] + 120;
    return out;
  }
  /* the manager answers during work hours, some hours after the submission */
  function reviewTime(t, r) {
    var x = t + (2 + 20 * r()) * 3600, d = new Date(x * 1000), h = d.getHours() + d.getMinutes() / 60;
    if (h > 17.5) x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9, Math.floor(r() * 50)).getTime() / 1000;
    else if (h < 8.5) x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, Math.floor(r() * 50)).getTime() / 1000;
    return Math.min(x, Date.now() / 1000 - 1800);
  }

  function seed() {
    var real = Date.now() / 1000, r = rng(20261218), events = [], subIds = {};
    dropAllFiles();
    S = emptyState();
    var cc = content(), g = gd();
    var EX = examsFor(0);   // the exams in plan order (no user 0: statuses are empty)
    if (!EX.length) throw new Error("the demo content has no exams");
    /* the required parts of the first exam in plan order (MDS) that the story goes through, and where the next exam starts */
    var mdsKey = planKey(EX[0].chapter_week, EX[0].chapter_ord);
    var examTasks = EX.filter(function (e) { return e.chapter_id === EX[0].chapter_id; }).map(function (e) { return cc.task[e.id]; });
    var nextEx = EX.filter(function (e) { return e.chapter_id !== EX[0].chapter_id; })[0];
    var nextKey = nextEx ? planKey(nextEx.chapter_week, nextEx.chapter_ord) : [Infinity, Infinity];
    function chKey(c) { return planKey(c.week, c.ord); }
    /* the plan's chapters in plan order: week, then the place on the page */
    var planChapters = cc.chapters.filter(function (c) { return c.week !== null && c.week !== undefined; })
      .sort(function (a, b) { return a.week - b.week || a.ord - b.ord; });
    /* the days-ago of the n-th work day (Sunday-Thursday) before today */
    function wd(n) {
      for (var d = 1, k = 0; d < 90; d++) { var w = new Date(dayStart(d) * 1000).getDay(); if (w !== 5 && w !== 6 && ++k === n) return d; }
      return n;
    }
    try {
      CLOCK = at(40, 8, 55);
      S.settings.content_info = {at: CLOCK, by: "seed", source: "built-in", stats: clone(cc.raw.stats || {})};
      /* the one manager, who is also the team's only חופף */
      S.users.push({id: nextId("users"), username: "admin", display_name: "דנה לוי", role: "admin", pw: MANAGER_PASSWORD, active: 1,
                    start_date: null, note: "", created_at: CLOCK, last_seen: null});
      audit(null, "bootstrap.admin", {username: "admin", password_from: "default"});

      function ev(t, fn) { events.push({t: Math.min(t, real - 60), fn: fn, n: events.length}); }
      function call(who, method, url, body) {
        var u = userByName(who);
        var res = dispatch(method, url, body === undefined ? undefined : JSON.stringify(body), u);
        if (res.status !== 200) throw new Error("seed: " + method + " " + url + " as " + who + " -> " + res.status + " " + JSON.stringify(res.json));
        return res.json;
      }
      function loginAudit(who) { var u = userByName(who); u.last_seen = CLOCK; audit(u, "login", {}); }
      var lastLogin = {};
      function as(who, method, url, body) {
        var day = Math.floor((CLOCK - dayStart(0)) / 86400);
        if (lastLogin[who] !== day) { lastLogin[who] = day; loginAudit(who); CLOCK += 5; }
        return call(who, method, url, body);
      }

      /* ---- the manager sets up the lab */
      ev(at(38, 13, 0), function () {
        loginAudit("admin");
        g.targets.forEach(function (t) {
          CLOCK += 240;
          var b = clone(t); b.allowed_objects = t.allowed_objects.join("\n");
          var id = call("admin", "POST", "/api/admin/targets", b).id;
          CLOCK += 30;
          call("admin", "POST", "/api/admin/targets/" + id + "/probe", {});
        });
        CLOCK += 300;
        call("admin", "PUT", "/api/admin/deny", {items: "prod\n*-prd-*\nprd-*"});
      });

      /* ---- trainees: the manager opens each account with a password, the day before the start.
         noam and yael started together about three weeks ago, uri a month ago, omer this week. */
      var TR = [["uri", "אורי דוד", 33], ["noam", "נועם כהן", 19], ["yael", "יעל אברהם", 19], ["omer", "עומר ביטון", 4]];
      TR.forEach(function (x) {
        ev(at(x[2] + 1, 14, 10), function () { as("admin", "POST", "/api/users", {username: x[0], display_name: x[1], start_date: isoDaysAgo(x[2]), password: TRAINEE_PASSWORD}); });
        ev(at(x[2], 8, 50), function () { loginAudit(x[0]); });
      });
      function note(t, who, text) { ev(t, function () { as("admin", "PATCH", "/api/manager/trainee/" + userByName(who).id, {note: text}); }); }
      note(at(wd(9), 12, 15), "noam", "חזק ב-Linux מהתפקיד הקודם. לתת לו תרגילי GameDay מוקדם.");
      note(at(wd(6), 15, 20), "yael", "מסודרת ומדויקת. לשים לב לא להאריך מדי בתשובות.");
      note(at(wd(4), 10, 30), "uri", "נעצר באמצע ה-lab של MDS, ומשימה אחת מחכה לתיקון כבר שבוע. לשבת איתו השבוע, ולבדוק אם יש עליו עומס ממשימות אחרות.");

      /* ---- one trainee's reading and tasks, in course order, spread over work days.
         chapters: which chapters (a test on the chapter); answers: task id -> text (a task without one is skipped) */
      function plan(who, chapters, fromDays, toDays, answers, special) {
        special = special || {};
        var steps = [];
        planChapters.forEach(function (c) {
          if (!chapters(c)) return;
          steps.push({read: c.id});
          cc.byChapter[c.id].forEach(function (t) {
            if ((t.kind || "task") !== "exam" && has(answers, t.id) && !has(special.skip || {}, t.id)) steps.push({task: t.id});
          });
        });
        var times = spread(fromDays, toDays, steps.length, r);
        steps.forEach(function (st, i) {
          var t = times[i];
          if (st.read) { ev(t, function () { as(who, "POST", "/api/my/read/" + st.read, {read: true}); }); return; }
          var redo = (special.redo || {})[st.task], files = (special.files || {})[st.task];
          ev(t - 900 - r() * 1800, function () { as(who, "POST", "/api/my/task/" + st.task + "/start"); });
          ev(t, function () {
            var b = {task_id: st.task, body: redo ? redo.first : answers[st.task]};
            if (files && !redo) b.files = files;
            subIds[who + ":" + st.task] = as(who, "POST", "/api/submissions", b).id;
          });
          var rt = reviewTime(t, r);
          if (redo) {
            var noteIds = [];
            /* the manager marks parts of the answer and writes on each, then returns it */
            (redo.notes || []).forEach(function (n, k) {
              ev(rt - 900 + 240 * k, function () {
                var body = redo.first, start = body.indexOf(n[0]);
                if (start < 0) throw new Error("seed: note quote not in the answer: " + n[0]);
                var b = {body: n[1], quote: n[0], start: start, end: start + n[0].length};
                if (n[2]) b.files = n[2];
                noteIds[k] = as("admin", "POST", "/api/submissions/" + subIds[who + ":" + st.task] + "/comments", b).id;
              });
            });
            ev(rt, function () { as("admin", "POST", "/api/submissions/" + subIds[who + ":" + st.task] + "/review", {decision: "needs_work", comment: redo.back, score: 2}); });
            /* the trainee answers a note (one level deep) and marks notes as handled */
            if (redo.noteReply) ev(rt + 1500, function () {
              as(who, "POST", "/api/submissions/" + subIds[who + ":" + st.task] + "/comments", {body: redo.noteReply[1], parent_id: noteIds[redo.noteReply[0]]});
            });
            (redo.handled || []).forEach(function (k, j) {
              ev(rt + 1800 + 60 * j, function () { as(who, "POST", "/api/comments/" + noteIds[k] + "/resolve", {resolved: true}); });
            });
            if (redo.stays) return;   // returned, and not fixed yet
            if (redo.reply) ev(rt + 2400, function () { as(who, "POST", "/api/submissions/" + subIds[who + ":" + st.task] + "/comments", {body: redo.reply}); });
            ev(rt + 4200, function () {
              var b = {task_id: st.task, body: redo.then || answers[st.task]};
              if (files) b.files = files;
              subIds[who + ":" + st.task] = as(who, "POST", "/api/submissions", b).id;
            });
            rt = reviewTime(rt + 4200, r);
          }
          if (has(special.pending || {}, st.task)) return;
          var c = REVIEW_OK[Math.floor(r() * REVIEW_OK.length)], sc = r() < 0.15 ? null : (r() < 0.6 ? 5 : 4);
          var back = (special.backFiles || {})[st.task];
          if (back) c = back.comment;
          ev(rt, function () {
            var b = {decision: "approved", comment: c, score: sc};
            if (back) b.files = back.files;
            as("admin", "POST", "/api/submissions/" + subIds[who + ":" + st.task] + "/review", b);
          });
        });
      }
      function inPlan(c) { return c.week !== null && c.week !== undefined; }
      /* the chapters of these weeks that come before the first exam in plan order (all of weeks 1-2, kupa, SANset and PaaS included) */
      function weeks(list) { return function (c) { return inPlan(c) && list.indexOf(c.week) >= 0 && planBefore(chKey(c), mdsKey); }; }
      /* week 3 on, up to the MDS exam: the MDS lab (chapter ids in the list are left out) */
      function toFirstExam(but) { return function (c) { return inPlan(c) && c.week >= 3 && planBefore(chKey(c), mdsKey) && (but || []).indexOf(c.id) < 0; }; }
      function only(ids) { return function (c) { return ids.indexOf(c.id) >= 0; }; }
      /* the chapters the MDS exam opens, up to the next exam, of its own week (VMware) */
      var afterMds = planChapters.filter(function (c) { return planBefore(mdsKey, chKey(c)) && planBefore(chKey(c), nextKey) && c.week <= mdsKey[0]; })
                                 .map(function (c) { return c.id; });
      /* a weaker trainee's answer: the first line, or the first two sentences */
      function brief(t) {
        var l = t.split("\n")[0];
        if (l === t) { var m = t.split(". "); if (m.length > 2) l = m.slice(0, 2).join(". ") + "."; }
        return l;
      }
      /* one part of the MDS exam, sent after the session with the manager */
      function examPart(who, t, time) {
        var text = (EXAM_ANS[who] || {})[t.id] || "הגשתי את החלק, הפרטים אצל החופף.";
        ev(time - 600, function () { as(who, "POST", "/api/my/task/" + t.id + "/start"); });
        ev(time, function () { subIds[who + ":" + t.id] = as(who, "POST", "/api/submissions", {task_id: t.id, body: text}).id; });
      }
      function examReview(t, time, score, comment) {
        ev(time, function () { as("admin", "POST", "/api/submissions/" + subIds["noam:" + t.id] + "/review", {decision: "approved", score: score, comment: comment}); });
      }

      /* noam: fast. Weeks 1-3 and the MDS lab, passed all parts of the MDS exam, now in the VMware chapters it opened */
      plan("noam", weeks([1]), 19, 15, ANS_A, {redo: {
        "capacity-1": {first: "subscription = 1,100 / 300 = 367%.\nDRR = 160 / 420 = 0.38.\nה-pool מלא 160 / 300 = 53%.\n7:1 כנראה כולל thin.",
                       notes: [["DRR = 160 / 420 = 0.38.", "הפוך: DRR הוא מה שנכתב חלקי מה שנצרך פיזית. יחס מתחת ל-1 אומר שהמערך מנפח את הדאטה."],
                               ["7:1 כנראה כולל thin.", "נכון בכיוון. מה עוד נכנס ל-7:1 חוץ מ-thin?"]],
                       back: "ה-subscription וה-pool נכונים, אבל ה-DRR חישבת הפוך. ראה את שתי ההערות על התשובה, תתקן ותגיש שוב.",
                       noteReply: [0, "צודקת, התבלבלתי בכיוון. 420 / 160 = 2.6:1."], handled: [0],
                       reply: "תיקנתי, ובשורה האחרונה הוספתי את ה-snapshots."}}});
      plan("noam", weeks([2]), 14, 10, ANS_A);
      plan("noam", toFirstExam(), 9, wd(5) + 1, ANS_A);
      var NOAM_EXAM = [[wd(4), 10, 40, wd(4), 13, 10, 5, "עבר. חשף host בשני ה-fabrics בסדר הנכון, ואימת ב-active לפני שעבר ל-B. את ה-alias השגוי מצא לבד תוך כמה דקות, בלי לנחש."],
                       [wd(4), 14, 20, wd(4), 15, 35, 4, "עבר. הסביר בלי לגמגם את הרצף מ-FLOGI עד LUN ואת ה-lock של enhanced. בספירת הזוגות של smart zoning תיקן את עצמו."],
                       [wd(3), 11, 50, wd(3), 15, 5, 5, "עבר. סיכום מסודר בחמש שורות, כל טענה עם ראיה. לחזק: congestion, כשנגיע לתיקי החקירה."]];
      /* the exam chapter itself is read before the session with the manager */
      ev(at(NOAM_EXAM[0][0], 8, 45), function () { as("noam", "POST", "/api/my/read/" + EX[0].chapter_id, {read: true}); });
      /* his first try at the practical part did not pass: a marked note, a return, and the retake the next day */
      var NOAM_FAIL = "המבחן המעשי עם דנה. host: esx-lab04.\nב-A יצרתי device-alias ו-zone, הוספתי ל-zoneset ועשיתי activate.\nמיד אחרי זה עברתי ל-B ועשיתי אותו דבר.\nבסוף ב-vCenter היו 2 נתיבים במקום 4, ולא הספקתי למצוא למה.";
      ev(at(wd(5), 13, 50), function () { as("noam", "POST", "/api/my/task/" + examTasks[0].id + "/start"); });
      ev(at(wd(5), 14, 0), function () { subIds["noam:fail"] = as("noam", "POST", "/api/submissions", {task_id: examTasks[0].id, body: NOAM_FAIL}).id; });
      ev(at(wd(5), 15, 55), function () {
        var q = "מיד אחרי זה עברתי ל-B ועשיתי אותו דבר.", st = NOAM_FAIL.indexOf(q);
        as("admin", "POST", "/api/submissions/" + subIds["noam:fail"] + "/comments",
           {body: "כאן זה נשבר: לא אימתת ב-A (show zoneset active, show flogi) לפני שעברת ל-B. ה-alias ב-A הצביע על ה-WWPN של vmhba3.", quote: q, start: st, end: st + q.length});
      });
      ev(at(wd(5), 16, 10), function () {
        as("admin", "POST", "/api/submissions/" + subIds["noam:fail"] + "/review", {decision: "needs_work", score: 2,
           comment: "לא עבר הפעם. הסדר נכון, אבל בלי אימות בין ה-fabrics. מחר בבוקר חוזרים על החלק המעשי עם host אחר."});
      });
      examTasks.forEach(function (t, i) {
        var x = NOAM_EXAM[Math.min(i, NOAM_EXAM.length - 1)];
        examPart("noam", t, at(x[0], x[1], x[2]));
        examReview(t, at(x[3], x[4], x[5]), x[6], x[7]);
      });
      plan("noam", only(afterMds.slice(0, 1)), wd(2), wd(1), ANS_A, {pending: (function () {
        var last = {}, ts = afterMds.length ? cc.byChapter[afterMds[0]].filter(function (t) { return has(ANS_A, t.id); }) : [];
        if (ts.length) last[ts[ts.length - 1].id] = true;   // the last VMware task waits for the manager
        return last;
      })()});

      /* yael: weeks 1-3 and the MDS lab; all parts of her MDS exam wait for the manager */
      var ANS_Y = {};
      [ANS_A, ANS_B, ANS_C].forEach(function (o) { Object.keys(o).forEach(function (k) { ANS_Y[k] = o[k]; }); });
      plan("yael", weeks([1]), 19, 14, ANS_Y, {files: {"multipath-1": [{name: "multipath-ll.txt", mime: "text/plain", data: b64FromUtf8(MULTIPATH_LL)}]},
        backFiles: {"multipath-1": {comment: "מצוין, והפלט מה-lab עוזר. מצרפת דוגמה מהייצור עם 8 נתיבים להשוואה: שימי לב ל-prio של ה-ANO.",
                                    files: [{name: "multipath-prod-example.txt", mime: "text/plain", data: b64FromUtf8(MULTIPATH_PROD)}]}}, redo: {
        "performance-2": {first: "ממוצע 2.5ms. p99 בערך 0.5ms. המשתמש מרגיש קפיצות של 200ms.",
                          back: "נכון, אבל חסר החלק האחרון: מה רואים בגרף של ממוצעים בדגימות של 5 דקות, ומה בדגימות של 20 שניות.",
                          reply: "הוספתי, מגישה שוב."},
        "fc-design-2": {first: "בעיות: RSCN לכולם ו-hosts שרואים זה את זה. מעבר: מוסיפים SIST לכל host.",
                        back: "חסר הסדר של המעבר: מה מפעילים קודם, מה מאמתים, ומתי מוציאים hosts מה-zone הגדול. ובאיזה fabric מתחילים.",
                        reply: "השלמתי את הסדר, fabric אחד בכל פעם."}}});
      plan("yael", weeks([2]), 13, 9, ANS_Y);
      plan("yael", toFirstExam(), 8, wd(4), ANS_Y);
      var YAEL_EXAM = [[wd(2), 11, 0], [wd(1), 14, 50], [wd(1), 15, 30]];
      /* she reads the glossary today, while she waits for the manager */
      ev(at(0, 9, 10), function () { as("yael", "POST", "/api/my/read/glossary", {read: true}); });
      ev(at(YAEL_EXAM[0][0], 8, 40), function () { as("yael", "POST", "/api/my/read/" + EX[0].chapter_id, {read: true}); });
      examTasks.forEach(function (t, i) { var x = YAEL_EXAM[Math.min(i, YAEL_EXAM.length - 1)]; examPart("yael", t, at(x[0], x[1], x[2] + 5 * i)); });

      /* uri: slow and brief. Weeks 1-2, then stopped half-way into the MDS lab, before the exam; one answer still waits for a fix */
      var ANS_U = {}, labRest = {};
      Object.keys(ANS_A).forEach(function (k) { ANS_U[k] = brief(ANS_A[k]); });
      /* he stopped after the removal task (mds-lab-5): the rest of the lab is not done yet */
      var lab = cc.byChapter["mds-lab"] || [], stop = lab.map(function (t) { return t.id; }).indexOf("mds-lab-5");
      lab.slice(stop + 1).forEach(function (t) { labRest[t.id] = true; });
      plan("uri", weeks([1]), 33, 27, ANS_U, {redo: {
        "performance-2": {first: ANS_U["performance-2"], then: ANS_A["performance-2"],
                          back: "חסרים p99 ומה רואים בגרף של ממוצעים. תשלים לפי השאלה.",
                          reply: "השלמתי."}}});
      plan("uri", weeks([2]), 26, 15, ANS_U);
      plan("uri", only(["mds-lab"]), 13, 8, ANS_U, {skip: labRest, redo: {
        "mds-lab-5": {first: URI_LAB5, stays: true,
                      notes: [["ואז zone commit.", "חסר activate לפני ה-commit. בלי activate ה-zone עדיין בזונסט הפעיל, וה-host עדיין רואה את ה-target. מה מראה show zoneset active אחרי השלב הזה?"],
                              ["ה-alias נמחק אחרון כי ככה כתוב במשימה.", "זה לא נימוק. מה היה קורה ל-zone שמפנה ל-alias שכבר נמחק?"],
                              ["ב-B עשיתי אותו דבר.", "איך אימתת ב-A לפני שעברת ל-B? מצרפת דוגמה של פלט תקין אחרי הסרה, להשוואה.",
                               [{name: "zone-status-after-removal.txt", mime: "text/plain", data: b64FromUtf8(ZONE_STATUS)}]]],
                      back: "חסר האימות: show zone member pwwn, session none ו-rescan בצד ה-host, בשני ה-fabrics. ראה את שלוש ההערות על התשובה. תשלים ותגיש שוב, ואז נקבע את הבוחן.",
                      noteReply: [1, "אם ה-alias נמחק קודם, ה-zone נשאר עם member שהוא רק שם, בלי WWPN מאחוריו. בהגשה הבאה אסביר את זה."],
                      handled: [0]}}});

      /* omer: four days in; reads the first chapters of week 1, and his first answer waits for the manager */
      ["start", "disks", "storage-types", "array", "scsi", "performance"].forEach(function (cid, k) {
        ev(at(4 - Math.floor(k / 2), 9 + 2 * (k % 2), 40), function () { as("omer", "POST", "/api/my/read/" + cid, {read: true}); });
      });
      ev(at(1, 10, 5), function () { as("omer", "POST", "/api/my/task/performance-1/start"); });
      ev(at(1, 10, 25), function () {
        as("omer", "POST", "/api/submissions", {task_id: "performance-1", body: "1. 25,000 × 16KB = 400MB/s.\n2. 1.2GB/s חלקי 512KB = כ-2,400 IOPS.\n3. 8 threads ב-2ms: כל אחד 500 בשנייה, סה\"כ 4,000 IOPS.\n4. ב-0.5ms: 16,000 IOPS.\nלא הייתי בטוח אם 1.2GB/s זה 1,200 או 1,229 MB, אז חישבתי לפי 1,200."});
      });

      /* GameDay: a finished drill for noam (break, investigation, restore), and the next one planned */
      var mds = function () { var x = null; S.targets.forEach(function (t) { if (t.name === "lab-mds-a") x = t; }); return x; };
      var drill = {};
      ev(at(wd(7), 9, 40), function () { drill.a = as("admin", "POST", "/api/drills", {trainee_id: userByName("noam").id, task_id: "gameday-2", target_id: mds().id}).id; });
      ev(at(wd(6), 9, 25), function () {
        var dr = as("admin", "POST", "/api/gameday/plan", {scenario: "02-mds-port-shut", action: "break", target_id: mds().id, params: {interface: "fc1/5"}, drill_id: drill.a});
        CLOCK += 95;
        as("admin", "POST", "/api/gameday/apply", {dry_run_id: dr.id, confirm: "fc1/5"});
      });
      ev(at(wd(6), 10, 5), function () { as("noam", "POST", "/api/my/task/gameday-2/hint/0"); });
      ev(at(wd(6), 10, 42), function () { as("noam", "POST", "/api/my/task/gameday-2/hint/1"); });
      ev(at(wd(6), 11, 20), function () { subIds["noam:gameday-2"] = as("noam", "POST", "/api/submissions", {task_id: "gameday-2", body: ANS_A["gameday-2"]}).id; });
      ev(at(wd(6), 11, 45), function () {
        as("admin", "POST", "/api/drills/" + drill.a + "/state", {state: "solved", outcome: "מצא את הפורט הסגור תוך שעה וחצי, בעזרת שני רמזים. עבד מסודר מה-host אל ה-fabric."});
      });
      ev(at(wd(6), 12, 0), function () {
        var dr = as("admin", "POST", "/api/gameday/plan", {scenario: "02-mds-port-shut", action: "restore", target_id: mds().id, params: {}, drill_id: drill.a});
        CLOCK += 70;
        as("admin", "POST", "/api/gameday/apply", {dry_run_id: dr.id, confirm: "fc1/5"});
      });
      ev(at(wd(6), 12, 12), function () {
        as("admin", "POST", "/api/submissions/" + subIds["noam:gameday-2"] + "/review", {decision: "approved", score: 5,
           comment: "מצוין. הסדר נכון: קודם מה ה-host רואה, ואז ה-fabric. בפעם הבאה תבדוק גם show logging logfile כדי לראות מי סגר ומתי."});
      });
      ev(at(wd(6), 12, 20), function () { as("admin", "POST", "/api/drills/" + drill.a + "/state", {state: "closed", outcome: ""}); });
      ev(at(wd(1), 12, 30), function () { as("admin", "POST", "/api/drills", {trainee_id: userByName("noam").id, task_id: "gameday-1", target_id: mds().id}); });

      /* run everything in time order */
      events.sort(function (a, b) { return a.t - b.t || a.n - b.n; });
      events.forEach(function (e) { CLOCK = Math.max(CLOCK, e.t); e.fn(); });

      /* every thread was opened by both sides after its last message, except uri's answer to a note, which the manager
         has not read yet (it waits for her as a new reply) */
      var fresh = subIds["uri:mds-lab-5"];
      S.subs.forEach(function (x) {
        var cs = commentsOf(x.id);
        if (!cs.length) return;
        var last = maxOf(cs, function (c) { return c.created_at; }) + 60;
        var who = [x.user_id].concat(x.id === fresh ? [] : managerIds());
        who.forEach(function (uid) { if (seenAt(uid, x.id) < last) { CLOCK = last; markSeen(uid, x.id); } });
      });
      /* what people already saw: everything but the last day or so */
      S.notifs.forEach(function (n) { if (n.created_at < real - 30 * 3600) n.read_at = Math.min(n.created_at + 3 * 3600, real - 3600); });
      S.users.forEach(function (u) { if (u.username === "admin") u.last_seen = Math.min(at(1, 16, 10), real - 600); });
    } finally {
      CLOCK = null;
    }
    S.seeded_at = real;
    commit();
  }

  /* ================================================================ dispatch */
  function parseQuery(q) {   // urllib.parse.parse_qs: blank values dropped, the last value wins
    var out = {};
    (q || "").split("&").forEach(function (part) {
      if (!part) return;
      var i = part.indexOf("="), k = i < 0 ? part : part.slice(0, i), v = i < 0 ? "" : part.slice(i + 1);
      function dec(x) { try { return decodeURIComponent(x.replace(/\+/g, " ")); } catch (e) { return x; } }
      if (i < 0 || v === "") return;
      out[dec(k)] = dec(v);
    });
    return out;
  }

  /* one request; `asUser` is for the seed (no session) */
  function dispatch(method, url, bodyText, asUser) {
    method = String(method || "GET").toUpperCase();
    var qi = url.indexOf("?"), path = qi < 0 ? url : url.slice(0, qi), query = parseQuery(qi < 0 ? "" : url.slice(qi + 1));
    var hash = path.indexOf("#"); if (hash >= 0) path = path.slice(0, hash);
    var body = null, dirty = method !== "GET";
    var req = {method: method, path: path, query: query, user: null, written: [], dirty: false,
      json: function () {
        if (body === null) {
          var raw = bodyText === undefined || bodyText === null ? "" : String(bodyText);
          try { body = raw ? JSON.parse(raw) : {}; } catch (e) { throw new HttpError(400, "גוף הבקשה אינו JSON תקין"); }
          if (!isDict(body)) { body = null; throw new HttpError(400, "גוף הבקשה צריך להיות אובייקט"); }
        }
        return body;
      }};
    try {
      for (var i = 0; i < ROUTES.length; i++) {
        var rt = ROUTES[i];
        if (rt.method !== method) continue;
        var m = rt.rx.exec(path);
        if (!m) continue;
        if (rt.auth) {
          req.user = asUser || sessionUser();
          if (!req.user) throw new HttpError(401, "צריך להתחבר");
          if (rt.roles && rt.roles.indexOf(req.user.role) < 0) throw new HttpError(403, "אין לך הרשאה לפעולה הזו");
          if (now() - (req.user.last_seen || 0) > 60) { req.user.last_seen = now(); dirty = true; }
        }
        var params = {};
        rt.names.forEach(function (n, k) { params[n] = m[k + 1]; });
        var res = rt.fn(req, params);
        if ((dirty || req.dirty) && !asUser) commit();
        return {status: 200, json: res === undefined || res === null ? {ok: true} : JSON.parse(JSON.stringify(res))};
      }
      throw new HttpError(404, "אין כתובת כזו");
    } catch (e) {
      req.written.forEach(lsDel);   // the rows were rolled back: do not leave their files behind (api._cleanup)
      if (asUser) throw e instanceof HttpError ? new Error("seed: " + e.status + " " + e.message) : e;
      rollback();   // a failed request leaves nothing behind (what it logged on purpose was committed first)
      if (e instanceof HttpError) {
        var out = {error: e.message};
        if (e.extra) Object.keys(e.extra).forEach(function (k) { out[k] = e.extra[k]; });
        return {status: e.status, json: out};
      }
      if (e instanceof ValueErr) return {status: 400, json: {error: "ערך לא תקין בבקשה"}};
      if (root.console && root.console.error) root.console.error("DemoBackend:", e);
      return {status: 500, json: {error: "שגיאה בשרת. הפרטים נרשמו בלוג של ה-pod."}};
    }
  }

  /* ================================================================ public API */
  api.handle = function (method, url, bodyText) {
    return new Promise(function (resolve) {
      try { ready(); }
      catch (e) { resolve({status: 500, json: {error: "ההדגמה לא נטענה: " + e.message}}); return; }
      resolve(dispatch(method, url, bodyText));
    });
  };
  api.loginAs = function (username) {
    ready();
    var u = userByName(String(username || ""));
    if (!u || !u.active) return null;
    setSession(u);
    u.last_seen = now(); commit();
    return {username: u.username, display_name: u.display_name, role: u.role};
  };
  api.logout = function () { lsDel(SESSION_KEY); };
  api.currentUser = function () {
    ready();
    var u = sessionUser();
    return u ? {username: u.username, display_name: u.display_name, role: u.role} : null;
  };
  api.demoUsers = function () {
    ready();
    var order = {admin: 0, trainee: 1};
    return S.users.filter(function (u) { return u.active && has(order, u.role); }).sort(function (a, b) {
      return order[a.role] - order[b.role] || a.id - b.id;
    }).map(function (u) { return {username: u.username, display_name: u.display_name, role: u.role}; });
  };
  api.reset = function () {
    lsDel(STATE_KEY); lsDel(SESSION_KEY); dropAllFiles();
    S = null; savedJson = null; CLOCK = null;
    content(); gd();
    seed();
    return true;
  };
  api.fileInfo = function (fid) {
    ready();
    var id = pyInt(fid), f = null;
    S.files.forEach(function (x) { if (x.id === id) f = x; });
    if (!f) return null;
    var url = fileGet(FILE_KEY + f.id), i = url ? url.indexOf(";base64,") : -1;
    return {name: f.name, mime: f.mime, size: f.size, dataUrl: url || null, dataBase64: i >= 0 ? url.slice(i + 8) : null};
  };
  api.passwords = {manager: MANAGER_PASSWORD, trainee: TRAINEE_PASSWORD};
  api.version = STATE_VERSION;

  root.DemoBackend = api;
})(typeof window !== "undefined" ? window : this);
