/* GameDay: lab drills (pick, dry run, break, restore, end: all on the drill page), run history, and the raw console. */
"use strict";
(function () {
  var H = App.h, esc = H.esc, $ = H.$, $$ = H.$$;
  var STAFF = ["admin"];
  var DRILL = {planned: ["", "מתוכנן"], live: ["bad", "פעיל"], solved: ["info", "הסתיים"], restored: ["ok", "שוחזר"], closed: ["", "נסגר"]};
  var RESULT = {solved: ["ok", "נפתר"], unsolved: ["bad", "לא נפתר"]};
  /* the result the mentor clicked, once there is one, says more than the state */
  App.drillPill = function (s, result) { var x = (result && RESULT[result]) || DRILL[s] || ["", s]; return H.pill(x[0], x[1]); };
  var RUN = {running: ["info", "רץ"], ok: ["ok", "הצליח"], refused: ["warn", "נעצר"], failed: ["bad", "נכשל"]};
  function runPill(s) { var x = RUN[s] || ["", s]; return H.pill(x[0], x[1]); }
  function actLabel(a) { return a === "break" ? "שבירה" : "שחזור"; }
  function scNum(key) { return key.split("-")[0]; }

  function logHtml(lines) {
    if (!lines || !lines.length) return '<div class="log"><div class="ln"><span class="k">info</span><span class="t" dir="auto">אין פלט עדיין</span></div></div>';
    var LBL = {read: "read", change: "change", verify: "verify", info: "info", warn: "warn", guard: "guard", error: "error"};
    return '<div class="log" role="log" aria-label="פלט ההרצה" tabindex="0">' + lines.map(function (l) {
      return '<div class="ln ' + esc(l.k) + '"><span class="k">' + esc(LBL[l.k] || l.k) + '</span><span class="t" dir="auto">' + esc(l.t) + "</span>" + (l.d ? '<span class="d">' + esc(l.d) + "</span>" : "") + "</div>";
    }).join("") + "</div>";
  }
  App.logHtml = logHtml;

  function poll(id, cb) {
    var still = App.stillHere, misses = 0;
    function step() {
      if (still && !still()) return;
      App.get("/api/gameday/runs/" + id).then(function (r) {
        misses = 0; cb(r);
        if (r.status === "running") setTimeout(step, 1500);
      }, function (e) {
        /* a short network blip should not stop following a live run */
        if (++misses < 4 && e.status !== 404 && e.status !== 403) return setTimeout(step, 3000);
        H.fail(e);
      });
    }
    step();
  }

  /* the scenario's fields, prefilled with vals (the last break's values), and reading them back with the checks the server makes */
  function paramFields(s, vals) {
    vals = vals || {};
    return '<div class="grid g2">' + s.params.map(function (pa) {
      var v = vals[pa.name] != null ? String(vals[pa.name]) : "";
      var input = pa.choices ? '<select class="in ltr" name="p_' + esc(pa.name) + '">' + pa.choices.map(function (c) { return "<option" + (c === (v || pa.example) ? " selected" : "") + ">" + esc(c) + "</option>"; }).join("") + "</select>" :
        '<input class="in ltr" name="p_' + esc(pa.name) + '" value="' + esc(v) + '" ' + (pa.required ? 'required aria-required="true" ' : "") + 'aria-describedby="err-' + esc(pa.name) + '" placeholder="' + esc(pa.example || "") + '" autocomplete="off" spellcheck="false">';
      return '<label class="f"><span>' + esc(pa.label) + (pa.required || /לא חובה/.test(pa.label) ? "" : ' <span class="muted" style="font-weight:400">(לא חובה)</span>') + "</span>" + (pa.help ? '<span class="h">' + esc(pa.help) + "</span>" : "") + input +
        '<span class="h err" id="err-' + esc(pa.name) + '" data-err="' + esc(pa.name) + '" role="alert" hidden></span></label>';
    }).join("") + "</div>";
  }
  function readParams(f, s) {
    var params = {}, bad = false;
    s.params.forEach(function (pa) {
      var inp = f.elements["p_" + pa.name], val = inp.value.trim(), er = $('[data-err="' + pa.name + '"]', f);
      er.hidden = true; inp.classList.remove("bad");
      if (!val && !pa.required) return;
      var ok = !!val;
      try { if (ok && pa.pattern) ok = new RegExp(pa.pattern).test(val); } catch (x) { ok = true; }
      if (ok && pa.range) ok = +val >= pa.range[0] && +val <= pa.range[1];
      if (!ok) {
        if (!bad) inp.focus();
        bad = true; inp.classList.add("bad"); inp.setAttribute("aria-invalid", "true");
        er.textContent = val ? "הערך לא בפורמט הנכון" + (pa.example ? " (למשל " + pa.example + ")" : "") : "שדה חובה"; er.hidden = false;
      } else inp.removeAttribute("aria-invalid");
      params[pa.name] = val;
    });
    return bad ? null : params;
  }

  /* ---------- GameDay page: the lab drills first; history; the raw console under "מתקדם" ---------- */
  App.route("/gameday", function (v, p, q) {
    return Promise.all([App.get("/api/gameday"), App.get("/api/drills")]).then(function (r) {
      var g = r[0], drills = r[1].items;
      if (!g.scenarios.length) { v.innerHTML = '<div class="wrap narrow">' + H.emptyState("אין תרחישי GameDay", "התרחישים מוגדרים בשרת. כדאי לבדוק את גרסת המערכת.") + "</div>"; return; }
      var stored = function (k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } };
      var keys = g.scenarios.map(function (x) { return x.key; });
      var sel = [q.scenario, stored("onb-sc")].filter(function (k) { return keys.indexOf(k) >= 0; })[0] || keys[0];
      var tabNow = q.tab || (q.scenario ? "console" : "drills");
      if (["console", "drills", "runs"].indexOf(tabNow) < 0) tabNow = "drills";
      var faultBy = {};
      g.faults.forEach(function (f) { faultBy[f.scenario] = (faultBy[f.scenario] || []).concat([f]); });
      var html = '<div class="wrap mgd"><div class="ph"><div><h1>GameDay</h1><p>שוברים אובייקט אחד ב-lab, הנחפף מוצא ומתקן, ובסוף משחזרים.</p></div>' +
        '<button type="button" class="btn pri" id="newdrill">תרגיל lab</button></div>' +
        '<p class="small muted gdline">' + (g.apply_enabled ? "הרצה אמיתית מופעלת: לפני כל שינוי יש dry run ואישור מוקלד." : "השרת ב-dry run בלבד: הבדיקה מראה מה ישתנה, ושוברים ידנית.") + "</p>";
      if (g.faults.length) {
        html += '<section class="stack gdfaults"><h2>תקלות פתוחות במעבדה (' + g.faults.length + ")</h2>" + g.faults.map(function (f) {
          var dr = f.drill_id ? "#/drill/" + f.drill_id : "#/gameday?scenario=" + esc(f.scenario) + "&action=restore&target=" + f.target_id;
          return '<div class="fault"><span class="pill bad">פתוחה</span><div class="grow"><b>' + esc(f.title) + '</b><div class="small">' + H.ltr(f.target) + " · <span class=\"mono\">" + esc(f.object_key) + "</span> · מאז " + H.ago(f.since) + "</div></div>" +
            '<div class="row"><a class="btn sm" href="' + dr + '">לשחזר</a>' +
            '<button class="btn sm ghost" type="button" data-dismiss="' + f.break_run_id + '">שוחזר ידנית</button></div></div>';
        }).join("") + "</section>";
      }
      var activeDrills = drills.filter(function (d) { return d.state === "live" || d.state === "planned"; }).length;
      html += '<div class="tabs" role="tablist" aria-label="GameDay"><button type="button" role="tab" data-tab="drills" aria-selected="' + (tabNow === "drills") + '">תרגילים' +
        (activeDrills ? '<span class="count" aria-label="' + activeDrills + ' פעילים או מתוכננים">' + activeDrills + "</span>" : "") + '</button>' +
        '<button type="button" role="tab" data-tab="runs" aria-selected="' + (tabNow === "runs") + '">היסטוריה</button>' +
        '<button type="button" role="tab" data-tab="console" aria-selected="' + (tabNow === "console") + '">מתקדם</button></div>' +
        '<div data-pane="drills"' + (tabNow === "drills" ? "" : " hidden") + ">" + drillsTable(drills) +
        '<p class="small muted gdline">תרגול SANset לא צריך הפעלה: הנחפף פותח אותו לבד בפרק GameDay.</p></div>' +
        '<div data-pane="runs"' + (tabNow === "runs" ? "" : " hidden") + ">" + runsTable(g.runs) + "</div>" +
        '<div data-pane="console"' + (tabNow === "console" ? "" : " hidden") + '><p class="small muted gdline">מסוף ידני לכל תרחיש ו-target, בלי תרגיל. לתרגיל עם נחפף משתמשים בכפתור "תרגיל lab".</p><div class="gd-layout"><div class="sclist scroll" role="group" aria-label="תרחישים">' + g.scenarios.map(function (s) {
          return '<button type="button" class="sc" data-sc="' + esc(s.key) + '" aria-pressed="' + (s.key === sel) + '"><span class="row between"><span class="k">' + esc(s.kind_label) + '</span><span class="n">' + scNum(s.key) + "</span></span><b>" + esc(s.title) + "</b>" +
            (faultBy[s.key] ? '<span class="flt">תקלה פתוחה</span>' : "") + "</button>";
        }).join("") + '</div><div id="scpanel" aria-live="polite"></div></div></div></div>';
      v.innerHTML = html;
      H.bindTabs(v);
      $$(".sc", v).forEach(function (b) {
        b.addEventListener("click", function () {
          $$(".sc", v).forEach(function (x) { x.setAttribute("aria-pressed", x === b); });
          try { sessionStorage.setItem("onb-sc", b.dataset.sc); } catch (e) {}
          panel(g, b.dataset.sc, {}, drills, faultBy);
          if (window.innerWidth < 1000) $("#scpanel").scrollIntoView({behavior: "smooth"});
        });
      });
      $("#newdrill").addEventListener("click", function () { App.drillDialog(); });
      $$("[data-dismiss]", v).forEach(function (b) {
        b.addEventListener("click", function () {
          var md = H.modal('<h2>התקלה שוחזרה ידנית</h2><p class="muted" style="margin-top:0">שום סקריפט לא רץ. הסימון נרשם ביומן.</p>' +
            '<form class="form" id="dmf"><label class="f">מה נעשה במעבדה<textarea class="in" name="note" rows="3" maxlength="300" dir="auto" required></textarea></label>' +
            '<div class="acts"><button type="button" class="btn" data-close>ביטול</button><button class="btn pri" type="submit">סימון כמשוחזר</button></div></form>');
          var f = md.el.querySelector("#dmf");
          f.addEventListener("submit", function (e) {
            e.preventDefault(); var sb = f.querySelector("[type=submit]"); H.busy(sb, true);
            App.post("/api/gameday/faults/" + b.dataset.dismiss + "/dismiss", {note: f.elements.note.value}).then(function () { md.close(); H.toast("התקלה נסגרה"); App.render(); },
              function (x) { H.busy(sb, false); H.fail(x); });
          });
        });
      });
      $$("tr[data-href]", v).forEach(function (tr) { tr.addEventListener("click", function (e) { if (!e.target.closest("a,button")) location.hash = tr.dataset.href; }); });
      panel(g, sel, q, drills, faultBy);
    });
  }, {nav: "gameday", roles: STAFF});

  function drillsTable(drills) {
    if (!drills.length) return '<div class="card">' + H.emptyState("עוד אין תרגילים", "לוחצים \"תרגיל lab\", בוחרים נחפף ותרחיש, ושוברים מדף התרגיל.") + "</div>";
    return '<div class="tblwrap"><table class="tbl rsp"><thead><tr><th scope="col">נחפף</th><th scope="col">תרחיש</th><th scope="col">מצב</th><th scope="col">התחיל</th><th scope="col"><span class="sr">פעולות</span></th></tr></thead><tbody>' + drills.map(function (d) {
      return '<tr class="click" data-href="#/drill/' + d.id + '"><td><b>' + esc(d.trainee) + '</b></td><td class="wide">' + esc(d.title) + (d.target ? ' <span class="small muted">' + H.ltr(d.target) + "</span>" : "") + "</td><td>" + App.drillPill(d.state, d.result) +
        (d.fault_open ? " " + H.pill("bad", "תקלה פתוחה") : "") + '</td><td class="small muted">' + (d.started_at ? H.ago(d.started_at) : "עוד לא") + '</td><td class="num"><a class="btn sm" href="#/drill/' + d.id + '">פתיחה</a></td></tr>';
    }).join("") + "</tbody></table></div>";
  }
  function runsTable(runs) {
    if (!runs.length) return '<div class="card">' + H.emptyState("עוד לא היו הרצות", "כל dry run וכל הרצה אמיתית נשמרים כאן עם הפלט המלא.") + "</div>";
    return '<div class="tblwrap"><table class="tbl rsp"><thead><tr><th scope="col">#</th><th scope="col">מתי</th><th scope="col">מי</th><th scope="col">תרחיש</th><th scope="col">פעולה</th><th scope="col">target</th><th scope="col">תוצאה</th></tr></thead><tbody>' + runs.map(function (r) {
      return '<tr class="click" data-href="#/run/' + r.id + '"><td class="mono"><a href="#/run/' + r.id + '" aria-label="הרצה ' + r.id + '">#' + r.id + '</a></td><td class="small nowrap">' + H.fmtDate(r.created_at) + "</td><td>" + esc(r.user) + '</td><td class="wide">' + esc(r.title) + "</td><td>" +
        actLabel(r.action) + " · " + (r.mode === "dry_run" ? "dry run" : '<b>apply</b>') + "</td><td>" + H.ltr(r.target || "") + "</td><td>" + runPill(r.status) + "</td></tr>";
    }).join("") + "</tbody></table></div>";
  }

  function panel(g, key, q, drills, faultBy) {
    var s = g.scenarios.filter(function (x) { return x.key === key; })[0] || g.scenarios[0];
    var targets = g.targets.filter(function (t) { return t.kind === s.kind; });
    var faults = faultBy[s.key] || [];
    var action = q.action === "restore" || (faults.length && q.action !== "break") ? "restore" : "break";
    var myDrills = drills.filter(function (d) { return d.scenario === s.key && (d.state === "planned" || d.state === "live" || d.state === "solved"); });
    var el = $("#scpanel");
    var html = '<div class="card"><div class="row between"><div><h2 class="sct">' + esc(s.title) + '</h2><p class="small muted sck">' + esc(s.kind_label) + ' · <span class="mono">' + scNum(s.key) + "</span></p></div>" +
      (s.task_id ? '<a class="btn sm ghost" href="#/task/' + esc(s.task_id) + '">המשימה בתוכן</a>' : "") + "</div>" +
      '<p style="margin:10px 0 16px">' + esc(s.what) + "</p>" +
      '<ol class="steps" aria-label="שלבים"><li class="on" data-st="1" aria-current="step">פרטים</li><li data-st="2">dry run</li><li data-st="3">אישור והרצה</li><li data-st="4">תוצאה</li></ol>';
    if (!targets.length) {
      html += '<div class="alert info"><div class="grow"><b>אין target פעיל מסוג ' + esc(s.kind_label) + ".</b> מוסיפים מערכת מעבדה בעמוד ניהול › מערכות מעבדה, עם allow list לאובייקטים שמותר לגעת בהם.</div>" +
        '<a class="btn sm" href="#/admin/targets">להוספה</a>' + "</div></div>";
      el.innerHTML = html; return;
    }
    html += '<form class="form" id="gdf" novalidate><div class="row"><div class="seg" role="group" aria-label="פעולה"><button type="button" data-a="break" aria-pressed="' + (action === "break") + '">שבירה</button><button type="button" data-a="restore" aria-pressed="' + (action === "restore") + '">שחזור</button></div>' +
      '<label class="f" style="flex:1 1 220px">target<select class="in" name="target">' + targets.map(function (t) {
        var f = faults.filter(function (x) { return x.target_id === t.id; })[0];
        return '<option value="' + t.id + '"' + (String(t.id) === String(q.target || (faults[0] && faults[0].target_id)) ? " selected" : "") + ">" + esc(t.name) + (f ? " (תקלה פתוחה)" : "") + "</option>";
      }).join("") + "</select></label></div>" +
      '<div data-break>' + paramFields(s, {}) + '<p class="small muted" style="margin:8px 0 0">ערכי האובייקט נבדקים מול ה-allow list של ה-target: <span class="mono" data-allow></span></p></div>' +
      '<div data-restore class="alert info"><div class="grow" data-rtext></div></div>' +
      (myDrills.length ? '<label class="f">קישור לתרגיל<span class="h">כשהשבירה מצליחה, התרגיל מתחיל והנחפף מקבל התראה</span><select class="in" name="drill"><option value="">בלי תרגיל</option>' + myDrills.map(function (d) {
        return '<option value="' + d.id + '"' + (String(d.id) === String(q.drill) ? " selected" : "") + ">" + esc(d.trainee) + " · " + DRILL[d.state][1] + "</option>";
      }).join("") + "</select></label>" : "") +
      '<div class="row gdgo"><button class="btn pri" type="submit">הרצת dry run</button><span class="small muted">בטוח: לא מתחבר לשום מערכת. מראה בדיוק מה ייעשה.</span></div></form><div id="gdout" style="margin-top:18px"></div></div>';
    el.innerHTML = html;
    var f = $("#gdf");
    function setStep(n, okUpTo) {
      $$(".steps li", el).forEach(function (li) {
        var k = +li.dataset.st; li.className = k < n || k <= (okUpTo || 0) ? "ok" : k === n ? "on" : "";
        if (li.className === "on") li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
      });
    }
    function syncAction() {
      var a = $("[data-a][aria-pressed=true]", f).dataset.a, tid = +f.elements.target.value;
      var fault = faults.filter(function (x) { return x.target_id === tid; })[0];
      $("[data-break]", f).hidden = a !== "break";
      $("[data-restore]", f).hidden = a !== "restore";
      $$("[data-break] input, [data-break] select", f).forEach(function (i) { i.disabled = a !== "break"; });
      if (a === "restore") $("[data-rtext]", f).innerHTML = fault ? "השחזור משתמש בערכים שנשמרו בשבירה: <span class=\"mono\">" + esc(JSON.stringify(fault.params)) + "</span>. אם הנחפף כבר תיקן, הסקריפט מזהה את זה ולא משנה כלום." :
        "<b>אין תקלה פתוחה של התרחיש הזה על ה-target הזה.</b> אין מה לשחזר.";
      f.querySelector("[type=submit]").disabled = a === "restore" && !fault;
      var t = targets.filter(function (x) { return x.id === tid; })[0];
      var al = $("[data-allow]", f); if (al) al.textContent = t && t.allowed_objects.length ? t.allowed_objects.join("  ") : "(ריק: שום אובייקט לא מותר)";
      $("#gdout").innerHTML = ""; setStep(1);
    }
    $$("[data-a]", f).forEach(function (b) { b.addEventListener("click", function () { $$("[data-a]", f).forEach(function (x) { x.setAttribute("aria-pressed", x === b); }); syncAction(); }); });
    f.elements.target.addEventListener("change", syncAction);
    syncAction();
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var a = $("[data-a][aria-pressed=true]", f).dataset.a, params = a === "break" ? readParams(f, s) : {};
      if (!params) return;
      var b = f.querySelector("[type=submit]"); H.busy(b, true);
      App.post("/api/gameday/plan", {scenario: s.key, action: a, target_id: +f.elements.target.value, params: params, drill_id: f.elements.drill && f.elements.drill.value ? +f.elements.drill.value : null}).then(function (run) {
        H.busy(b, false); showPlan(run, g, setStep);
      }, function (x) { H.busy(b, false); H.fail(x); });
    });
  }

  function showPlan(run, g, setStep) {
    var out = $("#gdout"), ok = run.status === "ok";
    /* with apply off the plan is the end of the road: mark details and dry run done, and no step as the current one */
    if (ok && !g.apply_enabled) setStep(0, 2); else setStep(ok ? 3 : 2, ok ? 2 : 0);
    var html = '<h3 style="margin:0 0 8px">מה ייעשה <span class="small muted" style="font-weight:500">dry run #' + run.id + "</span></h3>" + logHtml(run.output);
    if (!ok) html += '<div class="alert warn" style="margin-top:12px"><div class="grow">ה-dry run נעצר, ולכן אי אפשר להריץ. מתקנים לפי ההודעה בפלט ומריצים dry run שוב.</div></div>';
    else if (!g.apply_enabled) html += '<div class="alert info" style="margin-top:12px"><div class="grow">השרת מוגדר ל-dry run בלבד, אז זה הסוף כאן. התוכנית נשמרה בהיסטוריה.</div></div>';
    else html += '<form class="confirm form" id="apf" style="margin-top:14px"><div><h3>הרצה אמיתית: ' + actLabel(run.action) + " על " + H.ltr(run.target) + '</h3><p style="margin:0">זה משנה את המעבדה. לפני השינוי המערכת בודקת שוב את ה-allow list ואת הזהות של ' + H.ltr(run.target) + ".</p></div>" +
      '<label class="f"><span>כדי לאשר, מקלידים: <span class="mono" style="font-weight:700">' + esc(run.confirm_value) + '</span></span><input class="in" name="confirm" autocomplete="off" spellcheck="false"></label>' +
      '<div class="row"><button class="btn danger" type="submit" disabled>להריץ ' + actLabel(run.action) + '</button><span class="small">ה-dry run תקף ל-15 דקות.</span></div></form>';
    out.innerHTML = html;
    out.scrollIntoView({behavior: "smooth", block: "nearest"});
    var f = $("#apf"); if (!f) return;
    var b = f.querySelector("[type=submit]");
    f.elements.confirm.addEventListener("input", function () { b.disabled = f.elements.confirm.value.trim() !== run.confirm_value; f.elements.confirm.classList.toggle("match", !b.disabled); });
    f.addEventListener("submit", function (e) {
      e.preventDefault(); H.busy(b, true);
      App.post("/api/gameday/apply", {dry_run_id: run.id, confirm: f.elements.confirm.value.trim()}).then(function (r) {
        setStep(4, 3);
        var res = document.createElement("div"); res.style.marginTop = "16px"; f.replaceWith(res);
        poll(r.id, function (rr) {
          res.innerHTML = '<h3 style="margin:0 0 8px" class="row">הרצה #' + rr.id + " " + runPill(rr.status) + "</h3>" + logHtml(rr.output) +
            (rr.status !== "running" ? '<div class="row" style="margin-top:12px"><a class="btn" href="#/run/' + rr.id + '">לעמוד ההרצה</a><button type="button" class="btn ghost" data-rerender>רענון המסוף</button></div>' : "");
          var rl = res.querySelector("[data-rerender]"); if (rl) rl.addEventListener("click", function () { App.render(); });
          if (rr.status === "ok") setStep(5, 4);
        });
      }, function (x) { H.busy(b, false); H.fail(x); });
    });
  }

  /* ---------- run page ---------- */
  App.route("/run/:id", function (v, p) {
    return App.get("/api/gameday/runs/" + p.id).then(function (r) {
      function draw(rr) {
        v.innerHTML = '<div class="wrap narrow"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/gameday?tab=runs">GameDay</a><span aria-hidden="true">›</span><span>הרצה #' + rr.id + "</span></div>" +
          '<div class="ph"><div><h1>' + esc(rr.title) + '</h1><p class="row">' + runPill(rr.status) + "<span>" + actLabel(rr.action) + " · " + (rr.mode === "dry_run" ? "dry run" : "apply") + "</span></p></div></div>" +
          '<div class="card" style="margin-bottom:16px"><dl class="kv"><dt>target</dt><dd>' + H.ltr(rr.target || "") + "</dd><dt>מי הריץ</dt><dd>" + esc(rr.user) + "</dd><dt>מתי</dt><dd>" + H.fmtDate(rr.created_at) +
          (rr.finished_at ? " (" + Math.max(0, Math.round(rr.finished_at - rr.created_at)) + " שניות)" : "") + '</dd><dt>ערכים</dt><dd class="mono">' + esc(JSON.stringify(rr.params)) + "</dd>" +
          (rr.dry_run_id ? '<dt>dry run</dt><dd><a href="#/run/' + rr.dry_run_id + '">#' + rr.dry_run_id + "</a></dd>" : "") + (rr.drill_id ? '<dt>תרגיל</dt><dd><a href="#/drill/' + rr.drill_id + '">#' + rr.drill_id + "</a></dd>" : "") + "</dl></div>" + logHtml(rr.output) + "</div>";
      }
      draw(r);
      if (r.status === "running") poll(r.id, function (rr) { if (App.current.path === "/run/" + p.id) draw(rr); });
    });
  }, {nav: "gameday", roles: STAFF});

  /* ---------- lab drills ---------- */
  /* the symptom card of a lab task ("מה רואים: ..."): what the trainee gets, and nothing that names the cause */
  App.drillSymptom = function (html) {
    var tpl = document.createElement("template"); tpl.innerHTML = html || "";
    var card = tpl.content.querySelector(".gd-card");
    if (!card) return H.symptomHtml(html);
    var s = card.firstElementChild;
    if (s && /^(STRONG|B)$/.test(s.tagName) && /^מה (ה)?(מתאמן |נחפף )?רוא(ה|ים):?$/.test(s.textContent.trim())) {
      var nx = s.nextSibling; s.remove();
      if (nx && nx.nodeType === 3) nx.textContent = nx.textContent.replace(/^\s+/, "");
    }
    return "<p>" + card.innerHTML + "</p>";
  };
  /* the topic chapters behind each kind of lab system: a scenario whose topic the trainee read comes first */
  var KIND_NAME = {mds: "MDS", vcenter: "vCenter", pmax: "PowerMax", ontap: "NetApp", pflex: "PowerFlex", ocp: "OpenShift"};
  var KIND_CH = {mds: ["mds", "mds-lab"], vcenter: ["vmware", "vmware-lab"], pmax: ["powermax", "pmax-lab"], ontap: ["ontap", "ontap-lab"], pflex: ["powerflex", "pflex-lab"], ocp: ["ocp-storage", "csi"]};
  var KIND_ORDER = ["mds", "vcenter", "pmax", "ontap", "pflex", "ocp"];

  /* "תרגיל lab": one small dialog. Trainee (when not given), scenario, and a target only when there is a choice. */
  App.drillDialog = function (traineeId) {
    Promise.all([App.get("/api/users"), App.get("/api/gameday")]).then(function (r) {
      var trainees = r[0].items.filter(function (u) { return u.role === "trainee" && u.active; });
      var g = r[1], byKey = {};
      g.scenarios.forEach(function (s) { byKey[s.key] = s; });
      var tasks = g.tasks.filter(function (t) { return t.scenario && byKey[t.scenario]; });
      if (!tasks.length) return H.toast("בתוכן אין תרחישי lab", true);
      if (!trainees.length) return H.toast("אין נחפפים פעילים. מוסיפים נחפף בעמוד ניהול.", true);
      var fixed = traineeId && trainees.filter(function (u) { return u.id === traineeId; })[0];
      var md = H.modal('<h2>תרגיל lab' + (fixed ? " · " + esc(fixed.display_name) : "") + '</h2><form class="form" id="df">' +
        (fixed ? '<input type="hidden" name="trainee" value="' + fixed.id + '">' :
          '<label class="f">נחפף<select class="in" name="trainee">' + trainees.map(function (u) { return '<option value="' + u.id + '">' + esc(u.display_name) + "</option>"; }).join("") + "</select></label>") +
        '<label class="f">תרחיש<select class="in" name="task"></select></label><div data-tg></div>' +
        '<div class="alert bad" id="derr" hidden></div><div class="acts"><button type="button" class="btn" data-close>ביטול</button><button class="btn pri" type="submit">המשך</button></div></form>');
      var f = md.el.querySelector("#df"), tg = md.el.querySelector("[data-tg]");
      function fill(reads) {
        var reached = function (k) { return (KIND_CH[k] || []).some(function (c) { return reads.indexOf(c) >= 0; }); };
        var hasTarget = function (k) { return g.targets.some(function (x) { return x.kind === k; }); };
        var kinds = KIND_ORDER.filter(function (k) { return tasks.some(function (t) { return byKey[t.scenario].kind === k; }); });
        /* first what can run now (a target exists) and what the trainee has learned, then the rest */
        var rank = function (k) { return (hasTarget(k) ? 0 : 2) + (reached(k) ? 0 : 1); };
        kinds = kinds.map(function (k, i) { return [rank(k), i, k]; }).sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).map(function (x) { return x[2]; });
        f.elements.task.innerHTML = kinds.map(function (k) {
          return '<optgroup label="' + esc((KIND_NAME[k] || k) + (reached(k) ? "" : " · עוד לא הגיע לנושא") + (hasTarget(k) ? "" : " · אין target")) + '">' + tasks.filter(function (t) { return byKey[t.scenario].kind === k; }).map(function (t) {
            return '<option value="' + esc(t.id) + '">' + esc(t.title) + "</option>";
          }).join("") + "</optgroup>";
        }).join("");
        sync();
      }
      function sync() {
        var t = tasks.filter(function (x) { return x.id === f.elements.task.value; })[0], sc = t && byKey[t.scenario];
        var ts = sc ? g.targets.filter(function (x) { return x.kind === sc.kind; }) : [];
        tg.innerHTML = !ts.length ? '<div class="alert info"><div class="grow">אין target פעיל מסוג ' + esc(sc ? KIND_NAME[sc.kind] || sc.kind : "") + '. מוסיפים אותו בניהול › מערכות מעבדה.</div></div>' :
          ts.length === 1 ? '<input type="hidden" name="target" value="' + ts[0].id + '"><p class="small muted" style="margin:0">target: ' + H.ltr(ts[0].name) + "</p>" :
          '<label class="f">target<select class="in" name="target">' + ts.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + "</option>"; }).join("") + "</select></label>";
        f.querySelector("[type=submit]").disabled = !ts.length;
      }
      function load() {
        App.get("/api/outline?user=" + f.elements.trainee.value).then(function (o) { fill(o.reads || []); }, function () { fill([]); });
      }
      f.elements.task.addEventListener("change", sync);
      if (!fixed) f.elements.trainee.addEventListener("change", load);
      fill([]); load();
      f.addEventListener("submit", function (e) {
        e.preventDefault(); var b = f.querySelector("[type=submit]"); H.busy(b, true);
        App.post("/api/drills", {trainee_id: +f.elements.trainee.value, task_id: f.elements.task.value, target_id: f.elements.target ? +f.elements.target.value : null}).then(function (res) {
          md.close(); location.hash = "#/drill/" + res.id;
        }, function (x) { H.busy(b, false); var er = md.el.querySelector("#derr"); er.textContent = x.message; er.hidden = false; });
      });
    }, H.fail);
  };

  /* dry run, then the typed confirmation and the real run, in place (#out inside box). After a real run that ends well
     the page reloads (the drill went live, or the lab is back). */
  function runFlow(box, d, action, params) {
    var out = $("[data-out]", box), go = $("[data-go]", box);
    H.busy(go, true);
    return App.post("/api/gameday/plan", {scenario: d.scenario, action: action, target_id: d.target_id, params: params || {}, drill_id: d.id}).then(function (run) {
      H.busy(go, false);
      var ok = run.status === "ok", verb = action === "break" ? "שבור" : "שחזר";
      var html = '<p class="small muted" style="margin:12px 0 6px">dry run #' + run.id + ": מה ייעשה</p>" + logHtml(run.output);
      if (!ok) html += '<div class="alert warn" style="margin-top:10px"><div class="grow">ה-dry run נעצר. מתקנים לפי ההודעה ובודקים שוב.</div></div>';
      else if (d.apply_enabled) html += '<form class="confirm form gdconfirm" data-apf><label class="f"><span>להקליד <span class="mono" style="font-weight:700">' + esc(run.confirm_value) + "</span></span>" +
        '<input class="in" name="confirm" autocomplete="off" spellcheck="false"></label><button class="btn danger" type="submit" disabled>' + verb + "</button></form>";
      else if (action === "break") html += '<div class="row gdconfirm"><button type="button" class="btn danger" data-manual>שברתי ידנית, להתחיל</button><span class="small muted">השרת ב-dry run בלבד: שוברים ביד לפי הפלט.</span></div>';
      out.innerHTML = html;
      out.scrollIntoView({behavior: "smooth", block: "nearest"});
      var man = $("[data-manual]", out);
      if (man) man.addEventListener("click", function () {
        H.busy(man, true);
        App.post("/api/drills/" + d.id + "/state", {state: "live", outcome: ""}).then(function () { H.toast("התרגיל התחיל"); App.render(); }, function (x) { H.busy(man, false); H.fail(x); });
      });
      var f = $("[data-apf]", out); if (!f) return;
      var b = f.querySelector("[type=submit]");
      f.elements.confirm.addEventListener("input", function () { b.disabled = f.elements.confirm.value.trim() !== run.confirm_value; f.elements.confirm.classList.toggle("match", !b.disabled); });
      f.elements.confirm.focus();
      f.addEventListener("submit", function (e) {
        e.preventDefault(); H.busy(b, true);
        App.post("/api/gameday/apply", {dry_run_id: run.id, confirm: f.elements.confirm.value.trim()}).then(function (r) {
          var res = document.createElement("div"); res.style.marginTop = "12px"; f.replaceWith(res);
          poll(r.id, function (rr) {
            res.innerHTML = '<p class="row" style="margin:0 0 6px">' + runPill(rr.status) + ' <a href="#/run/' + rr.id + '">הרצה #' + rr.id + "</a></p>" + (rr.status === "ok" ? "" : logHtml(rr.output));
            if (rr.status === "ok") { H.toast(action === "break" ? "נשבר. הנחפף קיבל את התרגיל." : "המעבדה שוחזרה"); App.render(); }
          });
        }, function (x) { H.busy(b, false); H.fail(x); });
      });
    }, function (x) { H.busy(go, false); H.fail(x); });
  }

  /* the mentor's drill page: one card for what to do now (break / end / restore), the symptom, the notes */
  App.drillStaff = function (v, p) {
    return App.get("/api/drills/" + p.id).then(function (d) {
      return App.get("/api/task/" + encodeURIComponent(d.task_id)).catch(function () { return null; }).then(function (t) {
        var now = "", lab = !!d.scenario;
        if (d.state === "planned" && lab && d.sc) {
          now = '<section class="card stack gdnow" id="brk"><h2>שבירה</h2><form class="form" id="bf" novalidate>' + paramFields(d.sc, d.last_params) +
            '<div class="row"><button class="btn pri" type="submit" data-go>בדיקה (dry run)</button><button type="button" class="btn ghost" data-st="closed">ביטול התרגיל</button></div></form><div data-out></div></section>';
        } else if (d.state === "planned") {
          now = '<section class="card stack gdnow"><div class="row"><button type="button" class="btn pri" data-st="live">להתחיל</button><button type="button" class="btn ghost" data-st="closed">ביטול</button></div></section>';
        } else if (d.state !== "closed") {
          var ended = d.state === "solved" && d.result;
          if (!ended) now += '<section class="card stack gdnow" id="endc"><h2>איך זה נגמר?</h2><div class="row"><button type="button" class="btn pri" data-end="solved">נפתר</button><button type="button" class="btn" data-end="unsolved">לא נפתר</button></div>' +
            '<label class="f">הערה (לא חובה)<textarea class="in" id="outcome" rows="2" dir="auto" style="min-height:64px">' + esc(d.outcome || "") + "</textarea></label></section>";
          if (d.fault_open) now += '<section class="card stack gdnow" id="rst"><h2>' + (ended ? "נשאר לשחזר את המעבדה" : "שחזור המעבדה") + '</h2><div class="row"><button type="button" class="btn' + (ended ? " pri" : "") + '" data-go>שחזור (dry run)</button></div><div data-out></div></section>';
        } else {
          now = '<section class="card gdnow"><p style="margin:0" class="row">' + App.drillPill(d.state, d.result) + '<span class="small muted">התרגיל נסגר.</span></p>' + (d.outcome ? '<p dir="auto" style="margin:10px 0 0">' + esc(d.outcome) + "</p>" : "") + "</section>";
        }
        v.innerHTML = '<div class="wrap gdrill"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/gameday">GameDay</a><span aria-hidden="true">›</span><span>' + esc(d.trainee) + "</span></div>" +
          '<div class="ph"><div><h1>' + esc(d.title) + '</h1><p class="row"><span class="small muted">' + esc(d.trainee) + "</span>" + App.drillPill(d.state, d.result) + (d.fault_open ? H.pill("bad", "תקלה פתוחה במעבדה") : "") +
          (d.target ? '<span class="small muted">' + H.ltr(d.target) + "</span>" : "") + "</p></div>" +
          (d.started_at ? '<div style="text-align:end"><div class="timer" id="timer" role="timer"></div><div class="small muted">' + (d.ended_at ? "משך התרגיל" : "מאז ההתחלה") + "</div></div>" : "") + "</div>" +
          '<div class="grid side"><div class="stack">' + now +
          '<div class="card"><div class="symptom prose"><h3 style="margin-top:12px">מה הנחפף רואה</h3>' + App.drillSymptom(d.body_html) + "</div></div></div>" +
          '<aside class="stack">' + (d.submission ? '<a class="btn" href="#/review/' + d.submission.id + '">הניתוח שהוגש ' + H.subPill(d.submission.status) + "</a>" : (d.state === "planned" ? "" : '<p class="small muted" style="margin:0">הנחפף עוד לא הגיש.</p>')) +
          (t && t.mentor_html ? '<div class="mentorbox prose" style="padding-top:2px"><h3>נקודות לחופף</h3>' + H.mentorNotes(t.mentor_html) + "</div>" : "") +
          (d.runs.length ? '<details class="card"><summary>הרצות (' + d.runs.length + ')</summary><div class="list">' + d.runs.map(function (r) {
            return '<a class="li" href="#/run/' + r.id + '"><span class="grow"><span class="t">' + actLabel(r.action) + " · " + (r.mode === "dry_run" ? "dry run" : "apply") + '</span><span class="s">' + H.fmtDate(r.created_at) + "</span></span>" + runPill(r.status) + "</a>";
          }).join("") + "</div></details>" : "") + "</aside></div></div>";
        H.enhanceContent(v);
        var bf = $("#bf");
        if (bf) {
          bf.addEventListener("input", function () { $("[data-out]", $("#brk")).innerHTML = ""; });
          bf.addEventListener("submit", function (e) {
            e.preventDefault();
            var params = readParams(bf, d.sc); if (!params) return;
            runFlow($("#brk"), d, "break", params);
          });
        }
        var rs = $("#rst");
        if (rs) $("[data-go]", rs).addEventListener("click", function () { runFlow(rs, d, "restore"); });
        $$("[data-end]", v).forEach(function (b) {
          b.addEventListener("click", function () {
            H.busy(b, true);
            App.post("/api/drills/" + d.id + "/end", {result: b.dataset.end, outcome: $("#outcome").value}).then(function (r) {
              H.toast(r.state === "closed" ? "התרגיל נסגר" : "נשמר. נשאר לשחזר את המעבדה."); App.render();
            }, function (x) { H.busy(b, false); H.fail(x); });
          });
        });
        $$("[data-st]", v).forEach(function (b) {
          b.addEventListener("click", function () {
            H.busy(b, true);
            App.post("/api/drills/" + d.id + "/state", {state: b.dataset.st, outcome: ""}).then(function () { H.toast(b.dataset.st === "closed" ? "התרגיל בוטל" : "התרגיל התחיל"); App.render(); }, function (x) { H.busy(b, false); H.fail(x); });
          });
        });
        if (d.started_at) {
          var still = App.stillHere;
          (function tick() {
            var el = $("#timer"); if (!el || (still && !still())) return;
            var s = Math.max(0, Math.floor((d.ended_at || Date.now() / 1000) - d.started_at));
            el.textContent = (s >= 3600 ? Math.floor(s / 3600) + ":" : "") + String(Math.floor(s % 3600 / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
            if (!d.ended_at) setTimeout(tick, 1000);
          })();
        }
      });
    });
  };
})();
