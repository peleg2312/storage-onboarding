/* Demo shell: runs the real frontend against window.DemoBackend instead of a server.
   - every fetch to /api/... goes to DemoBackend.handle (nothing leaves the browser)
   - a bar at the bottom says it is a demo and switches between נחפף (with a trainee picker) and חופף (the manager)
   - file links and the content export, which download from the server in the real system, open a dialog instead */
"use strict";
(function () {
  var B = window.DemoBackend;
  var realFetch = window.fetch ? window.fetch.bind(window) : null;

  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : (input && input.url) || "";
    var path = url.replace(/^https?:\/\/[^/]+/, "");
    if (path.indexOf("/api/") !== 0) return realFetch ? realFetch(input, init) : Promise.reject(new Error("no fetch"));
    var method = ((init && init.method) || "GET").toUpperCase();
    var body = init && typeof init.body === "string" ? init.body : "";
    return B.handle(method, path, body).then(function (r) {
      var txt = r.json === undefined ? "" : JSON.stringify(r.json);
      return new Response(txt, {status: r.status, headers: {"Content-Type": "application/json; charset=utf-8"}});
    });
  };

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]; }); }

  /* two roles, as in the system: the trainees, and the one manager who is also the team's חופף */
  var ROLES = [
    {key: "trainee", label: "נחפף", user: "noam"},
    {key: "admin", label: "חופף", user: "admin"}
  ];
  var lastTrainee = "noam";

  function switchTo(username) {
    var u = B.loginAs(username);
    if (!u) return;
    if (u.role === "trainee") lastTrainee = u.username;
    /* a toast belongs to the person who caused it: don't carry the previous person's message into the next one's screen */
    var toasts = document.getElementById("toasts");
    if (toasts) toasts.innerHTML = "";
    drawBar();
    if (!window.App) return;
    App.refreshMe().then(function () {
      if (location.hash !== "#/" && location.hash !== "") location.hash = "#/"; else App.render();
    });
  }

  function drawBar() {
    var bar = document.getElementById("demobar");
    if (!bar) return;
    var cur = B.currentUser();
    var trainees = B.demoUsers().filter(function (u) { return u.role === "trainee"; });
    var seg = ROLES.map(function (r) {
      var on = cur && cur.role === r.key;
      return '<button type="button" class="seg' + (on ? " on" : "") + '" aria-pressed="' + on + '" data-role="' + r.key + '">' + r.label + "</button>";
    }).join("");
    var pick = cur && cur.role === "trainee" ?
      '<label class="who"><span class="sr">איזה נחפף</span><select data-trainee>' + trainees.map(function (u) {
        return '<option value="' + esc(u.username) + '"' + (u.username === cur.username ? " selected" : "") + ">" + esc(u.display_name) + "</option>";
      }).join("") + "</select></label>" :
      (cur ? '<span class="who-name">' + esc(cur.display_name) + "</span>" : "");
    bar.innerHTML =
      '<div class="dm-note"><b>הדגמה</b><span><span class="dm-long">הנתונים נשמרים רק בדפדפן הזה. </span>שום פעולה לא נשלחת לשום מערכת.</span></div>' +
      '<div class="dm-ctl"><span class="dm-lbl" id="dm-lbl">צפייה בתור</span><div class="segs" role="group" aria-labelledby="dm-lbl">' + seg + "</div>" + pick +
      '<button type="button" class="dm-reset" data-reset>איפוס ההדגמה</button></div>' +
      (B.storageOk === false ? '<div class="dm-warn">הדפדפן לא מאפשר לשמור. השינויים יימחקו ברענון העמוד.</div>' : "");
    fitBar();
  }

  function fitBar() {
    var bar = document.getElementById("demobar");
    if (bar) document.documentElement.style.setProperty("--dmh", bar.offsetHeight + "px");
  }
  window.addEventListener("resize", fitBar);

  function dialog(title, html, extraBtn) {
    if (!(window.App && App.h && App.h.modal)) return null;
    return App.h.modal("<h2>" + esc(title) + "</h2>" + html + "<div class='acts'>" + (extraBtn ? "<button class='btn' type='button' data-close>סגירה</button>" + extraBtn :
      "<button class='btn pri' type='button' data-close>סגירה</button>") + "</div>", {wide: true});
  }

  /* the export can't be downloaded here, so the content screen offers to preview importing it instead:
     the same file goes through the screen's own file picker, and replacing the content stays refused */
  function tryImport(md) {
    var inp = document.getElementById("cfile");
    B.handle("GET", "/api/admin/export", "").then(function (r) {
      if (md) md.close();
      if (!inp || r.status !== 200 || typeof DataTransfer === "undefined") return;
      var dt = new DataTransfer();
      dt.items.add(new File([JSON.stringify(r.json, null, 1)], "onboarding-content.json", {type: "application/json"}));
      inp.files = dt.files;
      inp.dispatchEvent(new Event("change", {bubbles: true}));
    });
  }

  function b64text(b64) {
    try {
      var bin = atob(b64), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch (e) { return null; }
  }

  function showFile(fid) {
    var f = B.fileInfo(fid);
    if (!f) return dialog("קובץ", '<p>הקובץ לא נמצא.</p>');
    var head = '<p class="small muted" dir="auto">' + esc(f.name) + " · " + esc(f.mime || "") + "</p>";
    if (!f.dataBase64) return dialog(f.name, head + "<p>בהדגמה נשמרים רק קבצים קטנים (עד 256 KB), אז התוכן של הקובץ הזה לא נשמר. במערכת המותקנת הקישור מוריד אותו.</p>");
    if (/^image\//.test(f.mime || "") && !/svg/.test(f.mime)) {
      return dialog(f.name, head + '<img alt="" style="max-width:100%;border-radius:10px;border:1px solid var(--line)" src="data:' + esc(f.mime) + ";base64," + esc(f.dataBase64) + '">');
    }
    var t = b64text(f.dataBase64);
    if (t === null) return dialog(f.name, head + "<p>זה קובץ בינארי, ואי אפשר להציג אותו כאן. במערכת המותקנת הקישור מוריד אותו.</p>");
    dialog(f.name, head + '<pre class="ltr" style="max-height:60vh;overflow:auto;white-space:pre;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;font:13px/1.5 var(--mono)">' + esc(t) + "</pre>");
  }

  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href]");
    if (a) {
      var href = a.getAttribute("href");
      var m = /^\/api\/files\/(\d+)/.exec(href);
      if (m) { e.preventDefault(); showFile(+m[1]); return; }
      if (href === "/api/admin/export") {
        e.preventDefault();
        var c = window.ONB_CONTENT || {}, canTry = !!document.getElementById("cfile");
        var md = dialog("ייצוא התוכן", "<p>בהדגמה אי אפשר להוריד קבצים. במערכת המותקנת הכפתור מוריד את כל התוכן כקובץ JSON, ואפשר לייבא אותו מחדש מהמסך הזה.</p><p class=\"small muted\">בתוכן: " +
          ((c.chapters || []).length) + " פרקים, " + ((c.tasks || []).length) + " משימות, " + ((c.weeks || []).length) + " שבועות.</p>" +
          (canTry ? "<p>אפשר לראות כאן מה המסך מראה לפני ייבוא של הקובץ הזה. התוכן לא יוחלף.</p>" : ""),
          canTry ? "<button class='btn pri' type='button' data-try-import>תצוגה מקדימה של ייבוא</button>" : "");
        var tb = md && md.el.querySelector("[data-try-import]");
        if (tb) tb.addEventListener("click", function () { App.h.busy(tb, true); tryImport(md); });
        return;
      }
    }
    var bar = e.target.closest && e.target.closest("#demobar");
    if (!bar) return;
    var r = e.target.closest("[data-role]");
    if (r) {
      var role = r.getAttribute("data-role");
      var cur = B.currentUser();
      if (cur && cur.role === role) return;
      var def = ROLES.filter(function (x) { return x.key === role; })[0];
      switchTo(role === "trainee" ? lastTrainee : def.user);
      return;
    }
    if (e.target.closest("[data-reset]")) {
      var ask = window.App && App.h && App.h.confirmBox;
      var go = function () { B.reset(); B.loginAs("admin"); location.hash = "#/"; location.reload(); };
      if (ask) ask("לאפס את ההדגמה?", "כל מה שהוגש, נבדק או שונה בדפדפן הזה יימחק, וההדגמה תחזור לנתוני ההתחלה.", "איפוס", true).then(function (ok) { if (ok) go(); });
      else go();
    }
  });
  document.addEventListener("change", function (e) {
    if (e.target.matches && e.target.matches("#demobar [data-trainee]")) switchTo(e.target.value);
  });

  function mount() {
    var bar = document.createElement("div");
    bar.id = "demobar"; bar.setAttribute("role", "region"); bar.setAttribute("aria-label", "הדגמה");
    document.body.appendChild(bar);
    /* first visit: open straight on the חופף's dashboard, the screen that shows the whole picture */
    if (!B.currentUser() && !localStorage.getItem("onb-demo-visited")) {
      B.loginAs("admin");
      try { localStorage.setItem("onb-demo-visited", "1"); } catch (e) {}
    }
    var cur = B.currentUser();
    if (cur && cur.role === "trainee") lastTrainee = cur.username;
    drawBar();
    /* the login screen and logout change who is signed in: keep the bar in step */
    var origRefresh = null;
    var hook = function () {
      if (!window.App || origRefresh) return;
      origRefresh = App.refreshMe;
      App.refreshMe = function () { var p = origRefresh.apply(App, arguments); p.then(drawBar, drawBar); return p; };
      var origLogin = App.renderLogin;
      App.renderLogin = function () { var r = origLogin.apply(App, arguments); drawBar(); loginHint(); return r; };
    };
    hook();
    if (!origRefresh) document.addEventListener("DOMContentLoaded", hook);
  }

  function loginHint() {
    var f = document.getElementById("loginf");
    if (!f || f.querySelector(".dm-hint")) return;
    var d = document.createElement("div");
    d.className = "alert info dm-hint";
    var pw = B.passwords || {};
    d.innerHTML = "<div>בהדגמה בוחרים תפקיד בסרגל למטה, או נכנסים: החופף עם <b class=\"ltr\">admin</b> והסיסמה <b class=\"ltr\">" + esc(pw.manager) +
      "</b>, ונחפף עם <b class=\"ltr\">noam</b>, <b class=\"ltr\">yael</b>, <b class=\"ltr\">omer</b> או <b class=\"ltr\">uri</b> והסיסמה <b class=\"ltr\">" + esc(pw.trainee) + "</b>.</div>";
    f.insertBefore(d, f.children[1] || null);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
