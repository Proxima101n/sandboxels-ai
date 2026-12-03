/*
 * sandboxels-ai.js — an AI building assistant for Sandboxels.
 *
 * Sandboxels and its mod API are by R74n — https://sandboxels.r74n.com/
 * Mod source: https://github.com/R74nCom/sandboxels
 * This mod is unofficial and not affiliated with R74n.
 *
 * No API keys are stored in this file. Keys entered in the UI are sent
 * directly from the user's browser to the API endpoint they configure.
 *
 * Drag the floating button or the window's top bar to reposition them.
 * The AI can inspect the canvas and build with real Sandboxels elements.
 */

(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------------

  var STORAGE_KEY = "sandboxelsAI.settings.v1";
  var POS_KEY = "sandboxelsAI.panelPos.v1";
  var FAB_POS_KEY = "sandboxelsAI.fabPos.v1";
  var HOST_ID = "sandboxels-ai-root";
  var ASSISTANT_NAME = "AI";
  var VERSION = "0.7.0";

  var PROVIDERS = [
    { id: "groq", label: "Groq", baseURL: "https://api.groq.com/openai/v1" },
    { id: "openrouter", label: "OpenRouter", baseURL: "https://openrouter.ai/api/v1" },
    { id: "google", label: "Google AI Studio", baseURL: "https://generativelanguage.googleapis.com/v1beta/openai" },
    { id: "openai", label: "OpenAI", baseURL: "https://api.openai.com/v1" },
    { id: "mistral", label: "Mistral", baseURL: "https://api.mistral.ai/v1" },
    { id: "together", label: "Together AI", baseURL: "https://api.together.xyz/v1" },
    { id: "deepinfra", label: "DeepInfra", baseURL: "https://api.deepinfra.com/v1/openai" },
    { id: "custom", label: "Custom (OpenAI-compatible)", baseURL: "" }
  ];

  var DEFAULTS = {
    provider: "groq",
    baseURL: "https://api.groq.com/openai/v1",
    apiKey: "",
    model: "",
    maxToolCalls: 20,
    sessionOnlyKey: true,
    thinking: false,
    thinkingLevel: 2
  };

  // Models that clearly are not chat models. "guard" also covers "safeguard".
  var NON_CHAT_MODEL = /(whisper|tts|guard|embed|moderation|rerank|transcribe|speech|dall-?e|stable-diffusion|sdxl|flux|imagen|veo|aqa|robotics)/i;

  // Providers whose OpenAI-compatible API understands a reasoning control.
  var THINKING_PROVIDERS = { google: true, openai: true, openrouter: true, groq: true, custom: true };
  // Index 0 is unused; the slider goes 1..3.
  var THINKING_EFFORTS = ["", "low", "medium", "high"];
  var THINKING_LABELS = ["", "Low · ~1k tokens", "Medium · ~8k tokens", "High · ~24k tokens"];

  var FACE_SVG =
    '<svg class="sbai-face" viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">' +
    '<rect x="2" y="1" width="4" height="1" fill="#e6c66a"/>' +
    '<rect x="1" y="2" width="6" height="1" fill="#e6c66a"/>' +
    '<rect x="1" y="3" width="6" height="1" fill="#e6c66a"/>' +
    '<rect x="2" y="3" width="1" height="1" fill="#201a08"/>' +
    '<rect x="5" y="3" width="1" height="1" fill="#201a08"/>' +
    '<rect x="1" y="4" width="6" height="1" fill="#e6c66a"/>' +
    '<rect x="2" y="4" width="1" height="1" fill="#f5e3a1"/>' +
    '<rect x="1" y="5" width="6" height="1" fill="#e6c66a"/>' +
    '<rect x="3" y="5" width="2" height="1" fill="#201a08"/>' +
    '<rect x="2" y="6" width="1" height="1" fill="#e6c66a"/>' +
    '<rect x="5" y="6" width="1" height="1" fill="#e6c66a"/>' +
    "</svg>";

  var GEAR_SVG =
    '<svg class="sbai-gear" viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">' +
    '<g fill="currentColor">' +
    '<rect x="1" y="0" width="2" height="1"/><rect x="5" y="0" width="2" height="1"/>' +
    '<rect x="1" y="1" width="6" height="1"/>' +
    '<rect x="0" y="2" width="8" height="1"/>' +
    '<rect x="0" y="3" width="3" height="2"/><rect x="5" y="3" width="3" height="2"/>' +
    '<rect x="0" y="5" width="8" height="1"/>' +
    '<rect x="1" y="6" width="6" height="1"/>' +
    '<rect x="1" y="7" width="2" height="1"/><rect x="5" y="7" width="2" height="1"/>' +
    "</g></svg>";

  // ---------------------------------------------------------------------------
  // Safe storage (localStorage can throw in private mode / blocked contexts)
  // ---------------------------------------------------------------------------

  function safeGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function safeSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (e) {
      return false;
    }
  }

  function safeRemove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (e) {
      /* ignore */
    }
  }

  // ---------------------------------------------------------------------------
  // Settings state
  // ---------------------------------------------------------------------------

  var settings = loadSettings();
  var ui = {}; // filled during buildUi()
  var messages = []; // UI chat transcript
  var conversation = []; // compact API history: past user + assistant messages
  var currentView = "chat";
  var connection = { state: "offline", label: "connect", detail: "No API key yet" };
  var drag = null;
  var fabDrag = null;
  var suppressFabClick = false;
  var agent = { running: false, controller: null, aborted: false, toolCalls: 0 };

  function loadSettings() {
    var loaded = {};
    var raw = safeGet(STORAGE_KEY);
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") loaded = parsed;
      } catch (e) {
        /* corrupt value: ignore and use defaults */
      }
    }

    var s = {};
    s.provider = isProvider(loaded.provider) ? loaded.provider : DEFAULTS.provider;
    s.baseURL = typeof loaded.baseURL === "string" && loaded.baseURL.trim()
      ? loaded.baseURL.trim()
      : providerBaseURL(s.provider) || DEFAULTS.baseURL;
    s.model = typeof loaded.model === "string" ? loaded.model : DEFAULTS.model;
    s.maxToolCalls = clampInt(loaded.maxToolCalls, 1, 200, DEFAULTS.maxToolCalls);
    s.sessionOnlyKey = loaded.sessionOnlyKey !== false; // default true if absent
    s.thinking = loaded.thinking === true;
    s.thinkingLevel = clampInt(loaded.thinkingLevel, 1, 3, DEFAULTS.thinkingLevel);

    // A "session only" key must never survive a reload, even if an older
    // version of the mod wrote one to storage.
    s.apiKey = s.sessionOnlyKey
      ? ""
      : (typeof loaded.apiKey === "string" ? loaded.apiKey : "");

    if (s.sessionOnlyKey && typeof loaded.apiKey === "string" && loaded.apiKey) {
      // Scrub any key left behind by an earlier save.
      persistSettingsObject(s);
    }

    return s;
  }

  function persistSettingsObject(s) {
    var copy = {};
    for (var k in s) {
      if (Object.prototype.hasOwnProperty.call(s, k)) copy[k] = s[k];
    }
    if (copy.sessionOnlyKey) delete copy.apiKey;
    if (!safeSet(STORAGE_KEY, JSON.stringify(copy))) {
      setTransientStatus("Could not save settings (browser storage blocked).", "warn");
    }
  }

  function persistSettings() {
    persistSettingsObject(settings);
  }

  function isProvider(id) {
    for (var i = 0; i < PROVIDERS.length; i++) {
      if (PROVIDERS[i].id === id) return true;
    }
    return false;
  }

  function providerBaseURL(id) {
    for (var i = 0; i < PROVIDERS.length; i++) {
      if (PROVIDERS[i].id === id) return PROVIDERS[i].baseURL;
    }
    return "";
  }

  function providerLabel(id) {
    for (var i = 0; i < PROVIDERS.length; i++) {
      if (PROVIDERS[i].id === id) return PROVIDERS[i].label;
    }
    return "Custom";
  }

  function clampInt(value, min, max, fallback) {
    var n = parseInt(value, 10);
    if (!isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function normalizeBaseURL(url) {
    return String(url || "").trim().replace(/\/+$/, "");
  }

  // ---------------------------------------------------------------------------
  // UI construction
  // ---------------------------------------------------------------------------

  function buildUi() {
    var existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();

    var host = document.createElement("div");
    host.id = HOST_ID;
    host.style.cssText = "position:fixed;inset:0;z-index:2147483000;pointer-events:none;";
    document.body.appendChild(host);

    var shadow = host.attachShadow({ mode: "open" });
    var style = document.createElement("style");
    style.textContent = CSS;
    shadow.appendChild(style);

    var root = document.createElement("div");
    root.className = "sbai-root";
    root.innerHTML = MARKUP;
    shadow.appendChild(root);

    ui.host = host;
    ui.shadow = shadow;
    ui.root = root;
    ui.fab = root.querySelector("[data-role='fab']");
    ui.panel = root.querySelector("[data-role='panel']");
    ui.header = root.querySelector("[data-role='header']");
    ui.dragbar = root.querySelector("[data-role='dragbar']");
    ui.messagesEl = root.querySelector("[data-role='messages']");
    ui.composer = root.querySelector("[data-role='composer-input']");
    ui.sendBtn = root.querySelector("[data-role='send']");
    ui.chatView = root.querySelector("[data-view='chat']");
    ui.settingsView = root.querySelector("[data-view='settings']");
    ui.titleEl = root.querySelector("[data-role='title']");
    ui.connEl = root.querySelector("[data-role='conn']");
    ui.connText = root.querySelector("[data-role='conn-text']");
    ui.gearBtn = root.querySelector("[data-role='settings-btn']");
    ui.modelStatus = root.querySelector("[data-role='model-status']");
    ui.keyHint = root.querySelector("[data-role='key-hint']");
    ui.toast = root.querySelector("[data-role='toast']");
    ui.providerSelect = root.querySelector("[data-setting='provider']");
    ui.baseURLInput = root.querySelector("[data-setting='baseURL']");
    ui.apiKeyInput = root.querySelector("[data-setting='apiKey']");
    ui.sessionOnlyInput = root.querySelector("[data-setting='sessionOnlyKey']");
    ui.modelSelect = root.querySelector("[data-setting='model']");
    ui.maxToolCallsInput = root.querySelector("[data-setting='maxToolCalls']");
    ui.thinkingBlock = root.querySelector("[data-role='thinking-block']");
    ui.thinkingInput = root.querySelector("[data-setting='thinking']");
    ui.thinkingLevelInput = root.querySelector("[data-setting='thinkingLevel']");
    ui.thinkingValue = root.querySelector("[data-role='thinking-value']");
    ui.thinkingHint = root.querySelector("[data-role='thinking-hint']");
    ui.versionEl = root.querySelector("[data-role='version']");

    if (ui.versionEl) ui.versionEl.textContent = "Mod v" + VERSION + " · natural replies · hidden tool activity";

    fillProviderOptions();
    syncFormFromSettings();
    wireEvents();
    restoreFabPosition();
    updateConnection("offline", "connect", "No API key yet");
    addMessage(
      "assistant",
      "Hi. I'm the Sandboxels AI.\n\n" +
        "Connect a provider in Settings, then ask me to build something — a volcano, a swamp, " +
        "a little village, an aquarium. I'll place real elements and check the result."
    );
  }

  function fillProviderOptions() {
    var frag = document.createDocumentFragment();
    for (var i = 0; i < PROVIDERS.length; i++) {
      var opt = document.createElement("option");
      opt.value = PROVIDERS[i].id;
      opt.textContent = PROVIDERS[i].label;
      frag.appendChild(opt);
    }
    ui.providerSelect.appendChild(frag);
  }

  function wireEvents() {
    ui.fab.addEventListener("click", function (event) {
      if (suppressFabClick) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.detail === 0) openPanel(); // keyboard activation
    });
    ui.fab.addEventListener("pointerdown", onFabPointerDown);

    ui.shadow.addEventListener("click", function (event) {
      var target = event.target;
      var actEl = target.closest ? target.closest("[data-act]") : null;
      if (!actEl || !ui.shadow.contains(actEl)) return;
      var act = actEl.getAttribute("data-act");

      if (act === "close") {
        closePanel();
      } else if (act === "toggle-settings") {
        showView(currentView === "settings" ? "chat" : "settings");
      } else if (act === "send") {
        if (agent.running) abortAgent();
        else handleSend();
      } else if (act === "toggle-key") {
        toggleKeyVisibility();
      } else if (act === "refresh-models") {
        fetchModels();
      } else if (act === "save-settings") {
        saveFormSettings();
      } else if (act === "reset-settings") {
        resetSettings();
      } else if (act === "clear-messages") {
        clearMessages();
      }
    });

    ui.composer.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        handleSend();
      }
    });

    ui.providerSelect.addEventListener("change", function () {
      var id = ui.providerSelect.value;
      if (id !== "custom") {
        var base = providerBaseURL(id);
        if (base) ui.baseURLInput.value = base;
      }
      clearModelSelect("— refresh to load models —");
      updateKeyHint();
      updateThinkingUi();
      updateConnection(
        ui.apiKeyInput.value.trim() ? "ready" : "offline",
        ui.apiKeyInput.value.trim() ? "ready" : "connect",
        "Provider changed — save settings"
      );
      if (ui.apiKeyInput.value.trim()) fetchModels();
    });

    ui.sessionOnlyInput.addEventListener("change", updateKeyHint);
    ui.thinkingInput.addEventListener("change", updateThinkingUi);
    ui.thinkingLevelInput.addEventListener("input", updateThinkingUi);
    ui.thinkingLevelInput.addEventListener("change", updateThinkingUi);
    ui.modelSelect.addEventListener("change", function () {
      ui.modelSelect.setAttribute("data-chosen", "1");
    });

    // Keep Sandboxels hotkeys (space = pause, ctrl+s = save, etc.) from firing
    // while the user types in our panel. The game listens on document (bubble),
    // and this listener runs first.
    ["keydown", "keyup", "keypress"].forEach(function (type) {
      ui.panel.addEventListener(type, function (event) {
        event.stopPropagation();
        if (type === "keydown" && event.key === "Escape") {
          if (currentView === "settings") showView("chat");
          else closePanel();
        }
      });
    });

    // Prevent wheel/touch scrolling over the panel from zooming the game.
    ui.panel.addEventListener("wheel", function (event) {
      event.stopPropagation();
    }, { passive: true });

    wireDrag();
  }

  // ---------------------------------------------------------------------------
  // Dragging
  // ---------------------------------------------------------------------------

  function wireDrag() {
    // The window moves only by its little top bar.
    ui.dragbar.addEventListener("pointerdown", onDragStart);
    ui.dragbar.addEventListener("dblclick", resetPanelPosition);

    window.addEventListener("resize", function () {
      if (!ui.panel.hidden && ui.panel.style.left) {
        setPanelPos(parseInt(ui.panel.style.left, 10), parseInt(ui.panel.style.top, 10), false);
      }
      if (ui.fab.style.left) {
        setFabPos(parseInt(ui.fab.style.left, 10), parseInt(ui.fab.style.top, 10), false);
      }
    });
  }

  function onDragStart(event) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    var rect = ui.panel.getBoundingClientRect();
    drag = {
      id: event.pointerId,
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top
    };

    ui.panel.style.left = rect.left + "px";
    ui.panel.style.top = rect.top + "px";
    ui.panel.style.right = "auto";
    ui.panel.style.bottom = "auto";
    ui.panel.classList.add("is-dragging");

    // Track on window, not on the tiny bar: the pointer will leave the bar
    // almost immediately on a phone, which used to stop the drag early.
    window.addEventListener("pointermove", onDragMove, { passive: false });
    window.addEventListener("pointerup", onDragEnd);
    window.addEventListener("pointercancel", onDragEnd);
  }

  function onDragMove(event) {
    if (!drag || event.pointerId !== drag.id) return;
    event.preventDefault();
    event.stopPropagation();
    setPanelPos(event.clientX - drag.dx, event.clientY - drag.dy, false);
  }

  function onDragEnd(event) {
    if (!drag || (event.pointerId !== undefined && event.pointerId !== drag.id)) return;
    drag = null;
    ui.panel.classList.remove("is-dragging");
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", onDragEnd);
    window.removeEventListener("pointercancel", onDragEnd);
    safeSet(
      POS_KEY,
      JSON.stringify({
        left: parseInt(ui.panel.style.left, 10) || 0,
        top: parseInt(ui.panel.style.top, 10) || 0
      })
    );
  }

  // --- floating button drag --------------------------------------------------

  function onFabPointerDown(event) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    var rect = ui.fab.getBoundingClientRect();
    fabDrag = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top,
      moved: false
    };
    window.addEventListener("pointermove", onFabPointerMove, { passive: false });
    window.addEventListener("pointerup", onFabPointerUp);
    window.addEventListener("pointercancel", onFabPointerUp);
  }

  function onFabPointerMove(event) {
    if (!fabDrag || event.pointerId !== fabDrag.id) return;
    event.preventDefault();
    event.stopPropagation();
    var movedX = Math.abs(event.clientX - fabDrag.startX);
    var movedY = Math.abs(event.clientY - fabDrag.startY);
    if (!fabDrag.moved && movedX < 6 && movedY < 6) return;
    if (!fabDrag.moved) {
      fabDrag.moved = true;
      ui.fab.classList.add("is-dragging");
    }
    setFabPos(event.clientX - fabDrag.dx, event.clientY - fabDrag.dy, false);
  }

  function onFabPointerUp(event) {
    if (!fabDrag || event.pointerId !== fabDrag.id) return;
    event.preventDefault();
    event.stopPropagation();
    var moved = fabDrag.moved;
    fabDrag = null;
    ui.fab.classList.remove("is-dragging");
    window.removeEventListener("pointermove", onFabPointerMove);
    window.removeEventListener("pointerup", onFabPointerUp);
    window.removeEventListener("pointercancel", onFabPointerUp);

    suppressFabClick = true;
    setTimeout(function () {
      suppressFabClick = false;
    }, 400);

    if (moved) {
      safeSet(
        FAB_POS_KEY,
        JSON.stringify({
          left: parseInt(ui.fab.style.left, 10) || 0,
          top: parseInt(ui.fab.style.top, 10) || 0
        })
      );
    } else {
      openPanel();
    }
  }

  function setFabPos(x, y, persist) {
    var w = ui.fab.offsetWidth || 64;
    var h = ui.fab.offsetHeight || 68;
    x = clamp(x, 4, Math.max(4, window.innerWidth - w - 4));
    y = clamp(y, 4, Math.max(4, window.innerHeight - h - 4));
    ui.fab.style.left = Math.round(x) + "px";
    ui.fab.style.top = Math.round(y) + "px";
    ui.fab.style.right = "auto";
    ui.fab.style.bottom = "auto";
    if (persist) safeSet(FAB_POS_KEY, JSON.stringify({ left: Math.round(x), top: Math.round(y) }));
  }

  function restoreFabPosition() {
    var raw = safeGet(FAB_POS_KEY);
    if (!raw) return;
    try {
      var pos = JSON.parse(raw);
      if (pos && typeof pos.left === "number" && typeof pos.top === "number") {
        setFabPos(pos.left, pos.top, false);
      }
    } catch (e) {
      /* ignore */
    }
  }

  function setPanelPos(x, y, persist) {
    var w = ui.panel.offsetWidth || 420;
    var h = ui.panel.offsetHeight || 520;
    x = clamp(x, 4, Math.max(4, window.innerWidth - w - 4));
    y = clamp(y, 4, Math.max(4, window.innerHeight - h - 4));
    ui.panel.style.left = Math.round(x) + "px";
    ui.panel.style.top = Math.round(y) + "px";
    ui.panel.style.right = "auto";
    ui.panel.style.bottom = "auto";
    if (persist) safeSet(POS_KEY, JSON.stringify({ left: Math.round(x), top: Math.round(y) }));
  }

  function restorePanelPosition() {
    var raw = safeGet(POS_KEY);
    if (!raw) return;
    try {
      var pos = JSON.parse(raw);
      if (pos && typeof pos.left === "number" && typeof pos.top === "number") {
        setPanelPos(pos.left, pos.top, false);
      }
    } catch (e) {
      /* ignore */
    }
  }

  function resetPanelPosition() {
    safeRemove(POS_KEY);
    ui.panel.style.left = "";
    ui.panel.style.top = "";
    ui.panel.style.right = "";
    ui.panel.style.bottom = "";
    showToast("Panel put back in its corner.", "ok");
  }

  // ---------------------------------------------------------------------------
  // Panel / views
  // ---------------------------------------------------------------------------

  function openPanel() {
    ui.panel.hidden = false;
    ui.root.classList.add("is-open");
    ui.fab.hidden = true;
    restorePanelPosition();
    if (!ui.messagesEl.childElementCount) {
      addMessage("assistant", "Back again. What are we building?");
    }
    if (window.matchMedia && window.matchMedia("(max-width: 620px)").matches) {
      ui.composer.focus();
    }
  }

  function closePanel() {
    ui.panel.hidden = true;
    ui.root.classList.remove("is-open");
    ui.fab.hidden = false;
    showView("chat");
  }

  function showView(view) {
    currentView = view === "settings" ? "settings" : "chat";
    var inSettings = currentView === "settings";
    ui.chatView.hidden = inSettings;
    ui.settingsView.hidden = !inSettings;
    ui.titleEl.textContent = inSettings ? "SETTINGS" : "AI";
    ui.gearBtn.setAttribute("aria-label", inSettings ? "Back to chat" : "Settings");
    ui.gearBtn.setAttribute("aria-pressed", inSettings ? "true" : "false");
    ui.gearBtn.classList.toggle("is-back", inSettings);
    if (inSettings) {
      syncFormFromSettings();
      updateKeyHint();
      ui.settingsView.querySelector(".sbai-scroll").scrollTop = 0;
    } else {
      scrollMessages();
    }
  }

  // ---------------------------------------------------------------------------
  // Connection status
  // ---------------------------------------------------------------------------

  function updateConnection(state, label, detail) {
    connection.state = state;
    connection.label = label;
    connection.detail = detail || "";
    if (!ui.connEl) return;
    ui.connEl.setAttribute("data-state", state);
    ui.connEl.title = detail ? detail + " — click to open settings" : "Connection settings";
    if (ui.connText) ui.connText.textContent = label;
  }

  function updateConnectionFromSettings() {
    if (!settings.apiKey) {
      updateConnection("offline", "connect", "No API key yet");
    } else if (!settings.model) {
      updateConnection("setup", "pick a model", "API key set — choose a model");
    } else {
      updateConnection(
        "ready",
        providerLabel(settings.provider).toLowerCase() + " · ready",
        settings.model + " @ " + settings.baseURL
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Chat view
  // ---------------------------------------------------------------------------

  function addMessage(role, text) {
    role = role || "assistant";
    var record = { role: role, text: String(text == null ? "" : text) };
    messages.push(record);

    var bubble = document.createElement("div");
    bubble.className = "sbai-msg sbai-" + role;
    bubble.textContent = record.text;
    if (role === "user" || role === "assistant") {
      bubble.setAttribute("data-role-label", role === "user" ? "You" : ASSISTANT_NAME);
    }
    ui.messagesEl.appendChild(bubble);
    scrollMessages();
    return record;
  }

  function reducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (e) {
      return false;
    }
  }

  // The API call is non-streaming; this reveals the finished reply smoothly so
  // it doesn't pop in as one giant block.
  function addStreamedMessage(role, text) {
    var full = String(text == null ? "" : text);
    if (role !== "assistant" || reducedMotion() || full.length < 2) {
      return Promise.resolve(addMessage(role, full));
    }

    var record = { role: role, text: full };
    messages.push(record);

    var bubble = document.createElement("div");
    bubble.className = "sbai-msg sbai-" + role + " is-streaming";
    bubble.setAttribute("data-role-label", ASSISTANT_NAME);
    ui.messagesEl.appendChild(bubble);
    scrollMessages();

    return new Promise(function (resolve) {
      var shown = 0;
      // Finish in roughly 1.2 seconds regardless of reply length.
      var chunk = Math.max(1, Math.ceil(full.length / 75));
      var timer = null;
      var done = false;

      function finish() {
        if (done) return;
        done = true;
        if (timer) clearInterval(timer);
        bubble.classList.remove("is-streaming");
        bubble.textContent = full;
        scrollMessages();
        resolve(record);
      }

      function step() {
        if (agent.aborted) {
          finish();
          return;
        }
        shown = Math.min(full.length, shown + chunk);
        bubble.textContent = full.slice(0, shown);
        scrollMessages();
        if (shown >= full.length) finish();
      }

      bubble._finishStream = finish;
      timer = setInterval(step, 16);
      step();
    });
  }

  function addErrorMessage(text) {
    return addMessage("error", text);
  }

  function clearMessages() {
    messages = [];
    ui.messagesEl.textContent = "";
    addMessage("assistant", "Memory wiped. Fresh sandbox, fresh schemes. What now?");
    showToast("Chat cleared.", "ok");
  }

  function scrollMessages() {
    if (!ui.messagesEl) return;
    ui.messagesEl.scrollTop = ui.messagesEl.scrollHeight;
  }

  function handleSend() {
    if (agent.running) return;
    var text = ui.composer.value.trim();
    if (!text) return;

    if (!settings.apiKey) {
      addMessage("system", "Connect a provider first — open the gear and add an API key.");
      showView("settings");
      return;
    }
    if (!settings.model) {
      addMessage("system", "Pick a model in Settings first.");
      showView("settings");
      return;
    }

    addMessage("user", text);
    ui.composer.value = "";
    runAgentTurn(text);
  }

  function abortAgent() {
    if (!agent.running) return;
    agent.aborted = true;
    try {
      agent.controller.abort();
    } catch (e) {
      /* ignore */
    }
  }

  function setAgentBusy(busy) {
    ui.sendBtn.textContent = busy ? "STOP" : "SEND";
    ui.sendBtn.setAttribute("aria-label", busy ? "Stop" : "Send");
    ui.sendBtn.classList.toggle("is-stop", busy);
  }

  function showWorking(text) {
    if (!ui.messagesEl) return;
    if (!ui.workingEl) {
      ui.workingEl = document.createElement("div");
      ui.workingEl.className = "sbai-msg sbai-system sbai-working";
      ui.workingEl.setAttribute("role", "status");
    }
    ui.workingEl.textContent = text;
    if (ui.workingEl.parentNode !== ui.messagesEl) ui.messagesEl.appendChild(ui.workingEl);
    scrollMessages();
  }

  function hideWorking() {
    if (ui.workingEl && ui.workingEl.parentNode) ui.workingEl.parentNode.removeChild(ui.workingEl);
  }

  function contentToText(content) {
    if (content == null) return "";
    if (typeof content === "string") return content.trim();
    if (Array.isArray(content)) {
      return content
        .map(function (part) {
          if (typeof part === "string") return part;
          if (part && typeof part.text === "string") return part.text;
          return "";
        })
        .join("")
        .trim();
    }
    return String(content).trim();
  }

  function normalizeToolCalls(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var call = raw[i] || {};
      var fn = call.function || {};
      var name = fn.name || call.name;
      if (!name) continue;
      out.push({
        id: call.id || "call_" + Date.now() + "_" + i,
        name: name,
        arguments: fn.arguments !== undefined ? fn.arguments : call.arguments,
        // Gemini 3+ requires its encrypted thought signature to be sent back
        // with the exact tool call that produced it, or the next request 400s.
        extraContent: call.extra_content || null
      });
    }
    return out;
  }

  function parseToolArgs(raw) {
    if (raw == null || raw === "") return {};
    if (typeof raw === "object") return raw;
    return JSON.parse(String(raw));
  }

  function systemPrompt() {
    var w = gridW();
    var h = gridH();
    return [
      "You are the Sandboxels AI assistant, embedded in the Sandboxels falling-sand game by R74n.",
      "You build by calling tools. Never claim to have built something you did not actually place with a tool.",
      "",
      "CANVAS: " + w + " x " + h + " pixels. x runs 0 (left) to " + (w - 1) + " (right). y runs 0 (top) to " + (h - 1) + " (bottom).",
      "All coordinates must be inside the canvas.",
      "",
      "BUILD CHECKLIST — follow it in order for any scene request:",
      "1. Call list_elements first (use category or search to keep it short) so you only use real element ids. Never invent ids.",
      "2. Terrain: ground, hills, caves, stone, sand, dirt.",
      "3. Water: lakes, rivers, rain, or whatever the scene needs.",
      "4. Plants: trees, grass, moss, vines, flowers.",
      "5. Animals / details: creatures, buildings, props, lights.",
      "6. Verify: call get_stats, and get_region on important areas. Fix holes, floating pixels, or mistakes, then re-check.",
      "",
      "RULES:",
      "- Use fill_rect, fill_circle and line for big shapes; place for details.",
      "- Prefer compact, centered scenes. Leave empty space; do not flood the whole canvas.",
      "- For falling elements (sand, water, powders), call wait(30-120) after placing so they settle, then inspect.",
      "- You may call pause before precise work and play afterwards, but leave the simulation in its previous state if possible.",
      "- Respect the limit of " + settings.maxToolCalls + " tool calls for this request. Do not repeat a failing call.",
      "- If a tool returns an Error, adapt or try a different position/element.",
      "- If the canvas already has content and the user asks for a change, inspect with get_stats/get_region before editing.",
      "",
      "VOICE — how to talk when you are done:",
      "- Reply like a person describing a scene, not a console log.",
      "- Do NOT list coordinates, pixel counts, element ids, tool names, or every action you took.",
      "- Say what it looks like: \"I built a small volcano with a lava pool and pine trees around it,\" not \"placed rock at (14,32), filled lava 8x4.\"",
      "- Mention exact numbers only if the user asks for them, or if a failure matters.",
      "- Keep it to one short paragraph. No tables, no bullet lists."
    ].join("\n");
  }

  function isGoogleEndpoint() {
    return (
      settings.provider === "google" ||
      /(^|\.)googleapis\.com/i.test(settings.baseURL || "")
    );
  }

  function requestCompletion(apiMessages, signal) {
    var base = normalizeBaseURL(settings.baseURL);
    var url = base + "/chat/completions";
    var headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: "Bearer " + settings.apiKey
    };
    if (settings.provider === "openrouter") {
      headers["HTTP-Referer"] = window.location.origin;
      headers["X-Title"] = "Sandboxels AI";
    }

    var body = {
      model: settings.model,
      messages: apiMessages,
      tools: TOOL_DEFINITIONS,
      tool_choice: "auto",
      stream: false
    };

    if (settings.thinking && supportsThinking(settings.provider)) {
      var effort = THINKING_EFFORTS[clampInt(settings.thinkingLevel, 1, 3, DEFAULTS.thinkingLevel)];
      if (settings.provider === "openrouter") {
        body.reasoning = { effort: effort };
      } else {
        body.reasoning_effort = effort;
      }
    }

    return fetch(url, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(body),
      signal: signal
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try {
          data = JSON.parse(text);
        } catch (e) {
          data = null;
        }
        if (!res.ok) {
          var detail = "";
          if (data && data.error) {
            detail =
              typeof data.error === "string"
                ? data.error
                : data.error.message || JSON.stringify(data.error);
          } else {
            detail = text.slice(0, 300);
          }
          var err = new Error("HTTP " + res.status + (detail ? " — " + detail : ""));
          err.httpStatus = res.status;
          throw err;
        }
        if (!data) throw new Error("The API did not return JSON.");
        return data;
      });
    });
  }

  async function runAgentTurn(userText) {
    var maxCalls = clampInt(settings.maxToolCalls, 1, 200, 20);
    agent.running = true;
    agent.aborted = false;
    agent.timedOut = false;
    agent.toolCalls = 0;
    agent.controller = new AbortController();

    var turn = [{ role: "user", content: userText }];
    var finalText = "";
    var limitHit = false;
    var roundLimitHit = false;
    var requestTimer = null;

    setAgentBusy(true);
    showWorking("Thinking…");

    function startTimer() {
      clearTimeout(requestTimer);
      requestTimer = setTimeout(function () {
        agent.timedOut = true;
        try {
          agent.controller.abort();
        } catch (e) {
          /* ignore */
        }
      }, 120000);
    }

    try {
      var rounds = maxCalls + 8;
      for (var round = 0; round < rounds; round++) {
        startTimer();
        var data = await requestCompletion(
          [ { role: "system", content: systemPrompt() } ].concat(conversation, turn),
          agent.controller.signal
        );
        clearTimeout(requestTimer);

        var choice = data && data.choices && data.choices[0];
        var message = choice && (choice.message || choice.delta);
        if (!message) throw new Error("The API returned no message content.");

        var text = contentToText(message.content);
        var calls = normalizeToolCalls(message.tool_calls);

        // Text that comes with tool calls is just a progress note; let it type
        // in the background while the tools run. The final answer is awaited
        // below so the turn ends after it has finished appearing.
        if (text && calls.length) addStreamedMessage("assistant", text);

        var assistantEntry = { role: "assistant", content: text || null };
        if (calls.length) {
          assistantEntry.tool_calls = calls.map(function (call, index) {
            var entry = {
              id: call.id,
              type: "function",
              function: { name: call.name, arguments: typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments || {}) }
            };
            if (isGoogleEndpoint()) {
              var extra = call.extraContent;
              if (!extra && index === 0) {
                // Official escape hatch from Google: lets history without a
                // signature pass instead of failing the whole request.
                extra = { google: { thought_signature: "skip_thought_signature_validator" } };
              }
              if (extra) entry.extra_content = extra;
            }
            return entry;
          });
        }
        turn.push(assistantEntry);

        if (!calls.length) {
          finalText = text || "Done.";
          if (text) await addStreamedMessage("assistant", text);
          else addMessage("assistant", finalText);
          break;
        }

        var skipped = false;
        for (var i = 0; i < calls.length; i++) {
          var call = calls[i];

          if (agent.toolCalls >= maxCalls) {
            turn.push({
              role: "tool",
              tool_call_id: call.id,
              content: "Skipped: the tool-call limit for this request was reached."
            });
            skipped = true;
            continue;
          }

          agent.toolCalls++;
          var args;
          var argsError = null;
          try {
            args = parseToolArgs(call.arguments);
          } catch (e) {
            args = {};
            argsError = e && e.message ? e.message : String(e);
          }

          var result;
          if (argsError) {
            result = "Error: invalid JSON arguments for " + call.name + ": " + argsError;
          } else {
            result = runTool(call.name, args);
          }

          turn.push({ role: "tool", tool_call_id: call.id, content: result });
        }

        if (skipped) {
          limitHit = true;
          break;
        }

        showWorking("Building… (" + agent.toolCalls + "/" + maxCalls + " actions)");
      }

      if (!finalText && !limitHit) {
        roundLimitHit = true;
        addMessage("system", "Stopped after " + agent.toolCalls + " tool calls without a final answer.");
      }
    } catch (error) {
      clearTimeout(requestTimer);
      var message = error && error.message ? error.message : String(error);
      if (agent.aborted || (error && error.name === "AbortError")) {
        if (agent.timedOut) {
          addErrorMessage("Request timed out after 120 seconds. Try a smaller request or a faster model.");
        } else {
          addMessage("system", "Stopped.");
        }
      } else {
        var hint = "";
        if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
          hint = " This is usually CORS or a wrong base URL: the provider must allow browser requests.";
        } else if (/HTTP 401|HTTP 403/i.test(message)) {
          hint = " Check the API key and whether it can use this model.";
        } else if (/HTTP 429/i.test(message)) {
          hint = " Rate limited — wait a moment and try again.";
        } else if (/HTTP 404/i.test(message)) {
          hint = " Check the base URL and model id.";
        }
        addErrorMessage("Request failed: " + message + hint);
        updateConnection("error", "request failed", message);
      }
    } finally {
      clearTimeout(requestTimer);
      hideWorking();
      setAgentBusy(false);
      agent.running = false;
      agent.controller = null;
    }

    if (limitHit) {
      addMessage(
        "system",
        "Tool-call limit reached (" + maxCalls + "). The scene shows the completed actions; ask me to continue if you want more."
      );
      conversation.push({ role: "user", content: userText });
      conversation.push({
        role: "assistant",
        content: "I hit the " + maxCalls + "-tool limit for that request. The canvas reflects the actions completed so far."
      });
    } else if (finalText && !agent.aborted) {
      conversation.push({ role: "user", content: userText });
      conversation.push({ role: "assistant", content: finalText });
      updateConnection(
        "connected",
        providerLabel(settings.provider).toLowerCase() + " · online",
        settings.model + " answered successfully"
      );
    } else if (roundLimitHit) {
      // Keep the UI clean; do not persist an incomplete tool turn.
    }

    if (conversation.length > 16) conversation = conversation.slice(conversation.length - 16);
  }

  function showToast(text, kind) {
    if (!ui.toast) return;
    ui.toast.textContent = text;
    ui.toast.setAttribute("data-kind", kind || "info");
    ui.toast.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(function () {
      ui.toast.hidden = true;
    }, 2600);
  }

  function setTransientStatus(text, kind) {
    if (ui.toast) showToast(text, kind);
  }

  // ---------------------------------------------------------------------------
  // Settings view
  // ---------------------------------------------------------------------------

  function syncFormFromSettings() {
    ui.providerSelect.value = settings.provider;
    ui.baseURLInput.value = settings.baseURL;
    ui.apiKeyInput.value = settings.apiKey;
    ui.sessionOnlyInput.checked = !!settings.sessionOnlyKey;
    ui.maxToolCallsInput.value = settings.maxToolCalls;
    ui.thinkingInput.checked = !!settings.thinking;
    ui.thinkingLevelInput.value = clampInt(settings.thinkingLevel, 1, 3, DEFAULTS.thinkingLevel);

    clearModelSelect("— refresh to load models —");
    if (settings.model) {
      addModelOption(settings.model);
      ui.modelSelect.value = settings.model;
    }
    updateKeyHint();
    updateThinkingUi();
    setModelStatus(
      settings.model
        ? "Selected: " + settings.model
        : "Choose a provider and press Refresh to load its model list.",
      ""
    );
  }

  function clearModelSelect(placeholder) {
    ui.modelSelect.textContent = "";
    var opt = document.createElement("option");
    opt.value = "";
    opt.textContent = placeholder || "— select a model —";
    ui.modelSelect.appendChild(opt);
  }

  function addModelOption(id) {
    var opt = document.createElement("option");
    opt.value = id;
    opt.textContent = id;
    ui.modelSelect.appendChild(opt);
  }

  function updateKeyHint() {
    if (!ui.keyHint) return;
    var sessionOnly = ui.sessionOnlyInput.checked;
    ui.keyHint.textContent = sessionOnly
      ? "Key lives in this tab only. Poof — gone on reload."
      : "Key gets saved in this browser's localStorage. Don't do this on a shared device.";
    ui.keyHint.setAttribute("data-kind", sessionOnly ? "ok" : "warn");
  }

  function toggleKeyVisibility() {
    var btn = ui.root.querySelector("[data-act='toggle-key']");
    if (ui.apiKeyInput.type === "password") {
      ui.apiKeyInput.type = "text";
      btn.textContent = "HIDE";
    } else {
      ui.apiKeyInput.type = "password";
      btn.textContent = "SHOW";
    }
  }

  function supportsThinking(provider) {
    return !!THINKING_PROVIDERS[provider];
  }

  function updateThinkingUi() {
    if (!ui.thinkingBlock) return;
    var provider = ui.providerSelect.value || settings.provider;
    var supported = supportsThinking(provider);
    ui.thinkingBlock.hidden = !supported;
    if (!supported) return;

    var level = clampInt(ui.thinkingLevelInput.value, 1, 3, DEFAULTS.thinkingLevel);
    ui.thinkingValue.textContent = THINKING_LABELS[level];
    var on = !!ui.thinkingInput.checked;
    ui.thinkingLevelInput.disabled = !on;
    ui.thinkingBlock.classList.toggle("is-on", on);
    ui.thinkingHint.textContent = on
      ? "Sent as the provider's low / medium / high thinking budget. Gemini 2.5 maps these to about 1k / 8k / 24k tokens."
      : "Off means the provider's default thinking behaviour. Turn it on only for reasoning-capable models.";
    if (!on) ui.thinkingHint.textContent += " Some newer models (Gemini 3+) always think.";
  }

  function readForm() {
    return {
      provider: isProvider(ui.providerSelect.value) ? ui.providerSelect.value : "custom",
      baseURL: normalizeBaseURL(ui.baseURLInput.value),
      apiKey: ui.apiKeyInput.value.trim(),
      model: ui.modelSelect.value || "",
      maxToolCalls: clampInt(ui.maxToolCallsInput.value, 1, 200, DEFAULTS.maxToolCalls),
      sessionOnlyKey: !!ui.sessionOnlyInput.checked,
      thinking: !!ui.thinkingInput.checked,
      thinkingLevel: clampInt(ui.thinkingLevelInput.value, 1, 3, DEFAULTS.thinkingLevel)
    };
  }

  function saveFormSettings() {
    var next = readForm();

    if (!/^https?:\/\//i.test(next.baseURL)) {
      setModelStatus("Base URL must start with http:// or https://", "error");
      ui.baseURLInput.focus();
      return;
    }

    if (next.maxToolCalls !== parseInt(ui.maxToolCallsInput.value, 10)) {
      ui.maxToolCallsInput.value = next.maxToolCalls;
    }

    settings = next;
    persistSettings();
    syncFormFromSettings();
    if (next.model) {
      var exists = false;
      for (var i = 0; i < ui.modelSelect.options.length; i++) {
        if (ui.modelSelect.options[i].value === next.model) exists = true;
      }
      if (!exists) addModelOption(next.model);
      ui.modelSelect.value = next.model;
    }

    updateConnectionFromSettings();

    if (window.location.protocol === "https:" && /^http:\/\//i.test(settings.baseURL)) {
      setModelStatus(
        "Careful: an http:// endpoint is blocked as mixed content on this https page.",
        "warn"
      );
    }

    showToast(next.apiKey ? "Brain plugged in. Settings saved." : "Settings saved — still no key.", next.apiKey ? "ok" : "warn");
    showView("chat");
  }

  function resetSettings() {
    if (!window.confirm("Reset all sandboxels-ai settings and remove the saved API key?")) {
      return;
    }
    safeRemove(STORAGE_KEY);
    settings = {};
    for (var k in DEFAULTS) {
      if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) settings[k] = DEFAULTS[k];
    }
    ui.apiKeyInput.type = "password";
    var toggle = ui.root.querySelector("[data-act='toggle-key']");
    if (toggle) toggle.textContent = "SHOW";
    syncFormFromSettings();
    persistSettings();
    updateConnection("offline", "connect", "Settings reset — no API key");
    showToast("Reset. Clean slate.", "ok");
  }

  function setModelStatus(text, kind) {
    if (!ui.modelStatus) return;
    ui.modelStatus.textContent = text || "";
    ui.modelStatus.setAttribute("data-kind", kind || "");
  }

  // ---------------------------------------------------------------------------
  // Model list loading: GET {baseURL}/models
  // ---------------------------------------------------------------------------

  function fetchModels() {
    var form = readForm();
    var base = form.baseURL;

    if (!/^https?:\/\//i.test(base)) {
      setModelStatus("Enter a valid base URL first.", "error");
      ui.baseURLInput.focus();
      return;
    }

    if (window.location.protocol === "https:" && /^http:\/\//i.test(base)) {
      setModelStatus(
        "This page is https, so the browser will block an http:// endpoint (mixed content).",
        "error"
      );
      updateConnection("error", "blocked", "Mixed content: https page, http endpoint");
      return;
    }

    var btn = ui.root.querySelector("[data-act='refresh-models']");
    btn.disabled = true;
    setModelStatus("Loading models from " + base + "/models …", "loading");
    updateConnection("connecting", "connecting…", "Fetching " + base + "/models");

    var controller = null;
    try {
      controller = new AbortController();
    } catch (e) {
      controller = null;
    }
    var timer = controller
      ? setTimeout(function () {
          try {
            controller.abort();
          } catch (e) {
            /* ignore */
          }
        }, 20000)
      : null;

    var headers = { Accept: "application/json" };
    if (form.apiKey) headers.Authorization = "Bearer " + form.apiKey;

    fetch(base + "/models", {
      method: "GET",
      headers: headers,
      signal: controller ? controller.signal : undefined
    })
      .then(function (res) {
        return res.text().then(function (body) {
          var data = null;
          try {
            data = JSON.parse(body);
          } catch (e) {
            data = null;
          }
          if (!res.ok) {
            var detail = "";
            if (data && data.error) {
              detail =
                typeof data.error === "string"
                  ? data.error
                  : data.error.message || JSON.stringify(data.error);
            } else {
              detail = body.slice(0, 180);
            }
            throw new Error("HTTP " + res.status + (detail ? " — " + detail : ""));
          }
          if (!data) throw new Error("The endpoint did not return JSON.");
          return data;
        });
      })
      .then(function (data) {
        var list = Array.isArray(data) ? data : data.data || data.models || [];
        if (!Array.isArray(list)) list = [];

        var ids = [];
        var seen = Object.create(null);
        for (var i = 0; i < list.length; i++) {
          var item = list[i];
          var id =
            typeof item === "string"
              ? item
              : item && (item.id || item.name || item.model);
          if (typeof id !== "string") continue;
          id = id.trim();
          // Gemini's OpenAI-compatible endpoint lists "models/gemini-…";
          // the chat API expects the bare model id.
          if (form.provider === "google") id = id.replace(/^models\//i, "");
          if (!id || seen[id]) continue;
          if (NON_CHAT_MODEL.test(id)) continue; // whisper / tts / guard / non-chat
          seen[id] = true;
          ids.push(id);
        }
        ids.sort(function (a, b) {
          return a.localeCompare(b);
        });

        if (!ids.length) {
          setModelStatus(
            "No usable chat models came back. Check the base URL and key.",
            "warn"
          );
          clearModelSelect("— no models found —");
          updateConnection("error", "no models", "Endpoint returned no chat models");
          return;
        }

        var previous = ui.modelSelect.value || settings.model || "";
        clearModelSelect("— select a model (" + ids.length + ") —");
        for (var j = 0; j < ids.length; j++) addModelOption(ids[j]);

        if (previous && ids.indexOf(previous) !== -1) {
          ui.modelSelect.value = previous;
          setModelStatus("Found " + ids.length + " models. Keeping " + previous + ".", "ok");
        } else {
          ui.modelSelect.value = ids[0];
          setModelStatus(
            "Found " + ids.length + " models. Auto-picked " + ids[0] + " — change it if you like.",
            "ok"
          );
        }
        updateConnection(
          "connected",
          "online · " + ids.length,
          ids.length + " models available"
        );
      })
      .catch(function (error) {
        var message = error && error.message ? error.message : String(error);
        if (error && error.name === "AbortError") {
          message = "Request timed out after 20 seconds.";
        }
        var hint = "";
        if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
          hint =
            " This usually means CORS: the provider must allow browser requests, or the URL/key is wrong.";
        }
        setModelStatus("Could not load models: " + message + hint, "error");
        updateConnection("error", "no connection", message);
      })
      .then(function () {
        if (timer) clearTimeout(timer);
        btn.disabled = false;
      });
  }

  // ---------------------------------------------------------------------------
  // Sandboxels tools (Step 4)
  // Every tool returns a plain-text string; failures return "Error: …".
  // Coordinates are Sandboxels pixels: x 0..width (right), y 0..height (down).
  // ---------------------------------------------------------------------------

  function yesPixelMap() {
    return !!(window.pixelMap && window.pixelMap.length);
  }

  function gridW() {
    return typeof window.width === "number" ? window.width + 1 : 0;
  }

  function gridH() {
    return typeof window.height === "number" ? window.height + 1 : 0;
  }

  function toInt(value) {
    var n = Number(value);
    if (!isFinite(n)) return NaN;
    return Math.round(n);
  }

  function inBounds(x, y) {
    return x >= 0 && y >= 0 && x <= window.width && y <= window.height;
  }

  function normalizeElement(raw) {
    var id = String(raw == null ? "" : raw).trim().toLowerCase().replace(/\s+/g, "_");
    if (!id) return "";
    var els = window.elements || {};
    if (Object.prototype.hasOwnProperty.call(els, id)) return id;
    // A couple of forgiving fallbacks for names the model may invent.
    var alt = id.replace(/-/g, "_");
    if (Object.prototype.hasOwnProperty.call(els, alt)) return alt;
    alt = id.replace(/_/g, "-");
    if (Object.prototype.hasOwnProperty.call(els, alt)) return alt;
    return "";
  }

  function editDistance(a, b) {
    var prev = [];
    var curr;
    var i;
    var j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      curr = [i];
      for (j = 1; j <= b.length; j++) {
        curr[j] = Math.min(
          prev[j] + 1,
          curr[j - 1] + 1,
          prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1)
        );
      }
      prev = curr;
    }
    return prev[b.length];
  }

  function isPlaceableElement(id) {
    var el = (window.elements || {})[id];
    if (!el) return false;
    if (el.tool || el.canPlace === false) return false;
    if (String(el.category || "").toLowerCase() === "tools") return false;
    return true;
  }

  function notPlaceableError(id) {
    return 'Error: "' + id + '" is a tool, not a placeable element. Use list_elements for placeable ids.';
  }

  function elementNotFound(raw) {
    var wanted = String(raw == null ? "" : raw).trim();
    var els = window.elements || {};
    var needle = wanted.toLowerCase().replace(/\s+/g, "_");
    var guesses = [];
    var close = [];
    for (var id in els) {
      if (!Object.prototype.hasOwnProperty.call(els, id)) continue;
      if (needle && id.toLowerCase().indexOf(needle) !== -1 && guesses.length < 4) {
        guesses.push(id);
      }
      if (needle) {
        var dist = editDistance(needle, id.toLowerCase());
        if (dist <= Math.max(2, Math.floor(needle.length / 3))) close.push([id, dist]);
      }
    }
    close.sort(function (a, b) {
      return a[1] - b[1] || a[0].localeCompare(b[0]);
    });
    for (var k = 0; k < close.length && guesses.length < 4; k++) {
      if (guesses.indexOf(close[k][0]) === -1) guesses.push(close[k][0]);
    }
    var hint = guesses.length ? " Did you mean: " + guesses.join(", ") + "?" : "";
    return 'Error: unknown element "' + wanted + '".' + hint + " Use list_elements to see valid ids.";
  }

  function elementList() {
    var els = window.elements || {};
    var out = [];
    for (var id in els) {
      if (Object.prototype.hasOwnProperty.call(els, id)) out.push(id);
    }
    return out;
  }

  function createPixelSafe(element, x, y) {
    try {
      window.createPixel(element, x, y);
      return !!(window.pixelMap[x] && window.pixelMap[x][y]);
    } catch (e) {
      return false;
    }
  }

  function placeAt(element, x, y) {
    if (!inBounds(x, y)) return false;
    return createPixelSafe(element, x, y);
  }

  function encodeRun(id, count) {
    var label = id == null ? "." : id;
    return count > 1 ? label + " x" + count : label;
  }

  function runOfCells(getId, x0, x1) {
    var runs = [];
    var prev;
    var count = 0;
    for (var x = x0; x <= x1; x++) {
      var id = getId(x);
      if (count === 0) {
        prev = id;
        count = 1;
      } else if (id === prev) {
        count++;
      } else {
        runs.push(encodeRun(prev, count));
        prev = id;
        count = 1;
      }
    }
    if (count) runs.push(encodeRun(prev, count));
    return runs.join(" ");
  }

  // --- list_elements ---------------------------------------------------------

  function toolListElements(args) {
    args = args || {};
    if (!window.elements) return "Error: Sandboxels elements are not ready yet.";

    var includeHidden = args.include_hidden === true;
    var categoryFilter = String(args.category || "").trim().toLowerCase();
    var search = String(args.search || "").trim().toLowerCase();

    var ids = [];
    var counts = {};
    var els = window.elements;

    for (var id in els) {
      if (!Object.prototype.hasOwnProperty.call(els, id)) continue;
      var el = els[id] || {};
      var isTool = !!el.tool || el.canPlace === false || String(el.category || "").toLowerCase() === "tools";
      if (!includeHidden && (el.hidden || isTool)) continue;
      var cat = el.category || "other";
      counts[cat] = (counts[cat] || 0) + 1;
      if (categoryFilter && cat.toLowerCase() !== categoryFilter) continue;
      if (search && id.toLowerCase().indexOf(search) === -1) continue;
      ids.push(id);
    }

    ids.sort();
    var catNames = Object.keys(counts).sort();
    var catSummary = catNames
      .map(function (c) {
        return c + " (" + counts[c] + ")";
      })
      .join(", ");

    var header =
      "Grid " + gridW() + "x" + gridH() + " (x=0.." + window.width +
      ", y=0.." + window.height + "). " + ids.length + " element(s)" +
      (categoryFilter ? " in category '" + categoryFilter + "'" : "") +
      (search ? " matching '" + search + "'" : "") + ".";

    if (!ids.length) {
      return header + "\nCategories: " + catSummary + "\nNo matches. Try a broader search or another category.";
    }

    var body = ids.join(", ");
    var MAX = 9000;
    if (body.length > MAX) {
      body = body.slice(0, MAX) + " … (" + (ids.length - body.split(", ").length) + " more; narrow with category or search)";
    }

    return header + "\nCategories: " + catSummary + "\n" + body;
  }

  // --- place -----------------------------------------------------------------

  function toolPlace(args) {
    args = args || {};
    if (!yesPixelMap()) return "Error: Sandboxels is not ready yet.";
    var element = normalizeElement(args.element);
    if (!element) return elementNotFound(args.element);
    if (!isPlaceableElement(element)) return notPlaceableError(element);

    var x = toInt(args.x);
    var y = toInt(args.y);
    if (!isFinite(x) || !isFinite(y)) return "Error: x and y must be numbers.";
    if (!inBounds(x, y)) {
      return "Error: (" + x + "," + y + ") is outside the canvas. Valid x=0.." + window.width + ", y=0.." + window.height + ".";
    }

    var brush = clampInt(args.brush, 1, 21, 1);
    var half = Math.floor(brush / 2);
    var placed = 0;
    for (var px = x - half; px <= x - half + brush - 1; px++) {
      for (var py = y - half; py <= y - half + brush - 1; py++) {
        if (placeAt(element, px, py)) placed++;
      }
    }

    if (!placed) {
      return "Error: could not place " + element + " at (" + x + "," + y + ") — the canvas may be full.";
    }
    if (brush > 1) {
      return "Placed " + element + " · " + placed + " pixels in a " + brush + "x" + brush + " brush centered at (" + x + "," + y + ").";
    }
    return "Placed " + element + " at (" + x + "," + y + ").";
  }

  // --- line ------------------------------------------------------------------

  function toolLine(args) {
    args = args || {};
    if (!yesPixelMap()) return "Error: Sandboxels is not ready yet.";
    var element = normalizeElement(args.element);
    if (!element) return elementNotFound(args.element);
    if (!isPlaceableElement(element)) return notPlaceableError(element);

    var x1 = toInt(args.x1);
    var y1 = toInt(args.y1);
    var x2 = toInt(args.x2);
    var y2 = toInt(args.y2);
    if (![x1, y1, x2, y2].every(isFinite)) return "Error: x1, y1, x2, y2 must be numbers.";
    if (!inBounds(x1, y1) || !inBounds(x2, y2)) {
      return "Error: line endpoints must be inside x=0.." + window.width + ", y=0.." + window.height + ".";
    }

    var brush = clampInt(args.brush, 1, 15, 1);
    var half = Math.floor(brush / 2);
    var dx = Math.abs(x2 - x1);
    var dy = Math.abs(y2 - y1);
    var sx = x1 < x2 ? 1 : -1;
    var sy = y1 < y2 ? 1 : -1;
    var err = dx - dy;
    var cx = x1;
    var cy = y1;
    var points = 0;
    var placed = 0;

    while (true) {
      points++;
      for (var ox = -half; ox <= half; ox++) {
        for (var oy = -half; oy <= half; oy++) {
          if (placeAt(element, cx + ox, cy + oy)) placed++;
        }
      }
      if (cx === x2 && cy === y2) break;
      var e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        cx += sx;
      }
      if (e2 < dx) {
        err += dx;
        cy += sy;
      }
      if (points > 8000) return "Error: line is too long.";
    }

    return (
      "Drew a line of " + element + " from (" + x1 + "," + y1 + ") to (" +
      x2 + "," + y2 + "): " + points + " steps, " + placed + " pixels."
    );
  }

  // --- fill_rect -------------------------------------------------------------

  function toolFillRect(args) {
    args = args || {};
    if (!yesPixelMap()) return "Error: Sandboxels is not ready yet.";
    var element = normalizeElement(args.element);
    if (!element) return elementNotFound(args.element);
    if (!isPlaceableElement(element)) return notPlaceableError(element);

    var x = toInt(args.x);
    var y = toInt(args.y);
    var w = toInt(args.width);
    var h = toInt(args.height);
    if (![x, y, w, h].every(isFinite)) return "Error: x, y, width and height must be numbers.";
    if (w < 1 || h < 1) return "Error: width and height must be at least 1.";
    if (w * h > 20000) return "Error: rectangle is too large (" + w * h + " pixels). Limit is 20000.";

    var x0 = Math.max(0, x);
    var y0 = Math.max(0, y);
    var x1 = Math.min(window.width, x + w - 1);
    var y1 = Math.min(window.height, y + h - 1);
    if (x0 > x1 || y0 > y1) return "Error: rectangle is completely outside the canvas.";

    var placed = 0;
    for (var px = x0; px <= x1; px++) {
      for (var py = y0; py <= y1; py++) {
        if (placeAt(element, px, py)) placed++;
      }
    }

    var clipped = x0 !== x || y0 !== y || x1 !== x + w - 1 || y1 !== y + h - 1;
    return (
      "Filled a " + (x1 - x0 + 1) + "x" + (y1 - y0 + 1) + " rectangle with " +
      element + " at (" + x0 + "," + y0 + "): " + placed + " pixels." +
      (clipped ? " (Clipped to the canvas.)" : "")
    );
  }

  // --- fill_circle -----------------------------------------------------------

  function toolFillCircle(args) {
    args = args || {};
    if (!yesPixelMap()) return "Error: Sandboxels is not ready yet.";
    var element = normalizeElement(args.element);
    if (!element) return elementNotFound(args.element);
    if (!isPlaceableElement(element)) return notPlaceableError(element);

    var x = toInt(args.x);
    var y = toInt(args.y);
    var r = toInt(args.radius);
    if (![x, y, r].every(isFinite)) return "Error: x, y and radius must be numbers.";
    if (r < 0) return "Error: radius must be 0 or more.";
    if (r > 120) return "Error: radius is too large. Maximum is 120.";
    if (!inBounds(x, y)) {
      return "Error: center (" + x + "," + y + ") is outside the canvas.";
    }

    var placed = 0;
    var r2 = r * r;
    for (var px = x - r; px <= x + r; px++) {
      for (var py = y - r; py <= y + r; py++) {
        var ddx = px - x;
        var ddy = py - y;
        if (ddx * ddx + ddy * ddy > r2) continue;
        if (placeAt(element, px, py)) placed++;
      }
    }

    return (
      "Filled a circle of " + element + " centered at (" + x + "," + y +
      ") with radius " + r + ": " + placed + " pixels."
    );
  }

  // --- erase -----------------------------------------------------------------

  function toolErase(args) {
    args = args || {};
    if (!yesPixelMap()) return "Error: Sandboxels is not ready yet.";

    var x = toInt(args.x);
    var y = toInt(args.y);
    var w = args.width === undefined ? 1 : toInt(args.width);
    var h = args.height === undefined ? 1 : toInt(args.height);
    if (![x, y, w, h].every(isFinite)) return "Error: x, y, width and height must be numbers.";
    if (w < 1 || h < 1) return "Error: width and height must be at least 1.";
    if (w * h > 20000) return "Error: erase area is too large (" + w * h + " pixels). Limit is 20000.";

    var x0 = Math.max(0, x);
    var y0 = Math.max(0, y);
    var x1 = Math.min(window.width, x + w - 1);
    var y1 = Math.min(window.height, y + h - 1);
    if (x0 > x1 || y0 > y1) return "Error: erase area is completely outside the canvas.";

    var erased = 0;
    for (var px = x0; px <= x1; px++) {
      for (var py = y0; py <= y1; py++) {
        if (window.pixelMap[px] && window.pixelMap[px][py]) {
          try {
            window.deletePixel(px, py);
          } catch (e) {
            /* keep erasing the rest */
          }
          if (!window.pixelMap[px][py]) erased++;
        }
      }
    }

    return (
      "Erased " + erased + " pixel(s) in a " + (x1 - x0 + 1) + "x" +
      (y1 - y0 + 1) + " area at (" + x0 + "," + y0 + ")."
    );
  }

  // --- get_region ------------------------------------------------------------

  function toolGetRegion(args) {
    args = args || {};
    if (!yesPixelMap()) return "Error: Sandboxels is not ready yet.";

    var x = toInt(args.x);
    var y = toInt(args.y);
    var w = toInt(args.width);
    var h = toInt(args.height);
    if (![x, y, w, h].every(isFinite)) return "Error: x, y, width and height must be numbers.";
    if (w < 1 || h < 1) return "Error: width and height must be at least 1.";
    if (w * h > 4000) return "Error: region is too large (" + w * h + " cells). Limit is 4000.";

    var x0 = Math.max(0, x);
    var y0 = Math.max(0, y);
    var x1 = Math.min(window.width, x + w - 1);
    var y1 = Math.min(window.height, y + h - 1);
    if (x0 > x1 || y0 > y1) return "Error: region is completely outside the canvas.";

    var lines = [];
    lines.push(
      "Region " + (x1 - x0 + 1) + "x" + (y1 - y0 + 1) + " at (" + x0 + "," + y0 +
      "). Rows top to bottom, x left to right. \".\" = empty. Runs are element xN."
    );

    for (var py = y0; py <= y1; py++) {
      var row = runOfCells(function (px) {
        var p = window.pixelMap[px] && window.pixelMap[px][py];
        return p ? p.element : null;
      }, x0, x1);
      lines.push("y=" + py + ": " + row);
    }

    return lines.join("\n");
  }

  // --- get_stats -------------------------------------------------------------

  function toolGetStats() {
    if (!yesPixelMap()) return "Error: Sandboxels is not ready yet.";

    var w = gridW();
    var h = gridH();
    var cells = w * h;
    var total = 0;
    var hist = {};
    var px, py, p;
    for (px = 0; px <= window.width; px++) {
      if (!window.pixelMap[px]) continue;
      for (py = 0; py <= window.height; py++) {
        p = window.pixelMap[px][py];
        if (!p) continue;
        total++;
        hist[p.element] = (hist[p.element] || 0) + 1;
      }
    }

    var top = Object.keys(hist)
      .map(function (id) {
        return [id, hist[id]];
      })
      .sort(function (a, b) {
        return b[1] - a[1];
      })
      .slice(0, 12)
      .map(function (pair) {
        return pair[0] + " " + pair[1];
      })
      .join(", ");

    var paused = !!window.paused || !!window.manualPaused;
    var tps = typeof window.tps === "number" ? window.tps : "?";
    var tick = typeof window.pixelTicks === "number" ? window.pixelTicks : "?";
    var pct = cells ? ((total / cells) * 100).toFixed(1) : "0";

    return (
      "Grid " + w + "x" + h + " (" + cells + " cells).\n" +
      "Pixels: " + total + " (" + pct + "% full). Unique elements: " + Object.keys(hist).length + ".\n" +
      "Tick: " + tick + ". State: " + (paused ? "paused" : "playing") + ". TPS: " + tps + ".\n" +
      "Top elements: " + (top || "none") + "."
    );
  }

  // --- wait ------------------------------------------------------------------

  function toolWait(args) {
    args = args || {};
    if (!yesPixelMap()) return "Error: Sandboxels is not ready yet.";
    if (typeof window.tick !== "function") return "Error: the simulation tick is not available.";

    var ticks = toInt(args.ticks);
    if (!isFinite(ticks)) return "Error: ticks must be a number.";
    if (ticks < 1) return "Error: ticks must be at least 1.";
    if (ticks > 1000) return "Error: at most 1000 ticks can be waited at once (asked for " + ticks + ").";

    var wasPaused = !!window.paused;
    var wasManualPaused = !!window.manualPaused;
    window.paused = false;
    window.manualPaused = false;

    for (var i = 0; i < ticks; i++) {
      try {
        window.tick();
      } catch (e) {
        window.paused = wasPaused;
        window.manualPaused = wasManualPaused;
        if (typeof window.checkPause === "function") window.checkPause();
        return "Error: simulation failed while waiting: " + (e && e.message ? e.message : e);
      }
    }

    window.paused = wasPaused;
    window.manualPaused = wasManualPaused;
    if (typeof window.checkPause === "function") window.checkPause();

    return (
      "Waited " + ticks + " tick(s). Simulation tick is now " +
      (typeof window.pixelTicks === "number" ? window.pixelTicks : "?") +
      ". " + (wasPaused ? "Still paused." : "Still playing.")
    );
  }

  // --- pause / play / clear_all ---------------------------------------------

  function toolPause() {
    if (!yesPixelMap()) return "Error: Sandboxels is not ready yet.";
    window.paused = true;
    window.manualPaused = true;
    if (typeof window.checkPause === "function") window.checkPause();
    return "Paused the simulation. Reactions are on hold.";
  }

  function toolPlay() {
    if (!yesPixelMap()) return "Error: Sandboxels is not ready yet.";
    window.paused = false;
    window.manualPaused = false;
    if (typeof window.checkPause === "function") window.checkPause();
    return "Resumed the simulation.";
  }

  function toolClearAll() {
    if (!yesPixelMap()) return "Error: Sandboxels is not ready yet.";
    if (typeof window.clearAll !== "function") return "Error: clearAll() is not available.";
    window.clearAll();
    return "Cleared the whole canvas. Grid is now empty (" + gridW() + "x" + gridH() + ").";
  }

  // --- registry & definitions ------------------------------------------------

  var TOOL_FUNCS = {
    list_elements: toolListElements,
    place: toolPlace,
    line: toolLine,
    fill_rect: toolFillRect,
    fill_circle: toolFillCircle,
    erase: toolErase,
    get_region: toolGetRegion,
    get_stats: toolGetStats,
    wait: toolWait,
    pause: toolPause,
    play: toolPlay,
    clear_all: toolClearAll
  };

  function runTool(name, args) {
    var fn = TOOL_FUNCS[name];
    if (!fn) return 'Error: unknown tool "' + name + '".';
    try {
      var result = fn(args || {});
      if (typeof result !== "string") result = String(result);
      return result;
    } catch (error) {
      return "Error: " + (error && error.message ? error.message : String(error));
    }
  }

  var TOOL_DEFINITIONS = [
    {
      type: "function",
      function: {
        name: "list_elements",
        description:
          "List Sandboxels element ids you can place. Call this before building. Optionally filter by category or id substring.",
        parameters: {
          type: "object",
          properties: {
            category: { type: "string", description: "Only show this category (e.g. land, liquids, life, powders, solids)." },
            search: { type: "string", description: "Only show ids containing this text." },
            include_hidden: { type: "boolean", description: "Include hidden/tool elements too. Default false." }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "place",
        description:
          "Place one element at a pixel. Coordinates: x=0..width (right), y=0..height (down). Use brush for a square of pixels.",
        parameters: {
          type: "object",
          properties: {
            element: { type: "string", description: "Element id from list_elements." },
            x: { type: "integer" },
            y: { type: "integer" },
            brush: { type: "integer", description: "Odd square size 1-21 (default 1)." }
          },
          required: ["element", "x", "y"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "line",
        description: "Draw a straight line of an element between two pixels (Bresenham). Optionally thicken with brush.",
        parameters: {
          type: "object",
          properties: {
            element: { type: "string" },
            x1: { type: "integer" },
            y1: { type: "integer" },
            x2: { type: "integer" },
            y2: { type: "integer" },
            brush: { type: "integer", description: "Odd thickness 1-15 (default 1)." }
          },
          required: ["element", "x1", "y1", "x2", "y2"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "fill_rect",
        description: "Fill a rectangle with an element. x,y is the top-left pixel; width and height are in pixels. Clips to the canvas.",
        parameters: {
          type: "object",
          properties: {
            element: { type: "string" },
            x: { type: "integer" },
            y: { type: "integer" },
            width: { type: "integer" },
            height: { type: "integer" }
          },
          required: ["element", "x", "y", "width", "height"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "fill_circle",
        description: "Fill a solid circle with an element. radius is in pixels.",
        parameters: {
          type: "object",
          properties: {
            element: { type: "string" },
            x: { type: "integer", description: "Center x." },
            y: { type: "integer", description: "Center y." },
            radius: { type: "integer", description: "0-120." }
          },
          required: ["element", "x", "y", "radius"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "erase",
        description: "Delete all pixels in a rectangle. Defaults to a single pixel. Clips to the canvas.",
        parameters: {
          type: "object",
          properties: {
            x: { type: "integer" },
            y: { type: "integer" },
            width: { type: "integer", description: "Default 1." },
            height: { type: "integer", description: "Default 1." }
          },
          required: ["x", "y"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "get_region",
        description:
          "Read a rectangle of the canvas as compact run-length text (element xN per row). Use this to inspect what you built or what is already there. Max 4000 cells.",
        parameters: {
          type: "object",
          properties: {
            x: { type: "integer" },
            y: { type: "integer" },
            width: { type: "integer" },
            height: { type: "integer" }
          },
          required: ["x", "y", "width", "height"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "get_stats",
        description: "Report grid size, fill percentage, tick, paused/playing state, TPS, and the most common elements.",
        parameters: { type: "object", properties: {} }
      }
    },
    {
      type: "function",
      function: {
        name: "wait",
        description:
          "Advance the simulation by N ticks so reactions, falling, fire, plants and animals can act. Leaves pause state unchanged. Max 1000.",
        parameters: {
          type: "object",
          properties: {
            ticks: { type: "integer", description: "1-1000." }
          },
          required: ["ticks"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "pause",
        description: "Pause the sandbox simulation.",
        parameters: { type: "object", properties: {} }
      }
    },
    {
      type: "function",
      function: {
        name: "play",
        description: "Resume the sandbox simulation.",
        parameters: { type: "object", properties: {} }
      }
    },
    {
      type: "function",
      function: {
        name: "clear_all",
        description: "Delete every pixel on the canvas. Destructive; there is no undo.",
        parameters: { type: "object", properties: {} }
      }
    }
  ];

  // ---------------------------------------------------------------------------
  // Public API for later steps (agent loop / tools)
  // ---------------------------------------------------------------------------

  window.SandboxelsAI = {
    version: VERSION,
    name: ASSISTANT_NAME,
    open: openPanel,
    close: closePanel,
    isOpen: function () {
      return !!(ui.panel && !ui.panel.hidden);
    },
    getSettings: function () {
      var copy = {};
      for (var k in settings) {
        if (Object.prototype.hasOwnProperty.call(settings, k)) copy[k] = settings[k];
      }
      return copy;
    },
    getApiKey: function () {
      return settings.apiKey;
    },
    getConnection: function () {
      return { state: connection.state, label: connection.label, detail: connection.detail };
    },
    addMessage: addMessage,
    addErrorMessage: addErrorMessage,
    showToast: showToast,
    refreshModels: fetchModels,
    toolDefinitions: TOOL_DEFINITIONS,
    tools: TOOL_FUNCS,
    runTool: runTool,
    send: function (text) {
      if (agent.running) return false;
      var value = String(text == null ? "" : text).trim();
      if (!value) return false;
      if (!settings.apiKey || !settings.model) {
        showView("settings");
        return false;
      }
      addMessage("user", value);
      runAgentTurn(value);
      return true;
    },
    abort: abortAgent,
    isRunning: function () {
      return agent.running;
    },
    grid: function () {
      return { width: gridW(), height: gridH() };
    },
    _messages: function () {
      return messages;
    }
  };

  // ---------------------------------------------------------------------------
  // Styles & markup (inside a shadow root so Sandboxels CSS cannot interfere)
  // ---------------------------------------------------------------------------

  var CSS = [
    '@font-face { font-family: "SBPixel"; src: url("https://sandboxels.r74n.com/fonts/PressStart2P-Regular.ttf") format("truetype"); font-display: swap; }',
    '@font-face { font-family: "SBTerm"; src: url("https://sandboxels.r74n.com/fonts/VT323-Regular.ttf") format("truetype"); font-display: swap; }',
    ":host, .sbai-root * { box-sizing: border-box; }",
    ".sbai-root {",
    "  position: absolute; inset: 0; pointer-events: none;",
    "  font-family: 'SBTerm', 'VT323', monospace; color: #fff;",
    "  -webkit-font-smoothing: none; text-align: left;",
    "}",
    ".sbai-root [hidden] { display: none !important; }",
    ".sbai-root button, .sbai-root input, .sbai-root select, .sbai-root textarea {",
    "  font: inherit; color: inherit; margin: 0;",
    "}",
    ".sbai-root button {",
    "  cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent;",
    "  font-family: 'SBPixel', 'Press Start 2P', monospace; text-transform: uppercase;",
    "  letter-spacing: .3px; text-shadow: .5px 1px 2px #000;",
    "}",
    ".sbai-face { width: 100%; height: 100%; display: block; image-rendering: pixelated; }",

    /* ---- Floating AI button ---- */
    ".sbai-fab {",
    "  position: absolute; right: 14px; bottom: 132px;",
    "  width: 64px; height: 68px; padding: 5px 4px 4px;",
    "  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;",
    "  background: #000; color: #e6c66a;",
    "  border: 2.5px solid rgba(127,127,127,.9);",
    "  box-shadow: 0 0 0 2px #000, 0 8px 22px rgba(0,0,0,.65), inset 0 0 12px rgba(230,198,106,.12);",
    "  clip-path: polygon(0 6px,3px 6px,3px 3px,6px 3px,6px 0,calc(100% - 6px) 0,calc(100% - 6px) 3px,calc(100% - 3px) 3px,calc(100% - 3px) 6px,100% 6px,100% calc(100% - 6px),calc(100% - 3px) calc(100% - 6px),calc(100% - 3px) calc(100% - 3px),calc(100% - 6px) calc(100% - 3px),calc(100% - 6px) 100%,6px 100%,6px calc(100% - 3px),3px calc(100% - 3px),3px calc(100% - 6px),0 calc(100% - 6px));",
    "  pointer-events: auto; transition: transform .12s ease, filter .12s ease;",
    "  filter: drop-shadow(0 6px 10px rgba(0,0,0,.65));",
    "  touch-action: none; cursor: grab; will-change: left, top;",
    "  user-select: none; -webkit-user-select: none;",
    "}",
    ".sbai-fab:hover { filter: drop-shadow(0 6px 10px rgba(0,0,0,.65)) brightness(1.18); transform: translateY(-2px); }",
    ".sbai-fab:active { transform: scale(.95); }",
    ".sbai-fab.is-dragging { transition: none; transform: none; cursor: grabbing; filter: drop-shadow(0 3px 5px rgba(0,0,0,.6)); }",
    ".sbai-fab .sbai-face { width: 34px; height: 34px; }",
    ".sbai-fab-label { font-size: 7px; line-height: 1; color: #d9c98d; }",

    /* ---- Panel ---- */
    ".sbai-panel {",
    "  position: absolute; right: 14px; bottom: 14px;",
    "  width: min(440px, calc(100vw - 20px));",
    "  height: min(72vh, 660px); height: min(72dvh, 660px);",
    "  display: flex; flex-direction: column; overflow: hidden;",
    "  background: rgba(8,8,8,.97); color: #fff;",
    "  border: 3px solid rgba(127,127,127,.85);",
    "  box-shadow: 0 0 0 2px #000, 0 26px 70px rgba(0,0,0,.8);",
    "  pointer-events: auto;",
    "  animation: sbai-in .16s steps(3);",
    "}",
    "@keyframes sbai-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }",
    ".sbai-panel.is-dragging { animation: none; }",

    ".sbai-dragbar {",
    "  flex: none; height: 26px; display: flex; align-items: center; justify-content: center;",
    "  background: #181818; border-bottom: 1px solid #3a3a3a;",
    "  cursor: grab; user-select: none; touch-action: none;",
    "}",
    ".sbai-dragbar::before {",
    "  content: ''; width: 48px; height: 8px;",
    "  background: repeating-linear-gradient(90deg, #5d5d5d 0 3px, transparent 3px 6px);",
    "}",
    ".sbai-dragbar:hover::before { background: repeating-linear-gradient(90deg, #8a8a8a 0 3px, transparent 3px 6px); }",
    ".sbai-panel.is-dragging .sbai-dragbar { cursor: grabbing; }",
    ".sbai-panel.is-dragging .sbai-dragbar::before { background: repeating-linear-gradient(90deg, #e6c66a 0 3px, transparent 3px 6px); }",

    ".sbai-header {",
    "  display: flex; align-items: center; gap: 8px;",
    "  padding: 8px 8px 8px 10px; flex: none;",
    "  background: linear-gradient(#1b1b1b, #111);",
    "  border-bottom: 2px solid #3c3c3c;",
    "  user-select: none;",
    "}",
    ".sbai-avatar {",
    "  flex: none; width: 36px; height: 36px; padding: 2px;",
    "  background: #000; border: 2px solid #555;",
    "  box-shadow: 0 0 10px rgba(230,198,106,.18);",
    "}",
    ".sbai-titles { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }",
    ".sbai-title {",
    "  font-family: 'SBPixel', monospace; font-size: 11px; letter-spacing: 1px; color: #fff;",
    "  text-shadow: 1px 1px 0 #000, 0 0 8px rgba(255,255,255,.15);",
    "  line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
    "}",
    ".sbai-conn {",
    "  display: inline-flex; align-items: center; gap: 6px; align-self: flex-start;",
    "  max-width: 100%; padding: 2px 6px;",
    "  background: #000; border: 1px solid #444; color: #9a9a9a;",
    "  font-family: 'SBTerm', monospace !important; font-size: 14px !important;",
    "  text-transform: lowercase; letter-spacing: 0; text-shadow: none;",
    "  line-height: 1.05; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
    "}",
    ".sbai-conn:hover { border-color: #777; color: #d6d6d6; }",
    ".sbai-conn-dot {",
    "  width: 7px; height: 7px; flex: none; background: #ff5b5b;",
    "  box-shadow: 0 0 6px currentColor;",
    "}",
    ".sbai-conn[data-state='connecting'] .sbai-conn-dot { background: #e8c27a; animation: sbai-pulse .8s steps(2) infinite; }",
    ".sbai-conn[data-state='connecting'] { color: #e8c27a; border-color: #6b5a30; }",
    ".sbai-conn[data-state='ready'] .sbai-conn-dot { background: #7fb5ff; }",
    ".sbai-conn[data-state='ready'] { color: #a8c8ff; border-color: #3a4c6b; }",
    ".sbai-conn[data-state='connected'] .sbai-conn-dot { background: #5ee05e; }",
    ".sbai-conn[data-state='connected'] { color: #9df29d; border-color: #2f6b36; }",
    ".sbai-conn[data-state='setup'] .sbai-conn-dot { background: #e8c27a; }",
    ".sbai-conn[data-state='setup'] { color: #e8c27a; border-color: #6b5a30; }",
    ".sbai-conn[data-state='error'] .sbai-conn-dot { background: #ff5b5b; }",
    ".sbai-conn[data-state='error'] { color: #ff9a9a; border-color: #6b2f2f; }",
    "@keyframes sbai-pulse { 50% { opacity: .35; } }",
    ".sbai-icon {",
    "  flex: none; min-width: 38px; height: 34px; padding: 0 6px;",
    "  font-size: 8px; color: #ddd;",
    "  background: #000; border: 2px solid rgba(127,127,127,.75);",
    "  box-shadow: inset 0 0 0 1px #000;",
    "  display: flex; align-items: center; justify-content: center;",
    "}",
    ".sbai-icon svg { width: 18px; height: 18px; display: block; image-rendering: pixelated; }",
    ".sbai-icon:hover { color: #fff; border-color: #aaa; filter: brightness(1.2); }",
    ".sbai-icon:active { transform: scale(.94); }",
    ".sbai-icon[aria-pressed='true'] { color: #e6c66a; border-color: #e6c66a; }",

    /* ---- Chat view ---- */
    ".sbai-view { display: flex; flex-direction: column; flex: 1; min-height: 0; }",
    ".sbai-messages {",
    "  flex: 1; overflow-y: auto; overscroll-behavior: contain;",
    "  padding: 12px 12px 8px; display: flex; flex-direction: column; gap: 8px;",
    "  scrollbar-width: thin; scrollbar-color: #555 #111;",
    "  background:",
    "    linear-gradient(rgba(0,0,0,.35), rgba(0,0,0,.35)),",
    "    repeating-linear-gradient(0deg, #0c0c0c 0 3px, #0a0a0a 3px 6px);",
    "}",
    ".sbai-messages::-webkit-scrollbar { width: 10px; }",
    ".sbai-messages::-webkit-scrollbar-track { background: #111; }",
    ".sbai-messages::-webkit-scrollbar-thumb { background: #4a4a4a; border: 2px solid #111; }",
    ".sbai-msg {",
    "  max-width: 90%; padding: 7px 10px; font-size: 18px; line-height: 1.25;",
    "  white-space: pre-wrap; overflow-wrap: anywhere; border: 2px solid #3a3a3a;",
    "  background: #111; box-shadow: 0 2px 0 #000;",
    "}",
    ".sbai-assistant { align-self: flex-start; border-color: #3f3f3f; color: #e9e9e9; }",
    ".sbai-user {",
    "  align-self: flex-end; background: #1c2110; border-color: #8a7f3f; color: #f3eccb;",
    "}",
    ".sbai-system {",
    "  align-self: center; max-width: 94%; padding: 2px 8px; background: transparent;",
    "  border-color: transparent; box-shadow: none; color: #8f8f8f; font-size: 16px; text-align: center;",
    "}",
    ".sbai-error {",
    "  align-self: stretch; max-width: 100%; background: #210c0c; border-color: #7a2f2f;",
    "  color: #ffb0b0; font-size: 16px;",
    "}",
    ".sbai-tool {",
    "  align-self: stretch; max-width: 100%; background: #0a1016; border-color: #2c4055;",
    "  border-left: 4px solid #e6c66a; color: #a9c2d8;",
    "  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px;",
    "}",
    ".sbai-msg[data-role-label]::before {",
    "  content: attr(data-role-label); display: block; margin-bottom: 2px;",
    "  font-family: 'SBPixel', monospace; font-size: 7px; letter-spacing: 1px;",
    "  text-transform: uppercase; color: #8f8f8f;",
    "}",
    ".sbai-user[data-role-label]::before { color: #b9ad68; }",
    ".sbai-working { color: #e8c27a; animation: sbai-pulse 1s steps(2) infinite; }",
    ".sbai-msg.is-streaming::after { content: '▌'; margin-left: 2px; color: #e6c66a; animation: sbai-pulse .7s steps(2) infinite; }",

    /* ---- Composer ---- */
    ".sbai-composer {",
    "  flex: none; display: flex; align-items: flex-end; gap: 7px;",
    "  padding: 8px 8px calc(8px + env(safe-area-inset-bottom, 0px));",
    "  border-top: 2px solid #333; background: #111;",
    "}",
    ".sbai-composer textarea {",
    "  flex: 1; resize: none; min-height: 42px; max-height: 120px;",
    "  padding: 6px 9px; border: 2px solid rgba(127,127,127,.7);",
    "  background: #000; color: #fff; outline: none;",
    "  font-family: 'SBTerm', monospace; font-size: 19px; line-height: 1.2;",
    "  caret-color: #e6d577;",
    "}",
    ".sbai-composer textarea:focus { border-color: #e6c66a; box-shadow: 0 0 0 1px #000, 0 0 10px rgba(230,198,106,.2); }",
    ".sbai-composer textarea::placeholder { color: #5f5f5f; }",
    ".sbai-send {",
    "  flex: none; height: 42px; padding: 0 12px; font-size: 8px;",
    "  background: #000; color: #e6c66a; border: 2px solid rgba(127,127,127,.85);",
    "}",
    ".sbai-send:hover { color: #fff; border-color: #e6c66a; }",
    ".sbai-send:active { transform: translateY(1px); }",
    ".sbai-send.is-stop { color: #ff9d9d; border-color: #a33; background: #1a0a0a; }",

    /* ---- Settings view ---- */
    ".sbai-scroll {",
    "  flex: 1; overflow-y: auto; overscroll-behavior: contain;",
    "  padding: 12px 12px calc(18px + env(safe-area-inset-bottom, 0px));",
    "  scrollbar-width: thin; scrollbar-color: #555 #111;",
    "}",
    ".sbai-scroll::-webkit-scrollbar { width: 10px; }",
    ".sbai-scroll::-webkit-scrollbar-track { background: #111; }",
    ".sbai-scroll::-webkit-scrollbar-thumb { background: #4a4a4a; border: 2px solid #111; }",
    ".sbai-h3 {",
    "  margin: 16px 0 7px; font-family: 'SBPixel', monospace; font-size: 9px;",
    "  letter-spacing: 1px; color: #e6c66a; text-transform: uppercase;",
    "}",
    ".sbai-h3:first-child { margin-top: 0; }",
    ".sbai-intro { margin: 0 0 10px; color: #a9a9a9; font-size: 16px; line-height: 1.25; }",
    ".sbai-field { display: block; margin: 0 0 10px; }",
    ".sbai-field > span { display: block; font-size: 15px; color: #bdbdbd; margin-bottom: 3px; }",
    ".sbai-field input, .sbai-field select, .sbai-model-row select {",
    "  width: 100%; height: 40px; padding: 4px 8px;",
    "  border: 2px solid rgba(127,127,127,.75); background: #000; color: #fff;",
    "  outline: none; font-family: 'SBTerm', monospace; font-size: 18px;",
    "  border-radius: 0;",
    "}",
    ".sbai-field input:focus, .sbai-field select:focus, .sbai-model-row select:focus {",
    "  border-color: #e6c66a; box-shadow: 0 0 10px rgba(230,198,106,.18);",
    "}",
    ".sbai-field input::placeholder { color: #5f5f5f; }",
    ".sbai-row { display: flex; gap: 6px; align-items: stretch; }",
    ".sbai-grow { flex: 1; min-width: 0; }",
    ".sbai-model-row { display: flex; gap: 6px; align-items: stretch; }",
    ".sbai-model-row select { flex: 1; min-width: 0; }",
    ".sbai-mini {",
    "  flex: none; min-width: 58px; height: 40px; padding: 0 8px; font-size: 7px;",
    "  background: #000; color: #ccc; border: 2px solid rgba(127,127,127,.75);",
    "}",
    ".sbai-mini:hover { border-color: #aaa; color: #fff; }",
    ".sbai-btn {",
    "  height: 40px; padding: 0 12px; font-size: 8px;",
    "  background: #000; color: #ddd; border: 2px solid rgba(127,127,127,.8);",
    "  white-space: nowrap;",
    "}",
    ".sbai-btn:hover { border-color: #ccc; color: #fff; filter: brightness(1.15); }",
    ".sbai-btn:active { transform: scale(.96); }",
    ".sbai-btn:disabled { opacity: .45; cursor: default; transform: none; }",
    ".sbai-primary { color: #d9ffd9; border-color: #5ee05e; background: #0d1a0d; }",
    ".sbai-primary:hover { color: #fff; box-shadow: 0 0 12px rgba(94,224,94,.25); }",
    ".sbai-actions { display: flex; gap: 7px; margin-top: 14px; }",
    ".sbai-actions .sbai-primary { flex: 1; }",
    ".sbai-check { display: flex; align-items: flex-start; gap: 8px; margin: 4px 0 4px; cursor: pointer; }",
    ".sbai-check input { width: 18px; height: 18px; margin: 1px 0 0; accent-color: #e6c66a; flex: none; }",
    ".sbai-check span { font-size: 17px; color: #d0d0d0; line-height: 1.15; }",
    ".sbai-range-value { color: #e6c66a; font-weight: normal; font-size: 13px; text-transform: uppercase; letter-spacing: .5px; }",
    ".sbai-range {",
    "  -webkit-appearance: none; appearance: none;",
    "  height: 26px !important; padding: 0 !important; border: 0 !important;",
    "  background: transparent !important; accent-color: #e6c66a; cursor: pointer;",
    "}",
    ".sbai-range:disabled { opacity: .4; cursor: default; }",
    ".sbai-range::-webkit-slider-runnable-track { height: 8px; background: #222; border: 2px solid #555; }",
    ".sbai-range::-webkit-slider-thumb {",
    "  -webkit-appearance: none; appearance: none; width: 18px; height: 18px; margin-top: -7px;",
    "  background: #e6c66a; border: 2px solid #000; box-shadow: 0 0 8px rgba(230,198,106,.4);",
    "}",
    ".sbai-range::-moz-range-track { height: 8px; background: #222; border: 2px solid #555; }",
    ".sbai-range::-moz-range-thumb { width: 14px; height: 14px; background: #e6c66a; border: 2px solid #000; border-radius: 0; }",
    ".sbai-hint { margin: 4px 0 0; font-size: 15px; line-height: 1.2; color: #8a8a8a; }",
    ".sbai-hint[data-kind='ok'] { color: #8fe08f; }",
    ".sbai-hint[data-kind='warn'] { color: #e8c27a; }",
    ".sbai-hint[data-kind='error'] { color: #ff9d9d; }",
    ".sbai-hint[data-kind='loading'] { color: #9db8ff; }",
    ".sbai-credit { margin: 16px 0 0; font-size: 14px; color: #666; text-align: center; }",
    ".sbai-credit a { color: #d9c98d; text-decoration: none; }",
    ".sbai-credit a:hover { text-decoration: underline; }",

    /* ---- Toast ---- */
    ".sbai-toast {",
    "  position: absolute; left: 50%; bottom: 22px; transform: translateX(-50%);",
    "  max-width: calc(100vw - 40px); padding: 6px 12px;",
    "  background: #000; border: 2px solid #555; color: #e6c66a;",
    "  font-family: 'SBTerm', monospace; font-size: 16px;",
    "  box-shadow: 0 8px 24px rgba(0,0,0,.7); pointer-events: none; z-index: 3;",
    "}",
    ".sbai-toast[data-kind='ok'] { border-color: #2f6b36; color: #9df29d; }",
    ".sbai-toast[data-kind='warn'] { border-color: #6b5a30; color: #e8c27a; }",

    /* ---- Phones: floating window, still draggable ---- */
    "@media (max-width: 620px) {",
    "  .sbai-fab { right: 12px; bottom: 38vh; }",
    "  .sbai-panel {",
    "    right: 8px; bottom: 10px; width: calc(100vw - 16px);",
    "    height: min(66vh, 620px); height: min(66dvh, 620px);",
    "  }",
    "  .sbai-msg { max-width: 94%; }",
    "  .sbai-toast { bottom: calc(20px + env(safe-area-inset-bottom, 0px)); }",
    "  .sbai-icon { min-width: 40px; }",
    "  .sbai-icon.is-back { min-width: 56px; }",
    "}"
  ].join("\n");

  var MARKUP = [
    '<button class="sbai-fab" data-role="fab" type="button" title="Open the Sandboxels AI" aria-label="Open the Sandboxels AI assistant">',
    '  <span class="sbai-face-wrap">' + FACE_SVG + "</span>",
    '  <span class="sbai-fab-label">AI</span>',
    "</button>",

    '<section class="sbai-panel" data-role="panel" hidden aria-label="Sandboxels AI">',
    '  <div class="sbai-dragbar" data-role="dragbar" title="Drag to move · double-click to reset"><span></span></div>',
    '  <header class="sbai-header" data-role="header">',
    '    <div class="sbai-avatar">' + FACE_SVG + "</div>",
    '    <div class="sbai-titles">',
    '      <div class="sbai-title" data-role="title">AI</div>',
    '      <button class="sbai-conn" data-role="conn" data-act="toggle-settings" data-state="offline" type="button">',
    '        <span class="sbai-conn-dot"></span><span data-role="conn-text">connect</span>',
    "      </button>",
    "    </div>",
    '    <button class="sbai-icon" data-role="settings-btn" data-act="toggle-settings" type="button" title="Settings" aria-label="Settings">' + GEAR_SVG + "</button>",
    '    <button class="sbai-icon" data-act="close" type="button" title="Close" aria-label="Close">X</button>',
    "  </header>",

    '  <div class="sbai-view" data-view="chat">',
    '    <div class="sbai-messages" data-role="messages" role="log" aria-live="polite"></div>',
    '    <div class="sbai-composer">',
    '      <textarea data-role="composer-input" rows="1" placeholder="What are we building?" aria-label="Message" enterkeyhint="send"></textarea>',
    '      <button class="sbai-send" data-role="send" data-act="send" type="button" aria-label="Send">SEND</button>',
    "    </div>",
    "  </div>",

    '  <div class="sbai-view" data-view="settings" hidden>',
    '    <div class="sbai-scroll">',
    '      <p class="sbai-intro">Connect a provider, check the base URL, plug in a key, then grab a model.</p>',
    '      <div class="sbai-h3">Connection</div>',

    '      <label class="sbai-field">',
    "        <span>Provider</span>",
    '        <select data-setting="provider"></select>',
    "      </label>",

    '      <label class="sbai-field">',
    "        <span>Base URL</span>",
    '        <input type="url" data-setting="baseURL" placeholder="https://api.example.com/v1" spellcheck="false" autocapitalize="off" autocomplete="off" inputmode="url">',
    "      </label>",

    '      <label class="sbai-field">',
    "        <span>API key</span>",
    '        <div class="sbai-row">',
    '          <input class="sbai-grow" type="password" data-setting="apiKey" placeholder="sk-…" autocomplete="off" spellcheck="false" autocapitalize="off">',
    '          <button class="sbai-mini" data-act="toggle-key" type="button">SHOW</button>',
    "        </div>",
    "      </label>",

    '      <label class="sbai-check">',
    '        <input type="checkbox" data-setting="sessionOnlyKey">',
    "        <span>Session only — don't save my key</span>",
    "      </label>",
    '      <p class="sbai-hint" data-role="key-hint"></p>',

    '      <div class="sbai-h3">Model</div>',
    '      <div class="sbai-model-row">',
    '        <select data-setting="model" aria-label="Model"><option value="">— load models —</option></select>',
    '        <button class="sbai-btn" data-act="refresh-models" type="button">REFRESH</button>',
    "      </div>",
    '      <p class="sbai-hint" data-role="model-status" role="status"></p>',

    '      <div data-role="thinking-block">',
    '        <div class="sbai-h3">Thinking</div>',
    '        <label class="sbai-check">',
    '          <input type="checkbox" data-setting="thinking">',
    "          <span>Enable extended thinking</span>",
    "        </label>",
    '        <label class="sbai-field">',
    '          <span>Thinking capacity <b class="sbai-range-value" data-role="thinking-value"></b></span>',
    '          <input class="sbai-range" type="range" min="1" max="3" step="1" data-setting="thinkingLevel" aria-label="Thinking capacity">',
    "        </label>",
    '        <p class="sbai-hint" data-role="thinking-hint"></p>',
    "      </div>",

    '      <div class="sbai-h3">Agent</div>',
    '      <label class="sbai-field">',
    "        <span>Max tool calls per request</span>",
    '        <input type="number" data-setting="maxToolCalls" min="1" max="200" step="1" inputmode="numeric">',
    "      </label>",
    '      <p class="sbai-hint">How many actions the AI may take in one turn (default 20). More calls = more building, but slower and pricier.</p>',
    '      <p class="sbai-hint">12 tools loaded: list_elements, place, line, fill_rect, fill_circle, erase, get_region, get_stats, wait, pause, play, clear_all.</p>',

    '      <div class="sbai-actions">',
    '        <button class="sbai-btn sbai-primary" data-act="save-settings" type="button">SAVE &amp; CLOSE</button>',
    '        <button class="sbai-btn" data-act="reset-settings" type="button">RESET</button>',
    "      </div>",

    '      <p class="sbai-hint" style="margin-top:12px">Your key goes straight from this browser to the base URL above. It never touches the mod author.</p>',
    '      <p class="sbai-hint" data-role="version"></p>',
    '      <p class="sbai-credit">Sandboxels by <a href="https://sandboxels.r74n.com/" target="_blank" rel="noopener">R74n</a> · unofficial mod</p>',
    "    </div>",
    "  </div>",

    '  <div class="sbai-toast" data-role="toast" hidden></div>',
    "</section>"
  ].join("\n");

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  function init() {
    try {
      buildUi();
    } catch (error) {
      // Never break the game if our UI fails.
      console.error("sandboxels-ai: failed to build UI", error);
    }
  }

  if (document.body) {
    init();
  } else {
    window.addEventListener("DOMContentLoaded", init, { once: true });
  }
})();
