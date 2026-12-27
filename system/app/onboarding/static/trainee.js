/* Course reading (shared by everyone) and the trainee's own pages. */
"use strict";
(function () {
  var H = App.h, esc = H.esc, $ = H.$, $$ = H.$$;
  var KIND = {gameday_hands: '<span class="gdk hands">GameDay · תרגיל lab</span>', gameday_theory: '<span class="gdk theory">תרגול ב-SANset</span>', exam: '<span class="gdk exam">בוחן</span>'};
  /* a chapter the trainee can't open yet: which exam opens it */
  function lockLine(lk) {
    return "נפתח אחרי שעוברים עם החופף את " + (lk.exam_chapter_title || lk.exam_title);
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
  /* one plain status per topic for the trainee: done, now, next, locked until an exam (or nothing).
     parts: progress per topic from the API (read + approved); d: the outline (chapters, reads, locks); nextCh: the chapter of the next step */
  function topicStates(d, parts, cur, nextCh) {
    var gs = groups(d).filter(function (g) { return !g.lib; }), byName = {};
    (parts || []).forEach(function (p) { byName[p.part] = p; });
    var reads = d.reads || [], seenNext = false, seenLock = false, ci = -1;
    gs.forEach(function (g, i) { if (ci < 0 && g.label === cur) ci = i; });
    return gs.map(function (g, i) {
      var p = byName[g.label], n = g.chapters.length, rd = g.chapters.filter(function (c) { return reads.indexOf(c.id) >= 0; }).length;
      var pct = p ? p.pct : H.pct(rd, n), done = p ? p.complete : n > 0 && rd === n;
      var locks = g.chapters.map(function (c) { return d.locked && d.locked[c.id]; }), lk = locks.every(Boolean) ? locks[0] : null;
      var x = {i: i, g: g, p: p, label: g.label, pct: pct, word: "", cls: "", pos: ""};
      if (i === ci) {
        var at = -1; g.chapters.forEach(function (c, k) { if (c.id === nextCh) at = k; });
        x.cls = "cur"; x.word = "עכשיו"; x.pos = "פרק " + (at >= 0 ? at + 1 : Math.min(n, rd + 1)) + " מתוך " + n;
      } else if (done) { x.cls = "done"; x.word = "הושלם"; }
      else if (lk) { x.cls = "lock"; x.lock = lk; x.word = seenLock ? "נעול" : "נעול עד " + (lk.exam_chapter_title || "הבוחן"); seenLock = true; }
      else if (i > ci && !seenNext) { seenNext = true; x.cls = "next"; x.word = "הבא בתור"; }
      else if (pct > 0) { x.word = "התחלת"; }
      return x;
    });
  }
  function topicMark(x) {
    return '<span class="tmk" aria-hidden="true">' + (x.cls === "done" ? H.icon("check") : x.cls === "lock" ? H.icon("lock") : "") + "</span>";
  }
  function topicRow(x, tag, attrs) {
    return "<" + tag + ' class="trow ' + x.cls + '"' + (attrs || "") + ">" + topicMark(x) +
      '<span class="tn">' + esc(x.label) + "</span>" +
      '<span class="tbar">' + (x.pct > 0 || x.cls === "cur" ? H.bar(x.pct, "thin") : "") + "</span>" +
      '<span class="tw">' + esc(x.word) + (x.pos ? '<span class="tpos">' + esc(x.pos) + "</span>" : "") + "</span></" + tag + ">";
  }

  /* a topic on the home page: a card that opens the plan at that topic */
  function topicCard(x) {
    var p = x.p || {}, n = x.g.chapters.length;
    var line = H.plural(n, "פרק אחד", "פרקים") + (p.tasks ? " · " + ((p.approved || 0) + (p.skipped || 0)) + "/" + p.tasks + " משימות" : "");
    return '<a class="trow tcard ' + x.cls + '" href="#/course?topic=' + x.i + '"' + (x.cls === "cur" ? ' aria-current="step"' : "") + ">" +
      '<span class="tno" aria-hidden="true">' + (x.i + 1) + "</span>" + topicMark(x) + '<span class="tn">' + esc(x.label) + "</span>" +
      '<span class="tsub">' + esc(line) + "</span>" +
      '<span class="tbar">' + H.bar(x.pct, "thin") + "</span>" +
      '<span class="tw">' + esc(x.word) + (x.pos ? '<span class="tpos">' + esc(x.pos) + "</span>" : "") + "</span></a>";
  }

  /* ---------- table of contents ---------- */
  function tocHtml(d, current, user) {
    var reads = d.reads || [], statuses = d.status || {}, mine = !H.isStaff();
    return (mine ? '<div class="toctop"><b class="toctn">הנושאים</b><a class="tocall" href="#/course">כל הנושאים</a></div>' : "") + groups(d).map(function (g) {
      var open = g.chapters.some(function (c) { return c.id === current; });
      var done = g.chapters.filter(function (c) { return reads.indexOf(c.id) >= 0; }).length;
      var glock = mine && !g.lib && g.chapters.every(function (c) { return d.locked && d.locked[c.id]; });
      return '<div class="grp' + (open ? " cur" : "") + (glock ? " glock" : "") + '"><button type="button" class="wkh" aria-expanded="' + open + '"><span class="wkt">' + (glock ? lockIcon() : "") + esc(g.label) + (g.descr && !g.lib && !mine ? '<span class="wkd">' + esc(g.descr) + "</span>" : "") + '</span><span class="pp">' +
        (d.reads && !g.lib ? '<span class="sr">נקראו </span>' + done + "/" + g.chapters.length : "") + "</span></button><div" + (open ? "" : " hidden") + ">" +
        g.chapters.map(function (c) {
          var r = reads.indexOf(c.id) >= 0, lk = d.locked && d.locked[c.id];
          /* the trainee sees a locked chapter in the list, but can't open it */
          if (lk && !user) return '<span class="locked" title="' + esc(lockLine(lk)) + '">' + lockIcon() + "<span>" + esc(c.title) + '</span><span class="sr"> (נעול. ' + esc(lockLine(lk)) + ")</span></span>";
          return '<a href="#/ch/' + esc(c.id) + (user ? "?user=" + user : "") + '"' + (c.id === current ? ' aria-current="page"' : "") + ">" +
            (d.reads ? '<span class="ck' + (r ? " y" : "") + '" aria-hidden="true"></span>' + (r ? '<span class="sr">(נקרא) </span>' : "") : "") +
            (lk ? lockIcon() + '<span class="sr">(נעול לנחפף) </span>' : "") + "<span>" + esc(c.title) + "</span>" + (c.tasks ? (chSkipped(d, c) ? skipTag() : d.done ? '<span class="tc n' + (chDone(d, c) >= c.tasks ? " all" : "") + '" title="משימות שאושרו או שהחופף פטר">' + chDone(d, c) + "/" + c.tasks + '<span class="sr"> משימות הושלמו</span></span>' : '<span class="tc">' + taskCount(c) + "</span>") : "") + "</a>";
        }).join("") + "</div></div>";
    }).join("");
  }
  function taskCount(c) { return c.tasks === 1 ? "משימה אחת" : c.tasks + " משימות"; }
  /* "פטור": the mentor let the trainee skip tasks (never the trainee's own choice: there is no such control for them) */
  function skipTag() { return '<span class="pill skip nodot">פטור (החופף)</span>'; }
  function chSkipped(d, c) { return !!(d.skipped && c.tasks && (d.skipped[c.id] || 0) >= c.tasks); }
  function chDone(d, c) { return ((d.done && d.done[c.id]) || 0) + ((d.skipped && d.skipped[c.id]) || 0); }
  function bindToc(root) {
    $$(".wkh", root).forEach(function (b) {
      b.addEventListener("click", function () { var n = b.nextElementSibling; n.hidden = !n.hidden; b.setAttribute("aria-expanded", !n.hidden); });
    });
  }

  /* ---------- course outline ----------
     The topics in order, one row each; a topic opens to its chapters. The trainee's current topic is open. */
  App.route("/course", function (v, p, q) {
    var staff = H.isStaff(), user = staff ? q.user : null;
    return Promise.all([outline(user), user ? App.get("/api/manager/trainee/" + user) : Promise.resolve(null),
      staff ? Promise.resolve(null) : App.get("/api/my").catch(function () { return null; })]).then(function (r) {
      var d = r[0], tr = r[1], my = r[2];
      var reads = d.reads || [], gs = groups(d), lib = gs.filter(function (g) { return g.lib; })[0];
      var nextCh = my && my.next ? (my.next.task ? my.next.task.chapter_id : my.next.id) : null;
      var ts = topicStates(d, my && my.progress.parts, my ? my.progress.current_part : d.current_part, nextCh);
      var want = q.topic != null ? +String(q.topic).replace(/\D/g, "") : null, chs = d.chapters.filter(function (c) { return c.week; }).length;
      var html = '<div class="wrap tcourse"><div class="ph"><div><h1>' + (tr ? "ההתקדמות של " + esc(tr.user.display_name) : "תוכנית החפיפה") + "</h1><p>" +
        (tr ? "הפרקים שהנחפף סימן כנקראו, נושא אחרי נושא. בתוך פרק רואים ליד כל משימה את הסטטוס, ההגשות והרמזים שנפתחו." :
          ts.length + " נושאים, " + chs + " פרקים, לפי הסדר.") + "</p></div>" +
        (tr ? '<a class="btn" href="#/trainee/' + tr.user.id + '">חזרה לכרטיס של ' + esc(tr.user.display_name) + "</a>" : "") + '</div><div class="tplan">';
      function chapterRows(g, lk) {
        return (lk && !tr ? '<p class="tlock">' + lockIcon() + "<span>" + esc(lockLine(lk)) + "</span></p>" : "") + '<div class="list">' + g.chapters.map(function (c) {
          var rd = reads.indexOf(c.id) >= 0, clk = d.locked && d.locked[c.id];
          var sub = staff && c.week ? "שבוע " + c.week + (c.minutes ? " · " + c.minutes + " דק׳ קריאה" : "") : "";
          var tw = c.tasks ? (chSkipped(d, c) ? skipTag() : "") + '<span class="tcw">' + taskCount(c) + "</span>" : "";
          if (clk && !tr) return '<div class="li locked">' + lockIcon() + '<span class="grow"><span class="t">' + esc(c.title) + '<span class="sr"> (נעול)</span></span>' +
            (staff || !lk ? '<span class="s">' + esc(lockLine(clk)) + "</span>" : "") + "</span>" + tw + "</div>";
          return '<a class="li' + (clk ? " locked" : "") + '" href="#/ch/' + esc(c.id) + (tr ? "?user=" + tr.user.id : "") + '"' + (c.id === nextCh ? ' aria-current="step"' : "") + ">" +
            (d.reads ? '<span class="ck lg' + (rd ? " y" : "") + '" aria-hidden="true"></span>' + (rd ? '<span class="sr">נקרא: </span>' : "") : "") +
            (clk ? lockIcon() : "") + '<span class="grow"><span class="t">' + esc(c.title) + "</span>" + (clk || sub ? '<span class="s">' + (clk ? "נעול לנחפף. " + esc(lockLine(clk)) : esc(sub)) + "</span>" : "") + "</span>" + tw + "</a>";
        }).join("") + "</div>";
      }
      function section(x, key, open, body) {
        return '<section class="stagecard topic ' + x.cls + '" id="wk-' + key + '"><h2><button type="button" class="thd" aria-expanded="' + open + '" aria-controls="tb-' + key + '">' +
          topicRow(x, "span") + '<span class="chev" aria-hidden="true"></span></button></h2><div class="tchs" id="tb-' + key + '"' + (open ? "" : " hidden") + ">" + body + "</div></section>";
      }
      ts.forEach(function (x) {
        var open = staff || (want != null ? want === x.i : x.cls === "cur");
        html += section(x, x.g.key, open, chapterRows(x.g, x.lock));
      });
      if (lib) html += section({label: "ספרייה", pct: 0, cls: "lib", word: "חומר עזר", pos: ""}, lib.key, staff, chapterRows(lib, null));
      v.innerHTML = html + "</div></div>";
      $$(".thd", v).forEach(function (b) {
        b.addEventListener("click", function () { var n = document.getElementById(b.getAttribute("aria-controls")); n.hidden = !n.hidden; b.setAttribute("aria-expanded", !n.hidden); });
      });
      /* a topic on the home page opens the plan at that topic */
      var wsec = want != null && document.getElementById("wk-t" + want);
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
      /* an exam chapter, for the trainee: no questions, one card (review the material, then ask the mentor to test you) */
      var exam = !staff && c.exam ? c.exam : null;
      if (exam) c.tasks = c.tasks.filter(function (t) { return !isExamTask(t); });
      var wk = d.weeks.filter(function (w) { return w.ord === ch.week; })[0];
      var tp = groups(d).filter(function (g) { return g.chapters.some(function (x) { return x.id === ch.id; }); })[0];
      var viewing = user ? '<div class="alert info" style="margin:14px 0 0"><div class="grow">צופים בפרק כפי שהוא אצל <b>' + esc(nameOf(user)) + "</b>: ליד כל משימה מופיעים הסטטוס, ההגשות והרמזים שנפתחו.</div>" +
        '<a class="btn sm" href="#/ch/' + esc(ch.id) + '">לצפייה רגילה</a></div>' +
        (c.locked_for_trainee ? '<div class="alert warn" style="margin:10px 0 0"><div class="grow">' + lockIcon() + " הפרק עדיין נעול לנחפף. " + esc(lockLine(c.locked_for_trainee)) + "</div></div>" : "") : "";
      var at = tp ? tp.chapters.map(function (x) { return x.id; }).indexOf(ch.id) : -1, ofN = tp && !tp.lib ? tp.chapters.length : 0;
      var posTxt = ofN ? "פרק " + (at + 1) + " מתוך " + ofN : "";
      var nApproved = c.tasks.filter(function (t) { return t.status === "approved"; }).length;
      var nSkipped = c.tasks.filter(function (t) { return t.status === "skipped"; }).length;
      var view = readerView();
      v.innerHTML = '<div class="reader' + (staff ? "" : " mine") + (view.rail ? " rail" : "") + (view.focus ? " focus" : "") + '"><nav class="toc" id="toc" aria-label="פרקים"><div class="tochd"><b>' + (staff ? "כל הפרקים" : "הפרקים") + '</b><button type="button" class="btn sm" id="tocx">סגירה</button></div>' +
        '<button type="button" class="tocopen" id="tocopen" title="הצגת רשימת הפרקים">' + H.icon("book") + '<span class="sr">הצגת רשימת הפרקים</span></button><div class="tocl">' + tocHtml(d, ch.id, user) + "</div></nav>" +
        '<article class="prose" id="c-' + esc(ch.id) + '">' + (staff ? topTools(c, user, view) : "") + viewing +
        (staff ? '<div class="row between" style="margin-top:10px"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/course' + (user ? "?user=" + user : "") + '">תוכנית החפיפה</a><span aria-hidden="true">›</span><a href="#/course' + (tp && !tp.lib ? "?" + (user ? "user=" + user + "&" : "") + "topic=" + tp.idx : user ? "?user=" + user : "") + '">' + esc(tp && !tp.lib ? tp.label : "ספרייה") + '</a><span aria-hidden="true">›</span><span aria-current="page">' + esc(ch.title) + "</span></div>" +
        '<button type="button" class="btn sm tocbtn" id="tocbtn" aria-expanded="false" aria-controls="toc">כל הפרקים</button></div>' :
        /* trainee: the topic above the title (like the course site), and on a phone one bar that opens the chapter list */
        '<button type="button" class="tocbtn chbar" id="tocbtn" aria-expanded="false" aria-controls="toc">' + H.icon("book") + '<span class="cbt">פרקים</span><span class="cbp">' + esc(tp && !tp.lib ? tp.label : "ספרייה") + (posTxt ? " · " + posTxt : "") + '</span><span class="cbc" aria-hidden="true"></span></button>' + topTools(c, user, view) +
        '<div class="crumbs kicker" role="navigation" aria-label="מיקום"><a href="#/course">תוכנית החפיפה</a><span aria-hidden="true">›</span><a href="#/course' + (tp && !tp.lib ? "?topic=" + tp.idx : "") + '">' + esc(tp && !tp.lib ? tp.label : "ספרייה") + "</a></div>") +
        '<h1 class="chtitle">' + esc(ch.title) + "</h1>" +
        (!staff ? '<div class="chpos">' + (posTxt ? '<span class="mp">' + esc(posTxt) + " בנושא</span>" : "") +
          (c.tasks.length ? '<span class="mp">' + (nApproved ? "אושרו <b>" + nApproved + "</b> מתוך " : "") + (c.tasks.length === 1 ? "משימה אחת" : "<b>" + c.tasks.length + "</b> משימות") + "</span>" : "") +
          (nSkipped ? '<span class="mp">' + (nSkipped === c.tasks.length ? "פטור מכל המשימות בפרק" : "<b>" + nSkipped + "</b> בפטור") + "</span>" : "") +
          (c.read ? H.pill("ok", "נקרא") : "") + "</div>" : '<div class="chmeta">' + (ch.minutes && H.isStaff() ? "<span><b>" + ch.minutes + "</b> דק׳ קריאה</span>" : "") + (c.tasks.length ? "<span>" + (c.tasks.length === 1 ? "<b>משימה אחת</b>" : "<b>" + c.tasks.length + "</b> משימות") + "</span>" : "") +
        (wk && staff ? "<span>" + esc(wk.label) + " · " + esc(wk.descr) + "</span>" : "") + (c.read ? H.pill("ok", "נקרא") : "") + "</div>") +
        '<div class="body" id="chbody">' + ch.html + "</div>" + readBar(c, user) + pager(c, user) + "</article>" +
        '<aside class="chside" id="chside" aria-label="בפרק הזה"></aside></div>' +
        '<button type="button" class="totop" id="totop" hidden title="חזרה לראש הפרק">' + upIcon() + '<span class="sr">חזרה לראש הפרק</span></button>';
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
      if (exam) {
        $$("[data-task]", body).forEach(function (x) { x.remove(); });
        var ew = document.createElement("div");
        ew.innerHTML = examCard(exam, c);
        body.insertBefore(ew.firstChild, body.firstChild);
        bindExam($("#exam"), exam);
      }
      chapterSide(body, c, staff, user);
      if (!staff && App.me.user.role === "trainee") selfCheck(body, ch.id, c.self_marks);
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
      bindView(v, toc);
      readProgress();
      /* a link to a task jumps straight to it (no long animated scroll that could still run after leaving the page) */
      var still = App.stillHere;
      if (q.task && !App.current.refresh) { var tEl = document.getElementById("task-" + q.task); if (tEl) setTimeout(function () { if (still && !still()) return; tEl.scrollIntoView({block: "start"}); tEl.classList.add("flash"); }, 60); }
      /* "continue where you stopped": back to the saved section */
      else if (q.b && !App.current.refresh && blocksOf(body)[+q.b]) {
        /* the exact place: the same block at the same height on the screen */
        var bEl = blocksOf(body)[+q.b], off = +q.o || 0;
        setTimeout(function () { if (still && !still()) return; window.scrollTo({top: Math.max(0, bEl.getBoundingClientRect().top + window.scrollY - readLine() + off), behavior: "instant"}); }, 60);
      }
      else if (q.at && !App.current.refresh) { var aEl = document.getElementById(q.at); if (aEl) setTimeout(function () { if (still && !still()) return; aEl.scrollIntoView({block: "start"}); }, 60); }
      if (!staff && App.me.user.role === "trainee") trackPlace(ch, body, q.at || q.b || "");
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
      return '<li><button type="button" data-jump="task-' + esc(t.id) + '"><span>' + esc(t.title) + "</span>" + (staff ? (user ? H.taskPill(t.status || null) : "") : myState(t.status || null)) + "</button></li>"; }).join("") + "</ul></div>";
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
    return '<div class="readbar' + (c.read ? " done" : "") + '" id="readbar"><div><b>' + (c.read ? "קראת את הפרק" : "סיימת לקרוא את הפרק?") + '</b><div class="small">' +
      (c.read ? "הפרק נספר בהתקדמות של הנושא. אפשר לחזור אליו בכל זמן." : "הסימון נספר בהתקדמות של הנושא, ועוברים לפרק הבא.") + "</div></div>" +
      '<button type="button" class="btn ' + (c.read ? "" : "pri") + '" id="markread">' + (c.read ? "ביטול הסימון" : "קראתי את הפרק") + "</button></div>";
  }
  function bindReadBar(v, c) {
    var b = $("#markread"); if (!b) return;
    b.addEventListener("click", function () {
      H.busy(b, true);
      App.post("/api/my/read/" + encodeURIComponent(c.chapter.id), {read: !c.read}).then(function (r) {
        App.dropOutline();
        /* this was the last thing left in the topic: a calm card in place of the bar, the trainee moves on from it */
        if (!c.read && r && r.topic_done) {
          var rb = $("#readbar"), w = document.createElement("div");
          w.innerHTML = topicDoneCard(r.topic_done, false);
          rb.replaceWith(w.firstChild);
          var td = $("#tdone"); td.setAttribute("tabindex", "-1"); td.scrollIntoView({block: "center"}); td.focus({preventScroll: true});
          c.read = true; markReadInPlace(c.chapter.id);
          return;
        }
        if (!c.read && c.next && c.next.locked) { H.toast("הפרק סומן כנקרא. הפרק הבא נפתח אחרי שעוברים את המבחן עם החופף."); App.refresh("#markread"); }
        else if (!c.read && c.next) { H.toast("הפרק סומן כנקרא. הפרק הבא: " + c.next.title); location.hash = "#/ch/" + c.next.id; }
        else App.refresh("#markread");
      }, function (e) { H.busy(b, false); H.fail(e); });
    });
  }
  /* the chapter was marked read and the page stays: its check in the list, the topic's count and the position line */
  function markReadInPlace(cid) {
    var a = document.querySelector('#toc a[href="#/ch/' + cssEsc(cid) + '"]');
    var ck = a && a.querySelector(".ck");
    if (ck && !ck.classList.contains("y")) {
      ck.classList.add("y");
      var pp = a.closest(".grp") && a.closest(".grp").querySelector(".pp");
      if (pp) pp.innerHTML = pp.innerHTML.replace(/(\d+)\/(\d+)/, function (m, x, n) { return Math.min(+x + 1, +n) + "/" + n; });
    }
    var cp = document.querySelector(".chpos");
    if (cp && !cp.querySelector(".pill")) cp.insertAdjacentHTML("beforeend", H.pill("ok", "נקרא"));
  }
  /* a finished topic: what the trainee can do now (the can-do lines of its chapters, one from each chapter first),
     and the way to the next topic. Calm, no score, no times. `home`: it can be closed (kept in this browser). */
  function topicDoneCard(td, home) {
    var lines = [], k = 0, more = true, all = [];
    td.can.forEach(function (c) { c.lines.forEach(function (l) { all.push(l); }); });
    while (more && lines.length < 6) {
      more = false;
      td.can.forEach(function (c) { if (c.lines[k] != null) { more = true; if (lines.length < 6) lines.push(c.lines[k]); } });
      k++;
    }
    var rest = all.filter(function (l) { return lines.indexOf(l) < 0; });
    var li = function (l) { return "<li>" + esc(l) + "</li>"; };
    var nx = td.next;
    return '<section class="tdone" id="tdone" aria-labelledby="tdone-h"><div class="tdhd">' + '<span class="tdic" aria-hidden="true">' + H.icon("check") + "</span>" +
      '<div><h2 id="tdone-h">סיימת את הנושא ' + esc(td.part) + "</h2>" +
      '<p class="s">' + (td.chapters === 1 ? "קראת את הפרק" : "קראת את כל " + td.chapters + " הפרקים") + (td.tasks ? (td.tasks === 1 ? " ושלחת את המשימה." : " ושלחת את כל " + td.tasks + " המשימות.") : ".") + "</p></div></div>" +
      (lines.length ? '<b class="tdl">מה אתה יודע לעשות עכשיו</b><ul class="tdcan">' + lines.map(li).join("") + "</ul>" +
        (rest.length ? '<details class="tdmore"><summary>' + H.plural(rest.length, "עוד דבר אחד שלמדת בנושא", "דברים נוספים שלמדת בנושא") + "</summary><ul class=\"tdcan\">" + rest.map(li).join("") + "</ul></details>" : "") : "") +
      '<div class="tdact">' + (nx ? (nx.locked ? '<p class="s">' + lockIcon() + " הנושא הבא, " + esc(nx.part) + ", נפתח אחרי שעוברים את המבחן עם החופף.</p>" :
        '<a class="btn' + (home ? "" : " pri") + '" href="#/ch/' + esc(nx.chapter_id) + '">לנושא הבא: ' + esc(nx.part) + "</a>") : '<p class="s">זה היה הנושא האחרון בתוכנית.</p>') +
      (home ? '<button type="button" class="btn ghost" id="tdclose">סגירה</button>' : "") + "</div></section>";
  }
  App.topicDoneCard = topicDoneCard;
  function pager(c, user) {
    var u = user ? "?user=" + user : "";
    return '<nav class="pn" aria-label="מעבר בין פרקים">' + (c.prev ? '<a href="#/ch/' + esc(c.prev.id) + u + '"><small>הפרק הקודם</small><b>' + esc(c.prev.title) + "</b></a>" : "<span></span>") +
      (c.next ? (c.next.locked && !user ? '<span class="nx locked"><small>הפרק הבא נעול</small><b>' + lockIcon() + esc(c.next.title) + "</b><small>נפתח אחרי שעוברים את המבחן</small></span>" :
        '<a class="nx" href="#/ch/' + esc(c.next.id) + u + '"><small>הפרק הבא</small><b>' + esc(c.next.title) + '</b><span class="nxgo" aria-hidden="true">←</span></a>') : "") + "</nav>" +
      (c.prev || c.next ? '<p class="kbdhint">במקלדת: ' + KEY_HINT.replace(/Alt\+([←→])/g, "<kbd>Alt</kbd>+<kbd>$1</kbd>") + "</p>" : "");
  }
  var progUpd = null;
  /* the bar under the header shows how far into this chapter's sheet the reader is; past the middle of the page
     a "back to top" button shows */
  function readProgress() {
    var bar = $("#readprog"); if (!bar) return;
    bar.hidden = false;
    /* one listener at a time, even when moving from chapter to chapter */
    if (progUpd) { window.removeEventListener("scroll", progUpd); window.removeEventListener("resize", progUpd); }
    function upd() {
      var art = document.querySelector(".reader>article");
      if (!art) { bar.hidden = true; window.removeEventListener("scroll", upd); window.removeEventListener("resize", upd); progUpd = null; return; }
      var top = art.getBoundingClientRect().top + window.scrollY - topH(), end = top + art.offsetHeight - window.innerHeight + topH();
      var pct = end > top ? 100 * (window.scrollY - top) / (end - top) : 100;
      bar.firstChild.style.width = Math.max(0, Math.min(100, pct)) + "%";
      var tt = document.getElementById("totop"); if (tt) tt.hidden = window.scrollY < Math.max(900, window.innerHeight * 1.2);
    }
    progUpd = upd;
    window.addEventListener("scroll", upd, {passive: true}); window.addEventListener("resize", upd, {passive: true}); upd();
  }
  function topH() { return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--top")) || 60; }
  function upIcon() { return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>'; }

  /* ---------- the reading view: list beside the sheet, folded to a rail, or reading mode (sheet only).
     Kept per browser. ---------- */
  function readerView() {
    var v = {rail: false, focus: false};
    try { v.rail = localStorage.getItem("onb-reader-rail") === "1"; v.focus = localStorage.getItem("onb-reader-focus") === "1"; } catch (e) {}
    return v;
  }
  function saveView(k, on) { try { localStorage.setItem("onb-reader-" + k, on ? "1" : "0"); } catch (e) {} }
  /* RTL: the next chapter is to the left. Alt+← (or the key on the left, [) goes forward, Alt+→ (or ]) back */
  var KEY_HINT = "Alt+← לפרק הבא · Alt+→ לפרק הקודם";
  function topTools(c, user, view) {
    var u = user ? "?user=" + user : "";
    var prev = c.prev ? '<a class="rtnav prev" rel="prev" href="#/ch/' + esc(c.prev.id) + u + '" title="הפרק הקודם: ' + esc(c.prev.title) + ' (Alt+→)"><span aria-hidden="true">→</span> הקודם</a>' : '<span class="rtnav off" aria-hidden="true"><span>→</span> הקודם</span>';
    var nl = c.next && c.next.locked && !user;
    var next = c.next && !nl ? '<a class="rtnav next" rel="next" href="#/ch/' + esc(c.next.id) + u + '" title="הפרק הבא: ' + esc(c.next.title) + ' (Alt+←)">הבא <span aria-hidden="true">←</span></a>'
      : '<span class="rtnav off"' + (nl ? ' title="הפרק הבא נעול עד שעוברים את המבחן"' : ' aria-hidden="true"') + ">" + (nl ? lockIcon() : "") + 'הבא <span aria-hidden="true">←</span></span>';
    return '<div class="rtools" role="toolbar" aria-label="ניווט בפרק">' +
      '<button type="button" class="rtbtn railbtn" id="railbtn" aria-pressed="' + view.rail + '" title="' + (view.rail ? "הצגת רשימת הפרקים" : "קיפול רשימת הפרקים") + '">' + H.icon("book") + '<span class="rtl">' + (view.rail ? "הצגת הרשימה" : "קיפול הרשימה") + "</span></button>" +
      '<span class="grow"></span><nav class="rtpn" aria-label="פרק קודם והבא">' + prev + next + "</nav>" +
      '<button type="button" class="rtbtn focusbtn" id="focusbtn" aria-pressed="' + view.focus + '" title="מצב קריאה: רק הטקסט, בלי העמודות שבצדדים">' + focusIcon() + '<span class="rtl">' + (view.focus ? "יציאה ממצב קריאה" : "מצב קריאה") + "</span></button></div>";
  }
  function focusIcon() { return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>'; }
  function bindView(v, toc) {
    var rd = $(".reader", v), rb = $("#railbtn"), fb = $("#focusbtn");
    function centre() { var cur = toc.querySelector("[aria-current]"); if (cur) toc.scrollTop += cur.getBoundingClientRect().top - toc.getBoundingClientRect().top - toc.clientHeight / 2 + cur.offsetHeight / 2; }
    function setRail(on) {
      rd.classList.toggle("rail", on); saveView("rail", on);
      rb.setAttribute("aria-pressed", on); rb.title = on ? "הצגת רשימת הפרקים" : "קיפול רשימת הפרקים"; $(".rtl", rb).textContent = on ? "הצגת הרשימה" : "קיפול הרשימה";
      if (!on) centre();
    }
    function setFocus(on) {
      rd.classList.toggle("focus", on); saveView("focus", on);
      fb.setAttribute("aria-pressed", on); $(".rtl", fb).textContent = on ? "יציאה ממצב קריאה" : "מצב קריאה";
      if (!on) centre();
    }
    rb.addEventListener("click", function () { if (rd.classList.contains("focus")) setFocus(false); setRail(!rd.classList.contains("rail")); });
    $("#tocopen").addEventListener("click", function () { if (rd.classList.contains("focus")) setFocus(false); setRail(false); });
    fb.addEventListener("click", function () { setFocus(!rd.classList.contains("focus")); });
    $("#totop").addEventListener("click", function () {
      window.scrollTo({top: 0, behavior: "instant"});
      var h = $(".chtitle", v); if (h) { if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1"); h.focus({preventScroll: true}); }
    });
  }
  /* chapter keys, once for the app: only on a chapter page and never while typing */
  document.addEventListener("keydown", function (e) {
    if (!document.querySelector(".reader .rtools") || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
    var t = e.target, tag = (t && t.tagName) || "";
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (t && t.isContentEditable)) return;
    var dir = null;
    if (e.altKey && e.key === "ArrowLeft") dir = "next";
    else if (e.altKey && e.key === "ArrowRight") dir = "prev";
    else if (!e.altKey && e.code === "BracketLeft") dir = "next";
    else if (!e.altKey && e.code === "BracketRight") dir = "prev";
    else if (!e.altKey && e.key === "Escape" && document.querySelector(".reader.focus") && !document.querySelector(".toc.open")) { e.preventDefault(); $("#focusbtn").click(); return; }
    if (!dir) return;
    var a = document.querySelector('.reader .rtools a[rel="' + dir + '"]');
    e.preventDefault();
    if (a) location.hash = a.getAttribute("href");
    else H.toast(dir === "next" ? (document.querySelector(".reader .rtools .rtnav.off .lockic") ? "הפרק הבא נעול" : "זה הפרק האחרון") : "זה הפרק הראשון");
  });

  /* ---------- "בדוק את עצמך": the answers open freely and nothing is graded. Under each open answer a small
     "עניתי נכון? כן / לא" that only the trainee sees (saved on the server, so it follows them to any PC). A question
     marked "לא" shows "לחזור לזה" on its line and comes back on the review page ("חזרה"). ---------- */
  function scSave(marks) { return App.post("/api/my/selfcheck", {marks: marks}); }
  /* marks an older version kept in this browser: sent once to the server, then removed from here */
  function scMigrate() {
    var key = "onb-sc-" + App.me.user.id, old = null;
    try { old = JSON.parse(localStorage.getItem(key) || "null"); } catch (e) {}
    var list = Object.keys(old || {}).map(function (k) { var p = k.lastIndexOf(":"); return {chapter: k.slice(0, p), i: +k.slice(p + 1), v: old[k]}; })
      .filter(function (m) { return m.chapter && m.i >= 0 && (m.v === "k" || m.v === "n"); }).slice(0, 500);
    if (!list.length) return Promise.resolve();
    return scSave(list).then(function () { try { localStorage.removeItem(key); } catch (e) {} }).catch(function () {});
  }
  function selfCheck(body, cid, marks) {
    marks = marks || {};
    $$("details.sc", body).forEach(function (d, i) {
      var sm = d.querySelector("summary"); if (!sm) return;
      /* the question's text in one box, so the "לחזור לזה" mark sits beside it and never over it */
      var tx = document.createElement("span"); tx.className = "sct";
      while (sm.firstChild) tx.appendChild(sm.firstChild);
      sm.appendChild(tx);
      var back = document.createElement("span"); back.className = "scback"; back.textContent = "לחזור לזה";
      sm.appendChild(back);
      var row = document.createElement("div"); row.className = "scmark"; row.setAttribute("role", "group"); row.setAttribute("aria-label", "עניתי נכון? רק אתה רואה את זה");
      row.innerHTML = '<span class="sck">עניתי נכון?</span><button type="button" class="btn sm" data-sc="k" aria-pressed="false">כן</button>' +
        '<button type="button" class="btn sm" data-sc="n" aria-pressed="false">לא</button><span class="scn">רק אתה רואה את זה. מה שסימנת "לא" יחזור אליך ב<a href="#/practice">חזרה</a>.</span>';
      /* the row is added when the answer is first opened (a closed answer keeps nothing clickable inside) */
      function place() { if (d.open && !row.parentNode) d.appendChild(row); }
      d.addEventListener("toggle", place); place();
      function paint() {
        var v = marks[i] || "";
        back.hidden = v !== "n"; d.classList.toggle("scn-y", v === "n"); d.classList.toggle("scn-k", v === "k");
        $$("button", row).forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.sc === v ? "true" : "false"); });
      }
      $$("button", row).forEach(function (b) {
        b.addEventListener("click", function () {
          var was = marks[i] || "", v = was === b.dataset.sc ? "" : b.dataset.sc;
          marks[i] = v; paint();
          scSave([{chapter: cid, i: i, v: v}]).catch(function (x) { marks[i] = was; paint(); H.fail(x); });
        });
      });
      paint();
    });
  }

  /* ---------- "חזרה": questions from chapters already read, one at a time. First what was marked "לא", then
     questions from all the topics mixed. No score, no count of right answers, no times: a short round and out. ---------- */
  App.route("/practice", function (v, p, q) {
    var part = q.part || "";
    return scMigrate().then(function () { return App.get("/api/my/review" + (part ? "?part=" + encodeURIComponent(part) : "")); }).then(function (d) {
      var items = d.items, at = 0, back = [];
      var pick = d.parts.length > 1 || part ? '<label class="rvpick"><span>נושא</span><select class="in" id="rvpart"><option value="">כל הנושאים</option>' +
        (part && d.parts.indexOf(part) < 0 ? [part] : []).concat(d.parts).map(function (x) { return '<option' + (x === part ? " selected" : "") + ">" + esc(x) + "</option>"; }).join("") + "</select></label>" : "";
      v.innerHTML = '<div class="wrap narrow trv"><div class="ph"><div><h1>חזרה</h1><p>שאלות מפרקים שכבר קראת. עונים בראש או בקול, ורק אז פותחים את התשובה. רק אתה רואה את זה.</p></div>' + pick + '</div><div id="prac"></div></div>';
      var box = $("#prac"), sel = $("#rvpart");
      if (sel) sel.addEventListener("change", function () { location.hash = "#/practice" + (sel.value ? "?part=" + encodeURIComponent(sel.value) : ""); });
      function focus(s) { var e = box.querySelector(s); if (e) { if (!/^(A|BUTTON)$/.test(e.tagName)) e.setAttribute("tabindex", "-1"); e.focus({preventScroll: true}); e.scrollIntoView({block: "nearest"}); } }
      function empty() {
        box.innerHTML = '<div class="card">' + (d.total ? H.emptyState("אין כרגע על מה לחזור", "עברת על כל השאלות של הפרקים שקראת. הן יחזרו בהמשך, ושאלות חדשות נכנסות עם כל פרק שמסמנים כנקרא.") :
          H.emptyState(part ? "עוד אין שאלות בנושא הזה" : "עוד אין שאלות לחזרה", "אחרי שמסמנים פרק כנקרא, השאלות של \"בדוק את עצמך\" שלו נכנסות לכאן.")) + '<p class="rvc"><a class="btn pri" href="#/">להמשיך בחפיפה</a></p></div>';
      }
      function ask(move) {
        var x = items[at];
        box.innerHTML = '<section class="card rvone" aria-labelledby="rvh"><div class="rvtop"><span>' + esc(x.part) + " · " + esc(x.title) + '</span><span class="muted">שאלה ' + (at + 1) + " מתוך " + items.length + "</span></div>" +
          '<h2 id="rvh" dir="auto">' + x.q + "</h2>" + (x.v === "n" ? '<p class="rvn">בפעם הקודמת סימנת שלא ענית נכון.</p>' : "") +
          '<div class="rva prose" id="rva" hidden>' + x.a + '</div><div class="rvact"><button type="button" class="btn pri" id="rvshow">הצגת התשובה</button></div></section>';
        H.enhanceContent(box);
        $("#rvshow").addEventListener("click", function () {
          $("#rva").hidden = false;
          var act = box.querySelector(".rvact");
          act.innerHTML = '<span class="sck">עניתי נכון?</span><button type="button" class="btn" data-v="k">כן</button><button type="button" class="btn" data-v="n">לא</button>' +
            '<a class="rvch" href="#/ch/' + esc(x.chapter) + '">לפרק</a>';
          $$("[data-v]", act).forEach(function (b) {
            b.addEventListener("click", function () {
              H.busy(b, true);
              scSave([{chapter: x.chapter, i: x.i, v: b.dataset.v}]).then(function () {
                if (b.dataset.v === "n" && !back.some(function (c) { return c.chapter === x.chapter; })) back.push(x);
                at++; if (at < items.length) ask(true); else end();
              }, function (e) { H.busy(b, false); H.fail(e); });
            });
          });
          focus("#rva");
        });
        if (move) focus("#rvh");
      }
      function end() {
        box.innerHTML = '<section class="card rvend"><h2 id="rvend">סוף הסבב</h2>' + (back.length ?
          '<p>השאלות שלא ענית עליהן נכון יחזרו אליך כאן. כדאי לקרוא שוב את החלק שלהן בפרק:</p><ul class="rvback">' + back.map(function (x) { return '<li><a href="#/ch/' + esc(x.chapter) + '">' + esc(x.title) + "</a><span dir=\"auto\">" + x.q + "</span></li>"; }).join("") + "</ul>" :
          "<p>ענית נכון על כל השאלות בסבב הזה. הן יחזרו בהמשך, כדי שהחומר יישאר.</p>") +
          '<div class="rvact"><a class="btn pri" href="#/">להמשיך בחפיפה</a>' + (d.more ? '<button type="button" class="btn" id="rvmore">עוד סבב</button>' : "") + "</div></section>";
        var m = $("#rvmore"); if (m) m.addEventListener("click", function () { App.render(); });
        focus("#rvend");
      }
      if (items.length) ask(); else empty();
    });
  }, {nav: "review", roles: ["trainee"]});
  /* the home's way in: only when something is waiting to be reviewed */
  function reviewCard(rv) {
    if (!rv || !rv.due) return "";
    return '<a class="resume rvhome" id="rvhome" href="#/practice"><span class="rsic" aria-hidden="true">' + H.icon("book") + '</span><span class="grow"><span class="k">חזרה קצרה</span><b>' +
      (rv.again ? H.plural(rv.again, "שאלה אחת לחזור עליה", "שאלות לחזור עליהן") : "שאלות מפרקים שכבר קראת") + '</b><span class="s">כמה שאלות מנושאים שונים, אחת אחרי השנייה.</span></span><span class="btn" aria-hidden="true">לחזרה</span></a>';
  }

  /* ---------- where the trainee stopped: the chapter and the section at the top of the screen, saved on the
     server (so "continue" works on any PC) a moment after scrolling stops ---------- */
  var placeUpd = null, placeSent = "";
  /* the reading line: below the header and the sheet's sticky bar (headings land ~100px under the header) */
  function readLine() { return topH() + 120; }
  /* the chapter's text as a flat list of blocks (paragraphs, boxes, tables, task cards), the same on every load */
  function blocksOf(body) { return $$(":scope > *, :scope > section > *", body).filter(function (el) { return el.tagName !== "SECTION"; }); }
  function trackPlace(ch, body, start) {
    if (placeUpd) window.removeEventListener("scroll", placeUpd);
    var still = App.stillHere;
    function here() {
      var line = readLine(), best = null;
      $$(":scope > h2[id], :scope > section > h2[id], :scope > section[id], .task[id]", body).forEach(function (el) {
        if (el.getBoundingClientRect().top <= line) best = el;
      });
      return best;
    }
    function label(el) {
      if (!el) return "";
      var h = el.classList.contains("task") ? el.querySelector(".tt") : el.tagName === "SECTION" ? el.querySelector("h2,h3") : el;
      return h ? h.textContent.trim().slice(0, 120) : "";
    }
    function save() {
      if (still && !still()) { window.removeEventListener("scroll", placeUpd); placeUpd = null; return; }
      var el = here(), a = el ? el.id : "", line = readLine(), bi = -1, off = 0;
      blocksOf(body).forEach(function (b, i) { var t = b.getBoundingClientRect().top; if (t <= line) { bi = i; off = Math.round(line - t); } });
      if (window.scrollY < 40) bi = -1;  /* at the top of the chapter: nothing to come back to inside it */
      off = Math.max(0, Math.min(100000, off));
      var key = ch.id + "#" + a + "#" + bi + "#" + Math.round(off / 60);
      if (key === placeSent) return;
      placeSent = key;
      var lb = label(el), msg = {route: "/ch/" + ch.id, anchor: a, label: lb};
      if (bi >= 0) { msg.block = bi; msg.off = off; }
      App.me.last = {chapter: ch.id, title: ch.title, anchor: a, label: lb, block: bi >= 0 ? bi : null, off: bi >= 0 ? off : null};
      App.post("/api/me/last", msg).catch(function () {});
    }
    placeUpd = H.debounce(save, 900);
    window.addEventListener("scroll", placeUpd, {passive: true});
    /* the first save waits for a jump to a task or a saved section */
    setTimeout(save, start ? 400 : 150);
  }

  /* ---------- the exam of a topic, for the trainee ----------
     No questions here: they are the mentor's. The trainee goes over the topic's chapters and asks the mentor to test
     them (one request for the whole exam). The mentor passes them (the next topic opens) or writes what to go back to. */
  function isExamTask(t) { return t.kind === "exam" || t.mode === "exam"; }
  var EX_ST = {ready: ["", "עוד לא ביקשת"], waiting: ["warn", "מחכה לחופף"], again: ["bad", "לחזור על החומר"], passed: ["ok", "עבר"], skipped: ["skip nodot", "פטור (החופף)"]};
  function examItems(items) {
    return '<ol class="exitems">' + items.map(function (it) {
      return "<li>" + (it.chapter_id ? '<a href="#/ch/' + esc(it.chapter_id) + '" dir="auto">' + esc(it.text) + "</a>" : '<span dir="auto">' + esc(it.text) + "</span>") + "</li>";
    }).join("") + "</ol>";
  }
  App.examItems = examItems;
  function examCard(ex, c) {
    var st = EX_ST[ex.status] || EX_ST.ready, last = ex.requests[0];
    var html = '<section class="excard st-' + ex.status + '" id="exam" aria-labelledby="exam-h"><div class="exhd"><span class="gdk exam">מבחן</span>' + H.pill(st[0], st[1]) + "</div>" +
      '<h2 id="exam-h">מבחן ' + esc(ex.topic || ex.title) + "</h2>" +
      '<p class="exlead">לחזור על החומר של הנושא, וכשמרגישים מוכנים לבקש מהחופף לבחון אותך. במבחן עצמו אין מה להגיש כאן: החופף בוחן אותך, ומסמן עבר או מה לחזור עליו.</p>';
    if (ex.status === "passed") {
      html += '<div class="exstate ok">' + H.icon("check").replace("<svg", '<svg width="22" height="22"') + "<div><b>עברת את המבחן</b><span>הנושא הבא נפתח." + (last && last.decided_at ? " " + H.fmtDate(last.decided_at) : "") + "</span></div>" +
        (c.next ? '<a class="btn pri" href="#/ch/' + esc(c.next.id) + '">לנושא הבא: ' + esc(c.next.title) + "</a>" : "") + "</div>";
    } else if (ex.status === "skipped") {
      html += '<div class="exstate skip"><div><b>החופף פטר אותך מהמבחן</b><span>הנושא הבא נפתח.</span>' +
        (ex.skip && ex.skip.note ? '<q class="exnote" dir="auto">' + esc(ex.skip.note) + "</q>" : "") + "</div>" +
        (c.next ? '<a class="btn pri" href="#/ch/' + esc(c.next.id) + '">לנושא הבא: ' + esc(c.next.title) + "</a>" : "") + "</div>";
    } else if (ex.status === "waiting") {
      html += '<div class="exstate warn"><div><b>הבקשה אצל החופף</b><span>הוא יקבע איתך מועד ויבחן אותך. בינתיים אפשר להמשיך לחזור על החומר.' + (last ? " ביקשת " + H.fmtDate(last.created_at) + "." : "") + "</span>" +
        (last && last.note ? '<q class="exnote" dir="auto">' + esc(last.note) + "</q>" : "") + "</div></div>";
    } else if (ex.status === "again") {
      html += '<div class="exstate bad"><div><b>החופף ביקש לחזור על החומר</b><span>עוברים על הרשימה, וכשמרגישים מוכנים מבקשים מבחן שוב.' + (last && last.decided_at ? " " + H.fmtDate(last.decided_at) : "") + "</span></div></div>" +
        '<div class="exback"><h3>לחזור על</h3>' + examItems(ex.items) + (last && last.comment ? '<p class="excomment" dir="auto">' + esc(last.comment) + "</p>" : "") + "</div>";
    }
    if (ex.review.length) html += '<div class="exrev"><h3>החומר של הנושא</h3><ol class="exch">' + ex.review.map(function (x) {
      return '<li><a href="#/ch/' + esc(x.id) + '">' + esc(x.title) + "</a>" + (x.read ? H.pill("ok", "נקרא") : "") + "</li>"; }).join("") + "</ol>" +
      (ex.status !== "passed" && ex.status !== "skipped" ? '<p class="exprac"><a class="btn" href="#/practice?part=' + encodeURIComponent(c.chapter.part || "") + '">לתרגל את שאלות הנושא</a></p>' : "") + "</div>";
    if (ex.status === "ready" || ex.status === "again") {
      html += '<form class="form exask"><label class="f">הודעה לחופף (לא חובה)<span class="h">למשל מתי נוח לך, או על מה חזרת</span><textarea class="in" name="note" rows="2" dir="auto"></textarea></label>' +
        '<div><button class="btn pri" type="submit">' + (ex.status === "again" ? "לבקש מבחן שוב" : "אני מוכן, לבקש מבחן") + "</button></div></form>";
    }
    var past = ex.requests.filter(function (r) { return r.status !== "pending"; });
    if (past.length && !(past.length === 1 && ex.status !== "ready" && past[0] === last)) {
      html += '<details class="exhist"><summary>ניסיונות קודמים (' + past.length + ")</summary><ol>" + past.map(function (r) {
        return "<li>" + H.pill(r.status === "passed" ? "ok" : "bad", r.status === "passed" ? "עבר" : "לחזור על החומר") + ' <span class="small muted">' + H.fmtDate(r.decided_at) + "</span>" +
          (r.items.length ? examItems(r.items) : "") + "</li>"; }).join("") + "</ol></details>";
    }
    return html + "</section>";
  }
  function bindExam(card, ex) {
    var f = card && card.querySelector("form.exask"); if (!f) return;
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var b = f.querySelector("[type=submit]"); H.busy(b, true);
      App.post("/api/my/exam/" + encodeURIComponent(ex.chapter_id) + "/request", {note: f.elements.note.value}).then(function () {
        H.toast("הבקשה נשלחה לחופף"); App.dropOutline(); App.refreshMe && App.refreshMe().catch(function () {});
        App.refresh("#exam");
      }, function (x) { H.busy(b, false); H.fail(x); });
    });
  }

  /* ---------- task card ---------- */
  /* what kind of work the task is: read and explain, hands-on in the lab, or written on paper */
  var MODE = {readonly: ["read", "קריאה והסבר"], lab: ["lab", "עבודה במעבדה"], paper: ["paper", "עבודה כתובה"], exam: ["exam", "בוחן, חלק רשות"], gameday: ["gd", "GameDay"], sanset: ["gd", "GameDay · SANset"]};
  function typeTag(mode) { var m = MODE[mode]; return m ? '<span class="ttype ' + m[0] + '">' + m[1] + "</span>" : ""; }
  var MY_ST = {submitted: ["warn", "מחכה לבדיקה"], needs_work: ["bad", "צריך תיקון"], approved: ["ok", "אושר"], skipped: ["skip nodot", "פטור (החופף)"]};
  function myState(st) { var x = MY_ST[st] || ["", "עוד לא הגשת"]; return H.pill(x[0] + " mystate", x[1]); }
  var SANSET_WHERE = "פותחים את SANset › Game days › Simulated, ועובדים לבד. לא צריך את החופף.";
  /* bare: only the hints and the answer box (the trainee's drill page shows its own symptom card above them) */
  function taskCard(t, staff, user, bare) {
    var st = t.status || null;
    /* a lab drill starts only when the mentor breaks the lab: until then the trainee sees one line, not the task */
    if (!staff && !bare && t.kind === "gameday_hands" && !st) {
      return '<section class="task st-none gd mine labwait" id="task-' + esc(t.id) + '" aria-labelledby="tt-' + esc(t.id) + '"><div class="th"><span class="gdk hands">תרגיל lab</span></div>' +
        '<h3 class="tt" id="tt-' + esc(t.id) + '">' + esc(t.title) + '</h3><p class="small muted" style="margin:0">החופף מפעיל את התרגיל הזה ב-lab. כשהוא מתחיל, הוא מופיע בדף הבית.</p></section>';
    }
    if (bare) {
      var b = '<section class="task st-' + (st || "none") + ' gd mine bare" id="task-' + esc(t.id) + '" aria-label="רמזים והגשה">';
      t = Object.assign({}, t, {body_html: "", skip: null});
      return b + taskInner(t, staff, user, st);
    }
    var html = '<section class="task st-' + (st || "none") + (t.kind !== "task" ? " gd" : "") + (staff ? "" : " mine") + '" id="task-' + esc(t.id) + '" aria-labelledby="tt-' + esc(t.id) + '">' +
      '<div class="th">' + (KIND[t.kind] || typeTag(t.mode)) + (staff ? H.lvl(t.level) : "") + '<span class="grow"></span>' + (staff ? (user ? H.taskPill(st) : "") +
      '<span class="tiny muted mono" title="מזהה המשימה">' + esc(t.id) + "</span>" : (t.skip && st !== "skipped" ? skipTag() : "") + myState(st)) + "</div>" +
      '<h3 class="tt" id="tt-' + esc(t.id) + '">' + esc(t.title) + "</h3>" +
      (!staff && t.kind === "gameday_theory" ? '<p class="sanwhere">' + esc(SANSET_WHERE) + "</p>" : "") +
      (t.skip ? '<div class="skipnote"><b>' + (staff ? "הנחפף פטור מהמשימה הזו" : "החופף פטר אותך מהמשימה הזו") + "</b><span>" +
        (staff ? "היא נספרת אצלו כגמורה." : "היא נספרת כגמורה בהתקדמות. אפשר עדיין לקרוא אותה, ואם רוצים גם להגיש.") + "</span>" +
        (t.skip.note ? '<q dir="auto">' + esc(t.skip.note) + "</q>" : "") + "</div>" : "") +
      '<div class="tb">' + t.body_html + "</div>";
    return html + taskInner(t, staff, user, st);
  }
  function taskInner(t, staff, user, st) {
    var html = (t.kind === "exam" ? '<div class="alert info"><div class="grow">' + (staff ? "זה בוחן. כשמאשרים את ההגשה, נפתחים לנחפף הפרקים שאחריו עד הבוחן הבא." : "זה בוחן שהחופף בודק. אחרי שהוא מאשר אותו, נפתחים הפרקים הבאים בתוכנית.") + "</div></div>" : "");
    (t.hints || []).forEach(function (h, i) {
      var opened = (t.hints_opened || []).indexOf(i) >= 0;
      html += '<details class="hint" data-hint="' + i + '"><summary>' + esc(h.label) + (opened && (staff || user) ? ' <span class="pill warn nodot" style="margin-inline-start:8px">הנחפף פתח</span>' : "") + "</summary>" + (h.html == null ? '<div class="hbody muted small" data-hbody>הרמז נטען כשפותחים אותו</div>' : h.html) + "</details>";
    });
    if (staff && t.mentor_html) html += '<details class="mentor"><summary>תשובה לחופף</summary>' + H.mentorNotes(t.mentor_html) + "</details>";
    html += '<div class="tf">';
    var subs = t.submissions || [];
    if (subs.length) {
      html += '<div class="hist"><span class="muted">' + (staff ? "הגשות קודמות:" : "ההגשות שלך:") + "</span>" + subs.map(function (s) {
        return '<a href="' + (staff ? "#/review/" : "#/sub/") + s.id + '">' + (!staff && s.status === "pending" ? H.pill("warn", "מחכה לבדיקה") : H.subPill(s.status)) + ' <span class="muted tiny">' + H.fmtDate(s.created_at) + "</span></a>";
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
      html += (st === "submitted" ? '<div class="row between"><span class="small muted">ההגשה אצל החופף. בינתיים ממשיכים לקרוא. כשהוא יענה, זה יופיע בבית.</span><button type="button" class="btn sm" data-reopen>הגשת גרסה מעודכנת</button></div>' : "") +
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
        H.toast("ההגשה נשלחה לחופף. בינתיים אפשר להמשיך לקרוא."); App.dropOutline(); App.refreshMe && App.refreshMe().catch(function () {});
        var back = "#/ch/" + t.chapter_id + "?task=" + encodeURIComponent(t.id);
        if (location.hash === back || card.classList.contains("bare")) App.render(); else location.replace(back);
      }, function (x) { H.busy(b, false); H.fail(x); });
    });
  }

  /* ---------- trainee home ----------
     Calm and in one column: where the trainee is, the one next step, what waits for them (only when something does),
     then the topics with one plain status word each. No times anywhere. */
  App.route("/", function (v) {
    if (App.me.user.role !== "trainee") return App.mentorHome(v);
    return Promise.all([App.get("/api/my"), App.get("/api/inbox").catch(function () { return {fixes: [], replies: []}; }), outline()]).then(function (r) {
      var d = r[0], box = r[1], ol = r[2], p = d.progress, u = App.me.user, first = u.display_name.split(" ")[0];
      var next = d.next, fresh = p.flag === "not_started", cur = p.current_part;
      var nextCh = next ? (next.task ? next.task.chapter_id : next.id) : null;
      var ts = topicStates(ol, p.parts, cur, nextCh), here = ts.filter(function (x) { return x.cls === "cur"; })[0];
      var now;
      var g = d.gate;
      if (!next && g && g.status !== "approved") now = {k: "מחכים לחופף", t: g.chapter_title || g.title, s: "ביקשת מבחן. החופף יקבע איתך מועד ויבחן אותך, ואחרי שעוברים נפתח הנושא הבא.", href: "#/ch/" + esc(g.chapter_id), b: "למבחן"};
      else if (!next) now = {k: "סיימת את כל התוכנית", t: "כל הנושאים הושלמו", s: "כל הפרקים נשארים פתוחים לעיון.", href: "#/course", b: "לתוכנית החפיפה"};
      else if (next.task && next.task.kind === "exam") now = g && g.status === "needs_work" ?
        {k: "הצעד הבא: לחזור על החומר", t: g.chapter_title || next.task.title, s: "החופף כתב מה לחזור עליו. עוברים על הרשימה, ואז מבקשים מבחן שוב.", href: "#/ch/" + esc(next.task.chapter_id), b: "לרשימה"} :
        {k: "הצעד הבא: מבחן", t: (g && g.chapter_title) || next.task.title, s: "חוזרים על החומר של הנושא, וכשמרגישים מוכנים מבקשים מהחופף לבחון אותך.", href: "#/ch/" + esc(next.task.chapter_id), b: "למבחן"};
      else if (next.task && next.task.kind === "gameday_theory") now = {k: "הצעד הבא: תרגול ב-SANset", t: next.task.title, s: SANSET_WHERE, href: "#/task/" + esc(next.task.id), b: "לתרגול"};
      else if (next.task) now = {k: "הצעד הבא: משימה", t: next.task.title, s: "כותבים תשובה ושולחים לחופף. הוא בודק ומחזיר משוב.", href: "#/task/" + esc(next.task.id), b: "למשימה הבאה"};
      else now = {k: fresh ? "הצעד הראשון: לקרוא" : "הצעד הבא: לקרוא", t: next.title, s: fresh ? "מתחילים מהפרק הראשון. בסוף הפרק מסמנים שסיימת, ועוברים לפרק הבא." : "בסוף הפרק מסמנים שסיימת, ועוברים לפרק הבא.", href: "#/ch/" + esc(next.id), b: fresh ? "להתחיל לקרוא" : "להמשיך לקרוא"};
      /* an answer sent back for a fix comes before new reading: it is the one next step */
      var fx = box.fixes && box.fixes[0];
      if (fx) now = {k: fx.kind === "exam" ? "הצעד הבא: הבוחן חזר אליך" : "הצעד הבא: לתקן תשובה", t: fx.title || fx.task_id, s: "החופף השאיר הערות. קוראים אותן, מתקנים ושולחים שוב.", href: "#/sub/" + fx.id, b: "לתיקון ההגשה"};
      var lead = !next && !g ? "סיימת את כל התוכנית." : here ? "עכשיו בנושא " + here.label + ", " + here.pos + "." : "";
      /* a live GameDay drill: the symptom waits; no clock on the trainee side */
      var drills = d.drills.map(function (dr) {
        return '<a class="fault tdrill" href="#/drill/' + dr.id + '"><span class="pill bad">תרגיל פעיל</span><span class="grow"><b>יש תקלה לחקור</b></span><span class="btn sm danger" aria-hidden="true">לתרגיל</span></a>';
      }).join("");
      /* where the trainee stopped reading last time (saved on the server, so on any PC): straight back to that section */
      var last = App.me.last, lq = [];
      if (last && last.anchor) lq.push("at=" + encodeURIComponent(last.anchor));
      if (last && last.block != null) lq.push("b=" + last.block, "o=" + (last.off || 0));
      var lastHref = last && last.chapter ? "#/ch/" + esc(last.chapter) + (lq.length ? "?" + lq.join("&amp;") : "") : "";
      /* stopped in the chapter that is also the next step: one card, that opens at the same section */
      if (last && !fx && next && !next.task && next.id === last.chapter) {
        now = {k: "להמשיך מאיפה שעצרת", t: next.title, s: last.label && last.label !== last.title ? "עצרת ב: " + last.label : now.s, href: lastHref, b: "להמשיך מאיפה שעצרת", resume: true};
        last = null;
      }
      var resume = last && last.chapter ? '<a class="resume" id="resume" href="' + lastHref + '">' +
        '<span class="rsic" aria-hidden="true">' + H.icon("book") + '</span><span class="grow"><span class="k">להמשיך מאיפה שעצרת</span><b>' + esc(last.title) + "</b>" +
        (last.label && last.label !== last.title ? '<span class="s">' + esc(last.label) + "</span>" : "") + '</span><span class="btn" aria-hidden="true">חזרה לאותו מקום</span></a>' : "";
      /* the hero band, like the course site's home: the Block logo, hello, where you are, the next step, and the path map
         with the topics done and the current one lit */
      var html = '<section class="hero today thero" aria-labelledby="hi"><div class="thin"><div class="tlead">' + drills +
        '<div class="tlogo" role="img" aria-label="Block">' + App.BLOCK_LOGO + "</div>" +
        '<div class="hello"><h1 id="hi">שלום ' + esc(first) + "</h1>" + (lead ? "<p>" + esc(lead) + "</p>" : "") + "</div>" +
        '<div class="now"><div class="nowt"><span class="k">' + esc(now.k) + "</span><b>" + esc(now.t) + '</b><span class="s">' + esc(now.s) + "</span></div>" +
        '<a class="btn pri"' + (now.resume ? ' id="resume"' : "") + ' href="' + now.href + '">' + esc(now.b) + "</a></div>" + resume + "</div>" +
        pathMap(ts) + "</div></section>";
      html += '<div class="wrap tday">';
      /* the last topic finished: a calm card until the trainee closes it (kept in this browser) */
      var td = d.topic_done, tdKey = "onb-tdone-" + u.id, tdShut = "";
      try { tdShut = localStorage.getItem(tdKey) || ""; } catch (e) {}
      /* once the trainee has moved on into the next topic, the card has done its job */
      var tdNext = td && td.next && ts.filter(function (x) { return x.label === td.next.part; })[0];
      if (td && tdShut !== td.part && !(tdNext && tdNext.pct > 0)) html += topicDoneCard(td, true);
      /* what waits, without the answer already shown as the next step */
      var exw = (box.exams || []).filter(function (e) { return "#/ch/" + esc(e.chapter_id) !== now.href; });
      html += mentorCard(d.with_mentor || [], d.praise || []);
      html += reviewCard(d.review);
      html += waitingCard(fx ? {fixes: box.fixes.slice(1), replies: box.replies.filter(function (x) { return x.id !== fx.id; }), exams: exw} : {fixes: box.fixes, replies: box.replies, exams: exw});
      /* the topics as cards, like the course site: number, name, how much is done, one status word */
      html += '<section class="tstages" aria-labelledby="st-h"><div class="hd"><h2 id="st-h">הנושאים שלך</h2><a href="#/course">כל הפרקים</a></div><ol class="stages tcards">' +
        ts.map(function (x) { return "<li>" + topicCard(x) + "</li>"; }).join("") + "</ol></section>";
      v.innerHTML = html + "</div>";
      var tc = $("#tdclose");
      if (tc) tc.addEventListener("click", function () {
        try { localStorage.setItem(tdKey, td.part); } catch (e) {}
        $("#tdone").remove(); var h1 = $("#hi"); if (h1) { h1.setAttribute("tabindex", "-1"); h1.focus({preventScroll: true}); }
      });
    });
  }, {nav: "home"});
  /* the path map from the course site's home: the FC path (array → MDS → FI → ESXi → VM) and the IP path
     (PowerFlex → IP → node → pod). Each box opens its topic and shows its state: done, now, locked, or ahead. */
  function pathMap(ts) {
    var by = {}, on = {};
    ts.forEach(function (x) { x.g.chapters.forEach(function (c) { by[c.id] = x; }); });
    function n(ch, x, y, w, h, rx, t, s1, s2) {
      var tp = by[ch], cx = x + w / 2, ty = y + h / 2 + (s2 ? -10 : s1 ? -4 : 5);
      var g = '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + rx + '"/>' +
        (t ? '<text x="' + cx + '" y="' + ty + '" text-anchor="middle">' + esc(t) + "</text>" : "") +
        (s1 ? '<text class="s" x="' + cx + '" y="' + (t ? ty + 19 : y + h / 2 + 5) + '" text-anchor="middle">' + esc(s1) + "</text>" : "") +
        (s2 ? '<text class="s" x="' + cx + '" y="' + (ty + 37) + '" text-anchor="middle">' + esc(s2) + "</text>" : "");
      if (!tp) return '<g class="n">' + g + "</g>";
      if (tp.cls) on[tp.cls] = on[tp.cls] || tp;
      return '<a href="#/course?topic=' + tp.i + '" aria-label="' + esc((t || s1) + ": " + tp.label + (tp.word ? ", " + tp.word : "")) + '"><g class="n ' + (tp.cls || "todo") + '">' + g + "</g></a>";
    }
    var svg = '<svg class="tmap" viewBox="0 0 700 380" role="group" aria-label="מפת הנתיב: איפה כל נושא יושב בדרך מהמערך עד ה-VM והפוד">' +
      '<text class="lane" x="690" y="28" text-anchor="start">Fibre Channel</text>' +
      '<path class="w" d="M590 92H520M430 92H372M282 92H232M132 66H102M132 118H102M216 92V66H132M216 92V118H132"/>' +
      n("virt", 600, 62, 90, 60, 10, "VM", "VMDK / RDM") + n("vmware", 430, 62, 90, 60, 10, "ESXi", "נתיבים, תורים") +
      n("ucs", 282, 62, 90, 60, 10, "FI A/B", "NPV") + n("mds", 142, 62, 90, 60, 10, "MDS", "zoning") +
      n("powermax", 10, 36, 92, 52, 10, "PowerMax", "") + n("ontap", 10, 96, 92, 52, 10, "ONTAP", "") +
      '<text class="lane" x="690" y="218" text-anchor="start">IP / TCP</text>' +
      '<path class="w" d="M590 282H520M430 282H372M222 282H192"/>' +
      n("k8s-basics", 600, 252, 90, 60, 10, "Pod", "PVC / PV") + n("csi", 430, 252, 90, 60, 10, "Node", "CSI + SDC") +
      n("ip-storage", 232, 252, 140, 60, 30, "רשת IP", "data networks") +
      n("powerflex", 10, 236, 182, 92, 10, "PowerFlex", "SDS / PDS על כל nodes", "MDM מחוץ לנתיב") +
      n("pfmp", 10, 338, 182, 34, 8, "", "PFMP: ניהול על Kubernetes") + "</svg>";
    /* the legend names only what the map shows: the topic now and the next one only when they have a box here
       (פתיחה, יסודות, the team's tools and more are not on the path), so "הבא בתור" never points at nothing */
    var leg = [];
    if (on.done) leg.push('<span class="k done">הושלם</span>');
    if (on.cur) leg.push('<span class="k cur">עכשיו: ' + esc(on.cur.label) + "</span>");
    if (on.next) leg.push('<span class="k next">הבא בתור: ' + esc(on.next.label) + "</span>");
    if (on.lock) leg.push('<span class="k lock">נעול</span>');
    return '<figure class="tmapw">' + svg + (leg.length ? '<figcaption class="mleg">' + leg.join("") + "</figcaption>" : "") + "</figure>";
  }
  /* the other side of "מחכה לך": what the mentor approved since the trainee last looked (with his words), and what is
     with him now. Calm, grey; red stays for the next step. */
  function mentorCard(wm, praise) {
    if (!wm.length && !praise.length) return "";
    var html = '<section class="card mentorbox" aria-labelledby="mb-h"><div class="hd"><h2 id="mb-h">' + (praise.length ? "מהחופף" : "אצל החופף") + "</h2></div>";
    if (praise.length) html += '<div class="list">' + praise.map(function (x) {
      var note = x.note && x.note !== "אושר" ? x.note : "";
      return '<a class="li ok" href="#/sub/' + x.id + '"><span class="mbic" aria-hidden="true">' + H.icon("check") + '</span><span class="grow"><span class="t">אושר: ' + esc(x.title || x.task_id) + "</span>" +
        (note ? '<q class="s" dir="auto">' + esc(note.length > 160 ? note.slice(0, 160) + "…" : note) + "</q>" : '<span class="s">החופף אישר את התשובה.</span>') + '</span><span class="act">לקריאה</span></a>';
    }).join("") + "</div>";
    if (wm.length) html += (praise.length ? '<h3 class="mbsub">אצל החופף</h3>' : "") + '<div class="list">' + wm.map(function (x) {
      return x.exam ? '<a class="li" href="#/ch/' + esc(x.chapter_id) + '"><span class="grow"><span class="t">' + esc(x.title) + '</span><span class="s">ביקשת מבחן. החופף יקבע איתך מועד.</span></span>' + H.pill("warn", "מחכה לחופף") + "</a>" :
        '<a class="li" href="#/sub/' + x.id + '"><span class="grow"><span class="t">' + esc(x.title || x.task_id) + '</span><span class="s">התשובה נשלחה. כשהחופף יענה, זה יופיע כאן.</span></span>' + H.pill("warn", "מחכה לבדיקה") + "</a>";
    }).join("") + '</div><p class="small muted mbnote">לא צריך לחכות: ממשיכים לקרוא בינתיים.</p>';
    return html + "</section>";
  }
  /* what waits for the trainee: answers to fix and new replies from the mentor, each with what to do */
  function waitingCard(box) {
    var exams = box.exams || [];
    if (!box.fixes.length && !box.replies.length && !exams.length) return "";
    var n = box.fixes.length + box.replies.length + exams.length;
    function row(href, t, s, act) {
      return '<a class="li" href="' + href + '"><span class="grow"><span class="t">' + esc(t) + '</span><span class="s">' + esc(s) + '</span></span><span class="act">' + esc(act) + "</span></a>";
    }
    return '<section class="card waiting"><div class="hd"><h2>מחכה לך</h2><span class="sigcount">' + n + '<span class="sr"> פריטים</span></span></div><div class="list">' +
      exams.map(function (e) {
        return row("#/ch/" + e.chapter_id, e.title, "החופף ביקש לחזור על החומר" + (e.items ? " (" + H.plural(e.items, "נושא אחד", "נושאים") + ")" : "") + ", ואז לבקש מבחן שוב.", "לרשימה");
      }).join("") +
      box.fixes.map(function (f) {
        return row("#/sub/" + f.id, f.title || f.task_id, (f.kind === "exam" ? "הבוחן לא עבר. " : "החופף ביקש תיקון. ") + (f.open_notes ? H.plural(f.open_notes, "הערה אחת על התשובה.", "הערות על התשובה.") : ""), "לתיקון");
      }).join("") +
      box.replies.slice(0, 6).map(function (x) {
        return row("#/sub/" + x.id, x.title || x.task_id, H.plural(x.unread, "הודעה חדשה מהחופף.", "הודעות חדשות מהחופף."), "לקריאה");
      }).join("") + "</div>" + (box.replies.length > 6 ? '<p class="small muted" style="margin:10px 0 0">ועוד ' + (box.replies.length - 6) + ' ב<a href="#/my">ההגשות שלי</a>.</p>' : "") + "</section>";
  }
  App.waitingCard = waitingCard;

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
      return App.get("/api/task/" + encodeURIComponent(d.task_id)).catch(function () { return null; }).then(function (t) {
        var live = d.state === "live";
        v.innerHTML = '<div class="wrap narrow tdrillp"><div class="ph"><div><h1>' + esc(d.title) + '</h1><p class="row">' +
          (live ? H.pill("bad", "התקלה פעילה עכשיו") : H.pill("ok", "התרגיל הסתיים")) + "</p></div></div>" +
          '<section class="card symptom prose" aria-labelledby="sym-h"><h2 id="sym-h">מה הנחפף רואה</h2>' + App.drillSymptom(d.body_html) + "</section>" +
          (t ? taskCard(t, false, null, true) : "") + "</div>";
        H.enhanceContent(v);
        var card = $(".task.bare", v); if (card) bindTask(card, t, false, null);
        App.readNotes("#/drill/" + d.id);
      });
    });
  }, {nav: "home"});
})();
