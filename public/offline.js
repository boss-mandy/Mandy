/* Offline support for students: registers the service worker and shows a clear
   status line when the phone has no connection, so saved pages keep working. */
(function () {
  "use strict";

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/sw.js").catch(function () {});
    });
  }

  function banner(text) {
    var el = document.getElementById("offlineNote");
    if (!text) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.id = "offlineNote";
      el.setAttribute("role", "status");
      el.style.cssText =
        "position:fixed;left:0;right:0;top:0;z-index:200;padding:7px 12px;text-align:center;" +
        "font:600 12px/1.4 system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;" +
        "background:#ff6b00;color:#1a1a1a;padding-top:calc(7px + env(safe-area-inset-top,0px))";
      document.body.appendChild(el);
    }
    el.textContent = text;
  }

  function update() {
    if (navigator.onLine) banner("");
    else banner("Offline — saved practice questions and pages still work. New results need a connection.");
  }

  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  document.addEventListener("DOMContentLoaded", update);
  update();
})();
