/*
 * sandboxels-ai — hello.js
 * A tiny test mod for Sandboxels (https://sandboxels.r74n.com/).
 * Original game and mod API by R74n — https://github.com/R74nCom/sandboxels
 * This mod file is part of the sandboxels-ai project and is not affiliated with R74n.
 *
 * Purpose: verify that a third-party mod URL loads from the Sandboxels
 * Mod Manager (Mods -> paste URL -> add -> refresh). Shows a popup and
 * logs to the in-game message log.
 */

(function () {
  "use strict";

  function showHello() {
    // In-game log line (Sandboxels global helper).
    try {
      if (typeof logMessage === "function") {
        logMessage("hello.js loaded — sandboxels-ai test mod by R74n-compatible API");
      }
    } catch (e) {
      console.warn("hello.js: logMessage failed", e);
    }

    // Floating popup, appended to the page body (independent of game UI).
    var box = document.createElement("div");
    box.textContent = "👋 hello.js loaded! The Sandboxels AI mod test works.";
    box.setAttribute("role", "status");
    box.style.cssText = [
      "position:fixed",
      "left:50%",
      "top:14px",
      "transform:translateX(-50%)",
      "z-index:2147483647",
      "max-width:min(92vw,520px)",
      "padding:12px 16px",
      "border-radius:12px",
      "background:#111",
      "color:#fff",
      "font:600 14px/1.4 system-ui,-apple-system,sans-serif",
      "box-shadow:0 8px 30px rgba(0,0,0,.45)",
      "border:1px solid #333",
      "text-align:center",
      "pointer-events:none"
    ].join(";");

    document.body.appendChild(box);
    setTimeout(function () {
      box.style.transition = "opacity .4s ease";
      box.style.opacity = "0";
      setTimeout(function () { box.remove(); }, 450);
    }, 4500);
  }

  // Sandboxels loads mods after the page exists, but guard anyway.
  if (document.body) {
    showHello();
  } else {
    window.addEventListener("DOMContentLoaded", showHello, { once: true });
  }
})();
