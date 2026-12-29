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
  var STATE_VERSION = 7;   // 7: exam requests (S.examreqs)   // 6: submissions with marked notes, replies, handled, files both ways and sub_seen (an older state is reseeded)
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
            comments: [], seen: [], notifs: [], examreqs: [], skips: [], audit: [], targets: [], runs: [], faults: [], drills: [], settings: {}};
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
        if (st && st.v === STATE_VERSION && Array.isArray(st.users)) {
          if (!Array.isArray(st.skips)) st.skips = [];   // skips came later in version 7: an older saved state gains the list
          S = st; savedJson = raw; return true;
        }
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
  /* skips (api.skips_for / skip_out / shown_status): the tasks the mentor let one trainee skip ("פטור") */
  function skipRow(uid, tid) { for (var i = 0; i < S.skips.length; i++) { var r = S.skips[i]; if (r.user_id === uid && r.task_id === tid) return r; } return null; }
  function skipsFor(uid) { var o = {}; S.skips.forEach(function (r) { if (r.user_id === uid) o[r.task_id] = r; }); return o; }
  function skipOut(r) { if (!r) return null; var b = r.by_user ? userById(r.by_user) : null; return {note: r.note || "", at: r.created_at, by: b ? b.display_name : null}; }
  function shownStatus(status, skipped) { return skipped && status !== "submitted" && status !== "approved" ? "skipped" : status; }
  /* api.task_bucket: which count a task goes to (an approved answer still counts as approved) */
  function taskBucket(tid, st, skipped) {
    var status = has(st, tid) ? st[tid].status : null;
    return has(skipped, tid) && status !== "approved" ? "skipped" : status;
  }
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
    if (!isManager(u)) out.waiting = traineeFixes(u).length + examsAgain(u).length + replyRows(u).length;
    if (isManager(u)) { out.pending = queueRows().length; out.replies = replyRows(u).length; out.gameday_apply = true; }
    out.last = lastPlace(u);
    return out;
  }, {name: "me"});

  /* api.last_place: where the user stopped reading; a chapter that is gone or locked for the trainee is not offered */
  function lastPlace(u) {
    var lp = u.last_place;
    if (!lp || typeof lp !== "object") return null;
    var c = content().chapters.filter(function (x) { return x.id === lp.chapter; })[0];
    if (!c || (u.role === "trainee" && chapterLocks(u.id)[c.id])) return null;
    return {chapter: c.id, title: c.title, anchor: lp.anchor || "", label: lp.label || "",
            block: has(lp, "block") ? lp.block : null, off: has(lp, "off") ? lp.off : null, at: lp.at};
  }
  route("POST", "/api/me/last", function (req) {
    var b = req.json();
    var m = /^\/ch\/([^\/?#]{1,120})$/.exec(s(get(b, "route"), 200));
    need(m, "מיקום לא תקין");
    var cid = m[1];
    need(content().chapters.some(function (x) { return x.id === cid; }), "אין פרק כזה", 404);
    var anchor = s(get(b, "anchor"), 120);
    need(!anchor || /^[A-Za-z0-9_.:-]{1,120}$/.test(anchor), "מיקום לא תקין");
    /* the exact place: the n-th block of the chapter's text at the reading line, and how far into it (px) */
    var block = has(b, "block") ? b.block : null, off = has(b, "off") ? b.off : 0;
    need(block === null || (isInt(block) && block >= 0 && block <= 100000), "מיקום לא תקין");
    need(isInt(off) && off >= 0 && off <= 100000, "מיקום לא תקין");
    req.user.last_place = {chapter: cid, anchor: anchor, label: s(get(b, "label"), 120), block: block, off: block !== null ? off : null, at: now()};
    return {ok: true};
  }, {name: "save_last_place"});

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
        var st = statusRow(uid, t.id), status = st ? st.status : null;
        if (skipRow(uid, t.id) && status !== "approved") status = "skipped";
        rows.push({id: t.id, title: t.title, chapter_id: c.id, chapter_ord: c.ord, chapter_week: c.week === undefined ? null : c.week,
                   chapter_title: c.title, status: status, passed: status === "approved" || status === "skipped", _tord: t.ord});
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
    var msg = "הפרק עדיין נעול. הוא נפתח אחרי שעוברים עם החופף את \"" + (lock.exam_chapter_title || lock.exam_title) + "\".";
    if (lock.exam_status === "submitted") return msg + " הבקשה למבחן כבר אצל החופף.";
    if (lock.exam_status === "needs_work") return msg + " החופף ביקש לחזור על החומר, ואחר כך מבקשים מבחן שוב.";
    return msg + " חוזרים על החומר ומבקשים מהחופף לבחון אותך.";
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

  /* ---------- the exam of a topic (api.exam_*): the trainee asks to be tested, the mentor passes them or sends them back ---------- */
  var EXAM_BODY = "<p>במבחן אין שאלות לפתור כאן. חוזרים על החומר של הנושא, וכשמרגישים מוכנים מבקשים מהחופף לבחון אותך.</p>";
  function isExamTask(t) { return (t.kind || "task") === "exam" || t.mode === "exam"; }
  function optionalExamPart(t) { return (t.kind || "task") === "task" && t.mode === "exam"; }
  function examChapter(cid) {
    var cc = content(), c = isStr(cid) && has(cc.ch, cid) ? cc.ch[cid] : null;
    if (!c) return null;
    var parts = cc.byChapter[c.id].filter(isExamTask);
    if (!parts.some(function (t) { return (t.kind || "task") === "exam"; })) return null;
    return {id: c.id, title: c.title, part: c.part, week: c.week, ord: c.ord, parts: parts};
  }
  function examReqRow(r) {
    var o = clone(r), d = r.decided_by ? userById(r.decided_by) : null;
    if (r.decided_by) o.decided_by_name = d ? d.display_name : null;
    return o;
  }
  function examState(uid, ex) {
    var st = {};
    ex.parts.forEach(function (t) {
      var r = statusRow(uid, t.id); st[t.id] = r ? r.status : null;
      if (skipRow(uid, t.id) && st[t.id] !== "approved") st[t.id] = "skipped";
    });
    var req = ex.parts.filter(function (t) { return (t.kind || "task") === "exam"; });
    var reqs = S.examreqs.filter(function (r) { return r.user_id === uid && r.chapter_id === ex.id; }).sort(function (a, b) { return b.id - a.id; }).map(examReqRow);
    var last = reqs[0] || null, status;
    if (req.every(function (t) { return st[t.id] === "approved"; })) status = "passed";
    else if (req.every(function (t) { return st[t.id] === "approved" || st[t.id] === "skipped"; })) status = "skipped";
    else if ((last && last.status === "pending") || req.some(function (t) { return st[t.id] === "submitted"; })) status = "waiting";
    else if ((last && last.status === "again") || req.some(function (t) { return st[t.id] === "needs_work"; })) status = "again";
    else status = "ready";
    var reads = {};
    readsOf(uid).forEach(function (r) { reads[r.chapter_id] = 1; });
    var review = content().chapters.filter(function (c) { return c.part === ex.part && c.id !== ex.id && c.week !== null && c.week !== undefined; })
      .sort(function (a, b) { return (a.week - b.week) || (a.ord - b.ord); })
      .map(function (c) { return {id: c.id, title: c.title, read: !!reads[c.id]}; });
    return {chapter_id: ex.id, title: ex.title, topic: ex.part, status: status,
            parts: ex.parts.map(function (t) { return {id: t.id, title: t.title, required: (t.kind || "task") === "exam", status: st[t.id]}; }),
            requests: reqs, pending: !!(last && last.status === "pending" && status !== "skipped"),
            skip: status === "skipped" ? skipOut(req.map(function (t) { return skipRow(uid, t.id); }).filter(Boolean)[0] || null) : null,
            items: last && last.status === "again" && status === "again" ? clone(last.items) : [], review: review};
  }
  function examItems(raw) {
    if (isStr(raw)) raw = raw.split(/\r\n|\r|\n/);
    need(Array.isArray(raw), "רשימת הנושאים לחזרה לא תקינה");
    var lines = [];
    raw.forEach(function (x) {
      need(isStr(x), "כל נושא לחזרה הוא שורת טקסט");
      x = x.trim().replace(/^[-•*]+/, "").trim();
      if (x) { need(x.length <= 500, "שורה ארוכה מדי ברשימה (עד 500 תווים)"); lines.push(x); }
    });
    need(lines.length <= 40, "עד 40 נושאים לחזרה");
    var chs = content().chapters.slice().sort(function (a, b) { return b.title.length - a.title.length; });
    return lines.map(function (x) {
      var low = x.toLowerCase(), hit = null;
      chs.some(function (c) { if (c.title.length >= 3 && low.indexOf(c.title.toLowerCase()) >= 0) { hit = c; return true; } return false; });
      if (!hit) chs.some(function (c) {
        var rx = new RegExp("(^|[^\\w-])" + c.id.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w-])");
        if (rx.test(low)) { hit = c; return true; } return false;
      });
      return {text: x, chapter_id: hit ? hit.id : null, chapter_title: hit ? hit.title : null};
    });
  }
  function examNeed(cid) { var ex = examChapter(cid); need(ex, "אין מבחן בפרק הזה", 404); return ex; }
  /* every exam of the course for one trainee, one row per topic, in plan order */
  function examTopics(uid) {
    var seen = {}, chs = [];
    examsFor(uid).forEach(function (e) { if (!seen[e.chapter_id]) { seen[e.chapter_id] = 1; chs.push(e.chapter_id); } });
    return chs.map(function (cid) {
      var st = examState(uid, examChapter(cid));
      return {chapter_id: st.chapter_id, title: st.title, topic: st.topic, status: st.status, pending: st.pending, items: st.items,
              attempts: st.requests.length, last: st.requests[0] || null};
    });
  }
  function examsAgain(u) {
    return examTopics(u.id).filter(function (e) { return e.status === "again"; }).map(function (e) {
      return {chapter_id: e.chapter_id, title: e.title, items: e.items.length, decided_at: e.last ? e.last.decided_at : null};
    });
  }
  /* api.exam_skipped: every required part of this exam is skipped for this trainee */
  function examSkipped(uid, cid) {
    var req = (content().byChapter[cid] || []).filter(function (t) { return (t.kind || "task") === "exam"; });
    return req.length > 0 && req.every(function (t) { return !!skipRow(uid, t.id); });
  }
  function examQueue() {
    var cc = content();
    return S.examreqs.filter(function (r) { var u = userById(r.user_id); return r.status === "pending" && u && u.active && cc.ch[r.chapter_id] && !examSkipped(r.user_id, r.chapter_id); })
      .sort(function (a, b) { return a.created_at - b.created_at; })
      .map(function (r) {
        return {id: r.id, exam_request: r.id, user_id: r.user_id, chapter_id: r.chapter_id, task_id: null, created_at: r.created_at,
                trainee: userById(r.user_id).display_name, title: cc.ch[r.chapter_id].title, level: null, kind: "exam", files: 0, note: r.note,
                href: "#/exam/" + r.user_id + "/" + r.chapter_id};
      });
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
      out.done = {};
      S.status.forEach(function (r) {
        if (r.user_id !== uid) return;
        out.status[r.task_id] = r.status;
        var t = content().task[r.task_id];
        if (t && r.status === "approved") out.done[t.chapter_id] = (out.done[t.chapter_id] || 0) + 1;
      });
      /* skipped tasks per chapter (the mentor's "פטור"), for the chapter list */
      out.skipped = {};
      S.skips.forEach(function (k) {
        var t = content().task[k.task_id];
        if (k.user_id !== uid || !t) return;
        out.status[k.task_id] = shownStatus(has(out.status, k.task_id) ? out.status[k.task_id] : null, true);
        if (out.status[k.task_id] !== "approved") out.skipped[t.chapter_id] = (out.skipped[t.chapter_id] || 0) + 1;
      });
      var exams = examsFor(uid);
      out.locked = chapterLocks(uid, exams);
      /* the topic shown as "now" is the one of the next step, as on the home page */
      var ns = nextStep(uid, out.locked), nc = ns && content().ch[ns.task ? ns.task.chapter_id : ns.id];
      out.current_part = nc ? nc.part : progress(uid).current_part;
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
      var st = statusRow(uid, t.id), sk = skipRow(uid, t.id);
      v.status = shownStatus(st ? st.status : null, !!sk);
      v.skip = skipOut(sk);
      v.hints_opened = S.hints.filter(function (h) { return h.user_id === uid && h.task_id === t.id; })
        .map(function (h) { return h.hint_no; }).sort(function (a, b) { return a - b; });
      v.submissions = S.subs.filter(function (x) { return x.user_id === uid && x.task_id === t.id; })
        .sort(function (a, b) { return b.id - a.id; }).map(function (x) { return pick(x, ["id", "status", "created_at", "reviewed_at"]); });
    }
    if (!staff && isExamTask(t)) { v.body_html = EXAM_BODY; v.hints = []; v.hints_opened = []; }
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
    if (req.user.role === "trainee") out.self_marks = chapterMarks(uid, c);
    var ex = examChapter(c.id);
    if (ex && uid) out.exam = examState(uid, ex);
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
      /* nor into an exam's questions: they are the mentor's */
      var body = req.user.role !== "trainee" || !isExamTask(t) ? asciiLower(t.body_html) : "";
      if (asciiLower(t.title).indexOf(needle) >= 0 || body.indexOf(needle) >= 0)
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
    var ch = content().ch[p.cid];
    need(ch, "אין פרק כזה", 404);
    needOpen(req.user, p.cid);
    var b = req.json(), done = has(b, "read") ? b.read : true, uid = req.user.id;
    var i = -1;
    S.reads.forEach(function (r, k) { if (r.user_id === uid && r.chapter_id === p.cid) i = k; });
    var was = i >= 0;
    if (T(done)) { if (i < 0) S.reads.push({user_id: uid, chapter_id: p.cid, read_at: now()}); }
    else if (i >= 0) S.reads.splice(i, 1);
    var out = {ok: true, read: T(done)};
    /* this mark finished the topic (every chapter read, every task sent): the reader shows the calm "topic done" card */
    if (T(done) && !was && ch.week !== null && ch.week !== undefined) {
      var parts = progress(uid).parts, k = -1;
      parts.forEach(function (x, j) { if (x.part === (ch.part || "")) k = j; });
      if (k >= 0 && parts[k].complete) out.topic_done = topicDoneCard(uid, parts, k);
    }
    return out;
  }, {roles: ["trainee"]});

  /* the chapter's "מה תדע לעשות אחרי הפרק" lines, as plain text (mirrors api.can_lines) */
  function canLines(html) {
    var m = /<div class="box note can">([\s\S]*?)<\/div>/.exec(html || ""), out = [];
    if (!m) return out;
    m[1].replace(/<li>([\s\S]*?)<\/li>/g, function (_, li) { var t = htmlText(li).trim(); if (t) out.push(t); return ""; });
    return out;
  }
  /* a finished topic: its chapters' can-do lines and the next topic (mirrors api.topic_done_card) */
  function topicDoneCard(uid, parts, i) {
    var p = parts[i], cc = content();
    var can = cc.chapters.filter(function (c) { return c.week !== null && c.week !== undefined && (c.part || "") === p.part; })
      .sort(function (a, b) { return a.ord - b.ord; })
      .map(function (c) { return {chapter: c.id, title: c.title, lines: canLines(c.html)}; })
      .filter(function (c) { return c.lines.length; });
    var nxt = null;
    if (i + 1 < parts.length) {
      var n = parts[i + 1], f = cc.ch[n.first];
      nxt = {part: n.part, chapter_id: f.id, title: f.title, locked: has(chapterLocks(uid), f.id)};
    }
    return {part: p.part, chapters: p.chapters, tasks: p.tasks, can: can, next: nxt};
  }

  /* self-check marks and the review page, as in api.py; here a question's key is its own text */
  function selfMarks() { return S.selfmarks || (S.selfmarks = []); }
  function selfQuestions(html) {
    var out = [], rx = /<details class="sc"[^>]*>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g, m;
    while ((m = rx.exec(html || ""))) { var q = m[1].replace(/^\s*\d+\.\s*/, ""); out.push({q: q.trim(), a: m[2].trim(), key: htmlText(q)}); }
    return out;
  }
  function markOf(uid, cid, key) { return selfMarks().filter(function (m) { return m.user_id === uid && m.chapter_id === cid && m.qkey === key; })[0]; }
  function chapterMarks(uid, c) {
    var out = {};
    selfQuestions(c.html).forEach(function (x, i) { var m = markOf(uid, c.id, x.key); if (m) out[i] = m.v; });
    return out;
  }
  route("POST", "/api/my/selfcheck", function (req) {
    var marks = get(req.json(), "marks"), uid = req.user.id, locks = chapterLocks(uid), saved = 0;
    need(Array.isArray(marks) && marks.length > 0 && marks.length <= 500 && marks.every(function (m) {
      return m && typeof m === "object" && isStr(m.chapter) && isInt(m.i) && ["k", "n", ""].indexOf(m.v) >= 0; }), "סימון לא תקין");
    marks.forEach(function (m) {
      var c = has(locks, m.chapter) || !has(content().ch, m.chapter) ? null : content().ch[m.chapter], x = c && selfQuestions(c.html)[m.i];
      if (!x) return;
      S.selfmarks = selfMarks().filter(function (y) { return !(y.user_id === uid && y.chapter_id === c.id && y.qkey === x.key); });
      if (m.v) S.selfmarks.push({user_id: uid, chapter_id: c.id, qkey: x.key, v: m.v, at: now()});
      saved += 1;
    });
    return {ok: true, saved: saved};
  }, {roles: ["trainee"]});
  function reviewPool(uid) {
    var locks = chapterLocks(uid), reads = {}, out = [], cc = content();
    readsOf(uid).forEach(function (r) { reads[r.chapter_id] = 1; });
    cc.chapters.slice().sort(function (a, b) { return a.ord - b.ord; }).forEach(function (c) {
      if (has(locks, c.id)) return;
      var ts = cc.byChapter[c.id] || [];
      if (ts.length && ts.every(function (t) { return !!skipRow(uid, t.id); })) return;   // api.skipped_chapters
      if (!has(reads, c.id) && !selfMarks().some(function (m) { return m.user_id === uid && m.chapter_id === c.id; })) return;
      selfQuestions(c.html).forEach(function (x, i) {
        var m = markOf(uid, c.id, x.key);
        if (m || has(reads, c.id)) out.push({chapter: c.id, title: c.title, part: c.part || "", i: i, q: x.q, a: x.a, v: m ? m.v : "", at: m ? m.at : 0});
      });
    });
    return out;
  }
  function reviewRound(pool, t, whole) {
    var groups = [[], [], [], []], out = [];
    pool.forEach(function (x) {
      var age = t - x.at;
      groups[!x.v ? 1 : x.v === "n" ? (age >= 600 ? 0 : 3) : (age >= 2 * 86400 ? 2 : 3)].push(x);
    });
    groups.forEach(function (g, n) {
      if (n === 3 && !whole) return;
      var rows = [], by = {};
      g.slice().sort(function (a, b) { return a.at - b.at; }).forEach(function (x) { if (!has(by, x.part)) { by[x.part] = []; rows.push(by[x.part]); } by[x.part].push(x); });
      for (var k = 0; rows.some(function (r) { return k < r.length; }); k++) rows.forEach(function (r) { if (k < r.length) out.push(r[k]); });
    });
    return out;
  }
  function reviewAgain(pool) { return pool.filter(function (x) { return x.v === "n"; }).length; }
  function reviewDue(uid) { var due = reviewRound(reviewPool(uid), now()); return {due: due.length, again: reviewAgain(due)}; }
  route("GET", "/api/my/review", function (req) {
    var part = s(req.query.part, 120), pool = reviewPool(req.user.id), parts = [];
    pool.forEach(function (x) { if (parts.indexOf(x.part) < 0) parts.push(x.part); });
    if (part) pool = pool.filter(function (x) { return x.part === part; });
    var due = reviewRound(pool, now(), !!part);
    return {items: due.slice(0, 8).map(function (x) { return pick(x, ["chapter", "title", "part", "i", "q", "a", "v"]); }), more: Math.max(0, due.length - 8),
            again: reviewAgain(pool), total: pool.length, part: part, parts: parts};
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
    var n = isdigit(p.n) ? parseInt(p.n, 10) : -1, hints = isExamTask(t) ? [] : (t.hints || []);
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
    need(!isExamTask(t), "במבחן לא מגישים תשובות. חוזרים על החומר ומבקשים מהחופף לבחון אותך.");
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
    /* the mentor's own note stays with the mentor; on a new version he sees the one he left on the version before */
    if (viewer && isManager(viewer)) {
      o.private_note = sub.private_note || "";
      var prev = S.subs.filter(function (x) { return x.user_id === sub.user_id && x.task_id === sub.task_id && x.id < sub.id && x.private_note; })
        .sort(function (a, b) { return b.id - a.id; })[0];
      o.private_note_prev = prev ? prev.private_note : "";
    }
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
    var note = has(b, "private_note") ? privateNote(b) : null;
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
    if (note !== null) sub.private_note = note || null;
    markSeen(u.id, sub.id);
    return {ok: true};
  }, {roles: MANAGER});

  /* api.private_note: the mentor's own note on an answer; the trainee never sees it (no comment, no notification) */
  function privateNote(b) {
    var note = get(b, "private_note");
    need(note === null || isStr(note), "ההערה לעצמך לא תקינה");
    note = (note || "").trim();
    need(note.length <= 5000, "ההערה לעצמך ארוכה מדי");
    return note;
  }
  route("POST", "/api/submissions/:sid/private_note", function (req, p) {
    var sub = subAccess(req, intId(p.sid)), note = privateNote(req.json());
    sub.private_note = note || null;
    return {ok: true, private_note: note};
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
  /* api.topic_order: the plan chapters in the order the trainee sees them, topics in chapter order, then chapter order */
  function topicOrder(chapters) {
    var plan = chapters.filter(function (c) { return c.week !== null && c.week !== undefined; }), first = {};
    plan.slice().sort(function (a, b) { return a.ord - b.ord; }).forEach(function (c) { var k = c.part || ""; if (!has(first, k)) first[k] = c.ord; });
    return plan.sort(function (a, b) { return (first[a.part || ""] - first[b.part || ""]) || (a.ord - b.ord); });
  }
  /* api.next_step: within the first topic that still has something open, the first chapter not read, else the first
     task not sent; chapters an exam still locks are skipped */
  function nextStep(uid, locks) {
    var cc = content(), reads = {}, topics = [];
    readsOf(uid).forEach(function (r) { reads[r.chapter_id] = 1; });
    topicOrder(cc.chapters).forEach(function (c) {
      if (has(locks, c.id)) return;
      if (!topics.length || topics[topics.length - 1].part !== (c.part || "")) topics.push({part: c.part || "", chs: []});
      topics[topics.length - 1].chs.push(c);
    });
    var nxt = null;
    topics.some(function (tp) {
      tp.chs.some(function (c) {
        if (!reads[c.id]) { nxt = {id: c.id, title: c.title, minutes: c.minutes === undefined ? null : c.minutes, part: c.part}; return true; }
        return false;
      });
      if (nxt) return true;
      tp.chs.some(function (c) {
        return cc.byChapter[c.id].some(function (t) {
          if (optionalExamPart(t)) return false;
          if (t.kind === "gameday_hands") return false;   // a lab drill starts only when the mentor breaks the lab
          var st = statusRow(uid, t.id);
          if (st && (st.status === "submitted" || st.status === "approved")) return false;
          if (skipRow(uid, t.id)) return false;   // a task the mentor let the trainee skip is never the next step
          nxt = {task: {id: t.id, title: t.title, chapter_id: t.chapter_id, kind: t.kind || "task", part: c.part}}; return true;
        });
      });
      return !!nxt;
    });
    return nxt;
  }

  function topicProgress(o, reads, st, skipped) {
    var cc = content(), parts = [], idx = {};
    var chs = o.chapters.filter(function (c) { return c.week !== null; }).sort(function (a, b) { return a.ord - b.ord; });
    chs.forEach(function (ch) {
      var name = ch.part || "";
      if (!has(idx, name)) {
        idx[name] = parts.length;
        parts.push({part: name, first: ch.id, chapters: 0, read: 0, tasks: 0, approved: 0, submitted: 0, needs_work: 0, in_progress: 0, skipped: 0});
      }
      var p = parts[idx[name]];
      p.chapters += 1; p.read += has(reads, ch.id) ? 1 : 0;
      cc.byChapter[ch.id].forEach(function (t) { if (optionalExamPart(t)) return; p.tasks += 1; var b = taskBucket(t.id, st, skipped); if (b) p[b] += 1; });
    });
    parts.forEach(function (p) {
      var units = p.chapters + p.tasks;
      p.pct = units ? pyRound(100 * (p.read + p.approved + p.skipped) / units) : 0;
      p.complete = units > 0 && p.read === p.chapters && (p.approved + p.submitted + p.skipped) === p.tasks;
    });
    var current = null;
    topicOrder(chs).some(function (ch) {
      var sent = cc.byChapter[ch.id].every(function (t) { var b = taskBucket(t.id, st, skipped); return optionalExamPart(t) || b === "submitted" || b === "approved" || b === "skipped"; });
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
    var skipped = skipsFor(uid);
    var per = {}, order = [];
    o.weeks.forEach(function (w) {
      per[w.ord] = {week: w.ord, label: w.label, descr: w.descr, chapters: 0, read: 0, tasks: 0, approved: 0, submitted: 0, needs_work: 0, in_progress: 0, skipped: 0};
      order.push(w.ord);
    });
    order.sort(function (a, b) { return a - b; });
    o.chapters.forEach(function (ch) {
      if (has(per, ch.week)) { per[ch.week].chapters += 1; per[ch.week].read += has(reads, ch.id) ? 1 : 0; }
    });
    cc.tasks.forEach(function (t) {
      var w = taskWeek(t);
      if (w === null || w === undefined || !has(per, w) || optionalExamPart(t)) return;   // an optional exam part is up to the examiner
      per[w].tasks += 1;
      var b = taskBucket(t.id, st, skipped);
      if (b) per[w][b] += 1;
    });
    var total = 0, done = 0;
    order.forEach(function (k) { var p = per[k]; total += p.chapters + p.tasks; done += p.read + p.approved + p.skipped; });
    total = total || 1;
    order.forEach(function (k) {
      var p = per[k], units = p.chapters + p.tasks;
      p.pct = units ? pyRound(100 * (p.read + p.approved + p.skipped) / units) : 0;
      p.complete = units > 0 && p.read === p.chapters && (p.approved + p.submitted + p.skipped) === p.tasks;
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
    ["chapters", "read", "tasks", "approved", "submitted", "needs_work", "in_progress", "skipped"].forEach(function (k) {
      counts[k] = 0; order.forEach(function (w) { counts[k] += per[w][k]; });
    });
    var flag;
    if (current === null) flag = "done";
    else if (!last) flag = expected && expected > 1 ? "behind" : "not_started";
    else if (expected && current < expected) flag = "behind";
    else if (now() - last > 3 * 86400) flag = "idle";
    else flag = "on_track";
    var tp = topicProgress(o, reads, st, skipped);
    return {pct: pyRound(100 * done / total), weeks: order.map(function (k) { return per[k]; }), current_week: current,
            parts: tp.parts, current_part: tp.current, expected_week: expected, last_activity: last, flag: flag, counts: counts};
  }

  route("GET", "/api/my", function (req) {
    var u = req.user, p = progress(u.id, u.start_date), cc = content();
    var exams = examsFor(u.id), locks = chapterLocks(u.id, exams), nxt = nextStep(u.id, locks);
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
    var fixes = S.status.filter(function (r) { return r.user_id === u.id && r.status === "needs_work" && cc.task[r.task_id] && !skipRow(u.id, r.task_id); })
      .sort(function (a, b) { return b.updated_at - a.updated_at; })
      .map(function (r) { var t = cc.task[r.task_id]; return {task_id: r.task_id, title: t.title, chapter_id: t.chapter_id}; });
    var feedback = S.subs.filter(function (x) { return x.user_id === u.id && x.reviewed_at !== null; })
      .sort(function (a, b) { return b.reviewed_at - a.reviewed_at; }).slice(0, 5)
      .map(function (x) { var t = cc.task[x.task_id]; return {id: x.id, task_id: x.task_id, status: x.status, reviewed_at: x.reviewed_at, title: t ? t.title : null}; });
    var drills = S.drills.filter(function (d) { return d.trainee_id === u.id && d.state === "live"; }).sort(function (a, b) { return b.id - a.id; })
      .map(function (d) { return pick(d, ["id", "task_id", "state", "started_at"]); });
    /* the last topic finished, in plan order before the one the trainee is in now: the home shows it as a calm card */
    var doneI = null;
    p.parts.some(function (x, j) {
      if (x.part === p.current_part && !x.complete) return true;
      if (x.complete) doneI = j;
      return false;
    });
    /* what is with the mentor now (answers sent, an exam asked for), and answers approved since last opened */
    var latest = latestIds();
    var withMentor = S.subs.filter(function (x) { var t = cc.task[x.task_id]; return x.user_id === u.id && x.status === "pending" && t && t.kind !== "exam" && latest[x.user_id + "|" + x.task_id] === x.id; })
      .sort(function (a, b) { return a.id - b.id; })
      .map(function (x) { var t = cc.task[x.task_id]; return {id: x.id, task_id: x.task_id, title: t.title, chapter_id: t.chapter_id, exam: false}; })
      .concat(examTopics(u.id).filter(function (e) { return e.status === "waiting"; }).map(function (e) { return {exam: true, chapter_id: e.chapter_id, title: e.title}; }));
    var praise = S.subs.filter(function (x) { return x.user_id === u.id && x.status === "approved" && cc.task[x.task_id] && x.reviewed_at > (seenAt(u.id, x.id) || 0); })
      .sort(function (a, b) { return b.reviewed_at - a.reviewed_at; }).slice(0, 3)
      .map(function (x) {
        var cs = S.comments.filter(function (c) { return c.submission_id === x.id && c.kind === "review_approved"; });
        return {id: x.id, task_id: x.task_id, title: cc.task[x.task_id].title, note: cs.length ? cs[cs.length - 1].body : null};
      });
    return {progress: p, next: nxt, fixes: fixes, feedback: feedback, drills: drills, exams: examSummary(exams), gate: gate,
            topic_done: doneI !== null ? topicDoneCard(u.id, p.parts, doneI) : null, with_mentor: withMentor, praise: praise, review: reviewDue(u.id)};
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
    /* and the exam requests: one item per trainee and topic, `href` to the exam screen (api.queue_rows) */
    return subRows(latest).concat(examQueue()).sort(function (a, b) { return a.created_at - b.created_at; });
  }
  function subRows(latest) {
    return S.subs.filter(function (x) { return x.status === "pending" && latest[x.user_id + "|" + x.task_id] === x.id && userById(x.user_id); })
      .sort(function (a, b) { return a.created_at - b.created_at; })
      .map(function (x) {
        var u = userById(x.user_id), t = content().task[x.task_id];
        return {id: x.id, user_id: x.user_id, task_id: x.task_id, created_at: x.created_at, trainee: u.display_name, title: t ? t.title : null,
                level: t ? t.level : null, kind: t ? (t.kind || "task") : null,
                files: S.files.filter(function (f) { return f.submission_id === x.id; }).length, href: "#/review/" + x.id};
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
    return S.subs.filter(function (x) { return x.user_id === u.id && x.status === "needs_work" && latest[x.user_id + "|" + x.task_id] === x.id && !skipRow(u.id, x.task_id); })
      .sort(function (a, b) { return (b.reviewed_at || 0) - (a.reviewed_at || 0); })
      .map(function (x) {
        var t = content().task[x.task_id];
        return {id: x.id, task_id: x.task_id, created_at: x.created_at, reviewed_at: x.reviewed_at, title: t ? t.title : null,
                kind: t ? (t.kind || "task") : null, open_notes: commentsOf(x.id).filter(isOpenNote).length};
      });
  }

  /* ---------- the exam of a topic: one request covers the whole exam; the mentor passes or sends back to the material ---------- */
  route("POST", "/api/my/exam/:cid/request", function (req, p) {
    var ex = examNeed(p.cid);
    needOpen(req.user, p.cid);
    var note = textField(get(req.json(), "note"), "ההודעה");
    need(note.length <= 4000, "ההודעה ארוכה מדי");
    var u = req.user, state = examState(u.id, ex);
    need(state.status !== "passed", "כבר עברת את המבחן הזה");
    need(state.status !== "waiting", "הבקשה כבר אצל החופף");
    need(state.status !== "skipped", "החופף פטר אותך מהמבחן הזה. אין צורך לבקש אותו.");
    var rid = nextId("examreqs");
    S.examreqs.push({id: rid, user_id: u.id, chapter_id: ex.id, note: note, status: "pending", items: [], comment: "", created_at: now(), decided_at: null, decided_by: null});
    ex.parts.forEach(function (t) { if ((t.kind || "task") === "exam") setStatus(u.id, t.id, "submitted"); });
    managerIds().forEach(function (mid) { notify(mid, "exam", "בקשה למבחן מ" + u.display_name + ": " + ex.title, "#/exam/" + u.id + "/" + ex.id); });
    audit(u, "exam.request", {id: rid, chapter: ex.id});
    return {id: rid, exam: examState(u.id, ex)};
  }, {roles: ["trainee"]});

  route("GET", "/api/manager/exam/:uid/:cid", function (req, p) {
    var t = getTrainee(intId(p.uid)), ex = examNeed(p.cid), out = examState(t.id, ex);
    out.trainee = publicUser(t, true);
    out.guide = ex.parts.map(function (g) {
      return {id: g.id, title: g.title, required: (g.kind || "task") === "exam", body_html: g.body_html, mentor_html: g.mentor_html || "", hints: clone(g.hints || [])};
    });
    out.chapter_html = content().ch[ex.id].html;
    return out;
  }, {roles: MANAGER});

  route("POST", "/api/manager/exam/:uid/:cid", function (req, p) {
    var t = getTrainee(intId(p.uid)), ex = examNeed(p.cid), b = req.json(), decision = get(b, "decision");
    need(decision === "passed" || decision === "again", "החלטה לא תקינה");
    var items = decision === "again" ? examItems(get(b, "items") || []) : [];
    need(decision === "passed" || items.length, "כשמחזירים לחומר כותבים מה לחזור עליו, שורה לכל נושא");
    var comment = textField(get(b, "comment"), "ההערה");
    need(comment.length <= 4000, "ההערה ארוכה מדי");
    var u = req.user, at = now();
    var pend = S.examreqs.filter(function (r) { return r.user_id === t.id && r.chapter_id === ex.id && r.status === "pending"; }).sort(function (a, c) { return c.id - a.id; })[0];
    if (!pend) {   // tested without a request in the system: the decision is still kept as an attempt
      pend = {id: nextId("examreqs"), user_id: t.id, chapter_id: ex.id, note: "", status: "pending", items: [], comment: "", created_at: at, decided_at: null, decided_by: null};
      S.examreqs.push(pend);
    }
    pend.status = decision; pend.items = items; pend.comment = comment; pend.decided_at = at; pend.decided_by = u.id;
    ex.parts.forEach(function (x) { if ((x.kind || "task") === "exam") setStatus(t.id, x.id, decision === "passed" ? "approved" : "needs_work"); });
    var text = decision === "passed" ? "עברת את " + ex.title + ". הנושא הבא נפתח." :
      ex.title + ": החופף ביקש לחזור על החומר (" + (items.length === 1 ? "נושא אחד" : items.length + " נושאים") + "), ואחר כך לבקש מבחן שוב.";
    notify(t.id, "exam", text, "#/ch/" + ex.id);
    audit(u, "exam.decide", {id: pend.id, trainee: t.id, chapter: ex.id, decision: decision, items: items.length});
    return {ok: true, id: pend.id, exam: examState(t.id, ex)};
  }, {roles: MANAGER});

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
    return {fixes: fixes, replies: replyRows(u).filter(function (r) { return !ids[r.id]; }), exams: examsAgain(u)};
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
                      waiting: Object.keys(exams.reduce(function (m, e) { if (e.status === "submitted") m[e.chapter_id] = 1; return m; }, {})).length},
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
    var topics = examTopics(t.id);
    topics.forEach(function (e) { e.locks = Object.keys(locks).filter(function (k) { return locks[k].exam_chapter === e.chapter_id; }).length; });
    return {user: publicUser(t, true), progress: pr, submissions: subs, hints: hints,
            drills: drills, reads: reads, exams: ex, exam_topics: topics, locked_chapters: Object.keys(locks).length,
            plan: traineePlan(t.id), topic_dates: clone(t.topic_dates || {})};
  }, {roles: MANAGER});

  /* ---------- skips ("פטור"): the mentor lets one trainee skip a task, an exam part or a whole chapter's tasks ---------- */
  /* api.trainee_plan: the plan's chapters with tasks, in the order the trainee sees them, each task with status and skip */
  function traineePlan(uid) {
    var cc = content(), out = [];
    topicOrder(outlineData().chapters).forEach(function (c) {
      var ts = cc.byChapter[c.id] || [];
      if (!ts.length) return;
      out.push({id: c.id, title: c.title, part: c.part || "", tasks: ts.map(function (t) {
        var st = statusRow(uid, t.id), sk = skipRow(uid, t.id);
        return {id: t.id, title: t.title, kind: t.kind || "task", level: t.level, exam: isExamTask(t),
                status: shownStatus(st ? st.status : null, !!sk), skip: skipOut(sk)};
      })});
    });
    return out;
  }
  /* api.skip_targets: `task_ids` and/or `chapter_id` (every task of that chapter); all must exist */
  function skipTargets(b) {
    var cc = content(), ids = get(b, "task_ids") || [];
    need(Array.isArray(ids) && ids.every(isStr), "task_ids צריך להיות רשימה של מזהי משימות");
    need(ids.length <= 300, "יותר מדי משימות בבקשה אחת");
    ids = ids.map(function (x) { return x.trim(); }).filter(Boolean);
    var cid = get(b, "chapter_id");
    if (cid !== null) {
      need(isStr(cid) && has(cc.ch, cid), "אין פרק כזה", 404);
      ids = ids.concat(cc.byChapter[cid].map(function (t) { return t.id; }));
    }
    ids = ids.filter(function (x, i) { return ids.indexOf(x) === i; });
    need(ids.length, "לא נבחרו משימות");
    var missing = ids.filter(function (x) { return !has(cc.task, x); });
    need(!missing.length, "אין משימה כזו: " + missing.slice(0, 5).join(", "), 404);
    return {rows: ids.map(function (x) { return cc.task[x]; }), cid: cid};
  }
  function skipWhat(rows, cid) {
    if (cid) return "כל המשימות בפרק \"" + content().ch[cid].title + "\"";
    return rows.length === 1 ? "\"" + rows[0].title + "\"" : rows.length + " משימות";
  }
  route("POST", "/api/manager/trainee/:uid/skip", function (req, p) {
    var t = getTrainee(intId(p.uid)), b = req.json(), tg = skipTargets(b), rows = tg.rows, cid = tg.cid;
    var note = textField(get(b, "note"), "ההערה");
    need(note.length <= 1000, "ההערה ארוכה מדי (עד 1,000 תווים)");
    var u = req.user, at = now();
    rows.forEach(function (r) {
      var k = skipRow(t.id, r.id);
      if (k) { k.by_user = u.id; k.note = note; k.created_at = at; }
      else S.skips.push({user_id: t.id, task_id: r.id, by_user: u.id, note: note, created_at: at});
    });
    var link = "#/ch/" + (cid || rows[0].chapter_id) + (cid || rows.length > 1 ? "" : "?task=" + rows[0].id);
    notify(t.id, "skip", "החופף פטר אותך מ" + skipWhat(rows, cid) + (note ? ": " + note : ""), link);
    audit(u, "skip.add", {trainee: t.id, tasks: rows.map(function (r) { return r.id; }), chapter: cid, note: !!note});
    return {ok: true, skipped: rows.map(function (r) { return r.id; }), plan: traineePlan(t.id)};
  }, {roles: MANAGER});
  function unskip(req, p) {
    var t = getTrainee(intId(p.uid)), tg = skipTargets(req.json()), ids = tg.rows.map(function (r) { return r.id; });
    var before = S.skips.length;
    S.skips = S.skips.filter(function (k) { return !(k.user_id === t.id && ids.indexOf(k.task_id) >= 0); });
    var n = before - S.skips.length;
    if (n) {
      notify(t.id, "skip", "החופף ביטל את הפטור מ" + skipWhat(tg.rows, tg.cid), "#/ch/" + (tg.cid || tg.rows[0].chapter_id));
      audit(req.user, "skip.remove", {trainee: t.id, tasks: ids, chapter: tg.cid});
    }
    return {ok: true, removed: n, plan: traineePlan(t.id)};
  }
  route("POST", "/api/manager/trainee/:uid/unskip", unskip, {roles: MANAGER});
  route("DELETE", "/api/manager/trainee/:uid/skip", unskip, {roles: MANAGER});


  route("PATCH", "/api/manager/trainee/:uid", function (req, p) {
    var t = getTrainee(pyInt(p.uid)), b = req.json(), upd = {};
    if (has(b, "start_date")) upd.start_date = parseDate(b.start_date);
    if (has(b, "note")) upd.note = s(b.note, 4000);
    if (has(b, "topic_dates")) {
      var nd = b.topic_dates, dates = clone(t.topic_dates || {}), parts = {};
      need(nd && typeof nd === "object" && !Array.isArray(nd), "topic_dates צריך להיות אובייקט");
      outlineData().chapters.forEach(function (c) { if (c.week !== null) parts[c.part || ""] = 1; });
      Object.keys(nd).forEach(function (k) {
        need(has(parts, k), "אין נושא כזה", 404);
        var day = parseDate(nd[k]);
        if (day) dates[k] = day; else delete dates[k];
      });
      upd.topic_dates = dates;
    }
    need(Object.keys(upd).length, "אין מה לעדכן");
    Object.keys(upd).forEach(function (k) { t[k] = upd[k]; });
    audit(req.user, "trainee.update", {id: t.id, fields: Object.keys(b).filter(function (k) { return k === "start_date" || k === "note" || k === "topic_dates"; })});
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
    S.examreqs.slice().sort(function (a, b) { return b.id - a.id; }).filter(function (r) { return userById(r.user_id); }).slice(0, lim).forEach(function (r) {
      var who = userById(r.user_id).display_name, title = cc.ch[r.chapter_id] ? cc.ch[r.chapter_id].title : r.chapter_id, link = "#/exam/" + r.user_id + "/" + r.chapter_id;
      items.push({at: r.created_at, kind: "exam_request", who: who, text: "בקשה למבחן: " + title, link: link});
      if (r.decided_at) items.push({at: r.decided_at, kind: "exam_" + r.status, who: who, text: (r.status === "passed" ? "עבר את " : "חוזר על החומר לפני ") + title, link: link});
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
            tasks_removed: goneT, removed_with_progress: Object.keys(used).sort(), changed: contentChanged(c, cc)};
  }
  /* api._changed: new or edited chapters and tasks, with the lines that go out and come in (by set, not by position) */
  function contentChanged(c, cc) {
    function plain(h) {
      return String(h || "").split("\n").map(function (l) {
        return l.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
      }).filter(Boolean);
    }
    function view(x, meta, htmls) {
      var head = meta.filter(function (k) { return x[k] !== null && x[k] !== undefined && x[k] !== ""; }).map(function (k) { return k + ": " + x[k]; });
      return {raw: JSON.stringify([head, htmls]), lines: htmls.reduce(function (a, h) { return a.concat(plain(h)); }, head)};
    }
    function chapter(x) { return view(x, ["title", "part", "week", "minutes"], [x.html]); }
    function task(t) {
      return view({title: t.title, chapter_id: t.chapter_id, level: t.level, kind: t.kind || "task", mode: t.mode, scenario: t.scenario}, ["title", "chapter_id", "level", "kind", "mode", "scenario"],
        [t.body_html].concat((t.hints || []).map(function (h) { return (h.label || "רמז") + "\n" + (h.html || ""); }), [t.mentor_html || ""]));
    }
    var out = [];
    [["chapter", c.chapters, cc.chapters, chapter], ["task", c.tasks, cc.tasks, task]].forEach(function (g) {
      var old = {};
      g[2].forEach(function (x) { old[x.id] = x; });
      g[1].forEach(function (x) {
        var isNew = !has(old, x.id), b = g[3](x), a = isNew ? {raw: "", lines: []} : g[3](old[x.id]);
        if (a.raw === b.raw) return;
        out.push({type: g[0], id: x.id, title: x.title, "new": isNew,
                  lines: a.lines.filter(function (l) { return b.lines.indexOf(l) < 0; }).map(function (l) { return ["-", l]; })
                    .concat(b.lines.filter(function (l) { return a.lines.indexOf(l) < 0; }).map(function (l) { return ["+", l]; }))});
      });
    });
    return out;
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
              var row = {id: t.id, chapter_id: t.chapter_id, ord: t.ord, level: t.level, title: t.title, kind: t.kind || "task", body_html: t.body_html,
                         hints: t.hints || [], mentor_html: t.mentor_html || "", scenario: t.scenario === undefined ? null : t.scenario, mode: t.mode || null};
              if (row.mode === "exam" && row.kind === "task") row.optional = true;
              return row;
            })};
  }, {roles: ["admin"]});

  /* Claude Code connects to an installed system only */
  route("GET", "/api/admin/draft", function () { return {count: 0}; }, {roles: ["admin"]});
  route("GET", "/api/admin/mcp", function () { return {on: false, at: null}; }, {roles: ["admin"]});
  route("POST", "/api/admin/mcp", function () { throw new HttpError(400, "בהדגמה אי אפשר לחבר את Claude Code. במערכת המותקנת זה עובד מהמסך הזה."); }, {roles: ["admin"]});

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
    var byChoice = sc.params.filter(function (x) { return x.choices && has(params, x.name); })
      .map(function (x) { return tpl.plan[action][present + "|" + x.name + "=" + params[x.name]]; }).filter(Boolean)[0];
    var lines = (byChoice || tpl.plan[action][present] || tpl.plan[action][""]);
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
        // only lab drills are started by the mentor; SANset practice (gameday_theory) the trainee opens alone
        if (t.kind === "gameday_hands" && t.scenario) tasks.push({id: t.id, title: t.title, kind: t.kind, scenario: t.scenario});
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

  /* a scenario's own check, made when it runs: PmaxSgHostIo.run_break (IOPS in hundreds), and MdsPortShut._host_port
     (the storage port of the demo lab has the login of its LIF too) */
  function runtimeRefusal(sc, action, params) {
    if (sc.key === "11-pmax-sg-host-io-limit" && action === "break" && parseInt(params.iops, 10) % 100)
      return "ב-PowerMax מגבלת IOPS היא כפולה של 100. למשל 300.";
    if (sc.key === "02-mds-port-shut" && action === "break" && params.port_type !== "array")
      return "על הפורט יש 2 FLOGI (צריך בדיוק אחד). פורט עם כמה logins הוא uplink של NPV או NPIV, ו-shutdown שלו מנתק הרבה hosts. התרחיש עובד רק על פורט של host אחד.";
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
      // the mentor already said how it ended (one click): the restore was the last thing left, so it closes
      if (d && dr.action === "restore" && (d.state === "live" || d.state === "solved")) { d.state = d.state === "solved" && d.result ? "closed" : "restored"; d.ended_at = d.ended_at || now(); }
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
      if (d && (d.state === "live" || d.state === "solved")) { d.state = d.state === "solved" && d.result ? "closed" : "restored"; d.ended_at = d.ended_at || now(); }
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
      o.result = d.result || null;
      var sc = d.scenario ? scenario(d.scenario) : null;
      if (sc) {
        // what the drill page needs to break and restore on one screen
        o.sc = {key: sc.key, task_id: sc.task_id, kind: sc.kind, title: sc.title, what: sc.what, params: clone(sc.params),
                confirm: sc.confirm, restore_params: sc.restore_params === undefined ? null : clone(sc.restore_params), kind_label: sc.kind_label};
        o.apply_enabled = true;
        // the values of the last break of this scenario on this target, so the mentor fills the form once
        var last = S.runs.filter(function (r) { return r.scenario === d.scenario && r.target_id === d.target_id && r.action === "break" && r.status === "ok"; })
          .sort(function (a, b) { return b.id - a.id; })[0];
        o.last_params = last ? clone(last.params) : {};
      }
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
    need(t.kind === "gameday_hands" && t.scenario, "תרגול SANset לא צריך הפעלה: הנחפף פותח אותו לבד בפרק GameDay.");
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
                   params: {}, state: "planned", created_at: now(), started_at: null, ended_at: null, outcome: "", result: null});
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

  /* api.drill_end: one click, solved or not. Closes, or waits as "solved" while the fault is open (the restore closes it). */
  route("POST", "/api/drills/:did/end", function (req, p) {
    var d = drillById(intId(p.did, "תרגיל"));
    need(d, "אין תרגיל כזה", 404);
    var b = req.json(), result = get(b, "result");
    need(result === "solved" || result === "unsolved", "בוחרים נפתר או לא נפתר");
    need(d.state === "live" || d.state === "solved" || d.state === "restored", "התרגיל עוד לא התחיל או שכבר נסגר");
    var outcome = textField(get(b, "outcome"), "התוצאה").slice(0, 4000);
    var fault = !!(d.scenario && d.target_id && openFault(d.scenario, d.target_id)), from = d.state, nw = fault ? "solved" : "closed";
    d.state = nw; d.result = result; d.ended_at = d.ended_at || now();
    if (outcome !== "") d.outcome = outcome;
    audit(req.user, "drill.end", {id: d.id, from: from, to: nw, result: result});
    return {ok: true, state: nw};
  }, {roles: MANAGER});

  /* ================================================================ seed: answers (short, about the real tasks) */
  var ANS_A = {   // noam
    "performance-1": "25,000 × 16KB = 400MB/s.\n1.2GB/s חלקי 512KB: לפי 1,000 זה כ-2,343 IOPS, לפי 1,024 (1,228.8MB) כ-2,400. חישבתי ב-1,000.",
    "capacity-1": "subscription = 1,100 / 300 = 367%.\nDRR = 420 / 160 = 2.6:1.\nה-pool מלא 160 / 300 = 53%.\n7:1 כנראה סופר גם thin (מקום שהוקצה ולא נכתב) וגם snapshots, לא רק דחיסה ו-dedupe.",
    "capacity-3": "1. ב-SAN מערכת הקבצים נמצאת בשרת. מחיקת קובץ משנה רק את ה-metadata שלה, והמערך לא יודע שהבלוקים התפנו. המקום חוזר רק אם נשלח UNMAP למערך, וכל שכבה בדרך מעבירה אותו: מערכת הקבצים בשרת, VMFS אם יש, ה-LUN. גם אז מערכים רבים משחררים לאט ברקע.\n2. ב-NAS מערכת הקבצים במערך עצמו. השרת מבקש למחוק קובץ, והמערך יודע אילו בלוקים התפנו ומשחרר אותם בלי UNMAP.",
    "multipath-2": "2 × 4 = 8 נתיבים לכל LUN. 300 × 8 = 2,400, בסדר מתחת ל-4,096. עם 8 פורטים: 16 נתיבים × 300 = 4,800, עובר את המגבלה. צריך zoning מצומצם יותר.",
    "fc-phys-2": "צד B מקבל טוב (−2.9), אבל צד A מקבל −9.6, ממש על סף האזהרה. הבעיה בכיוון B→A. ה-Tx של B תקין (−2.4), אז החשודים הם הסיב בכיוון הזה, מחבר מלוכלך או ה-patch panel. שגיאות CRC יופיעו בצד A, הצד המקבל.",
    "virt-1": "ה-VM lab-app01 רצה ב-vcsa-lab, datacenter DC-LAB, cluster CL-LAB-01, host esx01. הדיסקים על ds-pmax-lab-01. אין RDM. ב-Monitor > Performance ה-latency של הדיסק סביב 0.6ms.",
    "k8s-basics-1": "6 nodes: 3 masters ו-3 workers, OpenShift 4.14. ב-namespace lab-db יש StatefulSet בשם pg עם 3 פודים, על worker-1, worker-2, worker-3. ב-describe ראיתי את ה-PVC, את ה-image ואת ה-events: Scheduled, Pulled, Started.",
    "k8s-basics-5": "הפוד תקוע ב-Terminating כי יש לו finalizer שאף controller לא מטפל בו. ב-oc get pod -o yaml רואים את metadata.finalizers. הסרתי עם oc patch pod stuck-pod --type=merge -p '{\"metadata\":{\"finalizers\":null}}' והוא נמחק מיד. בפרודקשן לא עושים את זה בלי להבין קודם מי היה אמור לטפל ב-finalizer.",
    "mds-intro-4": "edge ב-NPV לא מקבל domain ID ולא משתתף ב-fabric services: הוא מעביר את ה-FLOGI של השרתים ל-core כ-FDISC (NPIV). מרוויחים: פחות domains, zoning במקום אחד בלבד, ואין interop בין יצרנים (ה-FI של Cisco UCS לא צריך לדבר FSPF עם ה-core). מפסידים: ה-edge תלוי ב-core, ותנועה בין שני שרתים באותו edge עוברת דרך ה-core. אם כל MDS קטן היה סוויץ' מלא, כל אחד היה מחזיק עותק של ה-zoneset, כל activate היה מופץ לכולם, והסיכוי ל-merge שנכשל היה גדל.",
    "ucs-19": "ראינו שלדה אחת עם 8 blades, ושני FIs באותו ארון, אחד מעל השני. הכבלים של A ושל B יוצאים לשני צדדים שונים של הארון.\nשני ה-MDS core בשני ארונות נפרדים. ה-NetApp: שני nodes ומדף דיסקים אחד. ה-PowerMax ממלא ארון שלם.\nחשמל בארון של ה-FIs: שניהם נופלים יחד, אלא אם ההזנה כפולה. החופף הראה שיש שתי הזנות.\nמה הפתיע: כמה מעט כבלים יוצאים משלדה שלמה.",
    "mds-19": "core-a1: MDS 9710, NX-OS 9.4. 10 slots: 2 supervisors (active, ha-standby), 5 line cards של 48 פורטים, 3 slots פנויים.\nedge-a3: MDS 9148T, 48 פורטים של 32G.\nshow topology: אין ISLs. ה-edge ב-NPV, והכבל שלו ל-core הוא NP מול F, ולכן הוא לא חלק מה-fabric ולא מופיע שם.\nfc1/1: FEC corrected 0, uncorrected 0.",
    "mds-lab-19": "fc1/5 צבר שגיאות. בין שתי קריאות בהפרש של 5 דקות: invalid transmission words עלה מ-1,204 ל-1,391, CRC מ-12 ל-15.\nRx בסוויץ' −10.8dBm, Tx בצד ה-NetApp −2.3dBm. ה-SFP שלו משדר תקין, והאור נחלש בדרך: הסיב או המחברים.\nהחלפתי רק את הכבל. Rx עלה ל-−3.1. אחרי clear counters ו-15 דקות: הכל 0.",
    "mds-1": "fabric A: 2 VSANs (10, 4094 ריק), 412 zones פעילים מתוך 418 מוגדרים, 236 FLOGIs, 4 port-channels מול FIs, כולם עם 4 members up, NX-OS 9.3(9) בכל הסוויצ'ים, domain 0x0a.\nfabric B: אותו דבר, עם 409 zones פעילים ו-domain 0x14.\nההבדל: 3 zones שקיימים ב-A ולא ב-B (שרתים שנחשפו רק בצד אחד). צירפתי את הרשימה.",
    "mds-4": "עשיתי write erase ו-reload, ואז setup dialog. ב-core: feature npiv ו-feature fport-channel-trunk. ב-edge: feature npv (עושה reload), port-channel 20 מ-fc1/1 ו-fc1/2 במצב NP, trunk עם VSAN 10.\nshow npv status ב-edge: ה-uplink up, external interface port-channel 20, VSAN 10.\nshow flogi database interface port-channel 20 ב-core: ה-NP port ועוד FDISC אחד של ה-host שחיברנו.",
    "mds-5": "ב-VSAN 10: 6 zones עם member בלי * (4 שרתים שהוחזרו, 2 פורטים של מערך ישן), 2 zones עם יותר מ-initiator אחד (משנים קודמות), 4 zones ישנים עם member pwwn ישיר במקום fcalias, 11 fcaliases שלא בשום zone, ו-3 hosts עם zones רק ב-fabric A.\nבטבלה: לכל ממצא למה זה בעיה ומה הסיכון בתיקון. העיקר: ב-zones בלי *, member יכול להיות שרת שכבוי לתחזוקה ולא שרת שהוחזר. לפני הסרה בודקים מול CMDB ומול הבעלים.\nתוכנית לחריג אחד (zone עם שני initiators): בונים שני zones חדשים, כל אחד עם fcalias של initiator אחד ו-fcalias של ה-target, activate ו-commit, מוודאים * ונתיבים בשני ה-hosts, ורק אז מוציאים את ה-zone הישן מה-zoneset.",
    "congestion-4": "fc3/14, bkp-srv02 (ה-device לפי FLOGI ו-symbolic name: QLE2772, driver qla2xxx).\nמתי: txwait-history של 72 שעות מראה עמודה כל לילה בין 01:50 ל-03:10. OBFL מאשר את אותן שעות.\nכמה: output rate של 5 דקות 2.1Gbps חלקי 32G = 7%. TxWait 38%. slow drain.\nחומרה: 0 timeout discards, 0 credit loss, 0 link resets.\nב-fabric B אותו host על fc3/14 עם TxWait של 35% באותן שעות: הבעיה בשרת, לא בכבל.\nשכבה פיזית: Rx −2.6dBm, 0 CRC. תקין.\nמסקנה: slow drain של bkp-srv02 בחלון הגיבוי, בשני ה-fabrics. החומרה בינונית, אין discards. על core-a1 יש רק התראה. פנייה לצוות המחשוב: השרת לא קולט בקצב שהוא מבקש בין 01:50 ל-03:10, לבדוק את ה-queue depth וה-driver של ה-HBA.",
    "mds-lab-1": "show zone status vsan 20: mode enhanced, smart-zoning enabled.\nה-WWPN של vmhba2 ב-vCenter של ה-lab (esx02, Configure, Storage Adapters): 20:00:00:25:b5:aa:01:03. נמצא ב-show flogi database, בלי zone ובלי fcalias.\nהגדרתי fcalias esx02_vmhba2 עם ה-WWPN. לפני ה-commit: show zone status מראה session פתוח שלי, וה-fcalias עוד לא מופיע ב-show fcalias vsan 20 של מי שמסתכל מבחוץ. החופף ניסה מחשבון אחר וקיבל שה-lock תפוס.\nzone z_esx02_vmhba2_pmax_1d4 עם esx02_vmhba2 כ-init ו-pmax_1d4 כ-target, הוספה ל-ZS_LAB_A, activate, zone commit. לשניהם * ב-show zoneset active.\nהחלפת כרטיס: שיניתי את ה-WWPN ב-fcalias ל-20:00:00:25:b5:aa:ff:01 בלי לגעת ב-zone. לפני activate ה-active עוד מראה את ה-WWPN הישן עם *. אחרי activate ו-commit ה-member בלי *, כי אין login של ה-WWPN הזה.\nהחזרתי את ה-WWPN המקורי, activate ו-commit, ו-* חזר.\nבשרת פיזי: ב-FLOGI WWPN חדש, ב-active ה-member בלי *, אז אין גישה דרך A. מעדכנים גם את ה-initiator group במערך. השרת ממשיך לעבוד דרך B. ב-UCS ה-WWPN שייך ל-service profile ולא לכרטיס, אז ה-zoning לא משתנה.",
    "mds-lab-2": "לפני: Full Zoning Database: Zones 14, Aliases 9.\nיצרתי zone esx02_z_old_test עם member pwwn של vmhba2 ו-member pwwn של 1D:4, הוספה ל-ZS_LAB_A, activate ו-commit. * לשניהם.\nהמרה: הוספתי את esx02_vmhba2 כ-init ואת pmax_1d4 כ-target, activate ו-commit. ה-* לא השתנו. אחר כך הסרתי את שני ה-members של pwwn, activate ו-commit. ב-show zone name נשארו בדיוק שני fcaliases, init ו-target.\nאחרי כל צעד רשמתי show zone name.\nמונה: Zones 14, 15, 14. Aliases 9 לאורך כל הדרך (ה-fcaliases כבר קיימים ממשימה 1).\nבסוף הסרתי את ה-zone לפי \"הסרה נקייה\", בלי לגעת ב-fcaliases.",
    "mds-lab-3": "fabric A: vmhba2 על port-channel 11 (0x140200), פורטי המערך pmax_1d4 על fc1/1 ו-pmax_2d4 על fc1/2. ב-fcns: ה-vmhba scsi-fcp:init, שני פורטי המערך scsi-fcp:target.\nshow zone status: אין הפרש בין full ל-active.\nה-fcalias esx02_vmhba2 קיים ממשימה 1. שני zones: z_esx02_vmhba2_pmax_1d4 ו-z_esx02_vmhba2_pmax_2d4, כל אחד עם esx02_vmhba2 כ-init ופורט אחד כ-target. ZS_LAB_A, activate, zone commit.\nאימות: * לשני ה-members בכל zone, show zone member pwwn מראה את שני ה-zones, session none, ומספר ה-zones עלה ב-2.\nאחרי האימות אותו דבר ב-B, עם pmax_3d4 ו-pmax_4d4.\nבכל zone זוג אחד מורשה. ב-zone אחד עם ה-host ושני הפורטים בלי smart zoning היו 3 זוגות (כולל target-target), עם smart zoning 2.\nבייצור: שלושת ה-zones של ESXi שבדקתי בנויים לפי הכלל, שני fcaliases עם תפקידים.",
    "mds-lab-4": "esx02. ב-vCenter של ה-lab, Configure, Storage Adapters: vmhba2 עם WWPN 20:00:00:25:b5:aa:01:03, vmhba3 עם 20:00:00:25:b5:bb:01:03. בקופה ראשית (ESX Hosts) אותם WWPNs.\nב-flogi database: vmhba2 ב-A על port-channel 11, VSAN 20. vmhba3 ב-B על port-channel 21, VSAN 21.\nתחזית: 2 נתיבים דרך A (vmhba אחד × 2 פורטי מערך), 4 אחרי B.\nfabric A: ה-fcalias esx02_vmhba2 קיים. zones z_esx02_vmhba2_ontap_0e ו-z_esx02_vmhba2_ontap_0f, כל אחד עם esx02_vmhba2 כ-init ו-fcalias של פורט אחד כ-target. ZS_LAB_A, activate, zone commit. * לכולם, וב-fcns ה-host init והמערך targets.\nאחר כך B, אותו אימות.\nהטבלה מצורפת.",
    "mds-lab-5": "הסדר שהחופף בחר: הוא הסיר קודם את ה-LUN במערך, עשיתי rescan, ואז zoning.\nfabric A: הוצאתי מ-ZS_LAB_A את ה-zones של esx02 ממשימות 1, 3 ו-4, מחקתי אותם, מחקתי את ה-fcalias esx02_vmhba2, activate, zone commit.\nאימות: show zone member pwwn לא מחזיר zone, show fcalias name esx02_vmhba2 לא מוצא, session none, מספרי zones ו-aliases כמו בהתחלה. אחר כך B, אותו דבר.\nה-fcalias אחרון כי zone שמפנה ל-fcalias שנמחק נשאר עם member שהוא רק שם. מוציאים מה-zoneset לפני המחיקה כי zone שחבר ב-zoneset לא נמחק נקי. אחרי מחיקה ו-commit בלי activate, ה-active עדיין מכיל את ה-zone והגישה נשארת עד ההפעלה הבאה, של מישהו אחר. אם ה-zoning הוסר בשני ה-fabrics לפני שהמערך הפסיק לחשוף, ה-host היה מאבד את כל הנתיבים ל-LUN שעדיין ממופה אליו (APD).",
    "mds-lab-6": "המצב הקיים: fabricmon_edge_policy פעילה ל-edge.\nיצרתי noam-pm-lab עם counter state-change. ההפעלה נכשלה: Another policy is already active for this port type. הורדתי את fabricmon_edge_policy ורשמתי את שמה, והפעלתי את שלי.\nלשרת יש נתיבים דרך B. shutdown על fc1/9, 10 שניות, no shutdown.\nהודעות: 09:41:20 PMON-SLOT1-3-RISING_THRESHOLD_REACHED: State Change has reached the rising threshold (port=fc1/9 [0x1008000], value=2). 09:42:20 PMON-SLOT1-5-FALLING_THRESHOLD_REACHED, value=0. באותן שעות ב-Splunk.\nהחזרתי: הסרתי את המדיניות שלי והפעלתי את fabricmon_edge_policy. show port-monitor active זהה לרישום.\nההודעה מגיעה עד דקה אחרי כי הבדיקה כל poll-interval של 60 שניות. עם falling שווה ל-rising ההתראה הייתה מהבהבת. אין portguard כי לא רוצים שהמדיניות תוריד פורט של שרת.",
    "mds-lab-7": "fc3/14, 24 השעות עד 16/12 08:00.\nCLI: txwait-history, דקה/שעה/72 שעות. שיא 02:10, 38%. השעון UTC+2.\nSANset: נקודה כל 5 דקות, שעון ישראל. הפורט כתום (slow drain), שיא 02:10, אבל 24% ולא 38%.\nSplunk: 3 אירועי PMON RISING על tx-wait בין 02:05 ל-02:40.\nNDFC: נקודה כל 5 דקות, שעון UTC: השיא מופיע ב-00:10.\nהפערים: SANset מראה ממוצע של 5 דקות, אז השיא נמוך יותר. NDFC ב-UTC, אז שעתיים הפרש.\nמה קרה: בחלון הגיבוי bkp-srv02 עשה slow drain של כחצי שעה.",
    "mds-lab-11": "Splunk: איפה שה-syslog של ה-MDS נאסף. חיפוש index=network host=core-b1 PMON.\nsyslog: הלוג שהסוויץ' שולח. show logging server.\nPMON: הודעה של port-monitor. show logging log | include PMON.\nRISING_THRESHOLD_REACHED ו-FALLING_THRESHOLD_REACHED: המונה עבר את הסף כלפי מעלה, וחזר מתחת לסף התחתון. באותו חיפוש.\nlogical-type edge: המדיניות חלה על F ports. show port-monitor active.\ntxwait-history: גרף של TxWait לאורך זמן. show interface fc3/14 txwait-history.\nslow drain: TxWait גבוה עם ניצולת נמוכה. מפת הפורטים ב-SANset, בצבע כתום.\nImpact if down: מה ייפגע אם הפורט ייפול. מסך הפורט ב-SANset.\nNexus Dashboard Fabric Controller ו-SAN Insights: אין אצלנו NDFC, אז דילגתי על שני המונחים. גם ECT (זמן ההשלמה של פעולה) מגיע משם.\naccounting log: מי שינה מה. show accounting log.",
    "vmware-4": "datastore ds-pmax-p1-11, NAA 60000970000197900123533030303441, CL-PROD-01 עם 13 hosts.\nהטבלה: 12 hosts עם 4 נתיבים, 4 Active, 0 Dead, אותם 4 targets.\nesx-p1-09: 3 נתיבים, 1 Dead. ב-Events: Lost path redundancy ב-12/12 03:14. ב-Storage Adapters, vmhba2 רואה target אחד במקום שניים.\nצפוי: 1 vmhba בכל fabric × 2 פורטי מערך = 2 לכל fabric, 4 בסך הכל.\nהמשך ב-MDS A: ה-WWPN של vmhba2 על fc1/22, בשני zones, אחד עם 1D:4 ואחד עם 2D:4, בכולם *. הנתיב החסר קשור כנראה ל-CRC שראיתי על fc1/22 בניתוח של 30 הימים. העברתי לחופף.\nהשוויתי את esx-p1-02 ללשונית Paths ב-UI: 4 נתיבים, 2 Active (I/O) ו-2 Active, ובטבלה 4 Active. תואם.",
    "vmware-lab-1": "לפני: esx-lab01 עם 14 devices, esx-lab02 עם 14. ה-NAA שקיבלתי לא נמצא. תחזית: אחרי rescan יופיעו שני devices של 50GB בכל host.\nRescan Storage על CL-LAB: Rescan all HBAs ו-Rescan VMFS על 4 ה-hosts.\nאחרי: 16 devices בכל host. naa.60000970000197900123533030304130: LUN ID 21, 50GB, Supported, 4 נתיבים. naa.60000970000197900123533030304131: LUN ID 22, אותו דבר.\nNew Datastore דרך esx-lab01, בחרתי לפי ה-NAA: ds-pmax-lab-50-lab, VMFS6, כל המקום.\nאימות: 4 hosts, extent אחד על ה-NAA הנכון, mounted בכולם. Events: Created VMFS datastore על esx-lab01, ו-Mounted על השאר.\n(א) vCenter מריץ rescan VMFS על שאר ה-hosts, והם מוצאים את ה-VMFS על אותו LUN. (ב) רק host אחד היה רואה את ה-datastore. (ג) הייתי מגלה רק ב-Device Backing, שה-NAA לא תואם.",
    "kupa-2": "esx07, vmhba2, PWWN 20:00:00:25:b5:0a:00:17.\nPWWN To ESX: esx07.prod.local, vcsa-prod01, fabric A.\nMDS A: show flogi database: port-channel 11, VSAN 10.\nמסך ESX Hosts: esx07 ב-CL-PROD-01, אותם WWPNs.\nשלושתם מסכימים. ההבדל היחיד: PWWN To ESX לא יודע על ה-port-channel, רק על ה-fabric.",
    "kupa-3": "esx-lab04: ה-WWPNs ב-show flogi database בשני ה-fabrics ולא ב-zone פעיל.\nצפי: fcalias חדש לכל vmhba (esx-lab04_vmhba2 ב-A, esx-lab04_vmhba3 ב-B), zone לכל פורט מערך עם שני fcaliases (init ו-target), כלומר שני zones לכל fabric, הוספה ל-ZS_LAB_A ו-ZS_LAB_B, activate ו-commit. במערך: initiator group חדש ו-masking view, בלי LUNs.\nהרצנו. אימות: show fcalias name, show zoneset active עם *, show zone status: session none. במערך: ה-IG וה-MV קיימים.\nמה היה שונה: הכלי קרא ל-fcaliases בשם בלי ה-vmhba (esx-lab04_a). ביקשתי מהחופף לבדוק אם זה לפי המוסכמה.",
    "paas-1": "ds-pmax-p1-11. Claude ענה: NAA 60000970000197900123533030303441, PowerMax 0123, device 0041A, ב-SG_ESX_PROD01. הכלים שהוא השתמש בהם: kupa datastores ו-pmax device lookup, והוא הראה את הפלט.\nאימות: vCenter, Device Backing: אותו NAA. Unisphere: device 0041A עם אותו WWN, ב-SG_ESX_PROD01. תואם.",
    "gameday-2": "המסלול: ב-vCenter, בשני ה-hosts, הנתיב ל-LIF אחד של ה-NetApp היה Dead, ושאר הנתיבים עבדו. לפי ה-WWPN של ה-Target והמפה של ה-lab זה פורט fc1/5 ב-MDS. show interface fc1/5 מראה down (Administratively down), וב-show logging יש shutdown על fc1/5 מהבוקר.\nמסקנה: הפורט של ה-NetApp נסגר ידנית. התיקון: no shutdown על fc1/5, לוודא FLOGI של ה-LIF, ו-Rescan. כל הנתיבים חזרו ל-Active בשני ה-hosts."
  };
  var ANS_B = {   // yael
    "performance-1": "400MB/s. כ-2,343 IOPS (לפי 1,000; לפי 1,024 יוצא כ-2,400).",
    "capacity-1": "subscription 367%. DRR 2.6:1. ה-pool מלא 53%. ה-7:1 כנראה כולל thin provisioning ו-snapshots.",
    "capacity-3": "1. מערכת הקבצים בשרת, והמערך לא יודע שהבלוקים התפנו עד שמגיע UNMAP דרך כל השכבות.\n2. ב-NAS מערכת הקבצים במערך, אז הוא משחרר בעצמו.",
    "multipath-2": "מצרפת את הפלט מהשרת ב-lab (multipath-ll.txt): שם רואים 4 נתיבים, 2 optimized ו-2 non-optimized.\n8 נתיבים לכל LUN, 2,400 סה\"כ, בסדר. עם 8 פורטים לכרטיס זה 16 נתיבים ו-4,800 סה\"כ, מעל המגבלה."
  };
  var ANS_C = {   // yael, from week 2 on: short and to the point
    "fc-phys-2": "הבעיה בכיוון B→A: ה-Rx של A הוא −9.6, כמעט בסף. ה-Tx של B תקין, אז החשודים: הסיב בכיוון הזה, מחבר מלוכלך או ה-patch panel. CRC יופיעו בצד A.",
    "virt-1": "VM lab-app02: vcsa-lab, DC-LAB, CL-LAB-01, esx02. דיסקים על ds-netapp-lab-01, בלי RDM. latency סביב 0.8ms.",
    "k8s-basics-1": "6 nodes (3 masters, 3 workers), OpenShift 4.14. StatefulSet pg ב-lab-db, 3 פודים על שלושת ה-workers. events: Scheduled, Pulled, Started.",
    "k8s-basics-5": "יש לו finalizer שאף controller לא מטפל בו. oc patch עם finalizers: null והוא נמחק. בפרודקשן קודם מבינים של מי ה-finalizer.",
    "mds-intro-4": "NPV: ה-edge לא מקבל domain ומעביר את ה-logins ל-core. מרוויחים zoning במקום אחד, פחות domains ובלי interop עם ה-FIs. מפסידים תלות ב-core. בלי NPV כל סוויץ' היה מחזיק zoneset, וכל activate היה מופץ לכולם.",
    "ucs-19": "שלדה, שני FIs, שני fabrics שהולכים לשני MDS נפרדים, ומשם ל-NetApp ול-PowerMax. ארון בלי חשמל: תלוי אם שני ה-FIs בו. לשלנו יש שתי הזנות.",
    "mds-19": "core: 9710, 10 slots, 2 מהם supervisors. edge: 9148T, 48 פורטים. אין ISLs: ה-edge ב-NPV ולכן לא מופיע ב-show topology. FEC בלי שגיאות.",
    "mds-lab-19": "fc1/5: CRC ו-invalid words עולים בין שתי קריאות. Rx נמוך בסוויץ' ו-Tx תקין בצד השני, כלומר הכבל. החלפתי כבל, איפסתי מונים, ונשארו 0.",
    "mds-1": "A: 412 zones פעילים מתוך 418, 236 FLOGIs, 4 port-channels תקינים, NX-OS 9.3(9), domain 0x0a. B: 409 zones, domain 0x14. 3 zones רק ב-A.",
    "mds-4": "feature npiv ו-fport-channel-trunk ב-core, feature npv ב-edge, port-channel 20 במצב NP עם VSAN 10. show npv status תקין, וב-core רואים את ה-FDISC של ה-host.",
    "mds-5": "ב-VSAN 10: 6 zones עם member בלי *, 2 zones עם שני initiators, 4 zones עם pwwn ישיר, 11 fcaliases לא בשימוש, 3 hosts רק ב-A. לפני הסרה בודקים מול הבעלים: member בלי * יכול להיות שרת כבוי."
  };

  var REVIEW_OK = ["נכון ומדויק.", "נכון וקצר.", "נכון. המספרים והנימוק מתאימים.", "נכון. בפעם הבאה תוסיף גם איך היית מאמת את זה במערכת.", "עבודה מסודרת.",
                   "נכון. זה גם מה שרואים אצלנו בפועל.", "נכון, והנימוק מחזיק.", "", "", "נכון, והפלט שצירפת מראה את זה."];

  /* uri's first answer to the MDS lab's PowerMax-side zoning task: brief, with the parts the manager marks */
  var URI_LAB5 = "fabric A: יצרתי fcalias esx-test-01_vmhba3 עם member pwwn, ואז zone מול pmax_1d4 והוספתי ל-ZS_PMAX_A, ואז zone commit.\nב-B עשיתי אותו דבר.\nה-fcalias נוצר ראשון כי ככה כתוב במשימה.";
  var ZONE_STATUS = "pmax-mds-a# show zoneset active vsan 20 | include esx-test-01_vmhba3\n  zone name esx-test-01_vmhba3__pmax_1d4 vsan 20\n  * fcid 0x140200 [pwwn 20:00:00:25:b5:0a:00:13] [esx-test-01_vmhba3] init\n  * fcid 0x140400 [pwwn 50:00:09:73:00:12:34:06] [pmax_1d4] target\n" +
    "pmax-mds-a# show zone status vsan 20 | include session|zones|aliases\n    session: none\n    zones: 16 zone members: 35\n    aliases: 11 alias members: 11\n";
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
    return x;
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

      /* events run in the order of the story; one that falls later than now is stamped a moment ago */
      function ev(t, fn) { events.push({t: t, fn: fn, n: events.length}); }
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
      /* the MDS exam: the trainee asks the manager to test them (one request for the whole exam); the manager passes
         them or sends them back to the material with a list */
      function examAsk(who, time, note) {
        ev(time, function () { as(who, "POST", "/api/my/exam/" + EX[0].chapter_id + "/request", {note: note}); });
      }
      function examDecide(who, time, decision, items, comment) {
        ev(time, function () { as("admin", "POST", "/api/manager/exam/" + userByName(who).id + "/" + EX[0].chapter_id, {decision: decision, items: items || [], comment: comment || ""}); });
      }

      /* noam: fast. Weeks 1-3 and the MDS lab, passed the MDS exam on the second try, now in the VMware chapters it opened */
      plan("noam", weeks([1]), 19, 15, ANS_A, {redo: {
        "capacity-1": {first: "subscription = 1,100 / 300 = 367%.\nDRR = 160 / 420 = 0.38.\nה-pool מלא 160 / 300 = 53%.\n7:1 כנראה כולל thin.",
                       notes: [["DRR = 160 / 420 = 0.38.", "הפוך: DRR הוא מה שנכתב חלקי מה שנצרך פיזית. יחס מתחת ל-1 אומר שהמערך מנפח את הדאטה."],
                               ["7:1 כנראה כולל thin.", "נכון בכיוון. מה עוד נכנס ל-7:1 חוץ מ-thin?"]],
                       back: "ה-subscription וה-pool נכונים, אבל ה-DRR חישבת הפוך. ראה את שתי ההערות על התשובה, תתקן ותגיש שוב.",
                       noteReply: [0, "צודקת, התבלבלתי בכיוון. 420 / 160 = 2.6:1."], handled: [0],
                       reply: "תיקנתי, ובשורה האחרונה הוספתי את ה-snapshots."}}});
      plan("noam", weeks([2]), 14, 10, ANS_A);
      plan("noam", toFirstExam(), 9, wd(5) + 1, ANS_A);
      /* the exam chapter itself is read before he asks */
      ev(at(wd(5), 8, 45), function () { as("noam", "POST", "/api/my/read/" + EX[0].chapter_id, {read: true}); });
      /* his first exam did not pass: back to the material with a list, and the retake the next day */
      examAsk("noam", at(wd(5), 9, 30), "סיימתי את כל הפרקים וה-lab של MDS. נוח לי היום אחרי הצהריים.");
      examDecide("noam", at(wd(5), 16, 10), "again", ["MDS 3: העבודה בפועל. לאמת ב-A (show zoneset active, show flogi) לפני שעוברים ל-B",
        "fcalias מול ה-WWPN: לבדוק מול show flogi database ומול vCenter לפני commit", "smart zoning: לספור זוגות initiator-target"],
        "הסדר נכון, אבל בלי אימות בין ה-fabrics. מחר בבוקר חוזרים על החלק המעשי עם host אחר.");
      examAsk("noam", at(wd(4), 8, 30), "עברתי על הרשימה ותרגלתי אימות בכל fabric.");
      examDecide("noam", at(wd(4), 15, 35), "passed", [], "עבר. חשף host בשני ה-fabrics בסדר הנכון ואימת ב-active לפני שעבר ל-B. בעל פה הסביר את הרצף מ-FLOGI עד LUN.");
      plan("noam", only(afterMds.slice(0, 1)), wd(1), 0, ANS_A, {pending: (function () {
        var last = {}, ts = afterMds.length ? cc.byChapter[afterMds[0]].filter(function (t) { return has(ANS_A, t.id); }) : [];
        if (ts.length) last[ts[ts.length - 1].id] = true;   // the last VMware task waits for the manager
        return last;
      })()});

      /* yael: weeks 1-3 and the MDS lab; she asked to be tested on MDS and waits for the manager */
      var ANS_Y = {};
      [ANS_A, ANS_B, ANS_C].forEach(function (o) { Object.keys(o).forEach(function (k) { ANS_Y[k] = o[k]; }); });
      plan("yael", weeks([1]), 19, 14, ANS_Y, {files: {"multipath-2": [{name: "multipath-ll.txt", mime: "text/plain", data: b64FromUtf8(MULTIPATH_LL)}]},
        backFiles: {"multipath-2": {comment: "נכון, והפלט מה-lab עוזר. מצרפת דוגמה מהייצור עם 8 נתיבים להשוואה: שימי לב ל-prio של ה-ANO.",
                                    files: [{name: "multipath-prod-example.txt", mime: "text/plain", data: b64FromUtf8(MULTIPATH_PROD)}]}}, redo: {
        "performance-1": {first: "400MB/s. 2,400 IOPS.",
                          back: "המספרים בסדר, אבל חסר באיזו יחידה חישבת בשאלה 2: לפי 1,000 או לפי 1,024? כל אחת נותנת תוצאה אחרת.",
                          reply: "הוספתי את שתי היחידות: לפי 1,000 כ-2,343, לפי 1,024 כ-2,400."}}});
      plan("yael", weeks([2]), 13, 9, ANS_Y);
      plan("yael", toFirstExam(), 8, wd(4), ANS_Y);
      var YAEL_EXAM = [[wd(2), 11, 0], [wd(1), 14, 50], [wd(1), 15, 30]];
      /* she reads the glossary today, while she waits for the manager */
      ev(at(0, 9, 10), function () { as("yael", "POST", "/api/my/read/glossary", {read: true}); });
      ev(at(YAEL_EXAM[0][0], 8, 40), function () { as("yael", "POST", "/api/my/read/" + EX[0].chapter_id, {read: true}); });
      examAsk("yael", at(YAEL_EXAM[2][0], YAEL_EXAM[2][1], YAEL_EXAM[2][2]), "סיימתי לחזור על כל הפרקים של MDS. מוכנה למבחן.");

      /* uri: slow and brief. Weeks 1-2, then stopped half-way into the MDS lab, before the exam; one answer still waits for a fix */
      var ANS_U = {}, labRest = {};
      Object.keys(ANS_A).forEach(function (k) { ANS_U[k] = brief(ANS_A[k]); });
      /* he stopped after the PowerMax-side zoning (mds-lab-4): the rest of the lab is not done yet */
      var lab = cc.byChapter["mds-lab"] || [], stop = lab.map(function (t) { return t.id; }).indexOf("mds-lab-4");
      lab.slice(stop + 1).forEach(function (t) { labRest[t.id] = true; });
      plan("uri", weeks([1]), 33, 27, ANS_U, {redo: {
        "capacity-3": {first: ANS_U["capacity-3"], then: ANS_A["capacity-3"],
                       back: "חסר איך המערך כן יודע שהמקום התפנה: איזו פקודה, ומי בדרך צריך להעביר אותה. תשלים לפי השאלה.",
                       reply: "השלמתי."}}});
      plan("uri", weeks([2]), 26, 15, ANS_U);
      plan("uri", only(["mds-lab"]), 13, 8, ANS_U, {skip: labRest, redo: {
        "mds-lab-4": {first: URI_LAB5, stays: true,
                      notes: [["ואז zone commit.", "חסר activate לפני ה-commit. בלי activate ה-zone לא נכנס לזונסט הפעיל, וה-host לא רואה את ה-target. מה מראה show zoneset active אחרי השלב הזה?"],
                              ["ה-fcalias נוצר ראשון כי ככה כתוב במשימה.", "זה לא נימוק. מה היה קורה ל-zone שמפנה ל-fcalias שעוד לא קיים?"],
                              ["ב-B עשיתי אותו דבר.", "איך אימתת ב-A לפני שעברת ל-B? מצרפת דוגמה של פלט תקין, להשוואה.",
                               [{name: "zone-status-after-build.txt", mime: "text/plain", data: b64FromUtf8(ZONE_STATUS)}]]],
                      back: "חסר האימות: * ליד כל member ב-show zoneset active ו-session none, בשני ה-fabrics. ראה את שלוש ההערות על התשובה. תשלים ותגיש שוב, ואז נקבע את הבוחן.",
                      noteReply: [1, "אם ה-fcalias לא קיים, ה-zone מפנה לשם בלי WWPN מאחוריו. בהגשה הבאה אסביר את זה."],
                      handled: [0]}}});

      /* omer: four days in; reads the first chapters of week 1, and his first answer waits for the manager */
      ["start", "disks", "storage-types", "array", "scsi", "performance"].forEach(function (cid, k) {
        ev(at(4 - Math.floor(k / 2), 9 + 2 * (k % 2), 40), function () { as("omer", "POST", "/api/my/read/" + cid, {read: true}); });
      });
      ev(at(wd(1), 15, 45), function () { as("omer", "POST", "/api/my/task/performance-1/start"); });
      ev(at(wd(1), 16, 5), function () {
        as("omer", "POST", "/api/submissions", {task_id: "performance-1", body: "1. 25,000 × 16KB = 400MB/s.\n2. 1.2GB/s חלקי 512KB = כ-2,400 IOPS.\nלא הייתי בטוח אם 1.2GB/s זה 1,200 או 1,229 MB, אז חישבתי לפי 1,200."});
      });

      /* GameDay: a finished drill for noam (break, investigation, restore), and the next one planned */
      var mds = function () { var x = null; S.targets.forEach(function (t) { if (t.name === "lab-mds-a") x = t; }); return x; };
      var drill = {};
      ev(at(wd(7), 9, 40), function () { drill.a = as("admin", "POST", "/api/drills", {trainee_id: userByName("noam").id, task_id: "gameday-2", target_id: mds().id}).id; });
      ev(at(wd(6), 9, 25), function () {
        var dr = as("admin", "POST", "/api/gameday/plan", {scenario: "02-mds-port-shut", action: "break", target_id: mds().id, params: {interface: "fc1/5", port_type: "array"}, drill_id: drill.a});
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
           comment: "הסדר נכון: קודם מה ה-host רואה, ואז ה-fabric. בפעם הבאה תבדוק גם show logging logfile כדי לראות מי סגר ומתי."});
      });
      ev(at(wd(6), 12, 20), function () { as("admin", "POST", "/api/drills/" + drill.a + "/state", {state: "closed", outcome: ""}); });
      ev(at(wd(1), 12, 30), function () { as("admin", "POST", "/api/drills", {trainee_id: userByName("noam").id, task_id: "gameday-1", target_id: mds().id}); });

      /* run everything in time order */
      events.sort(function (a, b) { return a.t - b.t || a.n - b.n; });
      events.forEach(function (e) { CLOCK = Math.max(CLOCK, Math.min(e.t, real - 600)); e.fn(); });

      /* every thread was opened by both sides after its last message, except uri's answer to a note, which the manager
         has not read yet (it waits for her as a new reply) */
      var fresh = subIds["uri:mds-lab-4"];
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
