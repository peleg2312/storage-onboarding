/* Course reading (shared by everyone) and the trainee's own pages. */
"use strict";
(function () {
  var H = App.h, esc = H.esc, $ = H.$, $$ = H.$$;
  var KIND = {gameday_hands: '<span class="gdk hands">GameDay · מעשי</span>', gameday_theory: '<span class="gdk theory">GameDay · עיוני</span>', exam: '<span class="gdk exam">בוחן</span>'};
  /* a chapter the trainee can't open yet: which exam opens it */
  function lockLine(lk) {
    return lk.exam_parts > 1 ? "נפתח אחרי שהחופף מאשר את " + lk.exam_parts + " החלקים של " + lk.exam_chapter_title
      : "נפתח אחרי שהחופף מאשר את הבוחן: " + (lk.exam_chapter_title && lk.exam_chapter_title !== lk.exam_title ? lk.exam_chapter_title + ", " : "") + lk.exam_title;
  }
  /* sized inline so it reads right before the stylesheet styles .lockic */
  function lockIcon() { return '<span class="lockic" aria-hidden="true">' + H.icon("lock").replace("<svg", '<svg width="16" height="16" style="vertical-align:-2px;flex:none"') + "</span>"; }

  function outline(user) {
    var key = "outline:" + (user || "");
    var c = App.cache[key];
    if (c && Date.now() - c.at < 15000) return Promise.resolve(c.data);
    return App.get("/api/outline" + (user ? "?user=" + user : "")).then(function (d) { App.cache[key] = {at: Date.now(), data: d}; return d; });
  }
  App.outline = outline;
  App.dropOutline = function () { Object.keys(App.cache).forEach(function (k) { if (k.indexOf("outline:") === 0) delete App.cache[k]; }); };

  /* the plan is shown by topic (a chapter's part), topics in chapter order, the library last. Weeks stay internal
     (exam gating) and only the manager sees them, as a note on each topic and chapter; a trainee sees no times. */
  function weekNote(ws) {
    ws = ws.filter(function (w, i) { return ws.indexOf(w) === i; }).sort(function (a, b) { return a - b; });
    return ws.length ? (ws.length === 1 ? "שבוע " + ws[0] : "שבועות " + ws.join(", ")) : "";
  }
  function groups(d) {
    var g = [], by = {};
    var lib = {key: "lib", lib: true, label: "ספרייה", descr: "חומר עזר: תיעוד, שליפים ומילון", chapters: []};
    d.chapters.slice().sort(function (a, b) { return a.ord - b.ord; }).forEach(function (c) {
      if (!c.week) { lib.chapters.push(c); return; }
      var name = c.part || "";
      if (!by[name]) { by[name] = {key: "t" + g.length, idx: g.length, label: name, chapters: [], weeks: []}; g.push(by[name]); }
      by[name].chapters.push(c); by[name].weeks.push(c.week);
    });
    g.forEach(function (x) {
      var n = x.chapters.length, t = x.chapters.reduce(function (a, c) { return a + (c.tasks || 0); }, 0);
      x.tasks = t;
      x.descr = H.plural(n, "פרק אחד", "פרקים") + (t ? " · " + H.plural(t, "משימה אחת", "משימות") : "") + (H.isStaff() ? " · " + weekNote(x.weeks) : "");
    });
    if (lib.chapters.length) g.push(lib);
    return g;
  }
  /* ---------- table of contents ---------- */
  function tocHtml(d, current, user) {
    var reads = d.reads || [], statuses = d.status || {};
    return groups(d).map(function (g) {
      var open = g.chapters.some(function (c) { return c.id === current; });
      var done = g.chapters.filter(function (c) { return reads.indexOf(c.id) >= 0; }).length;
      return '<div class="grp"><button type="button" class="wkh" aria-expanded="' + open + '"><span class="wkt">' + esc(g.label) + (g.descr && !g.lib ? '<span class="wkd">' + esc(g.descr) + "</span>" : "") + '</span><span class="pp">' +
        (d.reads && !g.lib ? '<span class="sr">נקראו </span>' + done + "/" + g.chapters.length : "") + "</span></button><div" + (open ? "" : " hidden") + ">" +
        g.chapters.map(function (c) {
          var r = reads.indexOf(c.id) >= 0, lk = d.locked && d.locked[c.id];
          /* the trainee sees a locked chapter in the list, but can't open it */
          if (lk && !user) return '<span class="locked" title="' + esc(lockLine(lk)) + '">' + lockIcon() + "<span>" + esc(c.title) + '</span><span class="sr"> (נעול. ' + esc(lockLine(lk)) + ")</span></span>";
          return '<a href="#/ch/' + esc(c.id) + (user ? "?user=" + user : "") + '"' + (c.id === current ? ' aria-current="page"' : "") + ">" +
            (d.reads ? '<span class="ck' + (r ? " y" : "") + '" aria-hidden="true"></span>' + (r ? '<span class="sr">(נקרא) </span>' : "") : "") +
            (lk ? lockIcon() + '<span class="sr">(נעול לנחפף) </span>' : "") + "<span>" + esc(c.title) + "</span>" + (c.tasks ? '<span class="tc">' + taskCount(c) + "</span>" : "") + "</a>";
        }).join("") + "</div></div>";
    }).join("");
  }
  function taskCount(c) { return c.tasks === 1 ? "משימה אחת" : c.tasks + " משימות"; }
  function bindToc(root) {
    $$(".wkh", root).forEach(function (b) {
      b.addEventListener("click", function () { var n = b.nextElementSibling; n.hidden = !n.hidden; b.setAttribute("aria-expanded", !n.hidden); });
    });
  }

  /* ---------- course outline ---------- */
  App.route("/course", function (v, p, q) {
    var user = H.isStaff() ? q.user : null;
    return Promise.all([outline(user), user ? App.get("/api/manager/trainee/" + user) : Promise.resolve(null)]).then(function (r) {
      var d = r[0], tr = r[1];
      var reads = d.reads || [], st = d.status || {};
      var gs = groups(d), topics = gs.filter(function (g) { return !g.lib; }).length, cur = d.current_part;
      var html = '<div class="wrap tcourse"><div class="ph"><div><h1>' +
        (tr ? "ההתקדמות של " + esc(tr.user.display_name) : topics + " נושאים, " + d.chapters.filter(function (c) { return c.week; }).length + " פרקים") + "</h1><p>" +
        (tr ? "הפרקים שהנחפף סימן כנקראו והמשימות שאושרו, נושא אחרי נושא. בתוך פרק רואים ליד כל משימה את הסטטוס, ההגשות והרמזים שנפתחו." :
          "התוכנית מחולקת לנושאים. כל נושא בנוי מפרקים לקריאה וממשימות" + (d.reads ? ". ממשיכים מהנושא הנוכחי לפי הסדר." : ". הנחפף עובר עליהם לפי הסדר.")) + "</p></div>" +
        (tr ? '<a class="btn" href="#/trainee/' + tr.user.id + '">חזרה לכרטיס של ' + esc(tr.user.display_name) + "</a>" : "") + "</div><div class='stack'>";
      gs.forEach(function (g) {
        var n = g.chapters.length, rd = g.chapters.filter(function (c) { return reads.indexOf(c.id) >= 0; }).length;
        var here = !g.lib && cur && g.label === cur;
        html += '<section class="card stagecard' + (!g.lib && n && rd === n ? " done" : "") + (here ? " cur" : "") + '" id="wk-' + g.key + '"><div class="hd"><h2><span class="sn">' + esc(g.label) +
          (here ? '<span class="here">' + (tr ? "כאן הוא עכשיו" : "כאן עכשיו") + "</span>" : "") + '</span><span class="sd">' + esc(g.descr) + "</span></h2>" +
          (d.reads && !g.lib ? '<div class="hdprog"><div class="row between small muted"><span>פרקים נקראו</span><span>' + rd + "/" + n + "</span></div>" + H.bar(H.pct(rd, n)) + "</div>" : "") +
          '</div><div class="list">' + g.chapters.map(function (c) {
            var r = reads.indexOf(c.id) >= 0, lk = d.locked && d.locked[c.id];
            var sub = H.isStaff() && c.week ? "שבוע " + c.week + (c.minutes ? " · " + c.minutes + " דק׳ קריאה" : "") : "";
            if (lk && !tr) return '<div class="li locked">' + lockIcon() + '<span class="grow"><span class="t">' + esc(c.title) + '<span class="sr"> (נעול)</span></span><span class="s">' + esc(lockLine(lk)) + "</span></span>" +
              (c.tasks ? '<span class="chip">' + taskCount(c) + "</span>" : "") + "</div>";
            return '<a class="li' + (lk ? " locked" : "") + '" href="#/ch/' + esc(c.id) + (tr ? "?user=" + tr.user.id : "") + '">' +
              (d.reads ? '<span class="ck lg' + (r ? " y" : "") + '" aria-hidden="true"></span>' + (r ? '<span class="sr">נקרא: </span>' : "") : "") +
              (lk ? lockIcon() : "") + '<span class="grow"><span class="t">' + esc(c.title) + "</span>" + (lk || sub ? '<span class="s">' + (lk ? "נעול לנחפף. " + esc(lockLine(lk)) : esc(sub)) + "</span>" : "") + "</span>" +
              (c.tasks ? '<span class="chip">' + taskCount(c) + "</span>" : "") + "</a>";
          }).join("") + "</div></section>";
      });
      v.innerHTML = html + "</div></div>";
      /* a topic on the home page opens the plan at that topic */
      var wsec = q.topic && document.getElementById("wk-t" + String(q.topic).replace(/\D/g, ""));
      var still = App.stillHere;
      if (wsec) setTimeout(function () { if (!still || still()) wsec.scrollIntoView({block: "start"}); }, 30);
    });
  }, {nav: "course"});

  /* ---------- chapter reader ---------- */
  App.route("/task/:id", function (v, p, q) {
    return App.get("/api/task/" + encodeURIComponent(p.id)).then(function (t) {
      location.replace("#/ch/" + t.chapter_id + "?" + (q.user ? "user=" + q.user + "&" : "") + "task=" + encodeURIComponent(t.id));
    });
  }, {nav: "course"});

  App.route("/ch/:id", function (v, p, q) {
    var staff = H.isStaff(), user = staff ? q.user : null;
    return Promise.all([outline(user), App.get("/api/chapter/" + encodeURIComponent(p.id) + (user ? "?user=" + user : ""))]).then(function (r) {
      var d = r[0], c = r[1], ch = c.chapter;
      var wk = d.weeks.filter(function (w) { return w.ord === ch.week; })[0];
      var tp = groups(d).filter(function (g) { return g.chapters.some(function (x) { return x.id === ch.id; }); })[0];
      var viewing = user ? '<div class="alert info" style="margin:14px 0 0"><div class="grow">צופים בפרק כפי שהוא אצל <b>' + esc(nameOf(user)) + "</b>: ליד כל משימה מופיעים הסטטוס, ההגשות והרמזים שנפתחו.</div>" +
        '<a class="btn sm" href="#/ch/' + esc(ch.id) + '">לצפייה רגילה</a></div>' +
        (c.locked_for_trainee ? '<div class="alert warn" style="margin:10px 0 0"><div class="grow">' + lockIcon() + " הפרק עדיין נעול לנחפף. " + esc(lockLine(c.locked_for_trainee)) + "</div></div>" : "") : "";
      v.innerHTML = '<div class="reader"><nav class="toc" id="toc" aria-label="פרקים"><div class="tochd"><b>כל הפרקים</b><button type="button" class="btn sm" id="tocx">סגירה</button></div><div class="tocl">' + tocHtml(d, ch.id, user) + "</div></nav>" +
        '<article class="prose" id="c-' + esc(ch.id) + '">' + viewing +
        '<div class="row between" style="margin-top:10px"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/course' + (user ? "?user=" + user : "") + '">תוכנית החפיפה</a><span aria-hidden="true">›</span><a href="#/course' + (tp && !tp.lib ? "?" + (user ? "user=" + user + "&" : "") + "topic=" + tp.idx : user ? "?user=" + user : "") + '">' + esc(tp && !tp.lib ? tp.label : "ספרייה") + '</a><span aria-hidden="true">›</span><span aria-current="page">' + esc(ch.title) + "</span></div>" +
        '<button type="button" class="btn sm tocbtn" id="tocbtn" aria-expanded="false" aria-controls="toc">כל הפרקים</button></div>' +
        '<h1 class="chtitle">' + esc(ch.title) + "</h1>" +
        '<div class="chmeta">' + (ch.minutes && H.isStaff() ? "<span><b>" + ch.minutes + "</b> דק׳ קריאה</span>" : "") + (c.tasks.length ? "<span>" + (c.tasks.length === 1 ? "<b>משימה אחת</b>" : "<b>" + c.tasks.length + "</b> משימות") + "</span>" : "") +
        (wk && staff ? "<span>" + esc(wk.label) + " · " + esc(wk.descr) + "</span>" : "") + (c.read ? H.pill("ok", "נקרא") : "") + "</div>" +
        '<div class="body" id="chbody">' + ch.html + "</div>" + readBar(c, user) + pager(c, user) + "</article>" +
        '<aside class="chside" id="chside" aria-label="בפרק הזה"></aside></div>';
      var body = $("#chbody");
      H.enhanceContent(body);
      if (user) $$("a[href^='#/ch/']", body).forEach(function (a) { a.setAttribute("href", a.getAttribute("href") + "?user=" + user); });
      var used = {};
      c.tasks.forEach(function (t) {
        var slot = body.querySelector('[data-task="' + cssEsc(t.id) + '"]');
        var el = document.createElement("div");
        el.innerHTML = taskCard(t, staff, user);
        var card = el.firstChild;
        if (slot) slot.replaceWith(card); else body.appendChild(card);
        used[t.id] = 1;
        bindTask(card, t, staff, user);
      });
      chapterSide(body, c, staff, user);
      bindToc(v);
      var tb = $("#tocbtn"), toc = $("#toc");
      tb.addEventListener("click", function () {
        toc.classList.toggle("open"); tb.setAttribute("aria-expanded", toc.classList.contains("open"));
        /* on a phone the open list covers the page and this button: move focus into it, on the current chapter */
        if (toc.classList.contains("open")) {
          var at = toc.querySelector("[aria-current]");
          var sc = $(".tocl", toc);  /* on a phone the list under the list's own header scrolls, not the drawer */
          if (at) sc.scrollTop += at.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientHeight / 2;
          (at || $("#tocx")).focus({preventScroll: true});
        }
      });
      toc.addEventListener("click", function (e) { if (e.target.closest("a")) { toc.classList.remove("open"); tb.setAttribute("aria-expanded", "false"); } });
      toc.addEventListener("keydown", function (e) { if (e.key === "Escape" && toc.classList.contains("open")) { toc.classList.remove("open"); tb.setAttribute("aria-expanded", "false"); tb.focus(); } });
      /* on a phone the open list covers the page, its button included: it carries its own way out */
      $("#tocx").addEventListener("click", function () { toc.classList.remove("open"); tb.setAttribute("aria-expanded", "false"); tb.focus(); });
      /* bring the current chapter into the list's view: scroll the list only (scrollIntoView would move the page too) */
      var cur = toc.querySelector("[aria-current]");
      if (cur) toc.scrollTop += cur.getBoundingClientRect().top - toc.getBoundingClientRect().top - toc.clientHeight / 2 + cur.offsetHeight / 2;
      bindReadBar(v, c);
      readProgress();
      /* a link to a task jumps straight to it (no long animated scroll that could still run after leaving the page) */
      var still = App.stillHere;
      if (q.task && !App.current.refresh) { var tEl = document.getElementById("task-" + q.task); if (tEl) setTimeout(function () { if (still && !still()) return; tEl.scrollIntoView({block: "start"}); tEl.classList.add("flash"); }, 60); }
    });
  }, {nav: "course"});

  /* wide screens: a third column with the chapter's sections and its tasks, each with its state */
  function chapterSide(body, c, staff, user) {
    var side = $("#chside"); if (!side) return;
    var hs = $$(":scope > h2, :scope > section > h2", body);
    hs.forEach(function (h, i) { if (!h.id) h.id = "sec-" + (i + 1); });
    var html = "";
    if (hs.length > 1) html += '<div class="sbk"><b class="sh">בפרק הזה</b><ul>' + hs.map(function (h) {
      return '<li><button type="button" data-jump="' + esc(h.id) + '">' + esc(h.textContent.trim()) + "</button></li>"; }).join("") + "</ul></div>";
    if (c.tasks.length) html += '<div class="sbk"><b class="sh">' + (c.tasks.length === 1 ? "המשימה בפרק" : "המשימות בפרק (" + c.tasks.length + ")") + '</b><ul class="stl">' + c.tasks.map(function (t) {
      return '<li><button type="button" data-jump="task-' + esc(t.id) + '"><span>' + esc(t.title) + "</span>" + ((!staff || user) ? H.taskPill(t.status || null) : "") + "</button></li>"; }).join("") + "</ul></div>";
    if (!html) { side.hidden = true; return; }
    side.innerHTML = html;
    side.addEventListener("click", function (e) {
      var b = e.target.closest("[data-jump]"), el = b && document.getElementById(b.dataset.jump);
      if (el) { el.scrollIntoView({block: "start"}); if (el.classList.contains("task")) el.classList.add("flash"); }
    });
  }

  var traineeNames = {};
  function nameOf(id) { return traineeNames[id] || "הנחפף"; }
  App.rememberTrainee = function (id, name) { traineeNames[id] = name; };
  function cssEsc(s) { return String(s).replace(/["\\]/g, "\\$&"); }

  function readBar(c, user) {
    if (App.me.user.role !== "trainee") return "";
    return '<div class="readbar' + (c.read ? " done" : "") + '" id="readbar"><div><b>' + (c.read ? "הפרק מסומן כנקרא" : "סיימת לקרוא?") + '</b><div class="small">' +
      (c.read ? "אפשר לחזור אליו בכל זמן." : "הסימון מעדכן את ההתקדמות אצל החופף, ומעביר לפרק הבא.") + "</div></div>" +
      '<button type="button" class="btn ' + (c.read ? "" : "pri") + '" id="markread">' + (c.read ? "ביטול הסימון" : "סיימתי לקרוא") + "</button></div>";
  }
  function bindReadBar(v, c) {
    var b = $("#markread"); if (!b) return;
    b.addEventListener("click", function () {
      H.busy(b, true);
      App.post("/api/my/read/" + encodeURIComponent(c.chapter.id), {read: !c.read}).then(function () {
        App.dropOutline();
        if (!c.read && c.next && c.next.locked) { H.toast("הפרק סומן כנקרא. הפרק הבא נפתח אחרי שהחופף מאשר את הבוחן."); App.refresh("#markread"); }
        else if (!c.read && c.next) { H.toast("הפרק סומן כנקרא. הפרק הבא: " + c.next.title); location.hash = "#/ch/" + c.next.id; }
        else App.refresh("#markread");
      }, function (e) { H.busy(b, false); H.fail(e); });
    });
  }
  function pager(c, user) {
    var u = user ? "?user=" + user : "";
    return '<nav class="pn" aria-label="מעבר בין פרקים">' + (c.prev ? '<a href="#/ch/' + esc(c.prev.id) + u + '"><small>הפרק הקודם</small><b>' + esc(c.prev.title) + "</b></a>" : "<span></span>") +
      (c.next ? (c.next.locked && !user ? '<span class="nx locked"><small>הפרק הבא נעול</small><b>' + lockIcon() + esc(c.next.title) + "</b><small>נפתח אחרי שהחופף מאשר את הבוחן</small></span>" :
        '<a class="nx" href="#/ch/' + esc(c.next.id) + u + '"><small>הפרק הבא</small><b>' + esc(c.next.title) + "</b></a>") : "") + "</nav>";
  }
  var progUpd = null;
  function readProgress() {
    var bar = $("#readprog"); if (!bar) return;
    bar.hidden = false;
    /* one listener at a time, even when moving from chapter to chapter */
    if (progUpd) window.removeEventListener("scroll", progUpd);
    function upd() {
      if (!document.getElementById("chbody")) { bar.hidden = true; window.removeEventListener("scroll", upd); progUpd = null; return; }
      var h = document.documentElement.scrollHeight - window.innerHeight;
      bar.firstChild.style.width = (h > 0 ? Math.min(100, 100 * window.scrollY / h) : 0) + "%";
    }
    progUpd = upd;
    window.addEventListener("scroll", upd, {passive: true}); upd();
  }

  /* ---------- task card ---------- */
  /* what kind of work the task is: read and explain, hands-on in the lab, or written on paper */
  var MODE = {readonly: ["read", "קריאה והסבר"], lab: ["lab", "מעבדה"], paper: ["paper", "עבודה כתובה"], exam: ["exam", "בוחן, חלק רשות"], gameday: ["gd", "GameDay"], sanset: ["gd", "GameDay · SANset"]};
  function typeTag(mode) { var m = MODE[mode]; return m ? '<span class="ttype ' + m[0] + '">' + m[1] + "</span>" : ""; }
  function taskCard(t, staff, user) {
    var st = t.status || null;
    var html = '<section class="task st-' + (st || "none") + (t.kind !== "task" ? " gd" : "") + '" id="task-' + esc(t.id) + '" aria-labelledby="tt-' + esc(t.id) + '">' +
      '<div class="th">' + (KIND[t.kind] || typeTag(t.mode)) + H.lvl(t.level) + '<span class="grow"></span>' + ((!staff || user) ? H.taskPill(st) : "") +
      '<span class="tiny muted mono" title="מזהה המשימה">' + esc(t.id) + "</span></div>" +
      '<h3 class="tt" id="tt-' + esc(t.id) + '">' + esc(t.title) + "</h3>" +
      '<div class="tb">' + t.body_html + "</div>" +
      (t.kind === "exam" ? '<div class="alert info"><div class="grow">' + (staff ? "זה בוחן. כשמאשרים את ההגשה, נפתחים לנחפף הפרקים שאחריו עד הבוחן הבא." : "זה בוחן שהחופף בודק. אחרי שהוא מאשר אותו, נפתחים הפרקים הבאים בתוכנית.") + "</div></div>" : "");
    (t.hints || []).forEach(function (h, i) {
      var opened = (t.hints_opened || []).indexOf(i) >= 0;
      html += '<details class="hint" data-hint="' + i + '"><summary>' + esc(h.label) + (opened && (staff || user) ? ' <span class="pill warn nodot" style="margin-inline-start:8px">הנחפף פתח</span>' : "") + "</summary>" + (h.html == null ? '<div class="hbody muted small" data-hbody>הרמז נטען כשפותחים אותו</div>' : h.html) + "</details>";
    });
    if (staff && t.mentor_html) html += '<details class="mentor"><summary>לחופף בלבד: נקודות לבדיקה</summary>' + H.mentorNotes(t.mentor_html) + "</details>";
    html += '<div class="tf">';
    var subs = t.submissions || [];
    if (subs.length) {
      html += '<div class="hist"><span class="muted">הגשות קודמות:</span>' + subs.map(function (s) {
        return '<a href="' + (staff ? "#/review/" : "#/sub/") + s.id + '">' + H.subPill(s.status) + ' <span class="muted tiny">' + H.fmtDate(s.created_at) + "</span></a>";
      }).join("") + "</div>";
    }
    if (staff) {
      if (t.scenario) html += '<div class="row"><a class="btn sm" href="#/gameday?scenario=' + esc(t.scenario) + '">פתיחה במסוף GameDay</a><span class="small muted">לתרחיש הזה יש סקריפט שבירה ושחזור.</span></div>';
      else if (!subs.length) html += '<div class="small muted">' + (user ? "עוד אין הגשות למשימה הזו." : "כאן הנחפף מגיש את התשובה, וההגשה מגיעה אליך לבדיקה.") + "</div>";
    } else if (st === "approved") {
      html += '<div class="row" style="color:var(--ok);font-weight:700">' + H.icon("check").replace("<svg", '<svg style="width:20px;height:20px"') + " המשימה אושרה</div>" +
        (subs.length ? '<div class="small muted">רוצים להוסיף משהו? <a href="#/sub/' + subs[0].id + '">כותבים הערה בהגשה</a>.</div>' : "");
    } else {
      var open = st !== "submitted";
      html += (st === "submitted" ? '<div class="row between"><span class="small muted">ההגשה אצל החופף. אפשר לשלוח גרסה מעודכנת אם צריך.</span><button type="button" class="btn sm" data-reopen>הגשת גרסה מעודכנת</button></div>' : "") +
        (st === "needs_work" ? '<div class="alert warn fixbox" data-fixof="' + subs[0].id + '"><div class="grow"><b>' + (t.kind === "exam" ? "הבוחן לא עבר הפעם." : "החופף ביקש תיקון.") + '</b> <a href="#/sub/' + subs[0].id + '">לכל ההערות והמשוב</a>. אחרי התיקון מגישים כאן גרסה חדשה.<div data-fixnotes></div></div></div>' : "") +
        '<form class="form sub"' + (open ? "" : " hidden") + '><label class="f">התשובה שלך<span class="h">פקודות, פלטים והסבר במילים שלך. הטיוטה נשמרת אוטומטית בדפדפן הזה.</span>' +
        '<textarea class="in" name="body" rows="5" dir="auto" placeholder="מה בדקת, מה מצאת ולמה"></textarea></label>' +
        '<label class="drop">' + H.icon("clip").replace("<svg", '<svg style="width:18px;height:18px"') + '<span>צירוף קבצים: צילומי מסך, פלטים, לוגים (עד 5 קבצים, עד 10 MB כל אחד)</span><input type="file" multiple></label>' +
        '<div class="files" data-files aria-live="polite"></div><div class="row"><button class="btn pri" type="submit">הגשה לחופף</button><span class="small muted" data-saved aria-live="polite"></span></div></form>';
    }
    return html + "</div></section>";
  }

  function bindTask(card, t, staff, user) {
    $$("details.hint", card).forEach(function (d) {
      d.addEventListener("toggle", function () {
        if (!d.open || staff || d.dataset.sent) return;
        d.dataset.sent = 1;
        var i = +d.dataset.hint, body = d.querySelector("[data-hbody]");
        if ((t.hints_opened || []).indexOf(i) >= 0 && !body) return;
        if (body) body.textContent = "טוען את הרמז…";
        App.post("/api/my/task/" + encodeURIComponent(t.id) + "/hint/" + i).then(function (r) {
          if (!t.hints_opened) t.hints_opened = [];
          if (t.hints_opened.indexOf(i) < 0) t.hints_opened.push(i);
          if (body) { var w = document.createElement("div"); w.innerHTML = r.html || ""; body.replaceWith(w); }
        }, function (e) {
          delete d.dataset.sent;
          if (body) body.textContent = "לא הצלחנו לטעון את הרמז. סוגרים ופותחים שוב כדי לנסות שוב.";
          H.fail(e);
        });
      });
    });
    var f = card.querySelector("form.sub"); if (!f) return;
    var re = card.querySelector("[data-reopen]");
    if (re) re.addEventListener("click", function () { f.hidden = false; re.parentElement.remove(); f.querySelector("textarea").focus(); });
    var key = "onb-draft:" + App.me.user.id + ":" + t.id, ta = f.querySelector("textarea"), saved = f.querySelector("[data-saved]");
    try { ta.value = localStorage.getItem(key) || ""; } catch (e) {}
    var fb = card.querySelector("[data-fixof]");
    if (fb) {
      /* the notes still open on the returned answer, right above the form, and a way to start from that answer */
      App.get("/api/submissions/" + fb.dataset.fixof).then(function (s) {
        var open = s.comments.filter(function (c) { return c.quote != null && c.parent_id == null && !c.resolved_at; });
        var last = s.comments.filter(function (c) { return c.kind === "review_needs_work"; }).pop();
        var box = fb.querySelector("[data-fixnotes]");
        box.innerHTML = (last ? '<p class="fixsum" dir="auto">' + esc(last.body) + "</p>" : "") +
          (open.length ? '<ol class="fixlist">' + open.map(function (n) { return '<li><q dir="auto">' + esc(n.quote.length > 90 ? n.quote.slice(0, 90) + "…" : n.quote) + '</q> <span dir="auto">' + esc(n.body) + "</span></li>"; }).join("") + "</ol>" : "") +
          (s.body ? '<button type="button" class="btn sm" data-fromlast>להתחיל מהתשובה הקודמת</button>' : "");
        var fl = box.querySelector("[data-fromlast]");
        if (fl) fl.addEventListener("click", function () {
          if (ta.value.trim() && !confirm("להחליף את מה שכתוב עכשיו בתשובה הקודמת?")) return;
          ta.value = s.body; ta.dispatchEvent(new Event("input")); ta.focus(); H.toast("התשובה הקודמת בטופס. מתקנים ומגישים.");
        });
      }).catch(function () {});
    }
    var started = !!t.status;
    ta.addEventListener("input", H.debounce(function () {
      try { localStorage.setItem(key, ta.value); saved.textContent = "הטיוטה נשמרה"; } catch (e) {}
      if (!started && ta.value.trim()) { started = true; App.post("/api/my/task/" + encodeURIComponent(t.id) + "/start").catch(function () {}); }
    }, 500));
    var files = [], list = f.querySelector("[data-files]"), input = f.querySelector("input[type=file]"), drop = f.querySelector(".drop");
    function draw() {
      list.innerHTML = files.map(function (x, i) { return '<span class="file">' + H.icon("file") + '<b dir="auto">' + esc(x.name) + '</b><span class="muted">' + H.fmtSize(x.size) + '</span><button type="button" aria-label="הסרת ' + esc(x.name) + '" data-rm="' + i + '">×</button></span>'; }).join("");
    }
    function add(fl) {
      if (files.length + fl.length > 5) return H.toast("אפשר לצרף עד 5 קבצים", true);
      H.readFiles(fl, 10).then(function (r) { files = files.concat(r); draw(); }, H.fail);
    }
    input.addEventListener("change", function () { add(input.files); input.value = ""; });
    list.addEventListener("click", function (e) { var b = e.target.closest("[data-rm]"); if (b) { files.splice(+b.dataset.rm, 1); draw(); } });
    ["dragover", "dragenter"].forEach(function (n) { drop.addEventListener(n, function (e) { e.preventDefault(); drop.classList.add("over"); }); });
    ["dragleave", "drop"].forEach(function (n) { drop.addEventListener(n, function () { drop.classList.remove("over"); }); });
    drop.addEventListener("drop", function (e) { e.preventDefault(); if (e.dataTransfer.files.length) add(e.dataTransfer.files); });
    ta.addEventListener("paste", function (e) {
      var items = (e.clipboardData && e.clipboardData.files) || [];
      if (items.length) { e.preventDefault(); add(items); H.toast("הקובץ מהלוח צורף"); }
    });
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!ta.value.trim() && !files.length) { ta.focus(); return H.toast("כותבים תשובה או מצרפים קובץ", true); }
      var b = f.querySelector("[type=submit]"); H.busy(b, true);
      App.post("/api/submissions", {task_id: t.id, body: ta.value, files: files.map(function (x) { return {name: x.name, mime: x.mime, data: x.data}; })}).then(function () {
        try { localStorage.removeItem(key); } catch (e2) {}
        H.toast("ההגשה נשלחה לחופף"); App.dropOutline();
        var back = "#/ch/" + t.chapter_id + "?task=" + encodeURIComponent(t.id);
        if (location.hash === back) App.render(); else location.replace(back);
      }, function (x) { H.busy(b, false); H.fail(x); });
    });
  }

  /* ---------- trainee home: the day view ----------
     One sheet that says what to do now (one primary action) and how far the fibre is lit, then what waits for the
     trainee (the yellow signal), then the topics and the recent feedback. No times anywhere. */
  App.route("/", function (v) {
    if (App.me.user.role !== "trainee") return App.mentorHome(v);
    return Promise.all([App.get("/api/my"), App.get("/api/inbox").catch(function () { return {fixes: [], replies: []}; })]).then(function (r) {
      var d = r[0], box = r[1], p = d.progress, u = App.me.user, first = u.display_name.split(" ")[0];
      var parts = p.parts || [], cur = p.current_part, ci = -1;
      parts.forEach(function (x, i) { if (ci < 0 && x.part === cur) ci = i; });
      var next = d.next, fresh = p.flag === "not_started";
      var now = next ? (next.task ? {k: "המשימה הבאה", t: next.task.title, s: next.title, href: "#/task/" + esc(next.task.id), b: "למשימה הבאה", ic: "pen"} :
        {k: fresh ? "מתחילים כאן" : "ממשיכים לקרוא", t: next.title, s: "", href: "#/ch/" + esc(next.id), b: fresh ? "להתחיל לקרוא" : "להמשיך לקרוא", ic: "book"}) :
        {k: "סיימת את כל התוכנית", t: "כל הפרקים פתוחים לקריאה חוזרת", s: "", href: "#/course", b: "לתוכנית החפיפה", ic: "book"};
      /* an answer sent back for a fix comes before new reading: it is the one next step */
      var fx = box.fixes && box.fixes[0];
      if (fx) now = {k: fx.kind === "exam" ? "הבוחן חזר אליך" : "החופף ביקש תיקון", t: fx.title || fx.task_id, s: "קוראים את ההערות ומגישים גרסה מתוקנת." + (next ? " אחר כך ממשיכים: " + (next.task ? next.task.title : next.title) + "." : ""), href: "#/sub/" + fx.id, b: "לתיקון ההגשה", ic: "pen"};
      var lead = p.flag === "done" ? "סיימת את כל התוכנית. כל הכבוד." :
        fresh ? "מתחילים מהפרק הראשון. בסוף רוב הפרקים יש משימה, והחופף רואה מה הגשת." :
        ci >= 0 ? "עכשיו בנושא " + cur + "." : "";
      /* the dashboard: one main column (the next step, the topics) and one side column (what waits, feedback, numbers) */
      var html = '<div class="wrap tday">';
      /* a live GameDay drill: the symptom waits; no clock on the trainee side */
      d.drills.forEach(function (dr) {
        html += '<a class="fault tdrill" href="#/drill/' + dr.id + '"><span class="pill bad">תרגיל פעיל</span><span class="grow"><b>יש תקלה לחקור</b><span class="small">החופף פתח תרגיל GameDay. לוחצים כדי לראות את התסמין.</span></span><span class="btn sm danger" aria-hidden="true">לתרגיל</span></a>';
      });
      var hero = '<section class="hero today" aria-labelledby="hi">' +
        '<div class="hello"><h1 id="hi">שלום ' + esc(first) + "</h1><p>" + esc(lead) + "</p></div>" +
        '<div class="now"><span class="nowic" aria-hidden="true">' + H.icon(now.ic) + '</span><div class="nowt"><span class="k">' + esc(now.k) + '</span><b>' + esc(now.t) + "</b>" +
        (now.s ? '<span class="s">' + esc(now.s) + "</span>" : "") + '</div><a class="btn pri" href="' + now.href + '">' + esc(now.b) + "</a></div>" +
        '<div class="runwrap"><div class="runhd"><span>' + (ci >= 0 ? "עכשיו בנושא: <b>" + esc(cur) + "</b>" : "ההתקדמות בתוכנית") + '</span><span class="pc"><b>' + p.pct + "%</b> מהתוכנית הושלמו</span></div>" + topicRun(parts, ci) + "</div></section>";

      var feed = '<section class="card tfeed"><div class="hd"><h2>משוב אחרון</h2><a href="#/my">כל ההגשות</a></div>' +
        (d.feedback.length ? '<div class="list">' + d.feedback.map(function (s) {
          return '<a class="li" href="#/sub/' + s.id + '"><span class="grow"><span class="t">' + esc(s.title || s.task_id) + '</span><span class="s">' + H.ago(s.reviewed_at) + "</span></span>" + H.subPillFor(s.status, s.kind === "exam") + "</a>";
        }).join("") + "</div>" : H.emptyState("עוד אין משוב", "אחרי שמגישים משימה, המשוב של החופף יופיע כאן.")) + "</section>";
      var nums = '<section class="card tnums" aria-labelledby="nums-h"><div class="hd"><h2 id="nums-h">במספרים</h2></div><dl class="nums">' +
        num(p.counts.read + "/" + p.counts.chapters, "פרקים נקראו") + num(p.counts.approved + "/" + p.counts.tasks, "משימות אושרו") +
        num(p.counts.submitted, "הגשות אצל החופף") + num(p.counts.needs_work, "משימות לתיקון", p.counts.needs_work ? "sig" : "") + "</dl></section>";
      var waiting = waitingCard(box) || '<section class="card waiting calm"><div class="hd"><h2>מחכה לך</h2></div><p class="small muted" style="margin:0">אין כרגע הערות או תשובות שמחכות לך. ממשיכים בתוכנית.</p></section>';
      var stages = '<section class="card tstages" aria-labelledby="st-h"><div class="hd"><h2 id="st-h">הנושאים</h2><a href="#/course">כל התוכנית</a></div><ol class="stages">' +
        parts.map(function (w, i) {
          var here = i === ci;
          return '<li class="' + (here ? "cur" : "") + (w.complete ? " done" : "") + '"><a class="wk" href="#/course?topic=' + i + '"' + (here ? ' aria-current="step"' : "") + '>' +
            '<span class="no" aria-hidden="true">' + (w.complete ? H.icon("check") : "") + '</span><span class="grow"><span class="t">' + esc(w.part) + (here ? '<span class="here">כאן עכשיו</span>' : w.complete ? '<span class="sr"> (הושלם)</span>' : "") + "</span>" +
            '<span class="d">' + H.plural(w.chapters, "פרק אחד", "פרקים") + (w.tasks ? " · " + H.plural(w.tasks, "משימה אחת", "משימות") : "") + "</span></span>" +
            '<span class="ct"><span>' + w.read + "/" + w.chapters + " נקראו</span><span>" + (w.tasks ? w.approved + "/" + w.tasks + " אושרו" : "") + "</span>" + H.bar(w.pct, "thin") + "</span></a></li>";
        }).join("") + "</ol></section>";
      html += '<div class="tcols"><div class="tmain stack">' + hero + stages + '</div><div class="tside stack">' + waiting + gateRow(d.gate) + feed + nums + "</div></div>";
      v.innerHTML = html + "</div>";
    });
  }, {nav: "home"});
  /* the exam that keeps the next chapters closed */
  function gateRow(g) {
    if (!g) return "";
    var gl = g.locked_chapters === 1 ? "פרק אחד נעול" : g.locked_chapters + " פרקים נעולים";
    return '<div class="alert ' + (g.status === "needs_work" ? "warn" : "info") + ' tgate">' + lockIcon() + '<div class="grow"><b>' + gl + " עד " + (g.parts > 1 ? esc(g.chapter_title) : "הבוחן: " + esc(g.title)) + '</b><div class="small">' +
      (g.parts > 1 ? "יש בו " + g.parts + " חלקים שהחופף צריך לאשר. " + (g.status === "submitted" ? "כל החלקים הוגשו ומחכים לחופף." : "החלק הבא: " + esc(g.title) + ".") + " " : "") +
      (g.status === "submitted" ? (g.parts > 1 ? "אחרי האישור הפרקים נפתחים." : "הבוחן הוגש ומחכה לחופף. אחרי האישור הפרקים נפתחים.") : g.status === "needs_work" ? "החופף החזיר את החלק הזה לתיקון. אחרי תיקון ואישור הפרקים נפתחים." : "מגישים, ואחרי שהחופף מאשר נפתחים הפרקים הבאים.") +
      '</div></div><a class="btn sm" href="#/task/' + esc(g.task_id) + '">לבוחן</a></div>';
  }
  function num(val, label, cls) { return '<div class="' + (cls || "") + '"><dt>' + esc(label) + "</dt><dd>" + esc(val) + "</dd></div>"; }
  /* what waits for the trainee: answers to fix (with the notes still open) and new replies from the mentor */
  function waitingCard(box) {
    if (!box.fixes.length && !box.replies.length) return "";
    var n = box.fixes.length + box.replies.length;
    return '<section class="card waiting"><div class="hd"><h2>מחכה לך</h2><span class="sigcount">' + n + '<span class="sr"> פריטים</span></span></div><div class="list">' +
      box.fixes.map(function (f) {
        return '<a class="li" href="#/sub/' + f.id + '">' + H.pill("bad", f.kind === "exam" ? "לא עבר" : "לתיקון") + '<span class="grow"><span class="t">' + esc(f.title || f.task_id) + '</span><span class="s">' +
          (f.open_notes ? H.plural(f.open_notes, "הערה אחת על התשובה", "הערות על התשובה") + ". " : "") + "קוראים את ההערות ומגישים גרסה מתוקנת.</span></span></a>";
      }).join("") +
      box.replies.slice(0, 6).map(function (x) {
        return '<a class="li" href="#/sub/' + x.id + '">' + H.pill("info", "חדש") + '<span class="grow"><span class="t">' + esc(x.title || x.task_id) + '</span><span class="s">' + H.plural(x.unread, "הודעה חדשה מהחופף", "הודעות חדשות מהחופף") + "</span></span></a>";
      }).join("") + "</div>" + (box.replies.length > 6 ? '<p class="small muted" style="margin:10px 0 0">ועוד ' + (box.replies.length - 6) + ' ב<a href="#/my">ההגשות שלי</a>.</p>' : "") + "</section>";
  }
  App.waitingCard = waitingCard;

  /* the topics as one run: a segment per topic, lit as far as the trainee got; names are in the list below */
  function topicRun(parts, ci) {
    return '<ol class="run" style="--n:' + parts.length + '" aria-label="ההתקדמות לפי נושא">' + parts.map(function (w, i) {
      var here = i === ci;
      return '<li class="' + (w.complete ? "done" : "") + (here ? " cur" : "") + '"><a href="#/course?topic=' + i + '" title="' + esc(w.part) + '"' + (here ? ' aria-current="step"' : "") + '>' +
        '<span class="cab" aria-hidden="true"><i style="width:' + Math.max(0, Math.min(100, w.pct)) + '%"></i></span>' +
        '<span class="sr">' + esc(w.part) + ": " + w.pct + "% הושלמו" + (here ? ", הנושא הנוכחי" : "") + "</span></a></li>";
    }).join("") + "</ol>";
  }
  function stat(val, label, cls) { return '<div class="stat ' + (cls || "") + '" style="box-shadow:none"><span class="v">' + esc(val) + '</span><span class="l">' + esc(label) + "</span></div>"; }
  App.stat = stat;

  /* ---------- my submissions ---------- */
  App.route("/my", function (v) {
    return Promise.all([App.get("/api/submissions"), App.get("/api/inbox").catch(function () { return {fixes: [], replies: []}; })]).then(function (r) {
      var d = r[0], box = r[1];
      /* each task is listed once, by its latest submission; versions it replaced go to the bottom,
         so a returned answer that was already fixed and resent doesn't look like it still waits for a fix */
      var latest = {};
      d.items.forEach(function (s) { if (!latest[s.task_id] || s.id > latest[s.task_id]) latest[s.task_id] = s.id; });
      d.items.forEach(function (s) { s.group = latest[s.task_id] === s.id ? s.status : "older"; });
      var groupsDef = [["pending", "ממתינות לבדיקה"], ["approved", "אושרו"], ["older", "גרסאות קודמות"]];
      var html = '<div class="wrap narrow tmy"><div class="ph"><div><h1>ההגשות שלי</h1><p>כל מה ששלחת לחופף, עם ההערות והמשוב עליו.</p></div></div>' + waitingCard(box);
      var waiting = {};
      box.fixes.forEach(function (f) { waiting[f.id] = 1; }); box.replies.forEach(function (f) { waiting[f.id] = 1; });
      d.items.forEach(function (s) { if (s.group === "needs_work" && !waiting[s.id]) s.group = "fixed_none"; });
      if (d.items.some(function (s) { return s.group === "fixed_none"; })) groupsDef.unshift(["fixed_none", "הוחזרו לתיקון"]);
      if (!d.items.length) html += '<div class="card">' + H.emptyState("עוד לא הגשת כלום", "בסוף רוב הפרקים יש משימה. התשובה נשלחת מתוך הפרק עצמו.") + '<p style="text-align:center"><a class="btn pri" href="#/">להמשיך בחפיפה</a></p></div>';
      groupsDef.forEach(function (g) {
        var items = d.items.filter(function (s) { return s.group === g[0]; });
        if (!items.length) return;
        html += '<section class="card" style="margin-bottom:16px"><div class="hd"><h2>' + g[1] + ' <span class="muted" style="font-weight:500">(' + items.length + ')</span></h2></div><div class="list">' + items.map(function (s) {
          return '<a class="li" href="#/sub/' + s.id + '"><span class="grow"><span class="t">' + esc(s.task.title) + '</span><span class="s">הוגש ' + H.fmtDate(s.created_at) +
            (s.comments.length ? " · " + (s.comments.length === 1 ? "תגובה אחת" : s.comments.length + " תגובות") : "") + (s.files.length ? " · " + (s.files.length === 1 ? "קובץ אחד" : s.files.length + " קבצים") : "") + "</span></span>" +
            (s.unread ? '<span class="newtag">' + H.plural(s.unread, "חדש", "חדשים") + "</span>" : "") + H.subPillFor(s.status, s.task.kind === "exam") + "</a>";
        }).join("") + "</div></section>";
      });
      v.innerHTML = html + "</div>";
    });
  }, {nav: "subs", roles: ["trainee"]});

  App.route("/sub/:id", function (v, p) {
    if (H.isStaff()) { location.replace("#/review/" + p.id); return; }
    return App.get("/api/submissions/" + p.id).then(function (s) {
      var exam = s.task.kind === "exam", latest = !s.versions || s.versions[s.versions.length - 1].id === s.id;
      var fix = s.status === "needs_work" && latest;
      v.innerHTML = '<div class="wrap tsub"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/my">ההגשות שלי</a><span aria-hidden="true">›</span><span>' + esc(s.task.title) + '</span></div>' +
        '<div class="ph"><div><h1>' + esc(s.task.title) + '</h1><p class="row">' + H.subPillFor(s.status, exam) + (s.reviewer ? '<span class="small muted">נבדק על ידי ' + esc(s.reviewer) + " · " + H.fmtDate(s.reviewed_at) + "</span>" : "") + "</p></div>" +
        '<a class="btn" href="#/task/' + esc(s.task.id) + '">למשימה בפרק</a></div>' +
        (fix ? '<div class="alert warn" style="margin-bottom:16px"><div class="grow"><b>' + (exam ? "הבוחן לא עבר הפעם." : "החופף ביקש תיקון.") + "</b> " +
          (s.open_notes ? "יש " + H.plural(s.open_notes, "הערה אחת", "הערות") + " על קטעים בתשובה. אפשר לענות על כל הערה ולסמן מה טופל. " : "") + "אחרי התיקון מגישים גרסה חדשה מהמשימה.</div>" +
          '<a class="btn sm pri" href="#/task/' + esc(s.task.id) + '">לתקן ולהגיש</a></div>' : "") +
        (!latest ? '<div class="alert info" style="margin-bottom:16px"><div class="grow">זו גרסה קודמת של התשובה.</div><a class="btn sm" href="#/sub/' + s.versions[s.versions.length - 1].id + '">לגרסה האחרונה</a></div>' : "") +
        App.subThread(s) +
        '<form class="card form cform" style="margin-top:16px"><label class="f">הודעה לחופף<span class="h">שאלה, הבהרה או עדכון. כדי לענות על הערה מסוימת לוחצים "תשובה" ליד ההערה.</span><textarea class="in" rows="3" dir="auto"></textarea></label>' +
        '<label class="drop small">' + H.icon("clip") + '<span>צירוף קובץ (לא חובה)</span><input type="file" multiple></label><div class="files" data-files></div><div><button class="btn pri" type="submit">שליחה</button></div></form></div>';
      /* wide screens put the notes beside the answer: they span the rows of the conversation */
      var th = v.querySelector(".thread"); if (th) { var nr = Math.max(1, th.children.length - 1); th.style.setProperty("--rows", nr); th.style.setProperty("--span", nr + 1); }
      /* after a reply, a "handled" switch or a message, stay at the same place on the page */
      var back = null;
      v.firstElementChild.addEventListener("click", function (e) {
        var b = e.target.closest("[data-resolve],[data-reply],.rform [type=submit]"), n = b && b.closest("[data-note]");
        if (n) back = "#note-" + n.dataset.note + (b.hasAttribute("data-resolve") ? " [data-resolve]" : " [data-reply]");
      }, true);
      App.commentForm(v, s.id, function () { App.refresh(".cform textarea"); });
      App.bindThread(v, s, {}, function () { App.refresh(back); });
      App.refreshMe().catch(function () {});
      App.readNotes("#/sub/" + s.id);
    });
  }, {nav: "subs"});

  /* ---------- drill (trainee view) ----------
     The symptom and how to work. No clock: the trainee never sees times or durations. */
  App.route("/drill/:id", function (v, p) {
    if (H.isStaff()) return App.drillStaff(v, p);
    return App.get("/api/drills/" + p.id).then(function (d) {
      var live = d.state === "live";
      v.innerHTML = '<div class="wrap narrow tdrillp"><div class="ph"><div><h1>' + esc(d.title) + '</h1><p class="row">' +
        (live ? H.pill("bad", "התקלה פעילה עכשיו") : H.pill("ok", "התרגיל הסתיים")) + '<span class="small muted">תרגיל GameDay</span></p></div></div>' +
        '<section class="card symptom prose" aria-labelledby="sym-h"><h2 id="sym-h">מה רואים</h2>' + H.symptomHtml(d.body_html) + "</section>" +
        '<section class="card how" aria-labelledby="how-h"><h2 id="how-h">איך עובדים</h2><ol class="howto"><li>חוקרים לפי הסדר: שכבה, מערכת, אובייקט.</li><li>מתעדים כל פקודה ומה ראית.</li>' +
        "<li>לא משנים הגדרות במעבדה בלי לתאם עם החופף.</li><li>מגישים את הניתוח במשימה: מה הסיבה, מה הוכיח אותה ומה תיקנת.</li></ol>" +
        '<div class="row"><a class="btn pri" href="#/task/' + esc(d.task_id) + '">להגשת הניתוח</a>' + (d.submission ? H.subPill(d.submission.status) : "") + "</div></section></div>";
      H.enhanceContent(v);
      App.readNotes("#/drill/" + d.id);
    });
  }, {nav: "home"});
})();
