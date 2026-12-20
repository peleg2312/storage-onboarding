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
  function b64blob(b64, mime) {
    var bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], {type: mime || "application/octet-stream"});
  }
  function fmtSize(n) { return n < 1024 ? n + " B" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB"; }

  /* the installed system streams the file from /api/files/ID; the demo keeps its body in the browser and shows it here,
     with a download button (a blob URL made from the stored data URL) */
  var lastUrl = null;
  function showFile(fid) {
    B.handle("GET", "/api/files/" + fid, "").then(function (r) {
      if (r.status !== 200) return dialog("קובץ", "<p>" + esc(r.json && r.json.error || "הקובץ לא נמצא.") + "</p>");
      var f = B.fileInfo(fid);
      if (!f || !f.dataBase64) return dialog("קובץ", "<p>הקובץ חסר באחסון של הדפדפן.</p>");
      if (lastUrl) URL.revokeObjectURL(lastUrl);
      lastUrl = URL.createObjectURL(b64blob(f.dataBase64, f.mime));
      var head = '<p class="small muted" dir="auto">' + esc(f.name) + " · " + esc(f.mime || "") + " · " + fmtSize(f.size) + "</p>";
      var dl = "<a class='btn pri' href='" + lastUrl + "' download='" + esc(f.name) + "'>הורדה</a>";
      var view;
      if (/^image\/(png|jpeg|gif|webp)$/.test(f.mime || "")) {
        view = '<img alt="' + esc(f.name) + '" style="max-width:100%;border-radius:10px;border:1px solid var(--line,#ccc)" src="' + esc(f.dataUrl) + '">';
      } else {
        var t = b64text(f.dataBase64);
        view = t === null ? "<p>אי אפשר להציג את הקובץ הזה כאן. אפשר להוריד אותו.</p>" :
          '<pre class="ltr" dir="ltr" style="max-height:60vh;overflow:auto;white-space:pre;background:var(--card,#f6f6f6);border:1px solid var(--line,#ccc);border-radius:10px;padding:12px;font:13px/1.5 var(--mono,monospace)">' + esc(t) + "</pre>";
      }
      dialog(f.name, head + view, dl);
    });
  }

  /* GameDay: the build changes the frontend's "real run" texts to say it is simulated; if it could not (the text changed),
     every GameDay screen gets a label here instead */
  var unpatched = (window.ONB_DEMO_BUILD && window.ONB_DEMO_BUILD.unpatched) || [];
  function gdLabel() {
    if (unpatched.indexOf("gameday") < 0 || !/^#\/(gameday|run\/|admin\/targets|drill\/)/.test(location.hash)) return;
    var app = document.getElementById("app");
    if (!app || app.querySelector(".dm-gd") || !app.firstElementChild) return;
    var d = document.createElement("div");
    d.className = "alert info dm-gd"; d.setAttribute("role", "note");
    d.innerHTML = "<div><b>הדגמה: השבירה והשחזור מדומים.</b> השלבים זהים למערכת המותקנת, אבל שום פקודה לא נשלחת לשום מערכת.</div>";
    var main = app.querySelector("main") || app.firstElementChild;
    main.insertBefore(d, main.firstChild);
  }
  if (unpatched.indexOf("gameday") >= 0 && window.MutationObserver) {
    document.addEventListener("DOMContentLoaded", function () {
      var app = document.getElementById("app");
      if (app) new MutationObserver(gdLabel).observe(app, {childList: true, subtree: true});
    });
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
