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

  /* ---------- home: "מה מחכה לך" ----------
     One list of what waits for the mentor (submissions, exam requests, replies, trainees with no activity), each row
     opens its screen. Then the trainees, who needs something first. The recent activity stays, closed. */
  App.mentorHome = function (v) {
    return Promise.all([App.get("/api/manager/overview"), App.get("/api/manager/queue"), App.get("/api/activity")]).then(function (r) {
      var o = r[0], q = r[1].items, rep = r[1].replies || [], act = r[2].items;
      o.trainees.forEach(function (t) { App.rememberTrainee(t.user.id, t.user.display_name); });
      /* stuck: no activity for 3 days, or started late and never opened anything */
      var stuck = o.trainees.filter(function (t) { var f = H.progFlag(t); return f === "idle" || (f === "behind" && !t.last_activity) || t.live_drills; });
      var today = new Date().toLocaleDateString("he-IL", {weekday: "long", day: "numeric", month: "long"});
      var rows = q.map(queueItem).concat(rep.map(replyItem), stuck.map(stuckItem));
      var html = '<div class="wrap mdash"><section class="mband" aria-labelledby="mh"><span class="mbmark" aria-hidden="true">' + App.BLOCK_MARK + "</span>" +
        '<div class="mbt"><h1 id="mh">מה מחכה לך</h1><p>' + esc(today) + "</p></div>" +
        '<button type="button" class="btn pri" id="addt">הוספת נחפף</button></section>' +
        (o.faults ? '<a class="alert bad mfault" href="#/gameday">' + WARN + '<span class="grow"><b>' + (o.faults === 1 ? "תקלה פתוחה במעבדה" : o.faults + " תקלות פתוחות במעבדה") + '</b></span><span class="go">לשחזר</span></a>' : "") +
        '<section class="card mwait" aria-labelledby="mwh"><h2 id="mwh" class="sr">מחכה לך</h2>' +
        (rows.length ? '<div class="list">' + rows.join("") + "</div>" : H.emptyState("אין מה לבדוק", "")) + "</section>" +
        '<section class="mroster"><h2>הנחפפים</h2><div class="tcards" id="tcards">' + (o.trainees.length ?
          o.trainees.slice().sort(function (x, y) { return rank(x) - rank(y); }).map(card).join("") : H.emptyState("עוד אין נחפפים", "")) + "</div></section>" +
        (act.length ? '<details class="card mfeed"><summary>פעילות אחרונה</summary><div class="list feed">' + act.slice(0, 12).map(function (a) {
          return '<a class="li" href="' + esc(a.link) + '"><span class="grow"><span class="t"><b>' + esc(a.who) + "</b> " + esc(a.text) + '</span></span><span class="when">' + H.ago(a.at) + "</span></a>";
        }).join("") + "</div></details>" : "") + "</div>";
      v.innerHTML = html;
      $("#addt").addEventListener("click", function () { App.userDialog("trainee"); });
    });
  };
  /* who needs something first: waiting answers, then behind, then the rest by name */
  function rank(t) { var g = H.progFlag(t); return (t.pending || t.live_drills || (t.exams && t.exams.waiting) ? 0 : g === "behind" ? 1 : g === "idle" ? 2 : 3); }
  function card(t) {
    var u = t.user, ex = t.exams || {}, c = t.counts;
    var marks = H.flagPill(H.progFlag(t)) + (t.pending ? '<span class="sigtag">' + t.pending + " לבדיקה</span>" : "") + (ex.waiting ? '<span class="gdk exam">מבקש מבחן</span>' : "") +
      (t.live_drills ? H.pill("bad", "בתרגיל") : "");
    var topic = t.flag === "done" ? "סיים" : t.last_activity || t.current_week > 1 || t.pct ? (t.current_part || "") : "לא התחיל";
    return '<a class="tcard" href="#/trainee/' + u.id + '"><span class="tc-id">' + H.avatar(u.display_name, true) + '<span class="grow"><span class="nm">' + esc(u.display_name) + '</span><span class="sub">' +
      (t.last_activity ? "פעיל " + H.ago(t.last_activity) : "בלי פעילות") + "</span></span></span>" +
      '<span class="tc-stage"><b>' + esc(topic) + "</b></span>" +
      '<span class="tc-run">' + H.bar(t.pct || 0) + '<span class="tc-pct">' + c.approved + "/" + c.tasks + "</span></span>" +
      '<span class="tc-marks">' + marks + "</span></a>";
  }
  function age(ts) { return Date.now() / 1000 - ts > 2 * 86400; }
  /* one row of "מה מחכה לך": who, what, how long, and the action it opens */
  function queueItem(s) {
    var exam = s.kind === "exam";
    return '<a class="li' + (exam ? " isexam" : "") + '" href="' + esc(qHref(s)) + '">' + H.avatar(s.trainee, true) + '<span class="grow"><span class="t">' + esc(s.title || s.task_id) + '</span><span class="s">' + esc(s.trainee) +
      ' · <span class="' + (age(s.created_at) ? "old" : "") + '">' + H.ago(s.created_at) + "</span>" + (s.files ? " · " + (s.files === 1 ? "קובץ" : s.files + " קבצים") : "") + "</span></span>" +
      (exam ? examPill() : "") + '<span class="go">' + (exam ? "לבחון" : "לבדוק") + "</span></a>";
  }
  function replyItem(r) {
    return '<a class="li" href="#/review/' + r.id + '">' + H.avatar(r.trainee, true) + '<span class="grow"><span class="t">' + esc(r.title || r.task_id) + '</span><span class="s">' + esc(r.trainee) + " · " + H.plural(r.unread, "תגובה חדשה", "תגובות חדשות") + "</span></span>" +
      '<span class="sigtag">חדש</span><span class="go">לקרוא</span></a>';
  }
  function stuckItem(t) {
    var u = t.user;
    return '<a class="li isstuck" href="#/trainee/' + u.id + '">' + H.avatar(u.display_name, true) + '<span class="grow"><span class="t">' + esc(u.display_name) + '</span><span class="s">' +
      (t.live_drills ? "בתרגיל עכשיו" : t.last_activity ? "פעילות אחרונה " + H.ago(t.last_activity) : "עוד לא התחיל") + "</span></span>" + (t.live_drills ? H.pill("bad", "בתרגיל") : H.pill("warn", "תקוע")) + '<span class="go">לכרטיס</span></a>';
  }
  function examPill() { return '<span class="gdk exam">מבחן</span>'; }
  /* a queue item: a submission (#/review/id) or an exam request (#/exam/trainee/chapter) */
  function qHref(s) { return s.href || "#/review/" + s.id; }

  /* ---------- trainee card ----------
     One line of progress, what waits for the mentor, the tasks by topic (skip), then the rest closed under "עוד". */
  App.route("/trainee/:id", function (v, p) {
    return App.get("/api/manager/trainee/" + p.id).then(function (d) {
      var u = d.user, pr = d.progress, c = pr.counts;
      App.rememberTrainee(u.id, u.display_name);
      var waiting = d.submissions.filter(function (s) { return s.status === "pending"; });
      var exWait = (d.exam_topics || []).filter(function (e) { return e.pending; });
      var subLi = function (s) {
        return '<a class="li" href="#/review/' + s.id + '">' + (s.kind === "exam" ? examPill() : "") + '<span class="grow"><span class="t">' + esc(s.title || s.task_id) + '</span><span class="s">' + H.fmtDate(s.created_at) + (s.score ? " · ציון " + s.score + "/5" : "") + "</span></span>" + H.subPillFor(s.status, s.kind === "exam") + "</a>";
      };
      var where = pr.flag === "done" ? "סיים" : pr.last_activity ? (pr.current_part || "") : "לא התחיל";
      var html = '<div class="wrap mtrainee"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/">הבית</a><span aria-hidden="true">›</span><span>' + esc(u.display_name) + "</span></div>" +
        '<section class="card thead"><div class="row thid">' + H.avatar(u.display_name, true, true) +
        '<div class="grow"><h1>' + esc(u.display_name) + '</h1><div class="row small muted"><span class="mono">' + esc(u.username) + "</span>" +
        H.flagPill(H.progFlag(pr)) + "<span>פעיל " + H.ago(pr.last_activity) + "</span></div></div>" +
        '<div class="row tacts"><button type="button" class="btn" id="mkdrill">תרגיל lab</button><a class="btn ghost" href="#/course?user=' + u.id + '">התוכנית שלו</a></div></div>' +
        '<div class="tline"><span class="tl-where"><b>' + esc(where) + "</b></span>" + H.bar(pr.pct) +
        '<span class="tl-n"><b>' + c.approved + "/" + c.tasks + "</b> משימות" + (c.skipped ? " · " + c.skipped + " פטור" : "") + "</span>" +
        '<span class="tl-n"><b>' + c.read + "/" + c.chapters + "</b> פרקים</span></div></section>" +
        '<div class="grid side"><div class="stack">' +
        (waiting.length + exWait.length ? '<section class="card twait"><div class="hd"><h2>מחכה לך <span class="sigtag">' + (waiting.length + exWait.length) + '</span></h2></div><div class="list">' +
          exWait.map(function (e) { return '<a class="li" href="#/exam/' + u.id + "/" + esc(e.chapter_id) + '">' + examPill() + '<span class="grow"><span class="t">' + esc(e.title) + '</span><span class="s">' + (e.last ? H.fmtDate(e.last.created_at) : "") + '</span></span><span class="go">לבחון</span></a>'; }).join("") +
          waiting.map(function (s) { return '<a class="li" href="#/review/' + s.id + '">' + (s.kind === "exam" ? examPill() : "") + '<span class="grow"><span class="t">' + esc(s.title || s.task_id) + '</span><span class="s">' + H.fmtDate(s.created_at) + '</span></span><span class="go">לבדוק</span></a>'; }).join("") + "</div></section>" : "") +
        planCard(d) +
        '<details class="card tmore"><summary>היסטוריה</summary><div class="tabs" role="tablist" aria-label="פעילות הנחפף">' + tab("subs", "הגשות", d.submissions.length, true) + tab("reads", "קריאה", d.reads.length) + tab("hints", "רמזים", d.hints.length) + tab("drills", "תרגילים", d.drills.length) + tab("weeks", "לפי שבוע", pr.weeks.length) + "</div>" +
        '<div data-pane="subs">' + (d.submissions.length ? '<div class="list">' + d.submissions.map(subLi).join("") + "</div>" : H.emptyState("אין הגשות", "")) + "</div>" +
        '<div data-pane="reads" hidden>' + (d.reads.length ? '<div class="list">' + d.reads.map(function (x) { return '<a class="li" href="#/ch/' + esc(x.chapter_id) + "?user=" + u.id + '"><span class="grow"><span class="t">' + esc(x.title) + '</span></span><span class="when">' + H.ago(x.read_at) + "</span></a>"; }).join("") + "</div>" : H.emptyState("אין", "")) + "</div>" +
        '<div data-pane="hints" hidden>' + (d.hints.length ? '<div class="list">' + d.hints.map(function (x) { return '<a class="li" href="#/task/' + esc(x.task_id) + "?user=" + u.id + '"><span class="grow"><span class="t">' + esc(x.title || x.task_id) + '</span><span class="s">רמז ' + (x.hint_no + 1) + '</span></span><span class="when">' + H.ago(x.opened_at) + "</span></a>"; }).join("") + "</div>" : H.emptyState("אין", "")) + "</div>" +
        '<div data-pane="drills" hidden>' + (d.drills.length ? '<div class="list">' + d.drills.map(function (x) { return '<a class="li" href="#/drill/' + x.id + '"><span class="grow"><span class="t">' + esc(x.title || x.task_id) + '</span><span class="s">' + H.fmtDate(x.created_at) + "</span></span>" + App.drillPill(x.state) + "</a>"; }).join("") + "</div>" : H.emptyState("אין", "")) + "</div>" +
        '<div data-pane="weeks" hidden><div class="trun">' + fibre(pr, true) + '<div class="legend small muted"><span><i class="lg-cur"></i>עכשיו' + (pr.current_week ? " שבוע " + pr.current_week : "") + '</span><span><i class="lg-exp"></i>לפי התוכנית' + (pr.expected_week ? " שבוע " + pr.expected_week : "") + "</span></div></div>" +
        '<div class="tblwrap" style="box-shadow:none"><table class="tbl wtbl"><thead><tr><th scope="col">שבוע</th><th scope="col">נושא</th><th scope="col" style="width:22%">התקדמות</th><th scope="col" class="num">פרקים</th><th scope="col" class="num">משימות</th></tr></thead><tbody>' +
        pr.weeks.map(function (w) {
          return "<tr" + (w.week === pr.current_week ? ' class="cur"' : "") + "><td><b>" + w.week + "</b>" + (w.week === pr.expected_week ? ' <span class="pill nodot planw">לפי התוכנית</span>' : "") + "</td><td>" + esc(w.descr) +
            "</td><td>" + H.bar(w.pct, w.complete ? "mint" : "") + '</td><td class="num">' + w.read + "/" + w.chapters + '</td><td class="num">' + w.approved + "/" + w.tasks + "</td></tr>";
        }).join("") + "</tbody></table></div></div></details></div>" +
        '<aside class="stack">' + examsCard(d, u) +
        '<details class="card tmore"' + (u.note ? " open" : "") + '><summary>הערות ופרטים</summary><form class="form" id="tform">' +
        '<label class="f">הערות שלך<span class="h">הנחפף לא רואה</span><textarea class="in" name="note" rows="5" dir="auto">' + esc(u.note || "") + "</textarea></label>" +
        '<label class="f">תאריך התחלה<input class="in" type="date" name="start_date" value="' + esc(u.start_date || "") + '"></label>' +
        '<div class="row"><button class="btn pri" type="submit">שמירה</button><span class="grow"></span><button type="button" class="btn ghost sm" id="reset">סיסמה חדשה</button></div></form></details>' +
        "</aside></div></div>";
      v.innerHTML = html;
      H.bindTabs(v);
      $("#tform").addEventListener("submit", function (e) {
        e.preventDefault(); var f = e.target, b = f.querySelector("[type=submit]"); H.busy(b, true);
        App.patch("/api/manager/trainee/" + u.id, {start_date: f.elements.start_date.value || null, note: f.elements.note.value})
          .then(function () { H.toast("נשמר"); App.refresh("#tform [type=submit]"); }, function (x) { H.busy(b, false); H.fail(x); });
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
    var topics = [], open = planOpen[d.user.id] || {}, cur = d.progress.current_part, nSkip = 0, dates = d.topic_dates || {}, today = H.isoDate();
    var full = {}; (d.progress.parts || []).forEach(function (p) { full[p.part] = p.complete; });
    plan.forEach(function (c) {
      if (!topics.length || topics[topics.length - 1].part !== c.part) topics.push({part: c.part, chapters: []});
      topics[topics.length - 1].chapters.push(c);
      c.tasks.forEach(function (t) { if (t.skip) nSkip++; });
    });
    return '<section class="card mplan" id="mplan"><div class="hd"><h2>משימות</h2>' + (nSkip ? '<span class="small muted">' + nSkip + " פטור</span>" : "") + "</div>" +
      topics.map(function (T) {
        var all = 0, sk = 0, ok = 0;
        T.chapters.forEach(function (c) { c.tasks.forEach(function (t) { all++; if (t.skip) sk++; else if (t.status === "approved") ok++; }); });
        var isOpen = hasKey(open, T.part) ? open[T.part] : T.part === cur;
        var due = dates[T.part] || "", late = due && due < today && !full[T.part];
        return '<details class="mptopic" data-part="' + esc(T.part) + '"' + (isOpen ? " open" : "") + '><summary><span class="grow">' + esc(T.part || "ללא נושא") + '</span><span class="small muted">' +
          (due ? '<span class="mpdue' + (late ? " late" : "") + '">' + (late ? "עבר היעד " : "עד ") + H.fmtDate(Date.parse(due + "T12:00:00") / 1000, false) + "</span> · " : "") +
          ok + "/" + all + (sk ? " · " + sk + " פטור" : "") + "</span></summary>" +
          '<label class="mpdate">לסיים את הנושא עד<input class="in" type="date" data-due="' + esc(T.part) + '" value="' + esc(due) + '"><span class="small muted">רק אתה רואה</span></label>' +
          T.chapters.map(function (c) {
            var allSk = c.tasks.every(function (t) { return t.skip || t.status === "approved"; }), anySk = c.tasks.some(function (t) { return t.skip; });
            return '<div class="mpch" data-ch="' + esc(c.id) + '"><div class="mpchh"><a href="#/ch/' + esc(c.id) + "?user=" + d.user.id + '" class="grow">' + esc(c.title) + "</a>" +
              (anySk ? '<button type="button" class="btn sm ghost" data-unskipch="' + esc(c.id) + '">בטל פטור לפרק</button>' : "") +
              (allSk ? "" : '<button type="button" class="btn sm ghost" data-skipch="' + esc(c.id) + '">פטור לכל הפרק</button>') + "</div>" +
              '<ul class="mptasks">' + c.tasks.map(function (t) {
                return '<li data-task="' + esc(t.id) + '"' + (t.skip ? ' class="skipped"' : "") + ">" + (t.exam ? examPill() : "") +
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
    /* the target date of a topic: a typed date fires "change" on every part of it, so wait for a pause and a real year */
    var saveDue = H.debounce(function (x) {
      if (x.value && x.value < "2000") return;
      var td = {}; td[x.dataset.due] = x.value || null;
      App.patch("/api/manager/trainee/" + uid, {topic_dates: td}).then(function () {
        H.toast(x.value ? "היעד נשמר" : "היעד הוסר"); App.refresh('[data-due="' + x.dataset.due + '"]');
      }, H.fail);
    }, 700);
    card.addEventListener("change", function (e) { if (e.target.matches("input[data-due]")) saveDue(e.target); });
    card.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      if (b.dataset.skip) {
        var t = byId[b.dataset.skip];
        skipDialog(uid, name, {task_ids: [t.id]}, "פטור מ״" + t.title + "״", t.exam ?
          "ייחשב כעבר. כשכל חלקי החובה עברו, הנושא הבא נפתח." : "תיחשב כגמורה. אפשר לבטל בכל רגע.", '[data-task="' + t.id + '"] button');
      } else if (b.dataset.skipch) {
        var c = chs[b.dataset.skipch], left = c.tasks.filter(function (x) { return !x.skip; }), ex = left.some(function (x) { return x.exam; });
        skipDialog(uid, name, {chapter_id: c.id}, "פטור לכל ״" + c.title + "״", H.plural(left.length, "משימה אחת תיחשב כגמורה", "משימות ייחשבו כגמורות") +
          "." + (ex ? " המבחן בפרק ייחשב כעבר." : ""), '[data-ch="' + c.id + '"] button');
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
      '<label class="f">הערה לנחפף (לא חובה)<textarea class="in" name="note" rows="2" maxlength="1000" dir="auto"></textarea></label>' +
      '<div class="alert bad" id="skerr" hidden></div><div class="acts"><button type="button" class="btn" data-close>ביטול</button><button class="btn pri" type="submit">פטור</button></div></form>');
    var f = md.el.querySelector("#skf");
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var b = f.querySelector("[type=submit]"); H.busy(b, true);
      body.note = f.elements.note.value;
      App.post("/api/manager/trainee/" + uid + "/skip", body).then(function () {
        md.close(); H.toast("נשמר: פטור"); App.refresh(focusSel);
      }, function (x) { H.busy(b, false); var er = md.el.querySelector("#skerr"); er.hidden = false; er.textContent = x.message || "השמירה נכשלה"; });
    });
  }

  /* the exams (בחנים) this trainee must pass; each one not yet approved keeps the chapters after it closed */
  var EXAM_PILL = {passed: ["ok", "עבר"], skipped: ["skip nodot", "פטור"], waiting: ["warn", "ביקש מבחן"], again: ["bad", "חוזר על החומר"], ready: ["", "עוד לא ביקש"]};
  function examsCard(d, u) {
    var ts = d.exam_topics || [];
    if (!ts.length) return "";
    var passed = ts.filter(function (e) { return e.status === "passed"; }).length, skipped = ts.filter(function (e) { return e.status === "skipped"; }).length;
    return '<section class="card mexams"><div class="hd"><h2>מבחנים</h2><span class="small muted">' + passed + "/" + ts.length + " עברו" + (skipped ? " · " + skipped + " פטור" : "") + '</span></div><div class="list">' + ts.map(function (e) {
        var x = EXAM_PILL[e.status] || EXAM_PILL.ready;
        return '<a class="li" href="#/exam/' + u.id + "/" + esc(e.chapter_id) + '">' + examPill() + '<span class="grow"><span class="t">' + esc(e.title) + "</span>" +
          (e.attempts ? '<span class="s">' + H.plural(e.attempts, "ניסיון אחד", "ניסיונות") + "</span>" : "") + "</span>" + H.pill(x[0], x[1]) + "</a>";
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
  /* what the AI already answered: closed, one click to read an answer and change the decision */
  function aiChecked(rows) {
    if (!rows.length) return "";
    return '<details class="card" id="aidone" style="margin-top:16px"><summary>נבדקו על ידי ה-<bdi>AI</bdi> <bdi>(' + rows.length + ')</bdi></summary><div class="list">' + rows.map(function (s) {
      return '<a class="li" href="#/review/' + s.id + '"><span class="grow"><span class="t">' + esc(s.title || s.task_id) + '</span><span class="s">' + esc(s.trainee) + " · " + H.fmtDate(s.reviewed_at) + "</span></span>" + H.subPillFor(s.status, false) + "</a>";
    }).join("") + "</div></details>";
  }

  App.route("/reviews", function (v) {
    return App.get("/api/manager/queue").then(function (d) {
      var all = d.items, rep = d.replies || [];
      /* the same rows as the home's list, oldest first, then the replies */
      v.innerHTML = '<div class="wrap mreviews"><div class="ph"><div><h1>לבדיקה</h1></div></div>' +
        '<div class="card mwait" id="ql">' + (all.length + rep.length ? '<div class="list">' + all.map(queueItem).join("") + rep.map(replyItem).join("") + "</div>" : H.emptyState("אין מה לבדוק", "")) + "</div>" + aiChecked(d.ai_checked || []) + "</div>";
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
      v.innerHTML = '<div class="wrap manswers"><div class="ph"><div><h1>תשובות</h1></div></div>' +
        '<div class="atools card" role="search"><label class="sr" for="aq">חיפוש בשאלות ובתשובות</label><input id="aq" class="in" type="search" placeholder="חיפוש: מילה מהשאלה או מהתשובה" autocomplete="off" dir="auto">' +
        '<span class="acount small muted" id="acount" aria-live="polite"></span>' +
        '<details class="amore"><summary>עוד</summary><div class="amorein"><label class="sr" for="apart">נושא</label><select id="apart" class="in"><option value="">כל הנושאים</option>' + parts.map(function (P, i) { return '<option value="' + i + '">' + esc(P.name) + "</option>"; }).join("") + "</select>" +
        '<label class="sr" for="atype">סוג משימה</label><select id="atype" class="in"><option value="">כל הסוגים</option>' + types.map(function (k) { return '<option value="' + esc(k) + '">' + esc(ATYPE[k] || k) + "</option>"; }).join("") + "</select>" +
        '<button type="button" class="btn sm" id="aopen">לפתוח הכול</button><button type="button" class="btn sm" id="aclose">לסגור הכול</button><button type="button" class="btn sm ghost" id="aprint">הדפסה</button>' +
        (missing ? '<span class="small muted">' + H.plural(missing, "משימה אחת בלי תשובה כתובה", "משימות בלי תשובה כתובה") + "</span>" : "") + "</div></details></div>" +
        '<div class="agrid">' + idx + '<div class="amain">' + main + '<div id="anone" hidden>' + H.emptyState("לא נמצא", "") + "</div></div></div></div>";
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
        /* a search that leaves a few tasks opens them: the answer is on screen without another click */
        if (words.length && shown <= 3) Object.keys(els).forEach(function (k) { if (!els[k].hidden) els[k].open = true; });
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

  var CK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  var BK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
  function nextBtn(q) { return q.length ? '<a class="btn" href="' + esc(qHref(q[0])) + '">לפריט הבא (' + q.length + ")</a>" : ""; }
  /* ---------- review one submission ----------
     The answer, the written answer beside it, one box for the trainee and two buttons that decide at once.
     Score, a file and the mentor's own note stay under "עוד". */
  App.route("/review/:id", function (v, p) {
    return App.get("/api/submissions/" + p.id).then(function (s) {
      return Promise.all([App.get("/api/task/" + encodeURIComponent(s.task.id) + "?user=" + s.user_id).catch(function () { return null; }), App.get("/api/manager/queue")]).then(function (r) {
        var t = r[0], q = r[1].items.filter(function (x) { return x.exam_request || x.id !== s.id; });
        var exam = (t && t.kind === "exam") || s.task.kind === "exam";
        var latest = !t || !t.submissions || !t.submissions.length || t.submissions[0].id === s.id;
        var verdict = s.status === "approved" ? ["ok", exam ? "עבר" : "אושר"] : s.status === "needs_work" ? [exam ? "bad" : "warn", exam ? "לא עבר" : "הוחזר לתיקון"] : null;
        var notesHtml = t && t.mentor_html ? H.mentorNotes(t.mentor_html) : "";
        var hints = t && t.hints_opened && t.hints_opened.length ? '<span class="small muted rvhints">פתח ' + t.hints_opened.length + "/" + t.hints.length + " רמזים</span>" : "";
        var more = !!(s.private_note || s.private_note_prev);
        var html = '<div class="wrap mreview"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/reviews">לבדיקה</a><span aria-hidden="true">›</span><a href="#/trainee/' + s.trainee.id + '">' + esc(s.trainee.display_name) + '</a><span aria-hidden="true">›</span><span>' + esc(s.task.title) + "</span></div>" +
          '<div class="ph"><div><h1>' + esc(s.task.title) + '</h1><p class="row">' + (exam ? examPill() : "") + H.subPillFor(s.status, exam) + '<span class="small muted">' + esc(s.trainee.display_name) + " · " + H.fmtDate(s.created_at) + "</span>" + hints + "</p></div>" + nextBtn(q) + "</div>" +
          (!latest ? '<div class="alert warn" style="margin-bottom:16px"><div class="grow">יש גרסה חדשה יותר.</div><a class="btn sm" href="#/review/' + t.submissions[0].id + '">לגרסה החדשה</a></div>' : "") +
          '<div class="rvgrid"><div class="stack rvmain">' + App.subThread(s, {annotate: true}) +
          (t ? '<details class="card taskview"><summary>השאלה</summary><div class="prose">' + t.body_html + "</div></details>" : "") +
          '</div><aside class="rvside">' +
          '<form class="card form" id="rv"><h2 id="rvt" class="sr">ההחלטה</h2>' +
          (verdict ? '<div class="verdict ' + verdict[0] + '">' + (verdict[0] === "ok" ? CK : BK) + "<span><b>" + verdict[1] + "</b></span></div>" : "") +
          (s.open_notes ? '<p class="small rvp rvopen">' + H.plural(s.open_notes, "הערה פתוחה אחת תישלח עם ההחלטה", "הערות פתוחות יישלחו עם ההחלטה") + "</p>" : "") +
          '<label class="f"><span class="sr">הערה לנחפף</span><textarea class="in" name="comment" rows="4" dir="auto" placeholder="' + (exam ? "הערה לנחפף (חובה אם לא עבר)" : "הערה לנחפף (חובה כשמחזירים)") + '"></textarea></label>' +
          '<div class="rvdec" role="group" aria-labelledby="rvt"><button type="submit" class="btn mint" data-d="approved">' + CK + (exam ? "עבר" : "לאשר") + '</button>' +
          '<button type="submit" class="btn pri" data-d="needs_work">' + BK + (exam ? "לא עבר" : "להחזיר לתיקון") + "</button></div>" +
          '<button type="submit" class="rvq" data-d="comment">רק לשלוח את ההערה, בלי החלטה</button>' +
          '<details class="rvmore"' + (more ? " open" : "") + "><summary>עוד: ציון, קובץ, הערה לעצמך</summary>" +
          '<div class="f rvscore"><span id="rvs">ציון</span><div class="stars" role="group" aria-labelledby="rvs">' + [1, 2, 3, 4, 5].map(function (n) { return '<button type="button" data-s="' + n + '" aria-label="ציון ' + n + ' מתוך 5" aria-pressed="' + (s.score === n) + '">' + n + "</button>"; }).join("") + "</div></div>" +
          '<div class="rvbox"><label class="drop small">' + H.icon("clip") + '<span>קובץ לנחפף</span><input type="file" multiple></label><div class="files" data-files></div></div>' +
          '<div class="rvbox rvpriv"><label class="f"><span class="rvl">הערה לעצמך <span class="pill nodot">הנחפף לא רואה</span></span>' +
          '<textarea class="in" name="private_note" rows="2" dir="auto">' + esc(s.private_note || "") + "</textarea></label>" +
          (s.private_note_prev ? '<p class="small rvprev"><span class="muted">מהגרסה הקודמת:</span> <span dir="auto">' + esc(s.private_note_prev) + "</span></p>" : "") +
          '<button type="button" class="btn sm" id="rvpsave">שמירת ההערה לעצמך</button></div></details></form>' +
          (t ? '<section class="card mnotes"><h2 class="mnh">התשובה</h2><div class="mentorbox prose">' + (notesHtml || '<p class="muted">אין תשובה כתובה.</p>') + '</div><a class="small mnlink" href="#/answers?task=' + encodeURIComponent(t.id) + '">כל התשובות</a></section>' : "") +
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
        var form = $("#rv"), decision = null, score = s.score || null, rvFiles = App.attachFiles(form);
        var pn = form.elements.private_note, pn0 = s.private_note || "";
        /* each decision button submits the form; the click names the decision first */
        $$("[data-d]", form).forEach(function (b) { b.addEventListener("click", function () { decision = b.dataset.d; }); });
        function savePrivate() {
          return pn.value.trim() === pn0.trim() ? Promise.resolve(false) : App.post("/api/submissions/" + s.id + "/private_note", {private_note: pn.value}).then(function () { return true; });
        }
        $("#rvpsave", form).addEventListener("click", function () {
          var b = this; H.busy(b, true);
          savePrivate().then(function () { H.toast("נשמר"); App.refresh("#rvpsave"); }, function (x) { H.busy(b, false); H.fail(x); });
        });
        $$("[data-s]", form).forEach(function (b) {
          b.addEventListener("click", function () { score = score === +b.dataset.s ? null : +b.dataset.s; $$("[data-s]", form).forEach(function (x) { x.setAttribute("aria-pressed", +x.dataset.s === score); }); });
        });
        form.addEventListener("submit", function (e) {
          e.preventDefault();
          var d = (e.submitter && e.submitter.dataset.d) || decision; if (!d) return;
          var sb = form.querySelector('[data-d="' + d + '"]'), body = form.elements.comment.value;
          if (d === "comment") {
            var fl = rvFiles();
            if (!body.trim() && !fl.length) { form.elements.comment.focus(); return H.toast("כותבים הערה לנחפף", true); }
            H.busy(sb, true);
            return App.post("/api/submissions/" + s.id + "/comments", {body: body, files: fl}).then(savePrivate).then(function () {
              H.toast("נשלח לנחפף"); App.refresh('[data-d="comment"]');
            }, function (x) { H.busy(sb, false); H.fail(x); });
          }
          if (d === "needs_work" && !body.trim()) { form.elements.comment.focus(); return H.toast(exam ? "כותבים לנחפף מה חסר" : "כותבים לנחפף מה לתקן", true); }
          H.busy(sb, true);
          App.post("/api/submissions/" + s.id + "/review", {decision: d, comment: body, score: score, files: rvFiles(), private_note: pn.value}).then(function () {
            H.toast(d === "approved" ? (exam ? "נשמר: עבר" : "ההגשה אושרה") : (exam ? "נשמר: לא עבר" : "ההגשה הוחזרה לתיקון")); App.refreshMe().catch(function () {});
            App.go(q.length ? qHref(q[0]) : "#/");
          }, function (x) { H.busy(sb, false); H.fail(x); });
        });
      });
    });
  }, {nav: "reviews", roles: STAFF});

  /* ---------- the exam of one trainee on one topic ----------
     One decision on top: "עבר" decides at once; "לחזור על החומר" opens a list, one point per line, that the trainee
     sees (a line that names a chapter becomes its link). The guide (every part's questions and answers) is below,
     each part closed until the mentor opens it. */
  App.route("/exam/:uid/:cid", function (v, p) {
    return Promise.all([App.get("/api/manager/exam/" + p.uid + "/" + encodeURIComponent(p.cid)), App.get("/api/manager/queue")]).then(function (r) {
      var ex = r[0], u = ex.trainee, last = ex.requests[0], pend = ex.pending ? last : null;
      var q = r[1].items.filter(function (x) { return !(x.exam_request && x.user_id === u.id && x.chapter_id === ex.chapter_id); });
      App.rememberTrainee(u.id, u.display_name);
      var x = EXAM_PILL[ex.status] || EXAM_PILL.ready;
      var guide = ex.guide.map(function (g, i) {
        return '<details class="card exguide" id="part-' + esc(g.id) + '"><summary class="exgh"><span class="exn">' + (i + 1) + "</span><h2>" + esc(g.title) + "</h2>" + (g.required ? "" : '<span class="pill nodot">רשות</span>') + "</summary>" +
          '<div class="exgq"><h3>השאלות</h3><div class="prose">' + g.body_html + "</div>" +
          (g.hints.length ? '<details class="exgh2"><summary>רמזים (' + g.hints.length + ")</summary>" + g.hints.map(function (h) { return '<div class="ahint"><b>' + esc(h.label || "רמז") + '</b><div class="prose">' + (h.html || "") + "</div></div>"; }).join("") + "</details>" : "") + "</div>" +
          '<div class="exga"><h3>תשובות ומה לבדוק</h3>' + (g.mentor_html ? '<div class="mentorbox prose">' + H.mentorNotes(g.mentor_html) + "</div>" : '<p class="muted">אין תשובה כתובה.</p>') + "</div></details>";
      }).join("");
      var hist = ex.requests.filter(function (rq) { return rq.status !== "pending"; });
      var html = '<div class="wrap mexam"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/reviews">לבדיקה</a><span aria-hidden="true">›</span><a href="#/trainee/' + u.id + '">' + esc(u.display_name) + '</a><span aria-hidden="true">›</span><span>' + esc(ex.title) + "</span></div>" +
        '<div class="ph"><div><h1>' + esc(ex.title) + " · " + esc(u.display_name) + '</h1><p class="row">' + H.pill(x[0], x[1]) + '<span class="small muted">' +
        (pend ? "ביקש " + H.fmtDate(pend.created_at) : "") + (hist.length ? (pend ? " · " : "") + H.plural(hist.length, "ניסיון קודם אחד", "ניסיונות קודמים") : "") + "</span></p></div>" + nextBtn(q) + "</div>" +
        '<div class="rvgrid"><div class="stack rvmain">' +
        (pend && pend.note ? '<section class="card exreq"><p dir="auto">' + esc(pend.note) + "</p></section>" : "") +
        '<h2 class="exgt">המדריך לבחינה</h2>' + guide +
        "</div><aside class=\"rvside\">" +
        '<form class="card form" id="exd"><h2 id="exdt" class="sr">ההחלטה</h2>' +
        (last && last.status !== "pending" ? '<div class="verdict ' + (last.status === "passed" ? "ok" : "warn") + '">' + (last.status === "passed" ? CK : BK) + "<span><b>" + (last.status === "passed" ? "עבר" : "חוזר על החומר") + '</b><span class="small">' + H.fmtDate(last.decided_at) + "</span></span></div>" : "") +
        (ex.status === "skipped" ? '<p class="small muted rvp">פטור מהמבחן. <a href="#/trainee/' + u.id + '">לביטול בכרטיס</a></p>' : "") +
        '<div class="rvdec" role="group" aria-labelledby="exdt"><button type="submit" class="btn mint" data-d="passed">' + CK + "עבר</button>" +
        '<button type="button" class="btn" id="exagain" aria-expanded="false">' + BK + "לחזור על החומר</button></div>" +
        '<div id="exitems" hidden><label class="f">מה לחזור עליו<span class="h" id="exih">שורה לכל נקודה</span><textarea class="in" name="items" rows="5" dir="auto"></textarea></label>' +
        (ex.review.length ? '<div class="exchips" role="group" aria-label="הוספת פרק לרשימה">' + ex.review.map(function (c) { return '<button type="button" class="chip" data-add="' + esc(c.title) + '">' + esc(c.title) + "</button>"; }).join("") + "</div>" : "") +
        '<button class="btn pri" type="submit" data-d="again" id="exsend">שליחה לנחפף</button></div>' +
        '<details class="rvmore"><summary>הערה לנחפף</summary><label class="f"><span class="sr">הערה לנחפף</span><textarea class="in" name="comment" rows="3" dir="auto"></textarea></label></details></form>' +
        (hist.length ? '<details class="card exhistm"><summary>ניסיונות קודמים (' + hist.length + ')</summary><ol class="list">' + hist.map(function (rq) {
          return '<li class="li"><span class="grow">' + H.pill(rq.status === "passed" ? "ok" : "bad", rq.status === "passed" ? "עבר" : "חזר לחומר") + ' <span class="small muted">' + H.fmtDate(rq.decided_at) + (rq.decided_by_name ? " · " + esc(rq.decided_by_name) : "") + "</span>" +
            (rq.items.length ? App.examItems(rq.items) : "") + (rq.comment ? '<span class="small" dir="auto">' + esc(rq.comment) + "</span>" : "") + "</span></li>";
        }).join("") + "</ol></details>" : "") +
        (ex.review.length ? '<details class="card"><summary>החומר של הנושא</summary><ul class="exreadl">' + ex.review.map(function (c) {
          return '<li><a href="#/ch/' + esc(c.id) + "?user=" + u.id + '">' + esc(c.title) + "</a>" + (c.read ? H.pill("ok", "נקרא") : H.pill("", "לא סומן")) + "</li>"; }).join("") + "</ul></details>" : "") +
        "</aside></div></div>";
      v.innerHTML = html;
      H.enhanceContent(v.querySelector(".rvmain"));
      var form = $("#exd", v), box = $("#exitems", v), ta = form.elements.items, tog = $("#exagain", form);
      tog.addEventListener("click", function () {
        box.hidden = !box.hidden; tog.setAttribute("aria-expanded", !box.hidden);
        if (!box.hidden) ta.focus();
      });
      $$("[data-add]", form).forEach(function (b) {
        b.addEventListener("click", function () { ta.value = (ta.value.trim() ? ta.value.replace(/\s*$/, "") + "\n" : "") + b.dataset.add; ta.focus(); });
      });
      var decision = null;
      $$("[type=submit][data-d]", form).forEach(function (b) { b.addEventListener("click", function () { decision = b.dataset.d; }); });
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var d = (e.submitter && e.submitter.dataset.d) || decision; if (!d) return;
        var sb = form.querySelector('[type=submit][data-d="' + d + '"]');
        var items = ta.value.split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
        if (d === "again" && !items.length) { ta.focus(); return H.toast("כותבים מה לחזור עליו, שורה לכל נקודה", true); }
        H.busy(sb, true);
        App.post("/api/manager/exam/" + u.id + "/" + encodeURIComponent(ex.chapter_id), {decision: d, items: d === "again" ? items : [], comment: form.elements.comment.value}).then(function () {
          H.toast(d === "passed" ? "נשמר: עבר. הנושא הבא נפתח" : "נשלח לנחפף: לחזור על החומר"); App.refreshMe().catch(function () {});
          App.go(q.length ? qHref(q[0]) : "#/");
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
      '<label class="f">שם משתמש<span class="h">באנגלית</span><input class="in ltr" name="username" autocomplete="off" spellcheck="false" required pattern="[A-Za-z0-9._\\-]{2,40}" placeholder="israel.i"></label>' +
      '<label class="f">סיסמה<input class="in ltr" name="password" autocomplete="off" spellcheck="false" required minlength="3" value="' + App.suggestPassword() + '"></label>' +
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
      App.post("/api/users", {display_name: nm, username: un, role: "trainee", password: pw, start_date: H.isoDate()}).then(function () {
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
