/* Manager pages (the one חופף): trainees overview, trainee card, review queue, review, trainee accounts. */
"use strict";
(function () {
  var H = App.h, esc = H.esc, $ = H.$, $$ = H.$$;
  var STAFF = ["admin"];
  var WARN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>';

  /* The fibre run (system/DESIGN.md): the course weeks as one cable route, a segment per week, lit as far as the
     trainee got. The mentor's version also marks the week the plan expects, so "behind" is a visible gap. */
  function fibre(t, big) {
    var done = t.weeks.filter(function (w) { return w.complete; }).length;
    var said = "התקדמות: " + done + " מתוך " + t.weeks.length + " שבועות הושלמו" + (t.current_week ? ", עכשיו בשבוע " + t.current_week : "") + (t.expected_week ? ", לפי התוכנית שבוע " + t.expected_week : "");
    return '<ol class="frun' + (big ? " big" : "") + '" style="--n:' + t.weeks.length + '" ' + (big ? 'role="img" aria-label="' + esc(said) + '"' : 'aria-hidden="true"') + ">" + t.weeks.map(function (w) {
      var cls = (w.complete ? "done" : "") + (w.week === t.current_week ? " cur" : "") + (w.week === t.expected_week ? " exp" : "");
      return '<li class="' + cls + '" title="שבוע ' + w.week + ": " + w.pct + "%" + (w.week === t.expected_week ? " · לפי התוכנית" : "") + '"><span class="cab"><i style="width:' + Math.max(0, Math.min(100, w.pct)) + '%"></i></span>' +
        '<span class="fw">' + w.week + (big ? '<span class="pc">' + w.pct + "%</span>" : "") + "</span></li>";
    }).join("") + "</ol>" + (big ? "" : '<span class="sr">' + esc(said) + "</span>");
  }
  App.mentorFibre = fibre;

  /* ---------- home ---------- */
  App.mentorHome = function (v) {
    return Promise.all([App.get("/api/manager/overview"), App.get("/api/manager/queue"), App.get("/api/activity")]).then(function (r) {
      var o = r[0], q = r[1].items, rep = r[1].replies || [], act = r[2].items, me = App.me.user;
      o.trainees.forEach(function (t) { App.rememberTrainee(t.user.id, t.user.display_name); });
      /* one rule for the tile and for the filter, so the count on the tile is the count in the list */
      function attn(t) { var f = H.progFlag(t); return f === "behind" || f === "idle" || t.pending || t.live_drills; }
      var behind = o.trainees.filter(attn).length, exams = q.filter(function (s) { return s.kind === "exam"; }).length;
      var filter = null; try { filter = sessionStorage.getItem("onb-filter"); } catch (e) {}
      if (["all", "attn"].indexOf(filter) < 0) filter = "all";
      var today = new Date().toLocaleDateString("he-IL", {weekday: "long", day: "numeric", month: "long"});
      /* a modest Block band: the mark, the title, two counts, the one action */
      var waits = q.length + rep.length;
      var html = '<div class="wrap mdash"><section class="mband" aria-labelledby="mh"><span class="mbmark" aria-hidden="true">' + App.BLOCK_MARK + "</span>" +
        '<div class="mbt"><h1 id="mh">הנחפפים</h1><p>' + esc(today) + " · שלום " + esc(me.display_name.split(" ")[0]) + ". מה מחכה לך, ומי צריך עזרה.</p></div>" +
        '<div class="mbn"><span><b>' + o.trainees.length + "</b>נחפפים פעילים</span><span" + (waits ? ' class="w"' : "") + "><b>" + waits + "</b>מחכים לך</span></div>" +
        '<button type="button" class="btn pri" id="addt">הוספת נחפף</button></section>' +
        '<div class="grid g4 readout duty" role="group" aria-label="מה מחכה לך">' +
        tile(o.queue, "הגשות לבדיקה", q.length ? "הישנה ביותר: " + H.ago(q[0].created_at) : "הכל נבדק", "#/reviews", o.queue ? "sig" : "") +
        tile(exams, "בקשות למבחן", exams ? "\"עבר\" פותח לנחפף את הנושא הבא" : "אין מבחן שמחכה", "#/reviews", exams ? "sig" : "") +
        tile(rep.length, "תגובות חדשות", rep.length ? "נחפפים ענו על הערות" : "אין תגובות שלא נקראו", "#/reviews", rep.length ? "sig" : "") +
        tile(behind, "צריכים תשומת לב", "מאחרים, בלי פעילות 3 ימים, מחכים לבדיקה או בתרגיל", behind ? "attn" : null, behind ? "alert" : "") + "</div>" +
        (o.faults ? '<a class="alert bad mfault" href="#/gameday">' + WARN + '<span class="grow"><b>' + (o.faults === 1 ? "תקלה פתוחה אחת במעבדה" : o.faults + " תקלות פתוחות במעבדה") + "</b> · צריך לשחזר לפני סגירת התרגיל.</span><span class=\"go\">ל-GameDay</span></a>" : "") +
        '<section class="mroster"><div class="rhd"><h2>' + (o.trainees.length === 1 ? "נחפף פעיל אחד" : o.trainees.length + " נחפפים פעילים") + '</h2><span class="small muted" id="cnt" aria-live="polite"></span><div class="seg" role="group" aria-label="סינון נחפפים">' +
        segBtn("all", "כולם", filter) + segBtn("attn", "צריכים תשומת לב", filter) + '</div></div><div class="tcards" id="tcards"></div></section>' +
        '<div class="mside"><div class="stack"><section class="card mq"><div class="hd"><h2>ממתין לבדיקה</h2>' + (q.length ? '<a href="#/reviews">הכל (' + q.length + ")</a>" : "") + "</div>" +
        (q.length ? '<div class="list">' + q.slice(0, 6).map(queueItem).join("") + "</div>" : H.emptyState("אין הגשות פתוחות", "כל ההגשות נבדקו.")) + "</section>" +
        (rep.length ? '<section class="card mq"><div class="hd"><h2>תגובות חדשות</h2></div><div class="list">' + rep.slice(0, 5).map(replyItem).join("") + "</div></section>" : "") + "</div>" +
        '<section class="card mfeed"><div class="hd"><h2>מה קרה לאחרונה</h2></div>' + (act.length ? '<div class="list feed">' + act.slice(0, 8).map(function (a) {
          return '<a class="li" href="' + esc(a.link) + '"><span class="grow"><span class="t"><b>' + esc(a.who) + "</b> " + esc(a.text) + '</span></span><span class="when">' + H.ago(a.at) + "</span></a>";
        }).join("") + "</div>" : H.emptyState("עוד אין פעילות", "קריאות, הגשות ומשובים יופיעו כאן.")) + "</section></div></div>";
      v.innerHTML = html;
      function draw(f) {
        try { sessionStorage.setItem("onb-filter", f); } catch (e) {}
        $$(".seg button", v).forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.f === f); });
        var list = o.trainees.filter(function (t) {
          return f === "all" || (f === "attn" && attn(t));
        });
        /* who needs something first: waiting answers, then behind, then the rest by name */
        var rank = function (t) { var g = H.progFlag(t); return (t.pending || t.live_drills ? 0 : g === "behind" ? 1 : g === "idle" ? 2 : 3); };
        list = list.slice().sort(function (x, y) { return rank(x) - rank(y); });
        $("#cnt").textContent = f === "all" ? "" : list.length + " מתוך " + o.trainees.length;
        $("#tcards").innerHTML = list.length ? '<div class="tc-head" aria-hidden="true"><span>נחפף</span><span>נושא ושבוע</span><span>התקדמות לפי שבועות</span><span>מצב</span><span>נעשה</span><span>פעילות אחרונה</span></div>' + list.map(card).join("") : '<div class="card">' + (o.trainees.length ?
          H.emptyState("אין נחפפים בסינון הזה", "") : H.emptyState("עוד אין נחפפים", "מוסיפים נחפף עם שם משתמש וסיסמה, ומעבירים לו אותם.")) + "</div>";
      }
      $$(".seg button", v).forEach(function (b) { b.addEventListener("click", function () { draw(b.dataset.f); }); });
      var at = $("[data-attn]", v);
      if (at) at.addEventListener("click", function () { draw("attn"); $("#tcards").scrollIntoView({behavior: "smooth", block: "start"}); var sb = $('.seg [data-f="attn"]', v); if (sb) sb.focus(); });
      draw(filter);
      $("#addt").addEventListener("click", function () { App.userDialog("trainee"); });
    });
  };
  function segBtn(f, label, cur) { return '<button type="button" data-f="' + f + '" aria-pressed="' + (f === cur) + '">' + label + "</button>"; }
  function tile(v, l, s, href, cls) {
    /* href "attn" makes the tile a button that filters the list below */
    var tag = href === "attn" ? "button" : href ? "a" : "div";
    return "<" + tag + ' class="stat ' + (cls || "") + '"' + (href === "attn" ? ' type="button" data-attn' : href ? ' href="' + href + '"' : "") + '><span class="v">' + esc(v) + '</span><span class="l">' + esc(l) + '</span><span class="s">' + esc(s || "") + "</span></" + tag + ">";
  }
  function startLine(t, u) {
    if (t.flag === "done") return "סיים את התוכנית";
    if (!t.last_activity) return u.start_date ? (t.expected_week > 1 ? "היה אמור להתחיל ב-" : t.expected_week ? "התחלה: " : "התחלה מתוכננת: ") + H.fmtDate(new Date(u.start_date + "T00:00:00").getTime() / 1000, false) : "עוד לא נקבע תאריך התחלה";
    return t.current_week ? "בשבוע " + t.current_week + (t.expected_week && t.expected_week !== t.current_week ? " · לפי התוכנית שבוע " + t.expected_week : " · בקצב התוכנית") : "";
  }
  function card(t) {
    var u = t.user, ex = t.exams || {}, c = t.counts;
    var marks = H.flagPill(H.progFlag(t)) + (t.pending ? '<span class="sigtag">' + t.pending + " לבדיקה</span>" : "") + (ex.waiting ? '<span class="gdk exam">' + (ex.waiting === 1 ? "מבקש מבחן" : ex.waiting + " מבחנים מחכים") + "</span>" : "") +
      (t.live_drills ? H.pill("bad", "בתרגיל") : "");
    var gap = t.current_week && t.expected_week && t.current_week < t.expected_week;
    var stage = t.flag === "done" ? "<b>סיים</b>" : t.current_week ? "<b>" + esc(t.current_part || "") + "</b>" : "<b>לא התחיל</b>";
    stage += '<span class="' + (gap ? "behind" : "") + '">' + (t.current_week && t.flag !== "done" ? "שבוע " + t.current_week + " · " : "") + (t.expected_week ? "תוכנית: שבוע " + t.expected_week : "אין תאריך התחלה") + "</span>";
    return '<a class="tcard" href="#/trainee/' + u.id + '"><span class="tc-id">' + H.avatar(u.display_name, true) + '<span class="grow"><span class="nm">' + esc(u.display_name) + '</span><span class="sub">' + esc(startLine(t, u)) + "</span></span></span>" +
      '<span class="tc-stage" data-h="נושא ושבוע">' + stage + "</span>" +
      '<span class="tc-run" data-h="התקדמות">' + fibre(t) + '<span class="tc-pct">' + (t.pct || 0) + "%</span></span>" +
      '<span class="tc-marks" data-h="מצב">' + marks + "</span>" +
      '<span class="nums" data-h="נעשה"><span><b>' + c.read + "</b>/" + c.chapters + " פרקים</span><span><b>" + c.approved + "</b>/" + c.tasks + " אושרו</span>" +
      (c.needs_work ? '<span class="nw"><b>' + c.needs_work + "</b> לתיקון</span>" : "") + (ex.total ? "<span><b>" + ex.passed + "/" + ex.total + "</b> חלקי מבחן</span>" : "") + "</span>" +
      '<span class="when" data-h="פעילות">' + (t.last_activity ? "פעיל " + H.ago(t.last_activity) : "בלי פעילות") + "</span></a>";
  }
  function age(ts) { return Date.now() / 1000 - ts > 2 * 86400; }
  function queueItem(s) {
    return '<a class="li' + (s.kind === "exam" ? " isexam" : "") + '" href="' + esc(qHref(s)) + '">' + H.avatar(s.trainee, true) + '<span class="grow"><span class="t">' + esc(s.title || s.task_id) + '</span><span class="s">' + esc(s.trainee) +
      ' · <span class="' + (age(s.created_at) ? "old" : "") + '">' + H.ago(s.created_at) + "</span>" + (s.files ? " · " + (s.files === 1 ? "קובץ אחד" : s.files + " קבצים") : "") + "</span></span>" + (s.kind === "exam" ? examPill() : H.lvl(s.level || 1)) + "</a>";
  }
  function replyItem(r) {
    return '<a class="li" href="#/review/' + r.id + '">' + H.avatar(r.trainee, true) + '<span class="grow"><span class="t">' + esc(r.title || r.task_id) + '</span><span class="s">' + esc(r.trainee) + " · " + H.plural(r.unread, "תגובה חדשה", "תגובות חדשות") + "</span></span>" +
      '<span class="sigtag">חדש</span></a>';
  }
  function examPill() { return '<span class="gdk exam">מבחן</span>';
  }
  /* a queue item: a submission (#/review/id) or an exam request (#/exam/trainee/chapter) */
  function qHref(s) { return s.href || "#/review/" + s.id; }

  /* ---------- trainee card ---------- */
  App.route("/trainee/:id", function (v, p) {
    return App.get("/api/manager/trainee/" + p.id).then(function (d) {
      var u = d.user, pr = d.progress;
      App.rememberTrainee(u.id, u.display_name);
      var waiting = d.submissions.filter(function (s) { return s.status === "pending"; });
      var exWait = (d.exam_topics || []).filter(function (e) { return e.pending; });
      var subLi = function (s) {
        return '<a class="li" href="#/review/' + s.id + '">' + (s.kind === "exam" ? examPill() : H.lvl(s.level || 1)) + '<span class="grow"><span class="t">' + esc(s.title || s.task_id) + '</span><span class="s">' + H.fmtDate(s.created_at) + (s.score ? " · ציון " + s.score + " מתוך 5" : "") + "</span></span>" + H.subPillFor(s.status, s.kind === "exam") + "</a>";
      };
      var html = '<div class="wrap mtrainee"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/">הנחפפים</a><span aria-hidden="true">›</span><span>' + esc(u.display_name) + "</span></div>" +
        '<section class="card thead"><div class="row thid">' + H.avatar(u.display_name, true, true) +
        '<div class="grow"><h1>' + esc(u.display_name) + '</h1><div class="row small muted"><span class="mono">' + esc(u.username) + "</span>" +
        H.flagPill(H.progFlag(pr)) + "<span>כניסה אחרונה: " + H.ago(u.last_seen) + "</span><span>פעילות אחרונה: " + H.ago(pr.last_activity) + "</span></div></div>" +
        '<div class="row tacts"><a class="btn" href="#/course?user=' + u.id + '">התוכנית של הנחפף</a><button type="button" class="btn" id="mkdrill">תרגיל GameDay חדש</button>' +
        '<button type="button" class="btn ghost" id="reset">סיסמה חדשה</button></div></div>' +
        '<div class="trun">' + fibre(pr, true) + '<div class="legend small muted"><span><i class="lg-cur"></i>איפה הנחפף עכשיו</span><span><i class="lg-exp"></i>השבוע לפי התוכנית</span><span class="pct">' + pr.pct + "% מהתוכנית</span></div></div>" +
        '<div class="grid g4 readout">' +
        App.stat(pr.current_week ? "שבוע " + pr.current_week : pr.flag === "done" ? "סיים" : "לא התחיל", "איפה עומד") + App.stat(pr.expected_week ? "שבוע " + pr.expected_week : "לא נקבע", "לפי התוכנית") +
        App.stat(pr.counts.approved + "/" + pr.counts.tasks, "משימות אושרו" + (pr.counts.skipped ? " · " + pr.counts.skipped + " פטור" : "")) + App.stat(pr.counts.read + "/" + pr.counts.chapters, "פרקים נקראו") + "</div></section>" +
        '<div class="grid side"><div class="stack">' +
        (waiting.length + exWait.length ? '<section class="card twait"><div class="hd"><h2>מחכה לבדיקה שלך <span class="sigtag">' + (waiting.length + exWait.length) + '</span></h2></div><div class="list">' +
          exWait.map(function (e) { return '<a class="li" href="#/exam/' + u.id + "/" + esc(e.chapter_id) + '">' + examPill() + '<span class="grow"><span class="t">' + esc(e.title) + '</span><span class="s">בקשה למבחן' + (e.last ? " · " + H.fmtDate(e.last.created_at) : "") + "</span></span>" + H.pill("warn", "ביקש מבחן") + "</a>"; }).join("") +
          waiting.map(subLi).join("") + "</div></section>" : "") +
        '<section class="card"><div class="tabs" role="tablist" aria-label="פעילות הנחפף">' + tab("subs", "הגשות", d.submissions.length, true) + tab("reads", "קריאה", d.reads.length) + tab("hints", "רמזים שנפתחו", d.hints.length) + tab("drills", "תרגילים", d.drills.length) + "</div>" +
        '<div data-pane="subs">' + (d.submissions.length ? '<div class="list">' + d.submissions.map(subLi).join("") + "</div>" : H.emptyState("עוד אין הגשות", "")) + "</div>" +
        '<div data-pane="reads" hidden>' + (d.reads.length ? '<div class="list">' + d.reads.map(function (x) { return '<a class="li" href="#/ch/' + esc(x.chapter_id) + "?user=" + u.id + '"><span class="grow"><span class="t">' + esc(x.title) + '</span></span><span class="when">' + H.ago(x.read_at) + "</span></a>"; }).join("") + "</div>" : H.emptyState("עוד לא סימן פרקים כנקראו", "")) + "</div>" +
        '<div data-pane="hints" hidden>' + (d.hints.length ? '<div class="list">' + d.hints.map(function (x) { return '<a class="li" href="#/task/' + esc(x.task_id) + "?user=" + u.id + '"><span class="grow"><span class="t">' + esc(x.title || x.task_id) + '</span><span class="s">רמז מספר ' + (x.hint_no + 1) + '</span></span><span class="when">' + H.ago(x.opened_at) + "</span></a>"; }).join("") + "</div>" : H.emptyState("לא נפתחו רמזים", "")) + "</div>" +
        '<div data-pane="drills" hidden>' + (d.drills.length ? '<div class="list">' + d.drills.map(function (x) { return '<a class="li" href="#/drill/' + x.id + '"><span class="grow"><span class="t">' + esc(x.title || x.task_id) + '</span><span class="s">' + H.fmtDate(x.created_at) + "</span></span>" + App.drillPill(x.state) + "</a>"; }).join("") + "</div>" : H.emptyState("עוד לא היו תרגילים", "")) + "</div></section>" +
        planCard(d) +
        '<section class="card"><div class="hd"><h2>לפי שבוע</h2></div><div class="tblwrap" style="box-shadow:none"><table class="tbl wtbl"><thead><tr><th scope="col">שבוע</th><th scope="col">נושא</th><th scope="col" style="width:22%">התקדמות</th><th scope="col" class="num">פרקים</th><th scope="col" class="num">משימות</th></tr></thead><tbody>' +
        pr.weeks.map(function (w) {
          return "<tr" + (w.week === pr.current_week ? ' class="cur"' : "") + "><td><b>" + w.week + "</b>" + (w.week === pr.expected_week ? ' <span class="pill nodot planw">לפי התוכנית</span>' : "") + "</td><td>" + esc(w.descr) +
            "</td><td>" + H.bar(w.pct, w.complete ? "mint" : "") + '</td><td class="num">' + w.read + "/" + w.chapters + '</td><td class="num">' + w.approved + "/" + w.tasks +
            (w.submitted ? '<span class="tiny wsub">' + (w.submitted === 1 ? "אחת ממתינה" : w.submitted + " ממתינות") + " לבדיקה</span>" : "") + "</td></tr>";
        }).join("") + "</tbody></table></div></section></div>" +
        '<aside class="stack"><form class="card form" id="tform"><h2 style="margin:0">פרטי החפיפה</h2>' +
        '<label class="f">תאריך התחלה<span class="h">לפיו מחושב באיזה שבוע הנחפף אמור להיות</span><input class="in" type="date" name="start_date" value="' + esc(u.start_date || "") + '"></label>' +
        '<label class="f">הערות של החופף<span class="h">הנחפף לא רואה את זה</span><textarea class="in" name="note" rows="8" dir="auto" placeholder="חוזקות, מה לחזק, מה סוכם">' + esc(u.note || "") + "</textarea></label>" +
        '<div><button class="btn pri" type="submit">שמירה</button></div></form>' + examsCard(d, u) + "</aside></div></div>";
      v.innerHTML = html;
      H.bindTabs(v);
      $("#tform").addEventListener("submit", function (e) {
        e.preventDefault(); var f = e.target, b = f.querySelector("button"); H.busy(b, true);
        App.patch("/api/manager/trainee/" + u.id, {start_date: f.elements.start_date.value || null, note: f.elements.note.value})
          .then(function () { H.toast("פרטי החפיפה נשמרו"); App.refresh("#tform [type=submit]"); }, function (x) { H.busy(b, false); H.fail(x); });
      });
      $("#reset").addEventListener("click", function () { App.resetPassword(u); });
      $("#mkdrill").addEventListener("click", function () { App.drillDialog(u.id); });
      bindPlan(v, d);
    });
  }, {nav: "home", roles: STAFF});

  /* ---------- skips ("פטור"): the mentor lets this trainee skip a task, an exam part or a whole chapter's tasks ----------
     The plan's tasks by topic and chapter, each with its status and one quiet action. A skipped task counts as done for
     the trainee, a skipped exam opens the next topic. Only the mentor has these actions; the server enforces it. */
  var planOpen = {};  /* topics the mentor opened, per trainee, kept across a refresh */
  function hasKey(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function skipTag(sk) { return '<span class="pill skip nodot"' + (sk && sk.note ? ' title="' + esc(sk.note) + '"' : "") + ">פטור</span>"; }
  function planCard(d) {
    var plan = d.plan || [];
    if (!plan.length) return "";
    var topics = [], open = planOpen[d.user.id] || {}, cur = d.progress.current_part, nSkip = 0;
    plan.forEach(function (c) {
      if (!topics.length || topics[topics.length - 1].part !== c.part) topics.push({part: c.part, chapters: []});
      topics[topics.length - 1].chapters.push(c);
      c.tasks.forEach(function (t) { if (t.skip) nSkip++; });
    });
    return '<section class="card mplan" id="mplan"><div class="hd"><h2>משימות ופטורים</h2><span class="small muted">' +
      (nSkip ? H.plural(nSkip, "משימה אחת בפטור", "משימות בפטור") : "אפשר לפטור את הנחפף ממשימה, ממבחן או מכל המשימות בפרק") + "</span></div>" +
      topics.map(function (T) {
        var all = 0, sk = 0;
        T.chapters.forEach(function (c) { c.tasks.forEach(function (t) { all++; if (t.skip) sk++; }); });
        var isOpen = hasKey(open, T.part) ? open[T.part] : T.part === cur;
        return '<details class="mptopic" data-part="' + esc(T.part) + '"' + (isOpen ? " open" : "") + '><summary><span class="grow">' + esc(T.part || "ללא נושא") + '</span><span class="small muted">' +
          H.plural(all, "משימה אחת", "משימות") + (sk ? " · " + sk + " פטור" : "") + "</span></summary>" +
          T.chapters.map(function (c) {
            var allSk = c.tasks.every(function (t) { return t.skip || t.status === "approved"; }), anySk = c.tasks.some(function (t) { return t.skip; });
            return '<div class="mpch" data-ch="' + esc(c.id) + '"><div class="mpchh"><a href="#/ch/' + esc(c.id) + "?user=" + d.user.id + '" class="grow">' + esc(c.title) + "</a>" +
              (anySk ? '<button type="button" class="btn sm ghost" data-unskipch="' + esc(c.id) + '">בטל פטור לפרק</button>' : "") +
              (allSk ? "" : '<button type="button" class="btn sm ghost" data-skipch="' + esc(c.id) + '">פטור מכל המשימות בפרק</button>') + "</div>" +
              '<ul class="mptasks">' + c.tasks.map(function (t) {
                return '<li data-task="' + esc(t.id) + '"' + (t.skip ? ' class="skipped"' : "") + ">" + (t.exam ? examPill() : H.lvl(t.level || 1)) +
                  '<span class="grow"><span class="t">' + esc(t.title) + "</span>" + (t.skip && t.skip.note ? '<span class="s" dir="auto">' + esc(t.skip.note) + "</span>" : "") + "</span>" +
                  (t.skip ? skipTag(t.skip) + (t.status !== "skipped" ? H.taskPill(t.status) : "") : H.taskPill(t.status)) +
                  (t.skip ? '<button type="button" class="btn sm ghost" data-unskip="' + esc(t.id) + '">בטל פטור</button>'
                    : t.status === "approved" ? "" : '<button type="button" class="btn sm ghost" data-skip="' + esc(t.id) + '">פטור</button>') + "</li>";
              }).join("") + "</ul></div>";
          }).join("") + "</details>";
      }).join("") + "</section>";
  }
  function bindPlan(v, d) {
    var card = $("#mplan", v); if (!card) return;
    var uid = d.user.id, name = d.user.display_name, byId = {}, chs = {};
    d.plan.forEach(function (c) { chs[c.id] = c; c.tasks.forEach(function (t) { byId[t.id] = t; }); });
    $$("details.mptopic", card).forEach(function (x) {
      x.addEventListener("toggle", function () { (planOpen[uid] = planOpen[uid] || {})[x.dataset.part] = x.open; });
    });
    card.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      if (b.dataset.skip) {
        var t = byId[b.dataset.skip];
        skipDialog(uid, name, {task_ids: [t.id]}, "פטור מ״" + t.title + "״", t.exam ?
          "החלק הזה של המבחן ייחשב כעבר. כשכל החלקים החובה עברו או בפטור, הנושא הבא נפתח לנחפף." :
          "המשימה תיחשב כגמורה בהתקדמות ולא תוצע לנחפף כצעד הבא. הוא עדיין יכול לפתוח ולהגיש אותה.", '[data-task="' + t.id + '"] button');
      } else if (b.dataset.skipch) {
        var c = chs[b.dataset.skipch], left = c.tasks.filter(function (x) { return !x.skip; }), ex = left.some(function (x) { return x.exam; });
        skipDialog(uid, name, {chapter_id: c.id}, "פטור מכל המשימות בפרק", "״" + c.title + "״: " + H.plural(left.length, "משימה אחת תיחשב כגמורה", "משימות ייחשבו כגמורות") +
          " אצל " + name + "." + (ex ? " יש בפרק מבחן: הוא ייחשב כעבר, והנושא הבא ייפתח." : ""), '[data-ch="' + c.id + '"] button');
      } else if (b.dataset.unskip || b.dataset.unskipch) {
        H.busy(b, true);
        var body = b.dataset.unskip ? {task_ids: [b.dataset.unskip]} : {chapter_id: b.dataset.unskipch};
        App.post("/api/manager/trainee/" + uid + "/unskip", body).then(function () {
          H.toast("הפטור בוטל");
          App.refresh(b.dataset.unskip ? '[data-task="' + b.dataset.unskip + '"] button' : '[data-ch="' + b.dataset.unskipch + '"] button');
        }, function (x) { H.busy(b, false); H.fail(x); });
      }
    });
  }
  /* the confirm, in the app's own dialog, with an optional note the trainee reads */
  function skipDialog(uid, name, body, title, text, focusSel) {
    var md = H.modal("<h2>" + esc(title) + '</h2><p class="muted" style="margin-top:0">' + esc(text) + '</p><form class="form" id="skf">' +
      '<label class="f">הערה לנחפף (לא חובה)<span class="h">' + esc(name) + ' יראה אותה ליד המשימה</span><textarea class="in" name="note" rows="2" maxlength="1000" dir="auto" placeholder="למשל: עשית את זה בעבודה הקודמת"></textarea></label>' +
      '<div class="alert bad" id="skerr" hidden></div><div class="acts"><button type="button" class="btn" data-close>ביטול</button><button class="btn pri" type="submit">פטור</button></div></form>');
    var f = md.el.querySelector("#skf");
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var b = f.querySelector("[type=submit]"); H.busy(b, true);
      body.note = f.elements.note.value;
      App.post("/api/manager/trainee/" + uid + "/skip", body).then(function () {
        md.close(); H.toast("נשמר: " + name + " פטור"); App.refresh(focusSel);
      }, function (x) { H.busy(b, false); var er = md.el.querySelector("#skerr"); er.hidden = false; er.textContent = x.message || "השמירה נכשלה"; });
    });
  }

  /* the exams (בחנים) this trainee must pass; each one not yet approved keeps the chapters after it closed */
  var EXAM_PILL = {passed: ["ok", "עבר"], skipped: ["skip nodot", "פטור"], waiting: ["warn", "ביקש מבחן"], again: ["bad", "חוזר על החומר"], ready: ["", "עוד לא ביקש"]};
  function examsCard(d, u) {
    var ts = d.exam_topics || [];
    if (!ts.length) return "";
    var passed = ts.filter(function (e) { return e.status === "passed"; }).length, skipped = ts.filter(function (e) { return e.status === "skipped"; }).length;
    return '<section class="card mexams"><div class="hd"><h2>מבחנים</h2><span class="small muted">' + passed + " מתוך " + ts.length + " עברו" + (skipped ? " · " + skipped + " פטור" : "") +
      (d.locked_chapters ? " · " + d.locked_chapters + " פרקים עדיין נעולים לנחפף" : "") + '</span></div><div class="list">' + ts.map(function (e) {
        var x = EXAM_PILL[e.status] || EXAM_PILL.ready;
        return '<a class="li" href="#/exam/' + u.id + "/" + esc(e.chapter_id) + '">' + examPill() + '<span class="grow"><span class="t">' + esc(e.title) + '</span><span class="s">' + esc(e.topic || "") +
          (e.attempts ? " · " + H.plural(e.attempts, "ניסיון אחד", "ניסיונות") : "") + (e.status !== "passed" && e.status !== "skipped" && e.locks ? " · נועל " + (e.locks === 1 ? "פרק אחד" : e.locks + " פרקים") : "") + "</span></span>" + H.pill(x[0], x[1]) + "</a>";
      }).join("") + "</div></section>";
  }
  function tab(id, label, n, sel) { return '<button type="button" role="tab" data-tab="' + id + '" aria-selected="' + !!sel + '">' + label + '<span class="count">' + n + "</span></button>"; }

  /* a simple suggestion the manager can keep or overwrite: four digits */
  App.suggestPassword = function () {
    var n = 0; try { var a = new Uint32Array(1); crypto.getRandomValues(a); n = a[0]; } catch (e) { n = Math.floor(Math.random() * 1e9); }
    return String(1000 + n % 9000);
  };
  App.resetPassword = function (u) {
    var md = H.modal('<h2>סיסמה חדשה ל' + esc(u.display_name) + '</h2><form class="form" id="rpf">' +
      '<label class="f">סיסמה<span class="h">לפחות 3 תווים. הסיסמה הישנה תפסיק לעבוד והנחפף ינותק מכל המכשירים.</span><input class="in ltr" name="password" required minlength="3" autocomplete="off" value="' + App.suggestPassword() + '"></label>' +
      '<div class="alert bad" id="rperr" hidden></div><div class="acts"><button class="btn" type="button" data-close>ביטול</button><button class="btn pri" type="submit">שמירה</button></div></form>');
    var f = md.el.querySelector("#rpf");
    f.addEventListener("submit", function (e) {
      e.preventDefault(); var b = f.querySelector("button.pri"), pw = f.elements.password.value; H.busy(b, true);
      App.post("/api/users/" + u.id + "/password", {password: pw}).then(function () {
        md.close(); H.showSecret("הסיסמה החדשה של " + u.display_name, "מעכשיו נכנסים עם שם המשתמש " + u.username + " והסיסמה:", pw);
      }, function (x) { H.busy(b, false); var er = md.el.querySelector("#rperr"); er.hidden = false; er.textContent = x.message || "השמירה נכשלה"; });
    });
  };

  /* ---------- review queue ---------- */
  App.route("/reviews", function (v) {
    return App.get("/api/manager/queue").then(function (d) {
      var all = d.items, exams = all.filter(function (s) { return s.kind === "exam"; }).length;
      var rep = d.replies || [];
      var repHtml = rep.length ? '<section class="card mrep"><div class="hd"><h2>תגובות חדשות מנחפפים <span class="sigtag">' + rep.length + '</span></h2></div><div class="list">' + rep.map(function (r) {
          return '<a class="li" href="#/review/' + r.id + '">' + H.avatar(r.trainee, true) + '<span class="grow"><span class="t">' + esc(r.title || r.task_id) + '</span><span class="s">' + esc(r.trainee) + " · " + H.plural(r.unread, "תגובה חדשה", "תגובות חדשות") + "</span></span>" + H.subPillFor(r.status, r.kind === "exam") + "</a>";
        }).join("") + "</div></section>" : '<section class="card mrep none"><div class="hd"><h2>תגובות חדשות מנחפפים</h2></div>' + H.emptyState("אין תגובות שלא נקראו", "כשנחפף עונה על הערה, זה מופיע כאן.") + "</section>";
      v.innerHTML = '<div class="wrap mreviews"><div class="ph"><div><h1>לבדיקה</h1><p>הגשות שמחכות למשוב, מהישנה לחדשה. בכל הגשה רואים את המשימה, את התשובה לשאלה ואת מה שהנחפף ענה, ומסמנים קטעים בתשובה כדי להעיר עליהם.' +
        (exams ? " בקשה למבחן היא פריט אחד לכל נחפף ונושא: בוחנים, ומסמנים \"עבר\" (הנושא הבא נפתח) או מה לחזור עליו." : "") + "</p></div></div>" +
        '<div class="mrvgrid"><div class="card" id="ql">' + (all.length ? '<div class="hd"><h2>ממתינות לבדיקה <span class="sigtag">' + all.length + '</span></h2><span class="small muted">מהישנה לחדשה</span></div><div class="list">' + all.map(queueItem).join("") + "</div>" : H.emptyState("אין מה לבדוק", "כשנחפף מגיש משימה, היא מופיעה כאן ומגיעה גם התראה.")) + "</div>" +
        repHtml + "</div></div>";
    });
  }, {nav: "reviews", roles: STAFF});

  /* ---------- answers: every task with its question and the answer for the mentor ---------- */
  var ATYPE = {exam: "בוחן", gameday_hands: "GameDay · מעשי", gameday_theory: "GameDay · עיוני", readonly: "קריאה והסבר", lab: "מעבדה", paper: "עבודה כתובה",
    exam_part: "בוחן, חלק רשות", gameday: "GameDay", sanset: "GameDay · SANset", task: "משימה"};
  var ACLS = {exam: "exam", exam_part: "exam", gameday_hands: "gd", gameday_theory: "gd", gameday: "gd", sanset: "gd", lab: "lab", paper: "paper", readonly: "read", task: "read"};
  function atype(t) { return t.kind !== "task" ? t.kind : t.mode === "exam" ? "exam_part" : (t.mode || "task"); }
  function plain(html) { var d = document.createElement("template"); d.innerHTML = html || ""; return (d.content.textContent || "").replace(/\s+/g, " "); }
  App.route("/answers", function (v, p, q) {
    return App.get("/api/manager/answers").then(function (d) {
      var tasks = d.tasks, parts = [], byPart = {};
      tasks.forEach(function (t) {
        var P = byPart[t.part];
        if (!P) { P = byPart[t.part] = {name: t.part || "בלי נושא", chapters: [], byCh: {}}; parts.push(P); }
        var C = P.byCh[t.chapter_id];
        if (!C) { C = P.byCh[t.chapter_id] = {id: t.chapter_id, title: t.chapter_title, tasks: []}; P.chapters.push(C); }
        C.tasks.push(t);
        t._type = atype(t);
        t._text = (t.title + " " + t.id + " " + plain(t.body_html) + " " + plain(t.mentor_html) + " " + t.hints.map(function (h) { return (h.label || "") + " " + plain(h.html); }).join(" ")).toLowerCase();
      });
      var types = [];
      tasks.forEach(function (t) { if (types.indexOf(t._type) < 0) types.push(t._type); });
      var missing = tasks.filter(function (t) { return !plain(t.mentor_html).trim(); }).length;
      function taskHtml(t) {
        return '<details class="ans" id="ans-' + esc(t.id) + '" data-id="' + esc(t.id) + '"><summary><span class="ttype ' + ACLS[t._type] + '">' + esc(ATYPE[t._type] || t._type) + "</span>" +
          '<span class="at">' + esc(t.title) + "</span>" + (plain(t.mentor_html).trim() ? "" : '<span class="pill warn nodot">אין תשובה כתובה</span>') +
          '<span class="tiny muted mono aid">' + esc(t.id) + "</span></summary>" +
          '<div class="abody"><section class="aq"><h4>השאלה</h4><div class="prose">' + t.body_html + "</div>" +
          (t.hints.length ? '<div class="ahints"><h4>רמזים (' + t.hints.length + ")</h4>" + t.hints.map(function (h) { return '<div class="ahint"><b>' + esc(h.label || "רמז") + '</b><div class="prose">' + (h.html || "") + "</div></div>"; }).join("") + "</div>" : "") +
          '</section><section class="aa"><h4>תשובה / מה לבדוק</h4>' + (plain(t.mentor_html).trim() ? '<div class="prose">' + H.mentorNotes(t.mentor_html) + "</div>" : '<p class="muted">עוד אין תשובה כתובה למשימה הזו.</p>') +
          '</section><div class="afoot small"><a href="#/ch/' + encodeURIComponent(t.chapter_id) + '">לפרק בתוכן</a><span class="muted">·</span><a href="#/answers?task=' + encodeURIComponent(t.id) + '" data-link>קישור למשימה</a>' + (t.level ? '<span class="muted">· ' + "רמה " + esc(t.level) + "</span>" : "") + "</div></div></details>";
      }
      var idx = '<nav class="aidx card" aria-label="נושאים ופרקים"><h2>נושאים</h2><ol>' + parts.map(function (P, i) {
        return '<li data-p="' + i + '"><button type="button" class="ap" data-go="ap-' + i + '">' + esc(P.name) + ' <span class="n"></span></button><ol>' + P.chapters.map(function (C) {
          return '<li data-c="' + esc(C.id) + '"><button type="button" data-go="ac-' + esc(C.id) + '">' + esc(C.title) + ' <span class="n"></span></button></li>';
        }).join("") + "</ol></li>";
      }).join("") + "</ol></nav>";
      var main = parts.map(function (P, i) {
        return '<section class="apart" id="ap-' + i + '" data-p="' + i + '"><h2>' + esc(P.name) + "</h2>" + P.chapters.map(function (C) {
          return '<section class="achap" id="ac-' + esc(C.id) + '" data-c="' + esc(C.id) + '"><h3>' + esc(C.title) + "</h3>" + C.tasks.map(taskHtml).join("") + "</section>";
        }).join("") + "</section>";
      }).join("");
      v.innerHTML = '<div class="wrap manswers"><div class="ph"><div><h1>תשובות</h1><p>כל המשימות בקורס לפי נושא ופרק, עם השאלה, הרמזים והתשובה לחופף. רק החופף רואה את הדף הזה.' +
        (missing ? " " + H.plural(missing, "למשימה אחת עוד אין תשובה כתובה", "משימות עוד בלי תשובה כתובה") + "." : "") + "</p></div></div>" +
        '<div class="atools card" role="search"><label class="sr" for="aq">חיפוש בשאלות ובתשובות</label><input id="aq" class="in" type="search" placeholder="חיפוש בשאלות ובתשובות" autocomplete="off" dir="auto">' +
        '<label class="sr" for="apart">נושא</label><select id="apart" class="in"><option value="">כל הנושאים</option>' + parts.map(function (P, i) { return '<option value="' + i + '">' + esc(P.name) + "</option>"; }).join("") + "</select>" +
        '<label class="sr" for="atype">סוג משימה</label><select id="atype" class="in"><option value="">כל הסוגים</option>' + types.map(function (k) { return '<option value="' + esc(k) + '">' + esc(ATYPE[k] || k) + "</option>"; }).join("") + "</select>" +
        '<span class="acount small muted" id="acount" aria-live="polite"></span><span class="grow"></span>' +
        '<button type="button" class="btn sm" id="aopen">לפתוח הכול</button><button type="button" class="btn sm" id="aclose">לסגור הכול</button><button type="button" class="btn sm ghost" id="aprint">הדפסה</button></div>' +
        '<div class="agrid">' + idx + '<div class="amain">' + main + '<div id="anone" hidden>' + H.emptyState("אין משימות שמתאימות לחיפוש", "אפשר לנסות מילה אחרת או לבחור כל הנושאים.") + "</div></div></div></div>";
      H.enhanceContent(v.querySelector(".amain"));
      var qIn = $("#aq", v), pSel = $("#apart", v), tSel = $("#atype", v);
      var els = {}; $$("details.ans", v).forEach(function (el) { els[el.dataset.id] = el; });
      function apply() {
        var words = qIn.value.trim().toLowerCase().split(/\s+/).filter(Boolean), pv = pSel.value, tv = tSel.value, shown = 0;
        parts.forEach(function (P, i) {
          var pn = 0;
          P.chapters.forEach(function (C) {
            var cn = 0;
            C.tasks.forEach(function (t) {
              var ok = (pv === "" || pv === String(i)) && (!tv || t._type === tv) && words.every(function (w) { return t._text.indexOf(w) >= 0; });
              els[t.id].hidden = !ok; if (ok) cn++;
            });
            $("#ac-" + CSS.escape(C.id), v).hidden = !cn;
            var li = v.querySelector('.aidx li[data-c="' + CSS.escape(C.id) + '"]'); li.hidden = !cn; li.querySelector(".n").textContent = cn;
            pn += cn;
          });
          $("#ap-" + i, v).hidden = !pn;
          var pli = v.querySelector('.aidx li[data-p="' + i + '"]'); pli.hidden = !pn; pli.querySelector(".ap .n").textContent = pn;
          shown += pn;
        });
        $("#acount", v).textContent = shown === tasks.length ? H.plural(tasks.length, "משימה אחת", "משימות") : shown + " מתוך " + tasks.length + " משימות";
        $("#anone", v).hidden = shown > 0;
      }
      qIn.addEventListener("input", H.debounce(apply, 150));
      pSel.addEventListener("change", apply); tSel.addEventListener("change", apply);
      function all(open) { Object.keys(els).forEach(function (k) { if (!els[k].hidden) els[k].open = open; }); }
      $("#aopen", v).addEventListener("click", function () { all(true); });
      $("#aclose", v).addEventListener("click", function () { all(false); });
      $("#aprint", v).addEventListener("click", function () { window.print(); });
      /* closed <details> print empty: open what is shown for the print, then put it back */
      var before = null;
      function bp() { before = Object.keys(els).filter(function (k) { return els[k].open; }); all(true); }
      function ap() { if (!before) return; Object.keys(els).forEach(function (k) { els[k].open = before.indexOf(k) >= 0; }); before = null; }
      window.addEventListener("beforeprint", bp); window.addEventListener("afterprint", ap);
      window.addEventListener("hashchange", function off() { window.removeEventListener("beforeprint", bp); window.removeEventListener("afterprint", ap); window.removeEventListener("hashchange", off); });
      v.querySelector(".aidx").addEventListener("click", function (e) {
        var b = e.target.closest("[data-go]"); if (!b) return;
        var el = document.getElementById(b.dataset.go); if (!el) return;
        el.scrollIntoView({block: "start"}); var h = el.querySelector("h2,h3"); if (h) { h.setAttribute("tabindex", "-1"); h.focus({preventScroll: true}); }
      });
      apply();
      var want = q && q.task && els[q.task];
      if (want) {
        want.open = true; want.classList.add("hl");
        requestAnimationFrame(function () { want.scrollIntoView({block: "start"}); want.querySelector("summary").focus({preventScroll: true}); });
      }
    });
  }, {nav: "answers", roles: STAFF});

  /* the review form: what the box the trainee reads says, by the choice made (h: the line under the label, p: an example) */
  var RV_TEXT = {
    "": {h: "בוחרים למעלה מה עושים עם התשובה. מה שכתוב כאן נשלח לנחפף.", p: "המשוב לנחפף"},
    approved: {h: "לא חובה. מה היה נכון ולמה. המשוב מגיע לנחפף לדף הבית.", p: "למשל: החישוב נכון, וטוב שבדקת גם מה קורה בזמן rebuild."},
    needs_work: {h: "חובה. מה לתקן, בקצרה. הערות על קטעים שסימנת בתשובה נשלחות איתו.", p: "למשל: הכיוון נכון. חסר להסביר למה RAID 6 ולא RAID 5. מתקנים ושולחים שוב."},
    exam_approved: {h: "לא חובה. מה היה טוב בבוחן.", p: "למשל: עבודה מסודרת, וזיהית את התקלה מהר."},
    exam_needs_work: {h: "חובה. מה היה חסר ועל מה לחזור לפני הניסיון הבא.", p: "למשל: ה-zoning נכון, אבל לא בדקת את ה-FLOGI. לחזור על הפרק ולנסות שוב."},
    comment: {h: "ההגשה נשארת אצלך לבדיקה. הנחפף עונה כאן, בלי לשלוח תשובה חדשה. להערה על קטע מסוים מסמנים אותו בתשובה.", p: "למשל: על איזה מערך הרצת את הפקודה? ענה כאן, בלי לשלוח מחדש."}
  };
  /* ---------- review one submission ---------- */
  App.route("/review/:id", function (v, p) {
    return App.get("/api/submissions/" + p.id).then(function (s) {
      return Promise.all([App.get("/api/task/" + encodeURIComponent(s.task.id) + "?user=" + s.user_id).catch(function () { return null; }), App.get("/api/manager/queue")]).then(function (r) {
        var t = r[0], q = r[1].items.filter(function (x) { return x.exam_request || x.id !== s.id; });
        var exam = (t && t.kind === "exam") || s.task.kind === "exam";
        var latest = !t || !t.submissions || !t.submissions.length || t.submissions[0].id === s.id;
        var CK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
        var RT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (exam ? '<path d="M18 6 6 18M6 6l12 12"/>' : '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>') + "</svg>";
        var verdict = s.status === "approved" ? ["ok", exam ? "עבר את הבוחן" : "ההגשה אושרה"] : s.status === "needs_work" ? [exam ? "bad" : "warn", exam ? "לא עבר את הבוחן" : "הוחזר לתיקון"] : null;
        var notesHtml = t && t.mentor_html ? H.mentorNotes(t.mentor_html) : "";
        var html = '<div class="wrap mreview"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/reviews">לבדיקה</a><span aria-hidden="true">›</span><a href="#/trainee/' + s.trainee.id + '">' + esc(s.trainee.display_name) + '</a><span aria-hidden="true">›</span><span>' + esc(s.task.title) + "</span></div>" +
          '<div class="ph"><div><h1>' + esc(s.task.title) + '</h1><p class="row">' + (exam ? examPill() : H.lvl(s.task.level || 1)) + H.subPillFor(s.status, exam) + '<span class="small muted">' + esc(s.trainee.display_name) + " · הוגש " + H.fmtDate(s.created_at) + "</span>" +
          (s.reviewer ? '<span class="small muted">נבדק על ידי ' + esc(s.reviewer) + "</span>" : "") + "</p></div>" +
          (q.length ? '<a class="btn" href="' + esc(qHref(q[0])) + '">להגשה הבאה (' + (q.length === 1 ? "עוד אחת ממתינה" : "עוד " + q.length + " ממתינות") + ")</a>" : "") + "</div>" +
          (!latest ? '<div class="alert warn" style="margin-bottom:16px"><div class="grow">יש הגשה חדשה יותר של המשימה הזו. ההחלטה כאן לא תשנה את הסטטוס של המשימה.</div><a class="btn sm" href="#/review/' + t.submissions[0].id + '">לגרסה החדשה</a></div>' : "") +
          '<div class="rvgrid"><div class="stack rvmain">' + App.subThread(s, {annotate: true}) +
          (t ? '<details class="card taskview"><summary>המשימה כפי שהנחפף ראה אותה</summary><div class="prose">' + t.body_html + "</div></details>" : "") +
          '</div><aside class="rvside">' +
          '<form class="card form" id="rv"><h2 id="rvt">ההחלטה' + (exam ? ' <span class="muted rvk">בוחן</span>' : "") + "</h2>" +
          (verdict ? '<div class="verdict ' + verdict[0] + '">' + (verdict[0] === "ok" ? CK : RT) + "<span><b>" + verdict[1] + '</b><span class="small">ההחלטה האחרונה. החלטה חדשה תחליף אותה ותישלח לנחפף.</span></span></div>' : "") +
          (exam ? '<p class="small muted rvp">זה בוחן. "עבר" פותח לנחפף את הפרקים שאחריו, עד הבוחן הבא. "לא עבר" משאיר אותם נעולים, והנחפף מגיש שוב אחרי התיקון.</p>' : "") +
          (s.open_notes ? '<p class="small rvp rvopen">' + H.plural(s.open_notes, "הערה אחת על התשובה עדיין פתוחה", "הערות על התשובה עדיין פתוחות") + ". הן נשלחות לנחפף עם ההחלטה.</p>" : "") +
          '<div class="seg full dec" role="group" aria-labelledby="rvt"><button type="button" data-d="approved" aria-pressed="false">' + CK + (exam ? "עבר" : "לאשר") + '</button><button type="button" data-d="needs_work" aria-pressed="false"' + (exam ? ' class="fail"' : "") + ">" + RT + (exam ? "לא עבר" : "להחזיר לתיקון") + "</button></div>" +
          '<button type="button" class="rvq" data-d="comment" aria-pressed="false">או: רק לשאול או להעיר, בלי החלטה עדיין</button>' +
          /* one box for what the trainee reads, one for the mentor alone: never two boxes that both go to the trainee */
          '<div class="rvbox"><label class="f"><span class="rvl">מה הנחפף יקרא</span><span class="h" id="rvh">' + RV_TEXT[""].h + '</span><textarea class="in" name="comment" rows="5" dir="auto" placeholder="' + RV_TEXT[""].p + '"></textarea></label>' +
          '<label class="drop small">' + H.icon("clip") + '<span>קובץ לנחפף, למשל תיקון או דוגמה (לא חובה)</span><input type="file" multiple></label><div class="files" data-files></div></div>' +
          '<div class="f rvscore"><span id="rvs">ציון (לא חובה)</span><div class="stars" role="group" aria-labelledby="rvs">' + [1, 2, 3, 4, 5].map(function (n) { return '<button type="button" data-s="' + n + '" aria-label="ציון ' + n + ' מתוך 5" aria-pressed="' + (s.score === n) + '">' + n + "</button>"; }).join("") + "</div></div>" +
          '<div class="rvbox rvpriv"><label class="f"><span class="rvl">הערה לעצמך <span class="pill nodot">הנחפף לא רואה</span></span><span class="h">לא נשלחת לנחפף. נשמרת עם ההגשה, ותופיע לך שוב כשהוא ישלח גרסה חדשה.</span>' +
          '<textarea class="in" name="private_note" rows="2" dir="auto" placeholder="למשל: לשאול אותו בעל פה למה בחר RAID 6. לבדוק בגרסה הבאה את החישוב.">' + esc(s.private_note || "") + "</textarea></label>" +
          (s.private_note_prev ? '<p class="small rvprev"><span class="muted">מהגרסה הקודמת:</span> <span dir="auto">' + esc(s.private_note_prev) + "</span></p>" : "") + "</div>" +
          '<button class="btn pri" type="submit" disabled>בוחרים מה עושים עם התשובה</button></form>' +
          (t && t.hints_opened && t.hints_opened.length ? '<div class="alert warn"><div class="grow">הנחפף פתח ' + t.hints_opened.length + " מתוך " + t.hints.length + " רמזים במשימה הזו.</div></div>" : "") +
          (t ? '<details class="card mnotes" open><summary>התשובה לשאלה</summary><div class="mentorbox prose">' + (notesHtml || '<p class="muted">עוד אין תשובה כתובה למשימה הזו.</p>') + '</div><a class="small mnlink" href="#/answers?task=' + encodeURIComponent(t.id) + '">כל השאלות והתשובות</a></details>' : "") +
          "</aside></div></div>";
        v.innerHTML = html;
        H.enhanceContent(v);
        /* after a note, a reply or "handled", draw the page again in place and keep focus on the control that was used */
        var lastSel = null;
        v.querySelector(".rvmain").addEventListener("click", function (e) {
          var b = e.target.closest("[data-resolve],[data-reply],.rform [type=submit]"), n = b && b.closest("[data-note]");
          /* the reply form's send button is gone after the redraw: go back to the note's "reply" button */
          lastSel = !b ? null : b.dataset.resolve ? '[data-resolve="' + b.dataset.resolve + '"]' : b.dataset.reply ? '[data-reply="' + b.dataset.reply + '"]' :
            n ? '[data-reply="' + n.dataset.note + '"]' : null;
        }, true);
        var again = function () { App.refresh(lastSel); };
        App.bindThread(v, s, {annotate: true}, again);
        App.readNotes("#/review/" + s.id);
        var form = $("#rv"), decision = null, score = s.score || null, sb = form.querySelector("[type=submit]"), rvFiles = App.attachFiles(form);
        var pn = form.elements.private_note, pn0 = s.private_note || "";
        $$("[data-d]", form).forEach(function (b) {
          b.addEventListener("click", function () {
            decision = b.dataset.d; $$("[data-d]", form).forEach(function (x) { x.setAttribute("aria-pressed", x === b); });
            var tx = RV_TEXT[(exam && decision !== "comment" ? "exam_" : "") + decision];
            $("#rvh", form).textContent = tx.h; form.elements.comment.placeholder = tx.p;
            $(".rvscore", form).hidden = decision === "comment";
            sb.disabled = false;
            sb.textContent = decision === "comment" ? "שליחה לנחפף, בלי החלטה" : decision === "approved" ? (exam ? "סימון: עבר את הבוחן" : "אישור ההגשה") : (exam ? "סימון: לא עבר" : "החזרה לתיקון");
            sb.className = "btn " + (decision === "approved" ? "mint" : "pri");
          });
        });
        /* the mentor's own note: saved with the decision, or alone */
        function savePrivate() {
          return pn.value.trim() === pn0.trim() ? Promise.resolve(false) : App.post("/api/submissions/" + s.id + "/private_note", {private_note: pn.value}).then(function () { return true; });
        }
        $$("[data-s]", form).forEach(function (b) {
          b.addEventListener("click", function () { score = score === +b.dataset.s ? null : +b.dataset.s; $$("[data-s]", form).forEach(function (x) { x.setAttribute("aria-pressed", +x.dataset.s === score); }); });
        });
        form.addEventListener("submit", function (e) {
          e.preventDefault(); if (!decision) return;
          if (decision === "comment") {
            var body = form.elements.comment.value, fl = rvFiles();
            if (!body.trim() && !fl.length) {
              if (pn.value.trim() !== pn0.trim()) { H.busy(sb, true); return savePrivate().then(function () { H.toast("ההערה לעצמך נשמרה"); App.refresh('[data-d="comment"]'); }, function (x) { H.busy(sb, false); H.fail(x); }); }
              form.elements.comment.focus(); return H.toast("כותבים לנחפף מה לשאול או להעיר", true);
            }
            H.busy(sb, true);
            return App.post("/api/submissions/" + s.id + "/comments", {body: body, files: fl}).then(savePrivate).then(function () {
              H.toast("נשלח לנחפף. ההגשה נשארת אצלך לבדיקה"); App.refresh('[data-d="comment"]');
            }, function (x) { H.busy(sb, false); H.fail(x); });
          }
          if (decision === "needs_work" && !form.elements.comment.value.trim()) { form.elements.comment.focus(); return H.toast(exam ? "כשהבוחן לא עבר, כותבים לנחפף מה חסר" : "כשמחזירים לתיקון, כותבים לנחפף מה לתקן", true); }
          H.busy(sb, true);
          App.post("/api/submissions/" + s.id + "/review", {decision: decision, comment: form.elements.comment.value, score: score, files: rvFiles(), private_note: pn.value}).then(function () {
            H.toast(decision === "approved" ? (exam ? "נשמר: עבר את הבוחן" : "ההגשה אושרה") : (exam ? "נשמר: לא עבר. הנחפף יקבל את ההערות" : "ההגשה הוחזרה לתיקון")); App.refreshMe().catch(function () {});
            App.go(q.length ? qHref(q[0]) : "#/reviews");
          }, function (x) { H.busy(sb, false); H.fail(x); });
        });
      });
    });
  }, {nav: "reviews", roles: STAFF});

  /* ---------- the exam of one trainee on one topic ----------
     The mentor's guide (every part's questions and answers, the optional part marked), the trainee's request and the
     attempts so far, and one decision: passed (the required parts are approved, the next topic opens) or back to the
     material with a list, one item per line, that the trainee sees (a line that names a chapter becomes its link). */
  App.route("/exam/:uid/:cid", function (v, p) {
    return Promise.all([App.get("/api/manager/exam/" + p.uid + "/" + encodeURIComponent(p.cid)), App.get("/api/manager/queue")]).then(function (r) {
      var ex = r[0], u = ex.trainee, last = ex.requests[0], pend = ex.pending ? last : null;
      var q = r[1].items.filter(function (x) { return !(x.exam_request && x.user_id === u.id && x.chapter_id === ex.chapter_id); });
      App.rememberTrainee(u.id, u.display_name);
      var CK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
      var BK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
      var x = EXAM_PILL[ex.status] || EXAM_PILL.ready;
      var guide = ex.guide.map(function (g, i) {
        return '<section class="card exguide" id="part-' + esc(g.id) + '"><div class="exgh"><span class="exn">' + (i + 1) + "</span><h2>" + esc(g.title) + "</h2>" + (g.required ? "" : '<span class="pill nodot">רשות, לפי החלטת הבוחן</span>') + "</div>" +
          '<div class="exgq"><h3>השאלות</h3><div class="prose">' + g.body_html + "</div>" +
          (g.hints.length ? '<details class="exgh2"><summary>רמזים (' + g.hints.length + ")</summary>" + g.hints.map(function (h) { return '<div class="ahint"><b>' + esc(h.label || "רמז") + '</b><div class="prose">' + (h.html || "") + "</div></div>"; }).join("") + "</details>" : "") + "</div>" +
          '<div class="exga"><h3>תשובות ומה לבדוק</h3>' + (g.mentor_html ? '<div class="mentorbox prose">' + H.mentorNotes(g.mentor_html) + "</div>" : '<p class="muted">עוד אין תשובה כתובה לחלק הזה.</p>') + "</div></section>";
      }).join("");
      var hist = ex.requests.filter(function (rq) { return rq.status !== "pending"; });
      var html = '<div class="wrap mexam"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/reviews">לבדיקה</a><span aria-hidden="true">›</span><a href="#/trainee/' + u.id + '">' + esc(u.display_name) + '</a><span aria-hidden="true">›</span><span>' + esc(ex.title) + "</span></div>" +
        '<div class="ph"><div><h1>' + esc(ex.title) + " · " + esc(u.display_name) + '</h1><p class="row">' + examPill() + H.pill(x[0], x[1]) + '<span class="small muted">' + esc(ex.topic || "") +
        (pend ? " · ביקש " + H.fmtDate(pend.created_at) : "") + (hist.length ? " · " + H.plural(hist.length, "ניסיון קודם אחד", "ניסיונות קודמים") : "") + "</span></p></div>" +
        (q.length ? '<a class="btn" href="' + esc(qHref(q[0])) + '">לפריט הבא (' + (q.length === 1 ? "עוד אחד ממתין" : "עוד " + q.length + " ממתינים") + ")</a>" : "") + "</div>" +
        '<div class="rvgrid"><div class="stack rvmain">' +
        (pend ? '<section class="card exreq"><h2>הבקשה של ' + esc(u.display_name) + "</h2>" + (pend.note ? '<p dir="auto">' + esc(pend.note) + "</p>" : '<p class="muted">בלי הודעה.</p>') + "</section>" : "") +
        '<p class="small muted exhint">המדריך לבחינה: השאלות והתשובות של כל החלקים. הנחפף לא רואה אותן, הוא רק חוזר על החומר ומבקש מבחן.</p>' + guide +
        "</div><aside class=\"rvside\">" +
        '<form class="card form" id="exd"><h2 id="exdt">ההחלטה</h2>' +
        (last && last.status !== "pending" ? '<div class="verdict ' + (last.status === "passed" ? "ok" : "warn") + '">' + (last.status === "passed" ? CK : BK) + "<span><b>" + (last.status === "passed" ? "עבר" : "חוזר על החומר") + '</b><span class="small">ההחלטה האחרונה, ' + H.fmtDate(last.decided_at) + ". החלטה חדשה תישמר כניסיון נוסף ותישלח לנחפף.</span></span></div>" : "") +
        (ex.status === "skipped" ? '<p class="small muted rvp">' + esc(u.display_name) + ' פטור מהמבחן הזה, והנושא הבא פתוח לו. את הפטור מבטלים <a href="#/trainee/' + u.id + '">בכרטיס שלו</a>.</p>' : "") +
        (!pend && ex.status !== "passed" && ex.status !== "skipped" ? '<p class="small muted rvp">' + esc(u.display_name) + " עוד לא ביקש מבחן" + (ex.status === "again" ? " שוב" : "") + ". אפשר לסמן החלטה גם בלי בקשה, למשל אחרי מבחן שנקבע בעל פה.</p>" : "") +
        '<div class="seg full dec" role="group" aria-labelledby="exdt"><button type="button" data-d="passed" aria-pressed="false">' + CK + "עבר, לפתוח את הנושא הבא</button>" +
        '<button type="button" data-d="again" aria-pressed="false" class="fail">' + BK + "לחזור על החומר</button></div>" +
        '<div id="exitems" hidden><label class="f">מה לחזור עליו<span class="h" id="exih">שורה לכל נושא. חובה. שם של פרק בשורה הופך לקישור אצל הנחפף.</span><textarea class="in" name="items" rows="6" dir="auto" placeholder="למשל: zoning ב-enhanced mode"></textarea></label>' +
        (ex.review.length ? '<div class="exchips" role="group" aria-label="הוספת פרק לרשימה"><span class="small muted">הוספת פרק:</span>' + ex.review.map(function (c) { return '<button type="button" class="chip" data-add="' + esc(c.title) + '">' + esc(c.title) + "</button>"; }).join("") + "</div>" : "") + "</div>" +
        '<label class="f">הערה לנחפף (לא חובה)<textarea class="in" name="comment" rows="3" dir="auto"></textarea></label>' +
        '<button class="btn pri" type="submit" disabled>בוחרים החלטה</button></form>' +
        (hist.length ? '<section class="card exhistm"><h2>ניסיונות</h2><ol class="list">' + hist.map(function (rq) {
          return '<li class="li"><span class="grow">' + H.pill(rq.status === "passed" ? "ok" : "bad", rq.status === "passed" ? "עבר" : "חזר לחומר") + ' <span class="small muted">' + H.fmtDate(rq.decided_at) + (rq.decided_by_name ? " · " + esc(rq.decided_by_name) : "") + "</span>" +
            (rq.items.length ? App.examItems(rq.items) : "") + (rq.comment ? '<span class="small" dir="auto">' + esc(rq.comment) + "</span>" : "") + "</span></li>";
        }).join("") + "</ol></section>" : "") +
        (ex.review.length ? '<section class="card"><h2>החומר של הנושא</h2><ul class="exreadl">' + ex.review.map(function (c) {
          return '<li><a href="#/ch/' + esc(c.id) + "?user=" + u.id + '">' + esc(c.title) + "</a>" + (c.read ? H.pill("ok", "נקרא") : H.pill("", "לא סומן")) + "</li>"; }).join("") + "</ul></section>" : "") +
        "</aside></div></div>";
      v.innerHTML = html;
      H.enhanceContent(v.querySelector(".rvmain"));
      var form = $("#exd", v), decision = null, sb = form.querySelector("[type=submit]"), box = $("#exitems", v), ta = form.elements.items;
      $$("[data-d]", form).forEach(function (b) {
        b.addEventListener("click", function () {
          decision = b.dataset.d; $$("[data-d]", form).forEach(function (y) { y.setAttribute("aria-pressed", y === b); });
          box.hidden = decision !== "again";
          sb.disabled = false; sb.textContent = decision === "passed" ? "סימון: עבר, לפתוח את הנושא הבא" : "שליחה: לחזור על החומר";
          sb.className = "btn " + (decision === "passed" ? "mint" : "pri");
          if (decision === "again") ta.focus();
        });
      });
      $$("[data-add]", form).forEach(function (b) {
        b.addEventListener("click", function () { ta.value = (ta.value.trim() ? ta.value.replace(/\s*$/, "") + "\n" : "") + b.dataset.add; ta.focus(); });
      });
      form.addEventListener("submit", function (e) {
        e.preventDefault(); if (!decision) return;
        var items = ta.value.split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
        if (decision === "again" && !items.length) { ta.focus(); return H.toast("כותבים לנחפף מה לחזור עליו, שורה לכל נושא", true); }
        H.busy(sb, true);
        App.post("/api/manager/exam/" + u.id + "/" + encodeURIComponent(ex.chapter_id), {decision: decision, items: decision === "again" ? items : [], comment: form.elements.comment.value}).then(function () {
          H.toast(decision === "passed" ? "נשמר: עבר. הנושא הבא נפתח לנחפף" : "נשלח לנחפף: לחזור על החומר"); App.refreshMe().catch(function () {});
          App.go(q.length ? qHref(q[0]) : "#/reviews");
        }, function (y) { H.busy(sb, false); H.fail(y); });
      });
    });
  }, {nav: "reviews", roles: STAFF});

  /* ---------- accounts: the manager and the trainees ---------- */
  function accounts(v) {
    return App.get("/api/users").then(function (r) {
      var me = App.me.user, trainees = r.items.filter(function (u) { return u.role === "trainee"; });
      var top = App.adminHead ? App.adminHead("accounts", "הנחפפים נכנסים עם שם המשתמש והסיסמה שקובעים להם כאן.") :
        '<div class="wrap"><div class="ph"><div><h1>חשבונות</h1></div></div>';
      v.innerHTML = top + '<div class="row between" style="margin:16px 0 12px"><h2 style="margin:0">נחפפים</h2><button type="button" class="btn pri" data-add>הוספת נחפף</button></div>' +
        (trainees.length ? '<div class="tblwrap"><table class="tbl rsp"><thead><tr><th scope="col">שם</th><th scope="col">התחלה</th><th scope="col">כניסה אחרונה</th><th scope="col">מצב</th><th scope="col"><span class="sr">פעולות</span></th></tr></thead><tbody>' +
        trainees.map(function (u) {
          return "<tr><td class=\"wide\"><div class=\"row\" style=\"flex-wrap:nowrap\">" + H.avatar(u.display_name, true) + '<div><b><a href="#/trainee/' + u.id + '">' + esc(u.display_name) + "</a>" +
            '</b><div class="tiny muted mono">' + esc(u.username) + '</div></div></div></td><td class="nowrap">' + (u.start_date ? H.fmtDate(new Date(u.start_date + "T00:00:00").getTime() / 1000, false) : "") +
            '</td><td class="small muted">' + (u.last_seen ? H.ago(u.last_seen) : "עוד לא נכנס") + "</td><td>" + (u.active ? H.pill("ok", "פעיל") : H.pill("", "מושבת")) +
            '</td><td class="num"><div class="row" style="justify-content:flex-end;flex-wrap:nowrap"><button type="button" class="btn sm ghost" data-reset="' + u.id + '" aria-label="סיסמה חדשה ל' + esc(u.display_name) + '">סיסמה חדשה</button>' +
            '<button type="button" class="btn sm ghost" data-edit="' + u.id + '" aria-label="עריכת ' + esc(u.display_name) + '">עריכה</button></div></td></tr>';
        }).join("") + "</tbody></table></div>" : '<div class="card">' + H.emptyState("עוד אין נחפפים", "מוסיפים נחפף עם שם משתמש וסיסמה, ומעבירים לו אותם.") + "</div>") +
        '<h2 style="margin:26px 0 12px">החשבון שלך</h2><div class="card row between"><div class="row" style="flex-wrap:nowrap">' + H.avatar(me.display_name, false) +
        "<div><b>" + esc(me.display_name) + '</b><div class="tiny muted mono">' + esc(me.username) + '</div></div></div><div class="row"><span class="small muted">' + H.roleName("admin") + ", והחופף של כל הנחפפים</span>" +
        '<button type="button" class="btn sm ghost" id="editme">שינוי שם</button><a class="btn sm" href="#/password">החלפת סיסמה</a></div></div></div>';
      $("[data-add]", v).addEventListener("click", function () { App.userDialog(); });
      $("#editme").addEventListener("click", function () { editUser(me, true); });
      function find(id) { return trainees.filter(function (u) { return u.id === +id; })[0]; }
      $$("[data-reset]", v).forEach(function (b) { b.addEventListener("click", function () { App.resetPassword(find(b.dataset.reset)); }); });
      $$("[data-edit]", v).forEach(function (b) { b.addEventListener("click", function () { editUser(find(b.dataset.edit)); }); });
    });
  }
  App.route("/admin/accounts", accounts, {nav: "admin", roles: STAFF});
  App.route("/users", accounts, {nav: "admin", roles: STAFF});

  /* a new trainee: the manager types the password himself (a simple suggestion is filled in) */
  App.userDialog = function () {
    var md = H.modal('<h2>נחפף חדש</h2><form class="form" id="uf">' +
      '<label class="f">שם מלא<input class="in" name="display_name" required maxlength="80" placeholder="ישראל ישראלי"></label>' +
      '<label class="f">שם משתמש<span class="h">לכניסה למערכת: 2 עד 40 תווים באנגלית, ספרות, נקודה, מקף או קו תחתון</span><input class="in ltr" name="username" autocomplete="off" spellcheck="false" required pattern="[A-Za-z0-9._\\-]{2,40}" placeholder="israel.i"></label>' +
      '<label class="f">סיסמה<span class="h">לפחות 3 תווים. אפשר להשאיר את ההצעה או לכתוב אחרת.</span><input class="in ltr" name="password" autocomplete="off" spellcheck="false" required minlength="3" value="' + App.suggestPassword() + '"></label>' +
      '<label class="f">תאריך התחלה<input class="in" type="date" name="start_date" value="' + H.isoDate() + '"></label>' +
      '<div class="alert bad" id="uerr" hidden></div><div class="acts"><button type="button" class="btn" data-close>ביטול</button><button class="btn pri" type="submit">יצירה</button></div></form>');
    var f = md.el.querySelector("#uf");
    f.elements.display_name.addEventListener("blur", function () {
      if (f.elements.username.value) return;
      var latin = f.elements.display_name.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "");
      if (latin.length >= 2) f.elements.username.value = latin;
    });
    f.addEventListener("submit", function (e) {
      e.preventDefault(); var b = f.querySelector("[type=submit]"); H.busy(b, true);
      var nm = f.elements.display_name.value, un = f.elements.username.value, pw = f.elements.password.value;
      App.post("/api/users", {display_name: nm, username: un, role: "trainee", password: pw, start_date: f.elements.start_date.value || null}).then(function () {
        md.close(); H.showSecret("נוצר החשבון של " + nm, "שם המשתמש: " + un + ". הסיסמה:", pw); App.render();
      }, function (x) { H.busy(b, false); var er = md.el.querySelector("#uerr"); er.textContent = x.message; er.hidden = false; });
    });
  };

  function editUser(u, self) {
    var md = H.modal("<h2>עריכת " + esc(u.display_name) + '</h2><form class="form" id="ef"><label class="f">שם מלא<input class="in" name="display_name" value="' + esc(u.display_name) + '" required maxlength="80"></label>' +
      (self ? "" : '<label class="f">תאריך התחלה<input class="in" type="date" name="start_date" value="' + esc(u.start_date || "") + '"></label>' +
        '<label class="check"><input type="checkbox" name="active"' + (u.active ? " checked" : "") + "> חשבון פעיל</label>" +
        '<p class="small muted" style="margin:0">השבתה מנתקת את הנחפף מכל המכשירים. ההגשות וההיסטוריה נשמרות.</p>') +
      '<div class="alert bad" id="eerr" hidden></div><div class="acts"><button type="button" class="btn" data-close>ביטול</button><button class="btn pri" type="submit">שמירה</button></div></form>');
    var f = md.el.querySelector("#ef");
    f.addEventListener("submit", function (e) {
      e.preventDefault(); var b = f.querySelector("[type=submit]"); H.busy(b, true);
      var body = {display_name: f.elements.display_name.value};
      if (!self) { body.active = f.elements.active.checked; body.start_date = f.elements.start_date.value || null; }
      App.patch("/api/users/" + u.id, body).then(function () {
        md.close(); H.toast("השינויים נשמרו");
        if (self) App.refreshMe().then(function () { App.render(); }, function () { App.render(); }); else App.render();
      }, function (x) { H.busy(b, false); var er = md.el.querySelector("#eerr"); er.textContent = x.message; er.hidden = false; });
    });
  }
})();
