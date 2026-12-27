/* Core: API client, helpers, router, shell. Vanilla JS, no external files (closed network). */
"use strict";
var App = window.App = {routes: [], me: null, cache: {}};

/* ---------- helpers ---------- */
var ESC = {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"};
function esc(v) { return v === null || v === undefined ? "" : String(v).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function initials(name) { name = (name || "?").trim().split(/\s+/); return (name[0][0] + (name[1] ? name[1][0] : "")).toUpperCase(); }
function pct(a, b) { return b ? Math.round(100 * a / b) : 0; }
function plural(n, one, many) { return n === 1 ? one : n + " " + many; }
var HE_MONTHS = ["ינו׳", "פבר׳", "מרץ", "אפר׳", "מאי", "יוני", "יולי", "אוג׳", "ספט׳", "אוק׳", "נוב׳", "דצמ׳"];
function fmtDate(ts, withTime) {
  if (!ts) return "";
  var d = new Date(ts * 1000);
  var s = d.getDate() + " ב" + HE_MONTHS[d.getMonth()];
  if (d.getFullYear() !== new Date().getFullYear()) s += " " + d.getFullYear();
  /* a trainee sees dates, never clock times */
  if (withTime === true || (withTime !== false && !isTrainee())) s += ", " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  return s;
}
function ago(ts) {
  if (!ts) return "עוד לא";
  var s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 60) return "עכשיו";
  if (isTrainee() && s < 86400) return new Date(ts * 1000).getDate() === new Date().getDate() ? "היום" : "אתמול";
  if (s < 3600) { var m = Math.floor(s / 60); return m === 1 ? "לפני דקה" : "לפני " + m + " דקות"; }
  if (s < 86400) { var h = Math.floor(s / 3600); return h === 1 ? "לפני שעה" : h === 2 ? "לפני שעתיים" : "לפני " + h + " שעות"; }
  var d = Math.floor(s / 86400);
  if (d === 1) return "אתמול";
  if (d === 2) return "לפני יומיים";
  if (d < 14) return "לפני " + d + " ימים";
  return fmtDate(ts, false);
}
function isoDate(ts) { var d = ts ? new Date(ts * 1000) : new Date(); return d.toISOString().slice(0, 10); }
function fmtSize(n) { return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(0) + " KB" : (n / 1048576).toFixed(1) + " MB"; }
function debounce(fn, ms) { var t; return function () { var a = arguments, me = this; clearTimeout(t); t = setTimeout(function () { fn.apply(me, a); }, ms); }; }
function icon(name) {
  var p = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 21a2 2 0 0 0 4 0"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    book: '<path d="M4 19V5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zm0 0a2 2 0 0 0 2 2h13"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
    clip: '<path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7"/>',
    out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    pen: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'
  }[name] || "";
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + "</svg>";
}

/* ---------- API ---------- */
function api(method, path, body) {
  var opt = {method: method, headers: {"X-ONB": "1"}, credentials: "same-origin"};
  if (body !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
  /* A page load that finishes after the user already moved on must not draw over (or bind into) the new page.
     Reads started for an older page never settle; /api/me is always safe to apply. */
  var tok = App.renderToken, stale = method === "GET" && path.split("?")[0] !== "/api/me";
  function moved() { return stale && tok !== undefined && tok !== App.renderToken; }
  var p = fetch(path, opt).then(function (r) {
    var ct = r.headers.get("Content-Type") || "";
    var p = ct.indexOf("json") >= 0 ? r.json() : r.text().then(function (t) { return {error: t || ("שגיאה " + r.status)}; });
    return p.then(function (data) {
      if (r.ok) return data;
      if (r.status === 401 && path !== "/api/login") {
        /* the session ended while the app was open: say why, and keep the address so login returns to the same page */
        var was = !!App.me; App.me = null;
        if (!$("#loginf")) renderLogin(was ? "החיבור הסתיים, צריך להיכנס שוב. אחרי הכניסה חוזרים לאותו עמוד." : "");
      }
      var e = new Error((data && data.error) || ("שגיאה " + r.status)); e.status = r.status; e.data = data; throw e;
    });
  }, function () { var e = new Error("אין חיבור לשרת. בודקים את הרשת ומנסים שוב."); e.status = 0; throw e; });
  return p.then(function (d) { return moved() ? new Promise(function () {}) : d; }, function (e) { if (moved()) return new Promise(function () {}); throw e; });
}
App.get = function (p) { return api("GET", p); };
App.post = function (p, b) { return api("POST", p, b || {}); };
App.patch = function (p, b) { return api("PATCH", p, b || {}); };
App.put = function (p, b) { return api("PUT", p, b || {}); };
App.del = function (p) { return api("DELETE", p); };

/* ---------- UI bits ---------- */
function toast(msg, bad) {
  var t = document.createElement("div");
  t.className = "toast" + (bad ? " bad" : ""); t.textContent = msg;
  /* one plain message at a time: a new one takes the place of the last (errors stay until they go) */
  if (!bad) Array.prototype.forEach.call($("#toasts").querySelectorAll(".toast:not(.bad)"), function (o) { o.remove(); });
  $("#toasts").appendChild(t);
  setTimeout(function () { t.remove(); }, bad ? 6500 : 3200);
}
function fail(e) { toast(e && e.message ? e.message : String(e), true); }
function busy(btn, on) { if (!btn) return; btn.disabled = !!on; btn.classList.toggle("busy", !!on); }

function modal(html, opts) {
  opts = opts || {};
  var m = document.createElement("div");
  m.className = "modal"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true");
  m.innerHTML = '<div class="box' + (opts.wide ? " wide" : "") + '">' + html + "</div>";
  var h2 = m.querySelector("h2");
  if (h2) { h2.id = h2.id || "mdl-" + Date.now(); m.setAttribute("aria-labelledby", h2.id); }
  document.body.appendChild(m);
  /* the page behind the dialog takes no clicks, focus or screen-reader reading while it is open (aria-modal alone
     doesn't stop any of that); toasts stay live. Each dialog restores only what it set, so stacked dialogs work. */
  var inerted = Array.prototype.filter.call(document.body.children, function (x) { return x !== m && x.id !== "toasts" && !x.inert; });
  inerted.forEach(function (x) { x.inert = true; });
  var prev = document.activeElement, closed = false;
  function close() {
    if (closed) return; closed = true;
    inerted.forEach(function (x) { x.inert = false; });
    m.remove(); document.removeEventListener("keydown", key);
    /* the opener may be gone (e.g. a create form that was replaced by the result dialog): fall back to the page heading */
    var back = prev && prev.focus && prev !== document.body && document.contains(prev) ? prev : ($(".modal .box") ? null : ($("#view h1") || $("#view")));
    if (back) { if (back.tagName === "H1" && !back.hasAttribute("tabindex")) back.setAttribute("tabindex", "-1"); back.focus(); }
    if (opts.onClose) opts.onClose();
  }
  function key(e) {
    if (e.key === "Escape") { if (!$(".modal") || $$(".modal").pop() === m) close(); return; }
    if (e.key !== "Tab") return;
    /* keep keyboard focus inside the dialog */
    var f = $$("a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex='-1'])", m)
      .filter(function (x) { return !x.closest("[hidden]"); });
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!m.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener("keydown", key);
  m.addEventListener("click", function (e) { if (e.target === m || e.target.closest("[data-close]")) close(); });
  /* first field, unless the user already clicked or typed into the dialog (the delayed focus moved their typing to it) */
  var f = m.querySelector("input,textarea,select,button.pri,button"); if (f) setTimeout(function () { if (!m.contains(document.activeElement)) f.focus(); }, 30);
  return {el: m, close: close};
}
function confirmBox(title, text, okLabel, danger) {
  return new Promise(function (res) {
    var md = modal("<h2>" + esc(title) + "</h2><p class='muted'>" + esc(text) + "</p><div class='acts'><button type='button' class='btn' data-close>ביטול</button><button type='button' class='btn " +
      (danger ? "danger" : "pri") + "' data-ok>" + esc(okLabel || "אישור") + "</button></div>", {onClose: function () { res(false); }});
    md.el.querySelector("[data-ok]").addEventListener("click", function () { res(true); md.close(); });
  });
}
function showSecret(title, text, secret) {
  var md = modal("<h2>" + esc(title) + "</h2><p class='muted'>" + esc(text) + "</p><div class='secret'><span>" + esc(secret) +
    "</span><button type='button' class='btn sm' data-copy>העתקה</button></div><p class='small muted'>מעבירים לנחפף בעל פה או בהודעה פנימית. אם ירצה, יוכל להחליף אותה בעצמו מתפריט החשבון.</p><div class='acts'><button type='button' class='btn pri' data-close>סגירה</button></div>");
  md.el.querySelector("[data-copy]").addEventListener("click", function (e) { copyText(secret, e.target); });
}
function copyText(text, btn) {
  function done() { if (btn) { var o = btn.textContent; btn.textContent = "הועתק"; setTimeout(function () { btn.textContent = o; }, 1400); } }
  if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).then(done, function () { fallback(); }); }
  else fallback();
  function fallback() {
    /* plain http (no clipboard API): copy through a hidden text box, without moving the page or losing the button's focus */
    var back = document.activeElement;
    var ta = document.createElement("textarea"); ta.value = text; ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0";
    document.body.appendChild(ta); ta.focus({preventScroll: true}); ta.select();
    var ok = false; try { ok = document.execCommand("copy"); } catch (e) {}
    ta.remove();
    if (back && back.focus && document.contains(back)) back.focus({preventScroll: true});
    if (ok) done(); else toast("ההעתקה לא הצליחה. מסמנים את הטקסט ומעתיקים ידנית.", true);
  }
}
function pill(cls, text) { return '<span class="pill ' + cls + '">' + esc(text) + "</span>"; }
var TASK_ST = {
  null: ["", "לא התחיל"], in_progress: ["info", "בעבודה"], submitted: ["warn", "ממתין לבדיקה"],
  needs_work: ["bad", "לתיקון"], approved: ["ok", "אושר"], skipped: ["skip nodot", "פטור"]
};
function taskPill(st) { var x = TASK_ST[st || null] || TASK_ST[null]; return pill(x[0], x[1]); }
var SUB_ST = {pending: ["warn", "ממתין לבדיקה"], approved: ["ok", "אושר"], needs_work: ["bad", "הוחזר לתיקון"]};
function subPill(st) { var x = SUB_ST[st] || ["", st]; return pill(x[0], x[1]); }
var FLAG = {
  done: ["ok", "סיים"], on_track: ["ok", "בקצב"], behind: ["bad", "מאחור"], idle: ["warn", "לא פעיל"], not_started: ["", "עוד לא התחיל"]
};
function flagPill(f) { var x = FLAG[f] || ["", f]; return pill(x[0], x[1]); }
/* the server calls anyone without activity "not started", even weeks after the start date; for the mentor that trainee is behind */
function progFlag(p) { return p && p.flag === "not_started" && p.expected_week > 1 ? "behind" : p && p.flag; }
function lvl(n) { return '<span class="lvl' + (n >= 4 ? " hi" : "") + '">רמה ' + esc(n) + "</span>"; }
function bar(p, cls) { return '<div class="bar ' + (cls || "") + '" role="progressbar" aria-valuenow="' + p + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + Math.max(0, Math.min(100, p)) + '%"></i></div>'; }
function ring(p, label, cls) { return '<div class="ring ' + (cls || "") + '" style="--p:' + p + '" role="img" aria-label="' + p + '%"><div><div><b>' + p + "%</b>" + (label ? "<span>" + esc(label) + "</span>" : "") + "</div></div></div>"; }
function avatar(name, trainee, lg) { return '<span class="av' + (trainee ? " t" : "") + (lg ? " lg" : "") + '" aria-hidden="true">' + esc(initials(name)) + "</span>"; }
function emptyState(title, text) { return '<div class="empty"><b>' + esc(title) + "</b>" + esc(text || "") + "</div>"; }
function loading() { return '<div class="wrap loading" aria-busy="true" aria-label="טוען"><div class="skeleton"></div><div class="skeleton" style="width:80%"></div><div class="skeleton" style="width:60%"></div></div>'; }
function errorView(e) {
  /* a missing or forbidden item will not load on retry: say so and offer the way home */
  if (e && e.status === 403 && e.data && e.data.locked) {
    /* a chapter after an exam the trainee has not passed yet: name the exam and send them to it */
    var ex = e.data.exam || {};
    return '<div class="wrap narrow">' + emptyState("הפרק עדיין נעול", e.message || "") +
      '<p style="text-align:center">' + (ex.chapter_id ? '<a class="btn pri" href="#/ch/' + esc(ex.chapter_id) + '">למבחן</a> ' : "") + '<a class="btn" href="#/course">לתוכנית החפיפה</a></p></div>';
  }
  if (e && (e.status === 404 || e.status === 403))
    return '<div class="wrap narrow">' + emptyState(e.status === 404 ? "לא מצאנו את מה שחיפשת" : "אין לך גישה לעמוד הזה", (e.message ? e.message + ". " : "") + (e.status === 404 ? "ייתכן שהקישור ישן או שהפריט נמחק." : "אם זו טעות, פונים לחופף.")) +
      '<p style="text-align:center"><a class="btn" href="#/">לדף הבית</a></p></div>';
  return '<div class="wrap narrow"><div class="alert bad"><div class="grow"><b>לא הצלחנו לטעון את העמוד</b><p>' + esc(e && e.message) + '</p></div><button class="btn sm" type="button" data-reload>לנסות שוב</button></div></div>';
}
/* LTR snippet (names, paths, IDs) isolated inside Hebrew text */
function ltr(v) { return '<bdi dir="ltr">' + esc(v) + "</bdi>"; }
/* Tabs: buttons with role=tab and data-tab, panes with data-pane. Click and arrow keys. */
function bindTabs(root, onChange) {
  var tabs = $$('[role=tab][data-tab]', root);
  function select(b, focus) {
    tabs.forEach(function (x) { var on = x === b; x.setAttribute("aria-selected", on); x.tabIndex = on ? 0 : -1; });
    $$("[data-pane]", root).forEach(function (pn) { pn.hidden = pn.dataset.pane !== b.dataset.tab; });
    if (focus) b.focus();
    if (onChange) onChange(b.dataset.tab);
  }
  tabs.forEach(function (b, i) {
    var pane = root.querySelector('[data-pane="' + b.dataset.tab + '"]');
    b.id = b.id || "tab-" + b.dataset.tab; b.type = "button";
    if (pane) { pane.id = pane.id || "pane-" + b.dataset.tab; pane.setAttribute("role", "tabpanel"); pane.setAttribute("aria-labelledby", b.id); b.setAttribute("aria-controls", pane.id); }
    b.tabIndex = b.getAttribute("aria-selected") === "true" ? 0 : -1;
    b.addEventListener("click", function () { select(b); });
    b.addEventListener("keydown", function (e) {
      var d = {ArrowLeft: 1, ArrowRight: -1, Home: "first", End: "last"}[e.key]; /* RTL: left is next */
      if (!d) return;
      e.preventDefault();
      var j = d === "first" ? 0 : d === "last" ? tabs.length - 1 : (i + d + tabs.length) % tabs.length;
      select(tabs[j], true);
    });
  });
}
/* two roles: the manager (role admin), who is also the one and only חופף, and the trainees */
function roleName(r) { return {admin: "מנהל", trainee: "נחפף"}[r] || r; }
function isTrainee() { return !!(App.me && App.me.user.role === "trainee"); }
function isStaff() { return App.me && App.me.user.role === "admin"; }
function isAdmin() { return App.me && App.me.user.role === "admin"; }

/* Turn links inside course content into app routes, add copy buttons to code blocks. */
function enhanceContent(root) {
  $$("a[href^='#']", root).forEach(function (a) {
    var id = a.getAttribute("href").slice(1);
    if (id && id.charAt(0) !== "/") a.setAttribute("href", "#/ch/" + id);
  });
  $$(".code", root).forEach(function (box) {
    if (box.querySelector(".cp")) return;
    var pre = box.querySelector("pre"); if (!pre) return;
    var b = document.createElement("button"); b.type = "button"; b.className = "cp"; b.textContent = "העתקה";
    b.addEventListener("click", function () { copyText(pre.innerText, b); });
    box.appendChild(b);
  });
  $$("table", root).forEach(function (t) {
    if (!t.parentElement.classList.contains("scroll")) { var w = document.createElement("div"); w.className = "scroll"; t.parentNode.insertBefore(w, t); w.appendChild(t); }
  });
  /* interactive lessons: a full-screen toggle on the caption (Escape closes it) */
  root.querySelectorAll("figure.lesson").forEach(function (f) {
    var cap = f.querySelector("figcaption");
    if (!cap || !f.querySelector("iframe") || cap.querySelector(".lfs")) return;
    var b = document.createElement("button"); b.type = "button"; b.className = "lfs"; b.textContent = "מסך מלא"; b.setAttribute("aria-pressed", "false");
    var frame = f.querySelector("iframe");
    function esc(e) { if (e.key === "Escape") set(false); }
    /* Escape pressed inside the lesson (after clicking the model) arrives as a message from its frame */
    function msg(e) { if (e.source === frame.contentWindow && e.data === "onb-lesson-escape") { set(false); b.focus(); } }
    function set(on) {
      f.classList.toggle("max", on); document.body.classList.toggle("lesson-open", on);
      b.textContent = on ? "סגירה" : "מסך מלא"; b.setAttribute("aria-pressed", on ? "true" : "false");
      var m = on ? "addEventListener" : "removeEventListener";
      document[m]("keydown", esc); window[m]("message", msg);
    }
    b.addEventListener("click", function () { set(!f.classList.contains("max")); });
    cap.appendChild(b);
  });
}

/* The course content opens its mentor notes with a heading of its own ("נקודות למנחה", "למנחה: ...") and a drill's
   symptom with a label ("מה המתאמן רואה:"). The app puts both in a box that already has a heading, so drop the
   repeat. Sanitized content from the server; parsed in an inert template, nothing runs. */
function contentFrag(html) { var t = document.createElement("template"); t.innerHTML = html || ""; return t.content; }
function fragHtml(f) { var d = document.createElement("div"); d.appendChild(f); return d.innerHTML; }
function mentorNotes(html) {
  var f = contentFrag(html), h = f.firstElementChild;
  if (h && /^H[2-6]$/.test(h.tagName)) {
    var tx = h.textContent.trim();
    if (/^נקודות ל(מנחה|חופף):?$/.test(tx)) h.remove();
    else if (/^למנחה:\s*/.test(tx)) h.textContent = tx.replace(/^למנחה:\s*/, "");
  }
  return fragHtml(f);
}
function symptomHtml(html) {
  var f = contentFrag(html), p = f.firstElementChild, s = p && p.firstElementChild;
  if (s && /^(STRONG|B)$/.test(s.tagName) && /^מה (ה)?(מתאמן|נחפף) רואה:?$/.test(s.textContent.trim()) && !(s.previousSibling && s.previousSibling.textContent.trim())) {
    var nx = s.nextSibling; s.remove();
    if (nx && nx.nodeType === 3) nx.textContent = nx.textContent.replace(/^\s+/, "");
  }
  return fragHtml(f);
}

/* Read selected files as base64 for upload. */
function readFiles(list, maxMb) {
  return Promise.all(Array.prototype.map.call(list, function (f) {
    return new Promise(function (res, rej) {
      if (f.size > maxMb * 1048576) return rej(new Error("הקובץ " + f.name + " גדול מ-" + maxMb + " MB"));
      var r = new FileReader();
      r.onload = function () { res({name: f.name, mime: f.type || "application/octet-stream", size: f.size, data: String(r.result).split(",")[1] || ""}); };
      r.onerror = function () { rej(new Error("לא הצלחנו לקרוא את " + f.name)); };
      r.readAsDataURL(f);
    });
  }));
}

/* ---------- router ---------- */
App.route = function (pattern, fn, opts) {
  var keys = [];
  var rx = new RegExp("^" + pattern.replace(/:(\w+)/g, function (_, k) { keys.push(k); return "([^/]+)"; }) + "$");
  App.routes.push({rx: rx, keys: keys, fn: fn, opts: opts || {}});
};
App.go = function (h) { if (location.hash === h) App.render(); else location.hash = h; };
App.render = function () { draw(null); };
/* Draw the current page again after an action on it (a note marked handled, a reply sent), without the jump to
   the top: the old page stays until the new one is ready, then the scroll comes back and focus goes to `focusSel`
   (or stays where it was). */
App.refresh = function (focusSel) { draw({y: window.scrollY, focus: focusSel}); };
function draw(keep) {
  if (!App.me) return;
  var h = location.hash.replace(/^#/, "") || "/";
  var q = {}; var qi = h.indexOf("?");
  if (qi >= 0) { h.slice(qi + 1).split("&").forEach(function (kv) { var p = kv.split("="); q[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ""); }); h = h.slice(0, qi); }
  for (var i = 0; i < App.routes.length; i++) {
    var r = App.routes[i]; var m = r.rx.exec(h);
    if (!m) continue;
    if (r.opts.roles && r.opts.roles.indexOf(App.me.user.role) < 0) break;
    var params = {}; r.keys.forEach(function (k, j) { params[k] = decodeURIComponent(m[j + 1]); });
    App.current = {path: h, params: params, query: q, nav: r.opts.nav, refresh: !!keep};
    shell(r.opts.nav);
    closeNav(); $("#readprog").hidden = true;
    /* a full-screen lesson left with the Back button must not keep the page from scrolling */
    document.body.classList.remove("lesson-open");
    var view = $("#view");
    /* "instant" also stops a smooth scroll still running on the page we left */
    if (!r.opts.keepScroll && !keep) window.scrollTo({top: 0, left: 0, behavior: "instant"});
    if (!keep) view.innerHTML = r.opts.bare ? "" : loading();
    var token = App.renderToken = (App.renderToken || 0) + 1;
    App.stillHere = function () { return token === App.renderToken; };
    var first = !App.rendered; App.rendered = true;
    try {
      var p = r.fn(view, params, q);
      if (p && p.catch) p.catch(function (e) { if (token === App.renderToken && e.status !== 401) view.innerHTML = errorView(e); });
    } catch (e) { view.innerHTML = errorView(e); console.error(e); }
    Promise.resolve(p).catch(function () {}).then(function () {
      if (token !== App.renderToken) return;
      if (!keep) return pageShown(view, first);
      setTitle();
      window.scrollTo({top: keep.y, left: 0, behavior: "instant"});
      var el = keep.focus && $(keep.focus);
      /* the control that was used is gone and nothing to go back to: the page heading, not the document body */
      if (!el && (document.activeElement === document.body || !document.contains(document.activeElement))) {
        el = view.querySelector("h1"); if (el && !el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
      }
      if (el) { try { el.focus({preventScroll: true}); } catch (e) { el.focus(); } }
    });
    return;
  }
  shell(); closeNav(); $("#readprog").hidden = true; $("#view").innerHTML = '<div class="wrap narrow">' + emptyState("העמוד לא נמצא", "") + '<p style="text-align:center"><a class="btn" href="#/">לדף הבית</a></p></div>';
  pageShown($("#view"), false);
}
/* After a page is drawn: name the browser tab after it, and (when the user moved between pages)
   put keyboard and screen-reader focus on the new page's heading instead of leaving it on a removed link. */
function setTitle() {
  if (!App.me) return;
  var h1 = $("#view h1"), n = App.me.unread;
  document.title = (n ? "(" + n + ") " : "") + (h1 && h1.textContent.trim() ? h1.textContent.trim() + " · " : "") + (App.me.title || "חפיפת צוות אחסון");
}
App.setTitle = setTitle;
function pageShown(view, first) {
  setTitle();
  if (first) return;
  var ae = document.activeElement;
  if (ae && ae !== document.body && !ae.closest("#mainnav,.brand,#bell,.results,.menu,.toc,.pn,.crumbs") && document.contains(ae)) return;
  var h1 = view.querySelector("h1");
  var target = h1 || view;
  if (h1 && !h1.hasAttribute("tabindex")) h1.setAttribute("tabindex", "-1");
  try { target.focus({preventScroll: true}); } catch (e) { target.focus(); }
}

/* ---------- shell (top bar) ---------- */
function navItems() {
  var r = App.me.user.role, me = App.me;
  if (r === "trainee") return [["home", "#/", "הבית שלי"], ["course", "#/course", "תוכנית החפיפה"], ["review", "#/practice", "חזרה"], ["subs", "#/my", "ההגשות שלי", me.waiting]];
  /* the manager: one navigation (accounts live under ניהול) */
  return [["home", "#/", "נחפפים"], ["reviews", "#/reviews", "לבדיקה", (me.pending || 0) + (me.replies || 0)], ["course", "#/course", "תוכן"], ["answers", "#/answers", "תשובות"], ["gameday", "#/gameday", "GameDay"], ["admin", "#/admin", "ניהול"]];
}
/* the team's logo (Block), drawn in static/block-mark.svg and block-logo.svg; black parts follow the text colour */
var BLOCK_MARK = '<svg viewBox="-100 -100 200 200" aria-hidden="true" focusable="false"><path fill="#e8202a" d="M0 -65.54L50.23 -36.54L0 -7.54L-50.23 -36.54Z"/><path fill="currentColor" d="M-56.76 -25.23L-6.53 3.77L-6.53 61.77L-56.76 32.77ZM6.53 3.77L56.76 -25.23L56.76 32.77L6.53 61.77ZM-28.58 -83.5L0 -100L77.94 -55L61.44 -45.47L0 -80.95L-12.08 -73.97ZM86.6 17L86.6 50L8.66 95L8.66 75.95L70.1 40.47L70.1 26.53ZM-58.02 66.5L-86.6 50L-86.6 -40L-70.1 -30.47L-70.1 40.47L-58.02 47.45Z"/></svg>';
var BLOCK_LOGO = '<svg viewBox="-87.6 -101 502.01 202" aria-hidden="true" focusable="false"><path fill="#e8202a" d="M0 -65.54L50.23 -36.54L0 -7.54L-50.23 -36.54Z"/><path fill="currentColor" d="M-56.76 -25.23L-6.53 3.77L-6.53 61.77L-56.76 32.77ZM6.53 3.77L56.76 -25.23L56.76 32.77L6.53 61.77ZM-28.58 -83.5L0 -100L77.94 -55L61.44 -45.47L0 -80.95L-12.08 -73.97ZM86.6 17L86.6 50L8.66 95L8.66 75.95L70.1 40.47L70.1 26.53ZM-58.02 66.5L-86.6 50L-86.6 -40L-70.1 -30.47L-70.1 40.47L-58.02 47.45Z"/><path fill="currentColor" transform="translate(110.6 -44.4) scale(0.8880)" d="M0 0H41.35A29.25 29.25 0 0 1 41.35 58.5H0ZM18.3 43.5H40.1A13 13 0 0 0 40.1 17.5H18.3ZM0 43.5H46.15A28.25 28.25 0 0 1 46.15 100H0ZM18.3 82.5H44.9A12 12 0 0 0 44.9 58.5H18.3ZM87.5 0H105.8V100H87.5ZM116.8 64A36 36 0 1 1 188.8 64A36 36 0 1 1 116.8 64ZM133.9 64A18.9 18.9 0 1 0 171.7 64A18.9 18.9 0 1 0 133.9 64ZM265.42 47.75A36 36 0 1 0 265.42 80.25H242.95A18.9 18.9 0 1 1 242.95 47.75ZM275.8 0H293.5V100H275.8ZM319.5 28H341L293.5 75.5V54ZM313.6 55.4L339.7 100H319.5L293.5 55Z"/></svg>';
App.BLOCK_MARK = BLOCK_MARK; App.BLOCK_LOGO = BLOCK_LOGO;
function shell(active) {
  var app = $("#app");
  if (!$("#view") || app.dataset.user !== String(App.me.user.id)) {
    app.dataset.user = App.me.user.id;
    app.innerHTML = '<header class="top"><button type="button" class="iconbtn burger" id="burger" aria-label="תפריט" aria-expanded="false" aria-controls="mainnav">' + icon("menu") + '</button>' +
      '<a class="brand" href="#/" aria-label="Block · ' + esc(App.me.title || "חפיפה") + '"><span class="mark">' + BLOCK_MARK + '</span><span class="bt"><b>Block</b><span class="sep">·</span>' + esc(App.me.title || "חפיפה") + '</span></a>' +
      '<nav class="mainnav" id="mainnav" aria-label="ניווט ראשי"></nav><span class="sp"></span>' +
      '<div class="search">' + icon("search") + '<input id="q" type="search" placeholder="חיפוש בתוכן" aria-label="חיפוש בתוכן (קיצור: /)" aria-controls="res" autocomplete="off"><div class="results" id="res" aria-label="תוצאות חיפוש" hidden></div></div>' +
      '<button type="button" class="iconbtn" id="theme" aria-label="מצב תצוגה"></button>' +
      '<a class="iconbtn" id="bell" href="#/notifications" aria-label="התראות">' + icon("bell") + '</a>' +
      '<button type="button" class="who" id="who" aria-haspopup="menu" aria-expanded="false" aria-label="החשבון שלי: ' + esc(App.me.user.display_name) + '">' + avatar(App.me.user.display_name, App.me.user.role === "trainee") + '<span class="nm">' + esc(App.me.user.display_name) + "</span></button></header>" +
      '<div class="progress-top" id="readprog" hidden><i></i></div><main id="view" tabindex="-1"></main><footer class="foot">חפיפת צוות אחסון · רץ ברשת הפנימית</footer>';
    bindShell();
  }
  var nav = navItems().map(function (it) {
    return '<a href="' + it[1] + '"' + (it[0] === active ? ' aria-current="page"' : "") + ">" + esc(it[2]) +
      (it[3] ? ' <span class="count" aria-hidden="true">' + it[3] + '</span><span class="sr">, ' + (it[3] === 1 ? "הגשה אחת ממתינה" : it[3] + " הגשות ממתינות") + "</span>" : "") + "</a>";
  }).join("");
  /* the periodic refresh calls this too: rebuild only when something changed, so focus and open menus survive */
  if ($("#mainnav").innerHTML !== nav) $("#mainnav").innerHTML = nav;
  var bell = $("#bell"); var d = bell.querySelector(".dot"); if (d) d.remove();
  var n = App.me.unread;
  if (n) bell.insertAdjacentHTML("beforeend", '<span class="dot" aria-hidden="true">' + (n > 99 ? "99+" : n) + "</span>");
  bell.setAttribute("aria-label", n ? "התראות, " + (n === 1 ? "אחת חדשה" : n + " חדשות") : "התראות");
  if (active === "") bell.setAttribute("aria-current", location.hash === "#/notifications" ? "page" : "false");
  setThemeIcon();
}
function closeNav() {
  var n = $("#mainnav"), b = $("#burger");
  if (n) n.classList.remove("open");
  if (b) b.setAttribute("aria-expanded", "false");
}
function setThemeIcon() {
  var t = document.documentElement.getAttribute("data-theme");
  var dark = t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  var b = $("#theme"); if (!b) return;
  b.innerHTML = icon(dark ? "sun" : "moon"); b.setAttribute("aria-label", dark ? "מעבר למצב בהיר" : "מעבר למצב כהה"); b.title = b.getAttribute("aria-label");
}
function bindShell() {
  $("#burger").addEventListener("click", function () { var n = $("#mainnav"); n.classList.toggle("open"); this.setAttribute("aria-expanded", n.classList.contains("open")); });
  $("#mainnav").addEventListener("keydown", function (e) { if (e.key === "Escape" && this.classList.contains("open")) { closeNav(); $("#burger").focus(); } });
  $("#theme").addEventListener("click", function () {
    var t = document.documentElement.getAttribute("data-theme");
    var dark = t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    var nt = dark ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", nt);
    try { localStorage.setItem("onb-theme", nt); } catch (e) {}
    setThemeIcon();
  });
  $("#who").addEventListener("click", function (e) {
    e.stopPropagation();
    var who = this;
    var ex = $(".menu"); if (ex) { ex.remove(); who.setAttribute("aria-expanded", "false"); return; }
    who.setAttribute("aria-expanded", "true");
    var u = App.me.user;
    var m = document.createElement("div"); m.className = "menu"; m.setAttribute("role", "menu");
    m.innerHTML = '<div class="mh"><b>' + esc(u.display_name) + "</b><span>" + esc(u.username) + " · " + roleName(u.role) + "</span></div>" +
      '<a href="#/password" role="menuitem">' + icon("key") + "החלפת סיסמה</a>" +
      '<button type="button" role="menuitem" data-logout>' + icon("out") + "יציאה</button>";
    document.body.appendChild(m);
    m.querySelector("[data-logout]").addEventListener("click", function () {
      App.post("/api/logout").then(function () { App.me = null; location.hash = "#/"; renderLogin(); }, fail);
    });
    m.addEventListener("click", function () { m.remove(); who.setAttribute("aria-expanded", "false"); });
    m.addEventListener("keydown", function (ev) {
      var items = $$("[role=menuitem]", m), i = items.indexOf(document.activeElement);
      if (ev.key === "Escape") { ev.preventDefault(); m.remove(); who.setAttribute("aria-expanded", "false"); who.focus(); }
      else if (ev.key === "ArrowDown") { ev.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (ev.key === "ArrowUp") { ev.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (ev.key === "Tab") { m.remove(); who.setAttribute("aria-expanded", "false"); }
    });
    m.querySelector("[role=menuitem]").focus();
  });
  document.addEventListener("click", function (e) {
    var m = $(".menu"); if (m && !m.contains(e.target)) { m.remove(); var w = $("#who"); if (w) w.setAttribute("aria-expanded", "false"); }
    var r = $("#res"); if (r && !e.target.closest(".search")) r.hidden = true;
    /* the phone menu closes on a tap outside it, like the other popups */
    var n = $("#mainnav"); if (n && n.classList.contains("open") && !e.target.closest("#mainnav,#burger")) closeNav();
  });
  var q = $("#q"), res = $("#res");
  var run = debounce(function () {
    var v = q.value.trim();
    if (v.length < 2) { res.hidden = true; return; }
    App.get("/api/search?q=" + encodeURIComponent(v)).then(function (d) {
      var html = d.chapters.map(function (c) { return '<a href="#/ch/' + esc(c.id) + '"><b>' + esc(c.title) + "</b><span>" + esc(c.part) + (c.snippet ? " · …" + esc(c.snippet) + "…" : "") + "</span></a>"; }).join("");
      html += d.tasks.map(function (t) { return '<a href="#/task/' + esc(t.id) + '"><b>משימה: ' + esc(t.title) + "</b><span>" + ltr(t.id) + "</span></a>"; }).join("");
      res.innerHTML = html || '<div class="empty">לא נמצאו תוצאות עבור <bdi>' + esc(v) + '</bdi></div>';
      res.hidden = false;
    }).catch(function () { res.innerHTML = '<div class="empty">החיפוש לא זמין כרגע</div>'; res.hidden = false; });
  }, 220);
  q.addEventListener("input", run);
  q.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { res.hidden = true; q.blur(); }
    if (e.key === "ArrowDown") { var a = res.querySelector("a"); if (a) { e.preventDefault(); a.focus(); } }
  });
  res.addEventListener("keydown", function (e) {
    var links = $$("a", res), i = links.indexOf(document.activeElement);
    if (e.key === "ArrowDown" && i < links.length - 1) { e.preventDefault(); links[i + 1].focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); (i > 0 ? links[i - 1] : q).focus(); }
  });
  res.addEventListener("click", function (e) { if (e.target.closest("a")) { res.hidden = true; q.value = ""; } });
  document.addEventListener("keydown", function (e) {
    if (e.key === "/" && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); q.focus(); }
  });
}
App.refreshMe = function () {
  return App.get("/api/me").then(function (m) { App.me = m; if ($("#view")) { shell(App.current && App.current.nav); setTitle(); } return m; });
};

/* Opening the item a notification points to (from the queue, the home page or a link) counts as reading it,
   so the bell doesn't keep counting a submission that was already reviewed. */
App.readNotes = function (link) {
  if (!App.me || !App.me.unread) return;
  App.get("/api/notifications").then(function (d) {
    var ids = d.items.filter(function (n) { return !n.read_at && n.link === link; }).map(function (n) { return n.id; });
    if (ids.length) return App.post("/api/notifications/read", {ids: ids}).then(App.refreshMe);
  }).catch(function () {});
};

/* ---------- login ---------- */
function renderLogin(msg) {
  var app = $("#app"); app.dataset.user = "";
  app.innerHTML = '<div class="login"><section class="art"><div><div class="logo" role="img" aria-label="Block">' + BLOCK_LOGO + '</div>' +
    "<h1>חפיפה לצוות האחסון</h1><p>תוכנית מחולקת לנושאים, מהיסודות ועד תקלות אמיתיות במעבדה. כל אחד בקצב שלו, עם חופף שרואה איפה הוא עומד.</p>" +
    "<ul><li>פרקים לקריאה ומשימות בכל רמה</li><li>הגשות ומשוב מהחופף באותו מקום</li><li>תרגילי GameDay על המעבדה</li></ul></div>" +
    '<p class="small" style="opacity:.75;margin-top:30px">רץ ברשת הפנימית בלבד. בלי חיבור לאינטרנט.</p></section>' +
    '<section class="pane"><form class="form" id="loginf" autocomplete="on"><div><h2>כניסה</h2><p class="muted" style="margin:0">החשבון נפתח על ידי החופף.</p></div>' +
    (msg ? '<div class="alert info">' + esc(msg) + "</div>" : "") +
    '<label class="f">שם משתמש<input class="in ltr" name="username" autocomplete="username" required autofocus></label>' +
    '<label class="f">סיסמה<input class="in ltr" type="password" name="password" autocomplete="current-password" required></label>' +
    '<div class="alert bad" id="lerr" hidden></div><button class="btn pri" type="submit" style="width:100%">כניסה</button>' +
    '<p class="small muted" style="margin:0">שכחת סיסמה? החופף קובע לך סיסמה חדשה.</p></form></section></div>';
  var uf = $("#loginf").elements.username; if (uf) uf.focus();
  $("#loginf").addEventListener("submit", function (e) {
    e.preventDefault();
    var f = e.target, btn = f.querySelector("button[type=submit]"); busy(btn, true); $("#lerr").hidden = true;
    App.post("/api/login", {username: f.elements.username.value.trim(), password: f.elements.password.value}).then(function () {
      return App.refreshMe();
    }).then(function () { App.render(); }).catch(function (err) {
      busy(btn, false); $("#lerr").textContent = err.message; $("#lerr").hidden = false; f.elements.password.select();
    });
  });
}
App.renderLogin = renderLogin;

/* ---------- shared pages ---------- */
App.route("/password", function (v) {
  /* optional: nobody is forced to change a password */
  v.innerHTML = '<div class="wrap narrow" style="max-width:520px"><div class="ph"><div><h1>החלפת סיסמה</h1><p>' +
    "הסיסמה החדשה תחליף את הישנה בכל המכשירים.</p></div></div>" +
    '<form class="card form" id="pwf"><label class="f">הסיסמה הנוכחית<input class="in ltr" type="password" name="current" autocomplete="current-password" required></label>' +
    '<label class="f">סיסמה חדשה<span class="h">לפחות 3 תווים</span><input class="in ltr" type="password" name="n1" autocomplete="new-password" required minlength="3"></label>' +
    '<label class="f">הסיסמה החדשה שוב<input class="in ltr" type="password" name="n2" autocomplete="new-password" required></label>' +
    '<div class="alert bad" id="pwerr" hidden></div><div class="row"><button class="btn pri" type="submit">שמירה</button><a class="btn ghost" href="#/">ביטול</a></div></form></div>';
  $("#pwf").addEventListener("submit", function (e) {
    e.preventDefault();
    var f = e.target, err = $("#pwerr"), btn = f.querySelector("[type=submit]");
    err.hidden = true;
    if (f.elements.n1.value !== f.elements.n2.value) { err.textContent = "שתי הסיסמאות החדשות לא זהות"; err.hidden = false; return; }
    busy(btn, true);
    App.post("/api/me/password", {current: f.elements.current.value, "new": f.elements.n1.value}).then(function () {
      toast("הסיסמה נשמרה"); return App.refreshMe();
    }).then(function () { location.hash = "#/"; }).catch(function (x) { busy(btn, false); err.textContent = x.message; err.hidden = false; });
  });
}, {nav: ""});

App.route("/notifications", function (v) {
  return App.get("/api/notifications").then(function (d) {
    v.innerHTML = '<div class="wrap narrow"><div class="ph"><div><h1>התראות</h1></div>' +
      (d.items.some(function (n) { return !n.read_at; }) ? '<button type="button" class="btn sm" id="allread">סימון הכל כנקרא</button>' : "") + "</div>" +
      '<div class="card">' + (d.items.length ? '<div class="list feed">' + d.items.map(function (n) {
        return '<a class="li" href="' + esc(n.link || "#/") + '" data-id="' + n.id + '">' + (n.read_at ? '<span class="notice-dot read" aria-hidden="true"></span>' : '<span class="notice-dot" aria-hidden="true"></span><span class="sr">חדשה: </span>') +
          '<span class="grow"><span class="t">' + esc(n.text) + '</span></span><span class="when">' + ago(n.created_at) + "</span></a>";
      }).join("") + "</div>" : emptyState("אין התראות", "כשיגיע משוב, הגשה או תרגיל, זה יופיע כאן.")) + "</div></div>";
    var b = $("#allread");
    if (b) b.addEventListener("click", function () { App.post("/api/notifications/read", {}).then(function () { return App.refreshMe(); }).then(App.render, fail); });
    $$(".li[data-id]", v).forEach(function (a) {
      a.addEventListener("click", function () { App.post("/api/notifications/read", {ids: [a.dataset.id]}).then(App.refreshMe).catch(function () {}); });
    });
  });
}, {nav: ""});

/* ---------- Submission thread (shared by trainee and mentor) ----------
   The answer is shown with the parts the mentor marked; each mark has a numbered note beside it, with replies and
   a "handled" switch. Below it runs the conversation: general comments and the mentor's decisions, with any files
   sent back. The page marks what arrived since the last visit. */
var SUB_EXAM = {pending: ["warn", "בוחן ממתין לבדיקה"], approved: ["ok", "עבר"], needs_work: ["bad", "לא עבר"]};
function subPillFor(st, exam) { var x = (exam ? SUB_EXAM : SUB_ST)[st] || ["", st]; return pill(x[0], x[1]); }

/* the answer's text cut into pieces at every note's start and end, so overlapping notes still show */
function markedBody(body, notes) {
  if (!notes.length) return esc(body);
  var cuts = [0, body.length];
  notes.forEach(function (n) { cuts.push(n.anchor_start, n.anchor_end); });
  cuts = cuts.filter(function (x, i, a) { return x >= 0 && x <= body.length && a.indexOf(x) === i; }).sort(function (x, y) { return x - y; });
  var out = "";
  for (var i = 0; i < cuts.length - 1; i++) {
    var a = cuts[i], b = cuts[i + 1], on = notes.filter(function (n) { return n.anchor_start <= a && n.anchor_end >= b; });
    var piece = esc(body.slice(a, b));
    if (!on.length) { out += piece; continue; }
    var open = on.filter(function (n) { return !n.resolved_at; });
    var last = on[on.length - 1], ends = notes.filter(function (n) { return n.anchor_end === b; });
    out += '<mark class="nm' + (open.length ? "" : " done") + '" data-notes="' + on.map(function (n) { return n.id; }).join(" ") + '"' +
      (ends.length ? ' data-n="' + ends.map(function (n) { return n.num; }).join(",") + '"' : "") + ">" + piece + "</mark>";
    void last;
  }
  return out;
}

App.subThread = function (s, opts) {
  opts = opts || {};
  var me = App.me.user, mine = function (c) { return c.author_id === me.id; };
  var fresh = function (c) { return s.seen_before && c.created_at > s.seen_before && !mine(c); };
  var exam = s.task && s.task.kind === "exam";
  var notes = s.comments.filter(function (c) { return c.quote != null && c.parent_id == null; });
  notes.sort(function (x, y) { return x.anchor_start - y.anchor_start || x.id - y.id; });
  notes.forEach(function (n, i) { n.num = i + 1; });
  var replies = {};
  s.comments.forEach(function (c) { if (c.parent_id != null) (replies[c.parent_id] = replies[c.parent_id] || []).push(c); });
  var general = s.comments.filter(function (c) { return c.quote == null && c.parent_id == null; });
  var newTag = '<span class="newtag">חדש</span>';
  function filesOf(list) { return list && list.length ? '<div class="files" style="margin-top:10px">' + list.map(fileChip).join("") + "</div>" : ""; }

  var html = "";
  if (s.versions && s.versions.length > 1) {
    html += '<nav class="versions" aria-label="גרסאות של התשובה"><span class="muted small">גרסאות:</span>' + s.versions.map(function (v, i) {
      var cur = v.id === s.id;
      return '<a href="' + (isStaff() ? "#/review/" : "#/sub/") + v.id + '"' + (cur ? ' aria-current="page"' : "") + ">גרסה " + (i + 1) +
        ' <span class="vd ' + (SUB_ST[v.status] || [""])[0] + '" aria-hidden="true"></span><span class="sr"> (' + ((exam ? SUB_EXAM : SUB_ST)[v.status] || ["", v.status])[1] + ")</span></a>";
    }).join("") + "</nav>";
  }
  html += '<div class="thread">';
  html += '<article class="msg answer" aria-label="התשובה של ' + esc(s.trainee.display_name) + '"><div class="mh">' + avatar(s.trainee.display_name, true) + "<b>" + esc(s.trainee.display_name) + "</b><span>" + (exam ? "תשובה לבוחן" : "הגשה") + " · " + fmtDate(s.created_at) + "</span>" +
    (notes.length ? '<span class="sp"></span><span class="ncount">' + (s.open_notes ? plural(s.open_notes, "הערה פתוחה", "הערות פתוחות") : "כל ההערות טופלו") + "</span>" : "") + "</div>" +
    (s.body ? '<div class="mb" data-body>' + markedBody(s.body, notes) + "</div>" : '<div class="mb muted">(בלי טקסט, רק קבצים)</div>') +
    filesOf(s.files) +
    (opts.annotate && s.body ? '<p class="small muted hl-tip">' + icon("pen") + " מסמנים קטע בתשובה כדי לכתוב עליו הערה.</p>" : "") + "</article>";

  if (notes.length) {
    html += '<section class="notes" aria-label="הערות על קטעים בתשובה"><h3 class="nh">הערות על התשובה</h3>' + notes.map(function (n) {
      var rs = replies[n.id] || [];
      return '<div class="note' + (n.resolved_at ? " done" : "") + '" id="note-' + n.id + '" data-note="' + n.id + '">' +
        '<div class="nt"><span class="num" aria-hidden="true">' + n.num + '</span><button type="button" class="q" data-goto="' + n.id + '" title="להראות בתשובה">' + esc(n.quote.length > 160 ? n.quote.slice(0, 160) + "…" : n.quote) + "</button></div>" +
        '<div class="nb"><div class="nhd">' + avatar(n.author, n.author_role === "trainee") + "<b>" + esc(n.author) + "</b><span>" + fmtDate(n.created_at) + "</span>" + (fresh(n) ? newTag : "") + "</div>" +
        (n.body ? '<div class="mb">' + esc(n.body) + "</div>" : "") + filesOf(n.files) +
        rs.map(function (r) {
          return '<div class="reply"><div class="nhd">' + avatar(r.author, r.author_role === "trainee") + "<b>" + esc(r.author) + "</b><span>" + fmtDate(r.created_at) + "</span>" + (fresh(r) ? newTag : "") + '</div><div class="mb">' + esc(r.body) + "</div>" + filesOf(r.files) + "</div>";
        }).join("") +
        '<div class="nact">' + (opts.reply === false ? "" : '<button type="button" class="btn sm ghost" data-reply="' + n.id + '">תשובה</button>') +
        '<button type="button" class="btn sm ' + (n.resolved_at ? "ghost" : "") + '" data-resolve="' + n.id + '" aria-pressed="' + !!n.resolved_at + '">' + (n.resolved_at ? icon("check") + " טופל" : "סימון שטופל") + "</button></div></div></div>";
    }).join("") + "</section>";
  }

  general.forEach(function (c) {
    var staff = c.author_role !== "trainee";
    var label = c.kind === "review_approved" ? (exam ? "עבר את הבוחן" : "ההגשה אושרה") : c.kind === "review_needs_work" ? (exam ? "לא עבר הפעם" : "הוחזר לתיקון") : staff ? "הערה" : "תגובה";
    html += '<div class="msg ' + (staff ? "staff " : "") + esc(c.kind) + '"><div class="mh">' + avatar(c.author, !staff) + "<b>" + esc(c.author) + "</b><span>" + label + " · " + fmtDate(c.created_at) + "</span>" + (fresh(c) ? newTag : "") + "</div>" +
      (c.body ? '<div class="mb">' + esc(c.body) + "</div>" : "") + filesOf(c.files) + "</div>";
  });
  return html + "</div>";
};

/* the place of a DOM point inside the answer's text: every text node there is a piece of the answer, in order */
function textOffset(root, node, off) {
  var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n, sum = 0;
  if (node.nodeType !== 3) {  // an element point: count the text before its child at `off`
    var r = document.createRange(); r.setStart(root, 0); r.setEnd(node, off);
    return r.toString().length;
  }
  while ((n = w.nextNode())) { if (n === node) return sum + off; sum += n.nodeValue.length; }
  return -1;
}

/* the interactive part of a thread: marking a part of the answer, replies, "handled", jumping between mark and note */
App.bindThread = function (root, s, opts, after) {
  opts = opts || {};
  after = after || App.render;
  var body = root.querySelector("[data-body]");
  function flash(el) { if (!el) return; el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); }
  /* listen on the thread itself, which every drawing of the page replaces: `root` is usually #view, which stays,
     and a listener there was added again on each visit, so one click sent the same request several times */
  (root.querySelector(".thread") || root).addEventListener("click", function (e) {
    var g = e.target.closest("[data-goto]");
    if (g) {
      var m = body && body.querySelector('mark[data-notes~="' + g.dataset.goto + '"]');
      if (m) { m.scrollIntoView({behavior: "smooth", block: "center"}); flash(m); }
      return;
    }
    var mk = e.target.closest("mark.nm");
    if (mk && !(window.getSelection() + "")) {
      var id = mk.dataset.notes.split(" ").pop(), nd = root.querySelector("#note-" + id);
      if (nd) { nd.scrollIntoView({behavior: "smooth", block: "center"}); flash(nd); }
      return;
    }
    var rz = e.target.closest("[data-resolve]");
    if (rz) {
      busy(rz, true);
      App.post("/api/comments/" + rz.dataset.resolve + "/resolve", {resolved: rz.getAttribute("aria-pressed") !== "true"})
        .then(function () { toast(rz.getAttribute("aria-pressed") === "true" ? "ההערה נפתחה שוב" : "ההערה סומנה כמטופלת"); after(); }, function (x) { busy(rz, false); fail(x); });
      return;
    }
    var rp = e.target.closest("[data-reply]");
    if (rp) {
      var box = rp.closest(".nb"), ex = box.querySelector("form.rform");
      if (ex) return ex.querySelector("textarea").focus();
      var f = document.createElement("form"); f.className = "rform form";
      f.innerHTML = '<label class="sr" for="rp' + rp.dataset.reply + '">תשובה להערה</label><textarea class="in" id="rp' + rp.dataset.reply + '" rows="2" dir="auto" placeholder="תשובה להערה"></textarea>' +
        '<div class="row"><button class="btn sm pri" type="submit">שליחה</button><button class="btn sm ghost" type="button" data-x>ביטול</button></div>';
      box.querySelector(".nact").before(f);
      f.querySelector("textarea").focus();
      f.querySelector("[data-x]").addEventListener("click", function () { f.remove(); });
      f.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var t = f.querySelector("textarea"), b = f.querySelector("[type=submit]");
        if (!t.value.trim()) return t.focus();
        busy(b, true);
        App.post("/api/submissions/" + s.id + "/comments", {body: t.value, parent_id: +rp.dataset.reply}).then(function () { toast("התשובה נשלחה"); after(); }, function (x) { busy(b, false); fail(x); });
      });
    }
  });
  if (!opts.annotate || !body) return;

  /* marking: select a part of the answer, then "הערה על הקטע" */
  Array.prototype.forEach.call(document.querySelectorAll(".hlpop"), function (x) { x.remove(); });  // from an earlier page
  var pop = document.createElement("div"); pop.className = "hlpop"; pop.hidden = true;
  pop.innerHTML = '<button type="button" class="btn sm pri" data-hl>' + icon("pen") + " הערה על הקטע</button>";
  document.body.appendChild(pop);
  var sel = null;
  function hide() { pop.hidden = true; }
  function check() {
    var x = window.getSelection();
    if (!x || x.isCollapsed || !x.rangeCount) return hide();
    var r = x.getRangeAt(0);
    if (!body.contains(r.startContainer) || !body.contains(r.endContainer)) return hide();
    var a = textOffset(body, r.startContainer, r.startOffset), b = textOffset(body, r.endContainer, r.endOffset);
    while (a < b && /\s/.test(s.body[a])) a++;
    while (b > a && /\s/.test(s.body[b - 1])) b--;
    if (a < 0 || b <= a) return hide();
    sel = {start: a, end: b, quote: s.body.slice(a, b)};
    var rc = r.getBoundingClientRect ? r.getBoundingClientRect() : body.getBoundingClientRect();
    pop.hidden = false;
    pop.style.top = (window.scrollY + rc.bottom + 8) + "px";
    pop.style.left = Math.max(8, Math.min(window.scrollX + rc.left + rc.width / 2 - pop.offsetWidth / 2, window.scrollX + document.documentElement.clientWidth - pop.offsetWidth - 8)) + "px";
  }
  body.addEventListener("mouseup", function () { setTimeout(check, 0); });
  body.addEventListener("keyup", function () { setTimeout(check, 0); });
  var onSel = debounce(function () {
    if (!document.body.contains(body)) { pop.remove(); document.removeEventListener("selectionchange", onSel); return; }
    if (!pop.contains(document.activeElement)) check();
  }, 150);
  document.addEventListener("selectionchange", onSel);
  pop.querySelector("[data-hl]").addEventListener("click", function () {
    if (!sel) return;
    var at = sel, cur = window.getSelection(), range = cur && cur.rangeCount ? cur.getRangeAt(0).cloneRange() : null, saved = false; hide();
    var md = modal('<form class="form" id="nf"><h2 style="margin:0">הערה על קטע בתשובה</h2><blockquote class="qq" dir="auto">' + esc(at.quote.length > 400 ? at.quote.slice(0, 400) + "…" : at.quote) + "</blockquote>" +
      '<label class="f">ההערה<textarea class="in" name="body" rows="4" dir="auto" placeholder="מה לתקן, מה חסר או מה טוב כאן"></textarea></label>' +
      '<label class="drop small">' + icon("clip") + '<span>צירוף קובץ (לא חובה)</span><input type="file" multiple></label><div class="files" data-files></div>' +
      '<div class="row"><button class="btn pri" type="submit">שמירת ההערה</button><button class="btn ghost" type="button" data-close>ביטול</button></div></form>', {onClose: function () {
        /* cancelled: the opener (this popup) was hidden and the dialog took the selection, so mark the passage again,
           bring the popup back over it and focus it */
        if (saved || !document.body.contains(body) || !range) return;
        var x = window.getSelection(); x.removeAllRanges(); x.addRange(range);
        check();
        if (!pop.hidden) pop.querySelector("[data-hl]").focus();
      }});
    var f = md.el.querySelector("#nf"), files = attachFiles(f);
    f.elements.body.focus();
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!f.elements.body.value.trim()) { f.elements.body.focus(); return toast("כותבים מה להעיר על הקטע", true); }
      var b = f.querySelector("[type=submit]"); busy(b, true);
      App.post("/api/submissions/" + s.id + "/comments", {body: f.elements.body.value, quote: at.quote, start: at.start, end: at.end, files: files()})
        .then(function () { saved = true; md.close(); toast("ההערה נשמרה, והנחפף יקבל התראה"); window.getSelection().removeAllRanges(); after(); }, function (x) { busy(b, false); fail(x); });
    });
  });
};

/* file picking for a form: returns a function that gives the picked files ready to send */
function attachFiles(form, max) {
  max = max || 5;
  var files = [], list = form.querySelector("[data-files]"), input = form.querySelector("input[type=file]");
  if (!input) return function () { return []; };
  function draw() {
    list.innerHTML = files.map(function (x, i) { return '<span class="file">' + icon("file") + '<b dir="auto">' + esc(x.name) + '</b><span class="muted">' + fmtSize(x.size) + '</span><button type="button" aria-label="הסרת ' + esc(x.name) + '" data-rm="' + i + '">×</button></span>'; }).join("");
  }
  input.addEventListener("change", function () {
    if (files.length + input.files.length > max) { input.value = ""; return toast("אפשר לצרף עד " + max + " קבצים", true); }
    readFiles(input.files, 10).then(function (r) { files = files.concat(r); draw(); }, fail);
    input.value = "";
  });
  list.addEventListener("click", function (e) { var b = e.target.closest("[data-rm]"); if (b) { files.splice(+b.dataset.rm, 1); draw(); } });
  return function () { return files.map(function (x) { return {name: x.name, mime: x.mime, data: x.data}; }); };
}
App.attachFiles = attachFiles;

App.commentForm = function (root, sid, after) {
  var f = root.querySelector(".cform"); if (!f) return;
  var files = attachFiles(f);
  f.addEventListener("submit", function (e) {
    e.preventDefault();
    var t = f.querySelector("textarea"), b = f.querySelector("[type=submit]"), fl = files();
    if (!t.value.trim() && !fl.length) { toast("כותבים משהו לפני השליחה", true); return t.focus(); }
    busy(b, true);
    App.post("/api/submissions/" + sid + "/comments", {body: t.value, files: fl}).then(function () { toast("נשלח"); after(); }, function (x) { busy(b, false); fail(x); });
  });
};
function fileChip(f) { return '<a class="file" href="/api/files/' + f.id + '" target="_blank" rel="noopener">' + icon("file") + '<b dir="auto">' + esc(f.name) + '</b><span class="muted">' + fmtSize(f.size) + "</span></a>"; }

/* expose helpers */
/* "שמונה שבועות" / "שמונת השבועות" in words up to 12, digits after that */
function weeksWord(n, the) {
  var w = ["", "שבוע", "שבועיים", "שלושה", "ארבעה", "חמישה", "שישה", "שבעה", "שמונה", "תשעה", "עשרה", "אחד עשר", "שנים עשר"];
  var c = ["", "", "", "שלושת", "ארבעת", "חמשת", "ששת", "שבעת", "שמונת", "תשעת", "עשרת"];
  if (the) return c[n] ? c[n] + " השבועות" : (n === 1 ? "השבוע" : n === 2 ? "שני השבועות" : n + " השבועות");
  if (n === 1 || n === 2) return w[n];
  return (n > 0 && n <= 12 ? w[n] : n) + " שבועות";
}
App.h = {esc: esc, $: $, $$: $$, fmtDate: fmtDate, ago: ago, pct: pct, toast: toast, fail: fail, busy: busy, modal: modal, confirmBox: confirmBox,
  showSecret: showSecret, copyText: copyText, pill: pill, taskPill: taskPill, subPill: subPill, subPillFor: subPillFor, flagPill: flagPill, lvl: lvl, bar: bar, ring: ring,
  avatar: avatar, emptyState: emptyState, enhanceContent: enhanceContent, readFiles: readFiles, icon: icon, roleName: roleName, isStaff: isStaff,
  isAdmin: isAdmin, progFlag: progFlag, fileChip: fileChip, isoDate: isoDate, fmtSize: fmtSize, mentorNotes: mentorNotes, symptomHtml: symptomHtml, plural: plural, debounce: debounce, loading: loading, ltr: ltr, bindTabs: bindTabs, weeksWord: weeksWord};
