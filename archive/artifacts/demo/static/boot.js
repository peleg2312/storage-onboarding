/* Start the app: who am I, then route. */
"use strict";
(function () {
  function start() {
    App.refreshMe().then(function () { App.render(); }, function (e) {
      if (e && e.status === 401) App.renderLogin();
      else document.getElementById("app").innerHTML = '<div class="wrap narrow" style="padding-top:80px"><div class="alert bad"><div class="grow"><b>השרת לא זמין</b><p>' +
        App.h.esc(e && e.message || "") + '</p></div><button class="btn sm" type="button" data-reload>לנסות שוב</button></div></div>';
    });
  }
  window.addEventListener("hashchange", function () { if (App.me) App.render(); });
  document.addEventListener("click", function (e) { if (e.target.closest("[data-reload]") && !e.defaultPrevented) location.reload(); });
  /* keep the bell and the review count fresh while the tab is open */
  setInterval(function () {
    if (!App.me || document.hidden) return;
    App.refreshMe().then(function () { App.setTitle(); }, function () {});
  }, 60000);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
