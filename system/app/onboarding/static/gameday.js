/* GameDay: guarded break/restore console, drills, run history. */
"use strict";
(function () {
  var H = App.h, esc = H.esc, $ = H.$, $$ = H.$$;
  var STAFF = ["admin"];
  var DRILL = {planned: ["", "מתוכנן"], live: ["bad", "פעיל"], solved: ["info", "נפתר"], restored: ["ok", "שוחזר"], closed: ["", "נסגר"]};
  App.drillPill = function (s) { var x = DRILL[s] || ["", s]; return H.pill(x[0], x[1]); };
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

  /* ---------- console ---------- */
  App.route("/gameday", function (v, p, q) {
    return Promise.all([App.get("/api/gameday"), App.get("/api/drills")]).then(function (r) {
      var g = r[0], drills = r[1].items;
      if (!g.scenarios.length) { v.innerHTML = '<div class="wrap narrow">' + H.emptyState("אין תרחישי GameDay", "התרחישים מוגדרים בשרת. כדאי לבדוק את גרסת המערכת.") + "</div>"; return; }
      var stored = function (k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } };
      var keys = g.scenarios.map(function (x) { return x.key; });
      var sel = [q.scenario, stored("onb-sc")].filter(function (k) { return keys.indexOf(k) >= 0; })[0] || keys[0];
      var tabNow = q.tab || (q.scenario ? "console" : stored("onb-gdtab") || "console");
      if (["console", "drills", "runs"].indexOf(tabNow) < 0) tabNow = "console";
      var faultBy = {};
      g.faults.forEach(function (f) { faultBy[f.scenario] = (faultBy[f.scenario] || []).concat([f]); });
      var SHIELD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z"/>' + (g.apply_enabled ? '<path d="M12 8v4M12 16h.01"/>' : '<path d="m9 12 2 2 4-4"/>') + "</svg>";
      var html = '<div class="wrap mgd"><div class="ph"><div><h1>GameDay</h1><p>שוברים דבר אחד מוגדר במעבדה, הנחפף חוקר, ובסוף מחזירים בדיוק את מה שהיה.</p></div>' +
        '<button type="button" class="btn pri" id="newdrill">תרגיל חדש לנחפף</button></div>' +
        (g.apply_enabled ? '<div class="gdmode live">' + SHIELD + '<div class="grow"><b>הרצה אמיתית מופעלת בשרת.</b> לפני כל שינוי עוברים dry run ומקלידים אישור, והמערכת בודקת את ה-allow list ואת הזהות של ה-target.</div></div>' :
          '<div class="gdmode safe">' + SHIELD + '<div class="grow"><b>השרת מוגדר ל-dry run בלבד.</b> אפשר לבנות תרגיל ולראות בדיוק מה ישתנה, בלי לגעת במעבדה. מפעילים הרצה אמיתית עם <code>GAMEDAY_APPLY_ENABLED=true</code> אחרי שה-targets מוגדרים ונבדקו.</div></div>');
      if (g.faults.length) {
        html += '<section class="stack gdfaults"><h2>תקלות פתוחות במעבדה (' + g.faults.length + ")</h2>" + g.faults.map(function (f) {
          return '<div class="fault"><span class="pill bad">פתוחה</span><div class="grow"><b>' + esc(f.title) + '</b><div class="small">' + H.ltr(f.target) + " · <span class=\"mono\">" + esc(f.object_key) + "</span> · מאז " + H.ago(f.since) + " · " + esc(f.user) + "</div></div>" +
            '<div class="row"><a class="btn sm" href="#/gameday?scenario=' + esc(f.scenario) + "&action=restore&target=" + f.target_id + '">לשחזר</a>' +
            '<button class="btn sm ghost" type="button" data-dismiss="' + f.break_run_id + '">שוחזר ידנית</button></div></div>';
        }).join("") + "</section>";
      }
      var activeDrills = drills.filter(function (d) { return d.state === "live" || d.state === "planned"; }).length;
      html += '<div class="tabs" role="tablist" aria-label="GameDay"><button type="button" role="tab" data-tab="console" aria-selected="' + (tabNow === "console") + '">מסוף</button><button type="button" role="tab" data-tab="drills" aria-selected="' + (tabNow === "drills") + '">תרגילים' +
        (activeDrills ? '<span class="count" aria-label="' + activeDrills + ' פעילים או מתוכננים">' + activeDrills + "</span>" : "") + '</button><button type="button" role="tab" data-tab="runs" aria-selected="' + (tabNow === "runs") + '">היסטוריה</button></div>' +
        '<div data-pane="console"' + (tabNow === "console" ? "" : " hidden") + '><div class="gd-layout"><div class="sclist scroll" role="group" aria-label="תרחישים">' + g.scenarios.map(function (s) {
          return '<button type="button" class="sc" data-sc="' + esc(s.key) + '" aria-pressed="' + (s.key === sel) + '"><span class="row between"><span class="k">' + esc(s.kind_label) + '</span><span class="n">' + scNum(s.key) + "</span></span><b>" + esc(s.title) + "</b>" +
            (faultBy[s.key] ? '<span class="flt">תקלה פתוחה</span>' : "") + "</button>";
        }).join("") + '</div><div id="scpanel" aria-live="polite"></div></div></div>' +
        '<div data-pane="drills"' + (tabNow === "drills" ? "" : " hidden") + ">" + drillsTable(drills) + "</div>" +
        '<div data-pane="runs"' + (tabNow === "runs" ? "" : " hidden") + ">" + runsTable(g.runs) + "</div></div>";
      v.innerHTML = html;
      H.bindTabs(v, function (tb) { try { sessionStorage.setItem("onb-gdtab", tb); } catch (e) {} });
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
          var md = H.modal('<h2>סימון התקלה כמשוחזרת</h2><p class="muted" style="margin-top:0">למקרה שהמצב במעבדה הוחזר ידנית או שהמעבדה נבנתה מחדש. שום סקריפט לא רץ, והסימון נרשם ביומן הפעולות.</p>' +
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
    if (!drills.length) return '<div class="card">' + H.emptyState("עוד אין תרגילים", "תרגיל מחבר נחפף לתרחיש: שוברים במעבדה, הוא מקבל התראה ורואה את התסמין, ומגיש ניתוח.") + "</div>";
    return '<div class="tblwrap"><table class="tbl rsp"><thead><tr><th scope="col">נחפף</th><th scope="col">תרחיש</th><th scope="col">target</th><th scope="col">מצב</th><th scope="col">התחיל</th><th scope="col"><span class="sr">פעולות</span></th></tr></thead><tbody>' + drills.map(function (d) {
      return '<tr class="click" data-href="#/drill/' + d.id + '"><td class="wide"><b>' + esc(d.trainee) + "</b></td><td>" + esc(d.title) + "</td><td>" + (d.target ? H.ltr(d.target) : '<span class="muted">בלי target</span>') + "</td><td>" + App.drillPill(d.state) +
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
      '<div data-break>' + '<div class="grid g2">' + s.params.map(function (pa) {
        var input = pa.choices ? '<select class="in ltr" name="p_' + esc(pa.name) + '">' + pa.choices.map(function (c) { return "<option" + (c === pa.example ? " selected" : "") + ">" + esc(c) + "</option>"; }).join("") + "</select>" :
          '<input class="in ltr" name="p_' + esc(pa.name) + '" ' + (pa.required ? 'required aria-required="true" ' : "") + 'aria-describedby="err-' + esc(pa.name) + '" placeholder="' + esc(pa.example || "") + '" autocomplete="off" spellcheck="false">';
        return '<label class="f"><span>' + esc(pa.label) + (pa.object ? ' <span class="pill info nodot" style="font-size:11px">אובייקט</span>' : "") + (pa.required || /לא חובה/.test(pa.label) ? "" : ' <span class="muted" style="font-weight:400">(לא חובה)</span>') + "</span>" + (pa.help ? '<span class="h">' + esc(pa.help) + "</span>" : "") + input +
          '<span class="h err" id="err-' + esc(pa.name) + '" data-err="' + esc(pa.name) + '" role="alert" hidden></span></label>';
      }).join("") + "</div>" + '<p class="small muted" style="margin:8px 0 0">שדות "אובייקט" נבדקים מול ה-allow list של ה-target: <span class="mono" data-allow></span></p></div>' +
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
      var a = $("[data-a][aria-pressed=true]", f).dataset.a, params = {}, bad = false;
      if (a === "break") s.params.forEach(function (pa) {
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
      if (bad) return;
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

  /* ---------- drills ---------- */
  App.drillDialog = function (traineeId) {
    Promise.all([App.get("/api/users"), App.get("/api/gameday")]).then(function (r) {
      var trainees = r[0].items.filter(function (u) { return u.role === "trainee" && u.active; });
      var g = r[1], tasks = g.tasks;
      if (!tasks.length) return H.toast("בתוכן אין תרחישי GameDay", true);
      if (!trainees.length) return H.toast("אין נחפפים פעילים. מוסיפים נחפף בעמוד משתמשים.", true);
      var md = H.modal('<h2>תרגיל GameDay חדש</h2><p class="muted" style="margin-top:0">הנחפף רואה את התרגיל רק כשהוא מתחיל. בתרחיש מעשי זה קורה כשהשבירה במעבדה מצליחה.</p><form class="form" id="df">' +
        '<label class="f">נחפף<select class="in" name="trainee">' + trainees.map(function (u) { return '<option value="' + u.id + '"' + (u.id === traineeId ? " selected" : "") + ">" + esc(u.display_name) + "</option>"; }).join("") + "</select></label>" +
        '<label class="f">תרחיש<select class="in" name="task">' + tasks.map(function (t) { return '<option value="' + esc(t.id) + '">' + (t.scenario ? "מעשי · " : "עיוני · ") + esc(t.title) + "</option>"; }).join("") + "</select></label>" +
        '<label class="f" data-tg>target במעבדה<select class="in" name="target"></select><span class="h" data-tgh></span></label>' +
        (g.apply_enabled ? "" : '<div class="alert warn" data-dryonly hidden><div class="grow">השרת מוגדר ל-dry run בלבד, אז הסקריפט לא ישבור במעבדה. אפשר ליצור את התרגיל, לשבור ידנית לפי התוכנית, ולהתחיל אותו מדף התרגיל.</div></div>') +
        '<div class="alert bad" id="derr" hidden></div><div class="acts"><button type="button" class="btn" data-close>ביטול</button><button class="btn pri" type="submit">יצירה</button></div></form>', {wide: false});
      var f = md.el.querySelector("#df");
      function sync() {
        var t = tasks.filter(function (x) { return x.id === f.elements.task.value; })[0];
        var sc = t && t.scenario && g.scenarios.filter(function (s) { return s.key === t.scenario; })[0];
        var tg = md.el.querySelector("[data-tg]");
        tg.hidden = !sc;
        var dw = md.el.querySelector("[data-dryonly]"); if (dw) dw.hidden = !sc;
        if (!sc) f.querySelector("[type=submit]").disabled = false;
        if (sc) {
          var ts = g.targets.filter(function (x) { return x.kind === sc.kind; });
          f.elements.target.innerHTML = ts.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + "</option>"; }).join("");
          md.el.querySelector("[data-tgh]").textContent = ts.length ? "" : "אין target פעיל מסוג " + sc.kind_label + ". מוסיפים אותו בעמוד ניהול.";
          f.querySelector("[type=submit]").disabled = !ts.length;
        }
      }
      f.elements.task.addEventListener("change", sync); sync();
      f.addEventListener("submit", function (e) {
        e.preventDefault(); var b = f.querySelector("[type=submit]"); H.busy(b, true);
        var t = tasks.filter(function (x) { return x.id === f.elements.task.value; })[0];
        App.post("/api/drills", {trainee_id: +f.elements.trainee.value, task_id: f.elements.task.value, target_id: t.scenario && f.elements.target.value ? +f.elements.target.value : null}).then(function (res) {
          md.close();
          if (t.scenario) { H.toast("התרגיל נוצר. עכשיו מריצים את השבירה."); location.hash = "#/gameday?scenario=" + t.scenario + "&action=break&target=" + f.elements.target.value + "&drill=" + res.id; }
          else location.hash = "#/drill/" + res.id;
        }, function (x) { H.busy(b, false); var er = md.el.querySelector("#derr"); er.textContent = x.message; er.hidden = false; });
      });
    }, H.fail);
  };

  App.drillStaff = function (v, p) {
    return App.get("/api/drills/" + p.id).then(function (d) {
      return App.get("/api/task/" + encodeURIComponent(d.task_id)).catch(function () { return null; }).then(function (t) {
        var acts = "", note = "";
        if (d.state === "planned" && d.scenario) {
          acts += '<a class="btn pri" href="#/gameday?scenario=' + esc(d.scenario) + "&action=break&target=" + d.target_id + "&drill=" + d.id + '">להריץ את השבירה</a>';
          if (!App.me.gameday_apply) {
            acts += '<button type="button" class="btn" data-st="live" aria-describedby="manualhint">שברתי ידנית, להתחיל</button>';
            note += '<p class="small muted" id="manualhint" style="margin:0">השרת מוגדר ל-dry run בלבד, אז הסקריפט לא ישבור במעבדה. אפשר להריץ dry run, לשבור ידנית לפי התוכנית שלו, ואז להתחיל את התרגיל מכאן.</p>';
          }
        }
        if (d.state === "planned" && !d.scenario) acts += '<button type="button" class="btn pri" data-st="live">להתחיל את התרגיל</button>';
        if (d.state === "live") acts += '<button type="button" class="btn mint" data-st="solved">הנחפף פתר</button>';
        if (d.fault_open) acts += '<a class="btn" href="#/gameday?scenario=' + esc(d.scenario) + "&action=restore&target=" + d.target_id + "&drill=" + d.id + '">להריץ שחזור</a>';
        if (d.state === "solved") acts += '<button type="button" class="btn ghost" data-st="live">החזרה לפעיל</button>';
        if (d.state !== "closed") acts += '<button type="button" class="btn ghost" data-st="closed"' + (d.fault_open ? " disabled aria-describedby=\"closehint\"" : "") + ">סגירת התרגיל</button>";
        if (d.state !== "closed" && d.fault_open) note += '<p class="small muted" id="closehint" style="margin:0">אפשר לסגור אחרי שמשחזרים את המעבדה.</p>';
        if (!acts) acts = '<span class="small muted">התרגיל סגור.</span>';
        v.innerHTML = '<div class="wrap"><div class="crumbs" role="navigation" aria-label="מיקום"><a href="#/gameday?tab=drills">תרגילים</a><span aria-hidden="true">›</span><span>' + esc(d.trainee) + "</span></div>" +
          '<div class="ph"><div><h1>' + esc(d.title) + '</h1><p class="row"><span class="small muted">תרגיל GameDay · ' + esc(d.trainee) + "</span>" + App.drillPill(d.state) + (d.fault_open ? H.pill("bad", "תקלה פתוחה במעבדה") : "") +
          (d.target ? '<span class="small muted">' + H.ltr(d.target) + "</span>" : "") + "</p></div>" +
          (d.started_at ? '<div style="text-align:end"><div class="timer" id="timer" role="timer"></div><div class="small muted">' + (d.ended_at ? "משך התרגיל" : "מאז ההתחלה") + "</div></div>" : "") + "</div>" +
          '<div class="grid side"><div class="stack"><div class="card"><div class="symptom prose"><h3 style="margin-top:12px">מה הנחפף רואה</h3>' + H.symptomHtml(d.body_html) + "</div></div>" +
          '<div class="card"><div class="hd"><h2>הרצות</h2></div>' + (d.runs.length ? '<div class="list">' + d.runs.map(function (r) {
            return '<a class="li" href="#/run/' + r.id + '"><span class="grow"><span class="t">' + actLabel(r.action) + " · " + (r.mode === "dry_run" ? "dry run" : "apply") + '</span><span class="s">' + H.fmtDate(r.created_at) + " · " + esc(r.user) + "</span></span>" + runPill(r.status) + "</a>";
          }).join("") + "</div>" : H.emptyState("עוד לא הורץ כלום", "")) + "</div></div>" +
          '<aside class="stack"><div class="card stack"><h2 style="margin:0">פעולות</h2><div class="row">' + acts + "</div>" + note +
          '<label class="f">סיכום התרגיל<span class="h">מה הנחפף עשה, כמה זמן זה לקח ומה לחזק. נשמר כשמסמנים שהנחפף פתר או כשסוגרים את התרגיל.</span><textarea class="in" id="outcome" rows="4" dir="auto">' + esc(d.outcome || "") + "</textarea></label>" +
          (d.submission ? '<a class="btn" href="#/review/' + d.submission.id + '">הניתוח שהוגש ' + H.subPill(d.submission.status) + "</a>" : '<p class="small muted" style="margin:0">הנחפף עוד לא הגיש ניתוח.</p>') + "</div>" +
          (t && t.mentor_html ? '<div class="mentorbox prose" style="padding-top:2px"><h3>נקודות לחופף</h3>' + H.mentorNotes(t.mentor_html) + "</div>" : "") + "</aside></div></div>";
        H.enhanceContent(v);
        $$("[data-st]", v).forEach(function (b) {
          b.addEventListener("click", function () {
            H.busy(b, true);
            App.post("/api/drills/" + d.id + "/state", {state: b.dataset.st, outcome: $("#outcome").value}).then(function () { H.toast("מצב התרגיל עודכן"); App.render(); }, function (x) { H.busy(b, false); H.fail(x); });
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
