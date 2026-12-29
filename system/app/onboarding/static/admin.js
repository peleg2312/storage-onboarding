/* ניהול (the manager): accounts, lab targets, deny list, content import/export, audit log. */
"use strict";
(function () {
  var H = App.h, esc = H.esc, $ = H.$, $$ = H.$$;
  var TABS = [["accounts", "חשבונות"], ["targets", "מערכות מעבדה"], ["content", "תוכן"], ["audit", "יומן פעולות"]];

  function head(tab, sub) {
    return '<div class="wrap"><div class="ph"><div><h1>' + esc(TABS.filter(function (t) { return t[0] === tab; })[0][1]) + "</h1>" + (sub ? "<p>" + sub + "</p>" : "") + "</div></div>" +
      '<nav class="tabs" aria-label="אזורי ניהול">' + TABS.map(function (t) {
        return '<a href="#/admin/' + t[0] + '"' + (t[0] === tab ? ' aria-current="page"' : "") + ">" + esc(t[1]) + "</a>";
      }).join("") + "</nav>";
  }
  App.adminHead = head;

  App.route("/admin", function () { location.replace("#/admin/accounts"); }, {nav: "admin", roles: ["admin"]});

  /* ---------- lab targets ---------- */
  App.route("/admin/targets", function (v) {
    return App.get("/api/admin/targets").then(function (d) {
      var kinds = {}; d.kinds.forEach(function (k) { kinds[k.kind] = k; });
      var html = head("targets", "המערכות במעבדה שסקריפטים של GameDay רשאים לגעת בהן, ובכל מערכת רק באובייקטים שב-allow list.");
      html += '<div class="grid side"><div class="stack">';
      html += d.apply_enabled ? '<div class="alert warn"><div class="grow"><b>הרצה אמיתית מופעלת</b> (<code>GAMEDAY_APPLY_ENABLED=true</code>). החופף יכול לשבור ולשחזר על ה-targets הפעילים.</div></div>' :
        '<div class="alert info"><div class="grow"><b>dry run בלבד.</b> כדי לאפשר הרצה אמיתית, מגדירים <code>GAMEDAY_APPLY_ENABLED=true</code> ב-ConfigMap ומפעילים מחדש. כדאי קודם לבדוק חיבור לכל target.</div></div>';
      if (!d.items.length) html += '<div class="card">' + H.emptyState("עוד אין מערכות מעבדה", "בלי target, GameDay עובד רק כתיאוריה. מוסיפים מערכת מעבדה, מגדירים לה Secret עם פרטי גישה ובודקים חיבור.") +
        '<p style="text-align:center;margin:0"><button type="button" class="btn pri" data-add>הוספת מערכת מעבדה</button></p></div>';
      else html += '<div class="row between"><h2 style="margin:0;font-size:18px">' + (d.items.length === 1 ? "מערכת אחת" : d.items.length + " מערכות") + '</h2><button type="button" class="btn pri" data-add>הוספת מערכת מעבדה</button></div>' +
        d.items.map(function (t) {
          return '<div class="card tgt' + (t.enabled ? "" : " off") + '"><div class="row between"><div><h3 style="margin:0">' + H.ltr(t.name) + '</h3><div class="small muted">' + esc((kinds[t.kind] || {}).label || t.kind) +
            ' · <span class="mono">' + esc(t.base_url) + "</span></div></div><div class=\"row\">" + (t.enabled ? H.pill("ok", "פעיל") : H.pill("", "מושבת")) + "</div></div>" +
            '<dl class="kv" style="margin-top:12px"><dt>זהות צפויה</dt><dd class="mono">' + esc(t.identity) + '</dd><dt>Secret</dt><dd class="mono">' + esc(t.secret_ref) + "</dd>" +
            (Object.keys(t.options).length ? '<dt>options</dt><dd class="mono">' + esc(JSON.stringify(t.options)) + "</dd>" : "") +
            "<dt>allow list</dt><dd>" + (t.allowed_objects.length ? t.allowed_objects.map(function (x) { return '<span class="chip mono">' + esc(x) + "</span>"; }).join(" ") : '<span class="muted">ריק: שום אובייקט לא מותר</span>') + "</dd></dl>" +
            '<div class="row" style="margin-top:12px"><button type="button" class="btn sm" data-probe="' + t.id + '">בדיקת חיבור</button><button type="button" class="btn sm ghost" data-edit="' + t.id + '">עריכה</button>' +
            '<button type="button" class="btn sm ghost" data-toggle="' + t.id + '">' + (t.enabled ? "השבתה" : "הפעלה") + '</button><button type="button" class="btn sm ghost" data-del="' + t.id + '">מחיקה</button></div><div class="small probe" data-pr="' + t.id + '" aria-live="polite"></div></div>';
        }).join("");
      html += '</div><aside class="stack"><div class="card stack"><h2 style="margin:0">רשימת חסימה</h2><p class="small muted" style="margin:0">שמות, כתובות או זהויות שאסור לגעת בהם בשום מקרה, גם אם מישהו יגדיר אותם כ-target. ' +
        "כל שורה נבדקת מול השם, הכתובת והזהות של ה-target ומול כל אובייקט, בלי הבדל בין אותיות גדולות לקטנות.</p>" +
        (d.deny_env.length ? '<div class="small">מוגדר בשרת (<code>GAMEDAY_DENY</code>, אי אפשר לערוך כאן): ' + d.deny_env.map(function (x) { return '<span class="chip mono">' + esc(x) + "</span>"; }).join(" ") + "</div>" : "") +
        '<form class="form" id="denyf"><label class="f"><span class="sr">רשימת חסימה, שורה לכל ערך</span><span class="h">מילה רגילה חוסמת כל ערך שמכיל אותה. ערך עם *, ? או [...] הוא תבנית שחייבת להתאים לערך כולו.</span><textarea class="in mono ltr" rows="6" name="items" spellcheck="false" placeholder="prod-*&#10;*.prod.example.local">' + esc(d.deny_list.join("\n")) + '</textarea></label><div><button class="btn" type="submit">שמירת רשימת החסימה</button></div></form></div>' +
        '<div class="card prose small"><h3 style="margin-top:0">איך מגדירים target</h3><ol><li>יוצרים ב-OpenShift Secret עם <code>username</code> ו-<code>password</code> (או <code>token</code>), ואם צריך גם <code>ca.crt</code>.</li>' +
        "<li>מחברים אותו ל-Deployment תחת <code>" + esc(d.secrets_dir) + "/&lt;שם&gt;</code> (דוגמה ב-README).</li><li>מוסיפים כאן target עם אותו שם ב-Secret, הזהות שהמערכת מדווחת, ו-allow list.</li>" +
        "<li>לוחצים על \"בדיקת חיבור\" ומוודאים שהזהות תואמת.</li></ol><p>שורה ב-allow list היא <code>field=pattern</code>, למשל <code>volume=gd-*</code> או <code>interface=fc1/4[0-9]</code>. השדות שכל תרחיש בודק מופיעים במסוף GameDay.</p></div></aside></div></div>";
      v.innerHTML = html;
      $$("[data-add]", v).forEach(function (b) { b.addEventListener("click", function () { targetDialog(d, null); }); });
      $$("[data-edit]", v).forEach(function (b) { b.addEventListener("click", function () { targetDialog(d, d.items.filter(function (t) { return t.id === +b.dataset.edit; })[0]); }); });
      $$("[data-toggle]", v).forEach(function (b) {
        b.addEventListener("click", function () {
          var t = d.items.filter(function (x) { return x.id === +b.dataset.toggle; })[0]; H.busy(b, true);
          App.patch("/api/admin/targets/" + t.id, {enabled: !t.enabled}).then(function () { H.toast(t.enabled ? "ה-target הושבת" : "ה-target הופעל"); App.render(); }, function (x) { H.busy(b, false); H.fail(x); });
        });
      });
      $$("[data-del]", v).forEach(function (b) {
        b.addEventListener("click", function () {
          var t = d.items.filter(function (x) { return x.id === +b.dataset.del; })[0];
          H.confirmBox("למחוק את " + t.name + "?", "אם כבר היו עליו הרצות או תרגילים, הוא יושבת במקום להימחק כדי לשמור את ההיסטוריה.", "מחיקה", true).then(function (ok) {
            if (!ok) return;
            App.del("/api/admin/targets/" + t.id).then(function (r) { H.toast(r.disabled_instead ? "ל-target יש היסטוריה, אז הוא הושבת במקום להימחק" : "ה-target נמחק"); App.render(); }, H.fail);
          });
        });
      });
      $$("[data-probe]", v).forEach(function (b) {
        b.addEventListener("click", function () {
          var out = $('[data-pr="' + b.dataset.probe + '"]', v); H.busy(b, true); out.textContent = "";
          App.post("/api/admin/targets/" + b.dataset.probe + "/probe").then(function (r) {
            H.busy(b, false);
            out.innerHTML = !r.ok ? '<div class="alert bad"><div class="grow">החיבור נכשל: <span dir="auto">' + esc(r.error) + "</span></div></div>" :
              r.match ? '<div class="alert ok"><div class="grow">מחובר. הזהות תואמת: <span class="mono">' + esc(r.identity) + "</span></div></div>" :
                '<div class="alert bad"><div class="grow">מחובר, אבל המערכת מדווחת <span class="mono">' + esc(r.identity) + "</span>. הרצות ייחסמו עד שהזהות תתוקן.</div></div>";
          }, function (x) { H.busy(b, false); H.fail(x); });
        });
      });
      $("#denyf").addEventListener("submit", function (e) {
        e.preventDefault(); var b = e.target.querySelector("button"); H.busy(b, true);
        App.put("/api/admin/deny", {items: e.target.elements.items.value}).then(function () { H.busy(b, false); H.toast("רשימת החסימה נשמרה"); }, function (x) { H.busy(b, false); H.fail(x); });
      });
    });
  }, {nav: "admin", roles: ["admin"]});

  var OPT_HELP = {
    pflex: 'למשל {"auth": "pfmp"} ל-PowerFlex 4.x דרך PFMP, או {"auth": "gateway"} לגרסאות ישנות.',
    pmax: 'חובה: {"sid": "000197900123"}, ה-Symmetrix ID של המערך במעבדה (12 ספרות). אפשר להוסיף "api_version" לפי גרסת ה-Unisphere, ברירת המחדל "100". ב-allow list: storage_group=...',
    vcenter: 'למשל {"api_version": "8.0.0.0"}.',
    mds: "אין צורך. NX-API צריך להיות מופעל בסוויץ' (feature nxapi).", ontap: "אין צורך.", ocp: "אין צורך."
  };
  function targetDialog(d, t) {
    var e = t || {kind: d.kinds[0].kind, options: {}, allowed_objects: [], enabled: 1};
    var md = H.modal("<h2>" + (t ? "עריכת " + esc(t.name) : "מערכת מעבדה חדשה") + '</h2><form class="form" id="tf">' +
      '<div class="grid g2"><label class="f">שם<span class="h">אנגלית, בלי רווחים</span><input class="in ltr" name="name" required autocomplete="off" spellcheck="false" value="' + esc(e.name || "") + '" placeholder="lab-mds-a"></label>' +
      '<label class="f">סוג<span class="h">איזו מערכת זו</span><select class="in" name="kind">' + d.kinds.map(function (k) { return '<option value="' + k.kind + '"' + (k.kind === e.kind ? " selected" : "") + ">" + esc(k.label) + "</option>"; }).join("") + "</select></label></div>" +
      '<label class="f">כתובת<input class="in ltr" name="base_url" type="url" required spellcheck="false" value="' + esc(e.base_url || "") + '" placeholder="https://lab-mds-a.lab.local"></label>' +
      '<div class="grid g2"><label class="f">זהות צפויה<span class="h" data-ih></span><input class="in ltr" name="identity" required value="' + esc(e.identity || "") + '"></label>' +
      '<label class="f">שם ה-Secret<span class="h">תחת ' + esc(d.secrets_dir) + '</span><input class="in ltr" name="secret_ref" required value="' + esc(e.secret_ref || "") + '" placeholder="gd-lab-mds-a"></label></div>' +
      '<label class="f">options (JSON)<span class="h" data-oh></span><input class="in ltr mono" name="options" spellcheck="false" value="' + esc(JSON.stringify(e.options || {})) + '"></label>' +
      '<label class="f">allow list<span class="h">שורה לכל אובייקט מותר, בצורה field=pattern. רשימה ריקה לא מתירה כלום.</span><textarea class="in ltr mono" rows="5" name="allowed" spellcheck="false" placeholder="volume=gd-lab-*&#10;interface=fc1/4[0-9]">' + esc((e.allowed_objects || []).join("\n")) + "</textarea></label>" +
      '<div class="alert bad" id="terr" hidden></div><div class="acts"><button type="button" class="btn" data-close>ביטול</button><button class="btn pri" type="submit">שמירה</button></div></form>', {wide: true});
    var f = md.el.querySelector("#tf");
    var kinds = {}; d.kinds.forEach(function (k) { kinds[k.kind] = k; });
    function sync() { md.el.querySelector("[data-ih]").textContent = kinds[f.elements.kind.value].identity; md.el.querySelector("[data-oh]").textContent = OPT_HELP[f.elements.kind.value] || ""; }
    f.elements.kind.addEventListener("change", sync); sync();
    f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var er = md.el.querySelector("#terr"), opts;
      try { opts = JSON.parse(f.elements.options.value.trim() || "{}"); if (typeof opts !== "object" || Array.isArray(opts) || !opts) throw 0; }
      catch (x) { er.textContent = "options צריך להיות אובייקט JSON, למשל {}"; er.hidden = false; return; }
      var body = {name: f.elements.name.value.trim(), kind: f.elements.kind.value, base_url: f.elements.base_url.value.trim(), identity: f.elements.identity.value.trim(),
        secret_ref: f.elements.secret_ref.value.trim(), options: opts, allowed_objects: f.elements.allowed.value};
      var b = f.querySelector("[type=submit]"); H.busy(b, true);
      (t ? App.patch("/api/admin/targets/" + t.id, body) : App.post("/api/admin/targets", body)).then(function () {
        md.close(); H.toast(t ? "השינויים נשמרו" : "מערכת המעבדה נוספה"); App.render();
      }, function (x) { H.busy(b, false); er.textContent = x.message; er.hidden = false; });
    });
  }

  /* ---------- content ---------- */
  App.route("/admin/content", function (v) {
    return App.refreshMe().then(function (me) {
      var ci = me.content || me.content_info || {};
      var SRC = {html: "קובץ HTML", json: "קובץ JSON", draft: "שינויים של Claude Code", "built-in": "התוכן המובנה"};
      var st = ci.stats || {};
      v.innerHTML = head("content", "התוכן של החפיפה: פרקים, משימות, רמזים, הערות לחופף ותרחישי GameDay.") +
        '<div class="grid side"><div class="stack"><div id="draft" aria-live="polite"></div><div class="card stack"><h2 style="margin:0">טעינת גרסה חדשה</h2>' +
        '<p class="muted" style="margin:0">מעלים את קובץ ה-HTML של אתר החפיפה (שמירה של הדף כ-HTML), או קובץ JSON שיוצא מכאן. קודם רואים מה ישתנה, ורק אז מחליפים.</p>' +
        '<label class="drop" id="cdrop"><input type="file" accept=".html,.htm,.json,text/html,application/json" id="cfile"><b>בחירת קובץ</b><span class="small muted">או גרירה לכאן (HTML או JSON, עד 20 MB)</span></label>' +
        '<div id="cprev" aria-live="polite"></div></div></div><aside class="stack"><div class="card"><h2 style="margin-top:0">הגרסה הנוכחית</h2><dl class="kv">' +
        (ci.at ? "<dt>נטען</dt><dd>" + H.fmtDate(ci.at) + "</dd>" + (ci.by && ci.by !== "seed" && ci.by !== "cli" ? "<dt>על ידי</dt><dd>" + esc(ci.by) + "</dd>" : "") +
          "<dt>מקור</dt><dd>" + (SRC[ci.source] ? esc(SRC[ci.source]) : H.ltr(ci.source || "")) + "</dd>" + (ci.sha256 ? '<dt>טביעה</dt><dd class="mono">' + esc(ci.sha256) + "</dd>" : "") : "<dt>מקור</dt><dd>התוכן שהגיע עם המערכת</dd>") +
        (st.chapters ? "<dt>פרקים</dt><dd>" + st.chapters + "</dd><dt>משימות</dt><dd>" + st.tasks + "</dd>" + (st.exams ? "<dt>בחנים</dt><dd>" + st.exams + "</dd>" : "") : "") + "</dl>" +
        '<a class="btn" href="/api/admin/export" download style="margin-top:12px">הורדת התוכן כ-JSON</a></div>' +
        '<div class="card stack" id="mcp"></div>' +
        '<div class="card small muted">התקדמות, הגשות והערות נשמרות לפי מזהה המשימה. משימה שהוסרה מהתוכן נעלמת מהתוכנית, וההגשות עליה נשארות בבסיס הנתונים.</div></aside></div></div>';
      draftCard(); mcpCard();
      var inp = $("#cfile"), drop = $("#cdrop");
      function take(file) {
        if (!file) return;
        if (file.size > 20 * 1048576) return H.toast("הקובץ גדול מ-20 MB", true);
        var r = new FileReader();
        r.onload = function () { preview(String(r.result), file.name); };
        r.onerror = function () { H.toast("לא הצלחנו לקרוא את הקובץ", true); };
        r.readAsText(file, "utf-8");
      }
      inp.addEventListener("change", function () { take(inp.files[0]); inp.value = ""; });
      drop.addEventListener("dragover", function (e) { e.preventDefault(); drop.classList.add("over"); });
      drop.addEventListener("dragleave", function () { drop.classList.remove("over"); });
      drop.addEventListener("drop", function (e) { e.preventDefault(); drop.classList.remove("over"); take(e.dataTransfer.files[0]); });
    });
  }, {nav: "admin", roles: ["admin"]});

  /* every new or edited chapter and task, closed; inside, the lines that go out and come in */
  function changes(items) {
    if (!items.length) return "";
    return '<div style="margin-top:14px"><b>מה השתנה בטקסט (' + items.length + ")</b>" + items.map(function (x) {
      return '<details class="cdiff"><summary>' + (x.type === "chapter" ? "פרק: " : "משימה: ") + esc(x.title) + (x.new ? " (חדש)" : "") + "</summary>" +
        (x.lines.length ? x.lines.map(function (l) {
          return l[0] === "+" ? '<ins dir="auto">' + esc(l[1]) + "</ins>" : '<del dir="auto">' + esc(l[1]) + "</del>";
        }).join("") : '<p class="small muted">רק עיצוב, קישור או תמונה השתנו.</p>') + "</details>";
    }).join("") + "</div>";
  }

  /* what a new version changes: counts, added and removed items, and the text */
  function diffHtml(r) {
      var df = r.diff, st = r.stats;
      function list(arr, cls) { return arr.length ? '<div class="row" style="gap:6px;margin-top:6px">' + arr.slice(0, 40).map(function (x) { return '<span class="chip mono ' + (cls || "") + '">' + esc(x) + "</span>"; }).join("") + (arr.length > 40 ? '<span class="small muted">ועוד ' + (arr.length - 40) + "</span>" : "") + "</div>" : ""; }
      var same = !df.chapters_added.length && !df.chapters_removed.length && !df.tasks_added.length && !df.tasks_removed.length;
      return (!st ? "" : '<div class="grid g4">' + [["פרקים", st.chapters], ["משימות", st.tasks], ["בחנים", st.exams || null], ["רמזים", st.hints], ["תרחישי GameDay", st.gameday_scripted]].filter(function (x) { return x[1] != null; }).map(function (x) {
          return '<div class="stat flat"><span class="v">' + x[1] + '</span><span class="l">' + x[0] + "</span></div>";
        }).join("") + "</div>") +
        (same ? '<p class="muted">אותם פרקים ואותן משימות.' + (df.changed.length ? "" : " הטקסטים זהים למה שכבר במערכת.") + "</p>" :
          '<div class="stack" style="margin-top:12px;gap:10px">' +
          (df.chapters_added.length ? "<div><b>פרקים חדשים (" + df.chapters_added.length + ")</b>" + list(df.chapters_added) + "</div>" : "") +
          (df.chapters_removed.length ? "<div><b>פרקים שיוסרו (" + df.chapters_removed.length + ")</b>" + list(df.chapters_removed) + "</div>" : "") +
          (df.tasks_added.length ? "<div><b>משימות חדשות (" + df.tasks_added.length + ")</b>" + list(df.tasks_added) + "</div>" : "") +
          (df.tasks_removed.length ? "<div><b>משימות שיוסרו (" + df.tasks_removed.length + ")</b>" + list(df.tasks_removed) + "</div>" : "") + "</div>") +
        (df.removed_with_progress.length ? '<div class="alert warn" style="margin-top:12px"><div class="grow"><b>' + df.removed_with_progress.length + " משימות שיוסרו כבר התחילו אצל נחפפים.</b> ההגשות עליהן יישמרו, אבל המשימות לא יופיעו יותר בתוכנית." + list(df.removed_with_progress) + "</div></div>" : "") +
        changes(df.changed);
  }

  /* course changes Claude Code prepared: read them, then approve or delete */
  function draftCard() {
    App.get("/api/admin/draft").then(function (d) {
      var el = $("#draft"); if (!el || !d.count) return;
      el.innerHTML = '<div class="card stack"><h2 style="margin:0">שינויים של <bdi>Claude Code</bdi> מחכים לאישור</h2>' +
        (d.problems.length ? '<div class="alert warn"><div class="grow"><b>עוד אי אפשר לאשר.</b> מבקשים מ-<bdi>Claude Code</bdi> לתקן את הבעיות בטיוטה.<ul dir="ltr">' +
          d.problems.slice(0, 20).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div></div>" : "<div>" + diffHtml(d) + "</div>") +
        '<div class="row">' + (d.problems.length ? "" : '<button type="button" class="btn pri" id="dok">אישור והעלאה לנחפפים</button>') +
        '<button type="button" class="btn ghost" id="ddrop">מחיקת הטיוטה</button></div></div>';
      if ($("#dok")) $("#dok").addEventListener("click", function () {
        var b = this; H.busy(b, true);
        App.post("/api/admin/draft", {digest: d.digest}).then(function () { if (App.dropOutline) App.dropOutline(); H.toast("השינויים עלו"); App.render(); },
          function (x) { H.busy(b, false); H.fail(x); if (x.status === 409) draftCard(); });
      });
      $("#ddrop").addEventListener("click", function () {
        H.confirmBox("למחוק את הטיוטה?", "התוכן שהנחפפים רואים לא ישתנה.", "מחיקה", true).then(function (ok) {
          if (ok) App.del("/api/admin/draft").then(function () { H.toast("הטיוטה נמחקה"); App.render(); }, H.fail);
        });
      });
    }, H.fail);
  }

  /* the key that lets Claude Code in: shown once, with the command to run */
  function mcpCard() {
    App.get("/api/admin/mcp").then(function (m) {
      var el = $("#mcp"); if (!el) return;
      el.innerHTML = '<h2 style="margin:0">חיבור <bdi>Claude Code</bdi></h2><p class="small muted" style="margin:0">' +
        (m.on ? "מחובר עם מפתח מ-" + H.fmtDate(m.at) + ". מפתח חדש מבטל את הקודם." : "עורך את התוכן כטיוטה לאישור שלך, ובודק תשובות של נחפפים.") + "</p>" +
        '<div class="row"><button type="button" class="btn" id="mkey">' + (m.on ? "מפתח חדש" : "יצירת מפתח") + "</button>" +
        (m.on ? '<button type="button" class="btn ghost" id="moff">ניתוק</button>' : "") + '</div><div id="mcmd"></div>';
      $("#mkey").addEventListener("click", function () {
        var b = this; H.busy(b, true);
        App.post("/api/admin/mcp").then(function (r) {
          H.busy(b, false);
          $("#mcmd").innerHTML = '<p class="small" style="margin:0 0 6px">מריצים פעם אחת במחשב עם <bdi>Claude Code</bdi>. המפתח לא יוצג שוב:</p><textarea class="in mono ltr" rows="6" readonly aria-label="הפקודה לחיבור"></textarea>';
          var t = $("#mcmd textarea");
          t.value = "claude mcp add --transport http --scope user onboarding " + location.origin + '/mcp --header "Authorization: Bearer ' + r.key + '"';
          t.focus(); t.select();
        }, function (x) { H.busy(b, false); H.fail(x); });
      });
      if ($("#moff")) $("#moff").addEventListener("click", function () {
        App.del("/api/admin/mcp").then(function () { H.toast("המפתח בוטל"); mcpCard(); }, H.fail);
      });
    }, H.fail);
  }

  function preview(text, name) {
    var body;
    if (/\.json$/i.test(name) || /^\s*\{/.test(text)) {
      try { body = {content: JSON.parse(text)}; } catch (e) { return H.toast("ה-JSON לא תקין: " + e.message, true); }
    } else body = {html: text};
    var out = $("#cprev"); out.innerHTML = '<p class="small muted" style="margin:8px 0">בודקים את הקובץ…</p><div class="skeleton"></div>';
    App.post("/api/admin/import", body).then(function (r) {
      out.innerHTML = '<h3 style="margin:8px 0">' + esc(name) + "</h3>" + diffHtml(r) +
        '<div class="row" style="margin-top:14px"><button type="button" class="btn pri" id="capply">החלפת התוכן</button><button type="button" class="btn ghost" id="ccancel">ביטול</button></div>';
      $("#ccancel").addEventListener("click", function () { out.innerHTML = ""; });
      $("#capply").addEventListener("click", function () {
        var b = this; H.busy(b, true);
        body.apply = true;
        App.post("/api/admin/import", body).then(function () { if (App.dropOutline) App.dropOutline(); H.toast("התוכן הוחלף"); App.render(); }, function (x) { H.busy(b, false); H.fail(x); });
      });
    }, function (x) { out.innerHTML = '<div class="alert bad"><div class="grow"><b>אי אפשר לטעון את הקובץ.</b><p>' + esc(x.message) + "</p></div></div>"; });
  }

  /* ---------- audit ---------- */
  var ACTIONS = [["", "הכל"], ["login", "כניסות"], ["user.", "משתמשים"], ["submission", "הגשות"], ["gameday", "GameDay"], ["drill", "תרגילים"], ["target", "מערכות מעבדה"], ["content", "תוכן"]];
  App.route("/admin/audit", function (v, p, q) {
    var action = q.action || "";
    v.innerHTML = head("audit", "כל פעולה שמשנה משהו נרשמת כאן: מי, מתי, מאיזו כתובת ומה.") +
      '<div class="row" style="margin-bottom:14px"><div class="seg wrapok" role="group" aria-label="סינון לפי סוג פעולה">' + ACTIONS.map(function (a) {
        return '<button type="button" data-a="' + a[0] + '" aria-pressed="' + (a[0] === action) + '">' + a[1] + "</button>";
      }).join("") + '</div></div><div id="alog"><div class="skeleton"></div></div><div style="text-align:center;margin-top:14px"><button type="button" class="btn" id="amore" hidden>לטעון עוד</button></div></div>';
    $$("[data-a]", v).forEach(function (b) { b.addEventListener("click", function () { location.hash = "#/admin/audit" + (b.dataset.a ? "?action=" + encodeURIComponent(b.dataset.a) : ""); }); });
    /* a phone shows 30 entries at a time (the server pages by 100): the log stays short to scroll */
    var rows = [], before = 0, more = false, step = window.innerWidth <= 720 ? 30 : 100, shown = step;
    function load() {
      return App.get("/api/admin/audit?before=" + before + (action ? "&action=" + encodeURIComponent(action) : "")).then(function (d) {
        if (!App.stillHere()) return;
        rows = rows.concat(d.items);
        if (d.items.length) before = d.items[d.items.length - 1].id;
        more = d.items.length >= 100;
        draw();
      });
    }
    function draw() {
        $("#amore").hidden = !more && shown >= rows.length;
        $("#alog").innerHTML = rows.length ? '<div class="tblwrap"><table class="tbl rsp audit"><thead><tr><th scope="col">מתי</th><th scope="col">מי</th><th scope="col">פעולה</th><th scope="col">פרטים</th><th scope="col">כתובת</th></tr></thead><tbody>' + rows.slice(0, shown).map(function (r) {
          var empty = !r.detail || (typeof r.detail === "object" && !Object.keys(r.detail).length);
          return '<tr' + (empty ? ' class="nodet"' : "") + '><td class="small nowrap at">' + H.fmtDate(r.at) + '</td><td class="by">' + (r.username ? H.ltr(r.username) : "מערכת") + '</td><td class="act">' + (actName(r.action) ? '<span class="small">' + esc(actName(r.action)) + '</span><div class="tiny muted mono">' + esc(r.action) + "</div>" : '<span class="mono small">' + esc(r.action) + "</span>") +
            '</td><td class="wide det">' + (empty ? '<span class="muted small">—</span>' : '<details class="det"><summary class="small" dir="auto">' + esc(summary(r.detail)) + '</summary><pre class="mono small">' + esc(JSON.stringify(r.detail, null, 1)) + "</pre></details>") + '</td><td class="mono small ip">' + esc(r.ip || "") + "</td></tr>";
        }).join("") + "</tbody></table></div>" : '<div class="card">' + H.emptyState("אין רשומות", action ? "אין פעולות מהסוג הזה." : "") + "</div>";
    }
    $("#amore").addEventListener("click", function () {
      var b = this;
      shown += step;
      if (shown <= rows.length || !more) return draw();
      H.busy(b, true); load().then(function () { H.busy(b, false); }, function (e) { H.busy(b, false); H.fail(e); });
    });
    return load();
  }, {nav: "admin", roles: ["admin"]});

  var ACT_NAMES = {
    "login": "כניסה", "login.fail": "כניסה נכשלה", "password.change": "החלפת סיסמה", "bootstrap.admin": "יצירת מנהל ראשון", "cli.reset_password": "איפוס סיסמה משורת הפקודה",
    "user.create": "נחפף חדש", "user.update": "עדכון חשבון", "user.reset_password": "סיסמה חדשה לנחפף", "migrate.mentors_off": "השבתת חופפים נוספים (מעבר למנהל אחד)", "trainee.update": "עדכון פרטי חפיפה",
    "submission.create": "הגשה", "submission.comment": "תגובה בהגשה", "submission.review": "בדיקת הגשה",
    "gameday.dry_run": "dry run", "gameday.apply.start": "תחילת הרצה", "gameday.apply.end": "סוף הרצה", "gameday.apply.refused": "הרצה נחסמה",
    "gameday.apply.orphaned": "הרצה שנקטעה בהפעלה מחדש", "gameday.identity_probe": "בדיקת חיבור", "gameday.fault.dismiss": "תקלה סומנה כמשוחזרת",
    "drill.create": "תרגיל חדש", "drill.state": "שינוי מצב תרגיל", "drill.end": "סיום תרגיל", "deny_list.update": "עדכון רשימת החסימה",
    "target.create": "מערכת מעבדה חדשה", "target.update": "עדכון מערכת מעבדה", "target.disable": "השבתת מערכת מעבדה", "target.delete": "מחיקת מערכת מעבדה", "content.import": "החלפת התוכן"
  };
  function actName(a) { return ACT_NAMES[a] || ""; }
  function summary(d) {
    if (!d || typeof d !== "object") return String(d || "");
    var keys = ["name", "username", "user", "trainee", "target", "scenario", "task", "decision", "status", "reason", "to"];
    var parts = [];
    keys.forEach(function (k) { if (d[k] != null && typeof d[k] !== "object" && parts.length < 3) parts.push(String(d[k])); });
    if (!parts.length && d.id != null && typeof d.id !== "object") parts.push("#" + d.id);
    var s = parts.join(" · ");
    if (!s) { s = JSON.stringify(d); }
    return s.length > 90 ? s.slice(0, 90) + "…" : s;
  }
})();
