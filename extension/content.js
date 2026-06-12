(() => {
if (globalThis.__screenvibeContentLoaded) {
  return;
}
globalThis.__screenvibeContentLoaded = true;

const SETTINGS_KEY = "screenvibe.settings";

const DEFAULT_SETTINGS = {
  enabled: true,
  sitePatterns: "*",
  autoOnUrlChange: false,
  urlChangeDelayMs: 1200,
  pageHotkeys: {
    capture: "Ctrl+Shift+S",
    hide: "Ctrl+Shift+H"
  },
  visual: {
    position: "bottom-center",
    theme: "light",
    width: 720,
    fontSize: 16,
    opacity: 96,
    shadow: 40
  },
  indicator: {
    enabled: true
  },
  mouseShortcut: {
    enabled: true,
    button: "left",
    ctrl: false,
    alt: false,
    shift: false,
    meta: true
  },
  toggleMouseShortcut: {
    enabled: true,
    button: "left",
    ctrl: false,
    alt: true,
    shift: false,
    meta: false
  },
  gesture: {
    enabled: false,
    button: "right",
    pattern: "right,left"
  }
};

let settings = DEFAULT_SETTINGS;
let overlay;
let lastUrl = location.href;
let urlTimer = 0;
let gestureState = null;

init();

function init() {
  loadSettings();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[SETTINGS_KEY]) {
      settings = mergeSettings(
        DEFAULT_SETTINGS,
        changes[SETTINGS_KEY].newValue || {}
      );
      if (overlay) applyOverlaySettings();
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") return false;

    if (message.type === "SCREENVIBE_PREPARE_CAPTURE") {
      if (overlay) overlay.host.hidden = true;
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "SCREENVIBE_CAPTURE_STARTED") {
      showOverlay("Скриншот создается...", "loading");
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "SCREENVIBE_SCREENSHOT_READY") {
      showOverlay("Скриншот готов. Жду ответ модели...", "screenshot");
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "SCREENVIBE_SHOW_ANSWER") {
      showOverlay(message.answer, "answer", {
        provider: message.provider,
        model: message.model
      });
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "SCREENVIBE_SHOW_ERROR") {
      showOverlay(message.error, "error");
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "SCREENVIBE_TOGGLE_OVERLAY") {
      toggleOverlay();
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "SCREENVIBE_GET_PAGE_CONTEXT") {
      sendResponse({ ok: true, context: getPageContext() });
      return false;
    }

    return false;
  });

  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("mousedown", onMouseDown, true);
  document.addEventListener("mousemove", onMouseMove, true);
  document.addEventListener("mouseup", onMouseUp, true);
  document.addEventListener("contextmenu", onContextMenu, true);

  patchHistory();
  window.addEventListener("popstate", scheduleUrlChangeCapture);
  window.addEventListener("hashchange", scheduleUrlChangeCapture);
}

async function loadSettings() {
  try {
    const stored = await chrome.storage.local.get(SETTINGS_KEY);
    settings = mergeSettings(DEFAULT_SETTINGS, stored[SETTINGS_KEY] || {});
  } catch {
    settings = DEFAULT_SETTINGS;
  }
}

function patchHistory() {
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function patchedHistoryMethod(...args) {
      const result = original.apply(this, args);
      scheduleUrlChangeCapture();
      return result;
    };
  }
}

function scheduleUrlChangeCapture() {
  clearTimeout(urlTimer);
  urlTimer = window.setTimeout(() => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    if (!canRunOnThisPage() || !settings.autoOnUrlChange) return;
    triggerCapture("url-change");
  }, Number(settings.urlChangeDelayMs) || 1200);
}

function onKeyDown(event) {
  if (!canRunOnThisPage() || isEditableTarget(event.target)) return;

  if (hotkeyMatches(event, settings.pageHotkeys.capture)) {
    event.preventDefault();
    triggerCapture("page-hotkey");
    return;
  }

  if (hotkeyMatches(event, settings.pageHotkeys.hide)) {
    event.preventDefault();
    toggleOverlay();
  }
}

function onMouseDown(event) {
  if (!canRunOnThisPage()) return;

  if (matchesToggleMouseShortcut(event)) {
    event.preventDefault();
    event.stopPropagation();
    toggleOverlay();
    return;
  }

  if (settings.gesture.enabled && mouseButtonName(event) === "right") {
    gestureState = {
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      directions: [],
      moved: false
    };
    return;
  }

  if (matchesMouseShortcut(event)) {
    event.preventDefault();
    event.stopPropagation();
    triggerCapture("mouse-shortcut");
  }
}

function onMouseMove(event) {
  if (!gestureState) return;

  const dx = event.clientX - gestureState.lastX;
  const dy = event.clientY - gestureState.lastY;
  const distance = Math.hypot(dx, dy);
  if (distance < 32) return;

  gestureState.moved = true;
  gestureState.lastX = event.clientX;
  gestureState.lastY = event.clientY;

  const direction =
    Math.abs(dx) > Math.abs(dy)
      ? dx > 0
        ? "right"
        : "left"
      : dy > 0
        ? "down"
        : "up";

  const previous = gestureState.directions[gestureState.directions.length - 1];
  if (direction !== previous) gestureState.directions.push(direction);
}

function onMouseUp(event) {
  if (gestureState && mouseButtonName(event) === "right") {
    const pattern = gestureState.directions.join(",");
    const expected = String(settings.gesture.pattern || "").toLowerCase();
    const moved = gestureState.moved;
    gestureState = null;

    if (moved && pattern === expected) {
      event.preventDefault();
      event.stopPropagation();
      triggerCapture("mouse-gesture");
    }
  }
}

function onContextMenu(event) {
  if (settings.gesture.enabled && gestureState?.moved) {
    event.preventDefault();
    event.stopPropagation();
  }
}

function matchesMouseShortcut(event) {
  const shortcut = settings.mouseShortcut;
  return matchesMouseConfig(event, shortcut);
}

function matchesToggleMouseShortcut(event) {
  const shortcut = settings.toggleMouseShortcut;
  return matchesMouseConfig(event, shortcut);
}

function matchesMouseConfig(event, shortcut) {
  if (!shortcut?.enabled) return false;
  if (mouseButtonName(event) !== shortcut.button) return false;
  return matchesModifiers(event, shortcut);
}

function matchesModifiers(event, shortcut) {
  return (
    Boolean(event.ctrlKey) === Boolean(shortcut.ctrl) &&
    Boolean(event.altKey) === Boolean(shortcut.alt) &&
    Boolean(event.shiftKey) === Boolean(shortcut.shift) &&
    Boolean(event.metaKey) === Boolean(shortcut.meta)
  );
}

function triggerCapture(trigger) {
  showOverlay("Запрашиваю скриншот...", "loading");
  chrome.runtime.sendMessage(
    { type: "SCREENVIBE_TRIGGER_CAPTURE", trigger },
    (response) => {
      if (chrome.runtime.lastError) {
        showOverlay(chrome.runtime.lastError.message, "error");
        return;
      }
      if (response && response.ok === false) {
        showOverlay(response.error || "Не удалось сделать скриншот.", "error");
      }
    }
  );
}

function showOverlay(text, state, meta = {}) {
  ensureOverlay();
  overlay.root.dataset.state = state;
  overlay.status.textContent = stateLabel(state);
  overlay.text.innerHTML = state === "answer" ? renderMarkdown(text) : escapeHtml(text || "");
  overlay.meta.textContent = [meta.provider, meta.model].filter(Boolean).join(" / ");
  overlay.indicator.hidden = !settings.indicator.enabled;
  overlay.host.hidden = false;
}

function toggleOverlay() {
  ensureOverlay();
  overlay.host.hidden = !overlay.host.hidden;
}

function ensureOverlay() {
  if (overlay) return overlay;

  const host = document.createElement("div");
  host.id = "screenvibe-overlay-host";
  host.hidden = true;
  const shadow = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    :host {
      all: initial;
    }
    :host([hidden]) {
      display: none !important;
    }
    .screenvibe {
      position: fixed;
      z-index: 2147483647;
      box-sizing: border-box;
      max-width: calc(100vw - 32px);
      max-height: min(42vh, 420px);
      overflow: auto;
      border: 1px solid var(--sv-border);
      border-radius: 8px;
      background: var(--sv-bg);
      color: var(--sv-fg);
      box-shadow: var(--sv-shadow, 0 18px 48px rgba(0, 0, 0, 0.24));
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      line-height: 1.45;
      letter-spacing: 0;
      backdrop-filter: blur(12px);
    }
    .screenvibe[data-theme="light"] {
      --sv-bg: rgba(255, 255, 255, var(--sv-opacity));
      --sv-fg: #17202a;
      --sv-muted: #607085;
      --sv-border: rgba(45, 55, 72, 0.16);
      --sv-accent: #1864ab;
      --sv-code-bg: rgba(0, 0, 0, 0.04);
      --sv-pre-bg: rgba(245, 247, 250, 0.85);
    }
    .screenvibe[data-theme="dark"] {
      --sv-bg: rgba(16, 20, 24, var(--sv-opacity));
      --sv-fg: #f5f7fa;
      --sv-muted: #aeb8c5;
      --sv-border: rgba(255, 255, 255, 0.14);
      --sv-accent: #66d9e8;
      --sv-code-bg: rgba(255, 255, 255, 0.08);
      --sv-pre-bg: rgba(10, 12, 16, 0.85);
    }
    .screenvibe[data-position="bottom-center"] {
      left: 50%;
      bottom: 24px;
      transform: translateX(-50%);
    }
    .screenvibe[data-position="top-center"] {
      left: 50%;
      top: 24px;
      transform: translateX(-50%);
    }
    .screenvibe[data-position="bottom-right"] {
      right: 24px;
      bottom: 24px;
    }
    .screenvibe[data-position="bottom-left"] {
      left: 24px;
      bottom: 24px;
    }
    .head {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 12px 0;
      color: var(--sv-muted);
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
    }
    .dot {
      width: 9px;
      height: 9px;
      border-radius: 999px;
      background: #adb5bd;
      flex: 0 0 auto;
    }
    .screenvibe[data-state="loading"] .dot {
      background: #ffd43b;
      animation: pulse 900ms ease-in-out infinite alternate;
    }
    .screenvibe[data-state="screenshot"] .dot {
      background: #4dabf7;
    }
    .screenvibe[data-state="answer"] .dot {
      background: #51cf66;
    }
    .screenvibe[data-state="error"] .dot {
      background: #ff6b6b;
    }
    .status {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .close-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      border: none;
      border-radius: 5px;
      background: none;
      color: var(--sv-muted);
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      flex: 0 0 auto;
      transition: opacity 180ms ease, color 180ms ease;
      padding: 0;
      opacity: 0.45;
    }
    .close-btn:hover {
      opacity: 1;
      background: var(--sv-code-bg);
      color: var(--sv-fg);
    }
    .meta {
      color: var(--sv-muted);
      font-size: 11px;
      text-transform: none;
      white-space: nowrap;
    }
    .body {
      padding: 8px 12px 12px;
      overflow-wrap: anywhere;
    }
    .body p {
      margin: 0 0 0.5em;
    }
    .body p:last-child {
      margin-bottom: 0;
    }
    .body h1, .body h2, .body h3, .body h4, .body h5, .body h6 {
      margin: 0.7em 0 0.3em;
      line-height: 1.2;
    }
    .body h1 { font-size: 1.35em; }
    .body h2 { font-size: 1.2em; }
    .body h3 { font-size: 1.1em; }
    .body h4, .body h5, .body h6 { font-size: 1em; }
    .body strong { font-weight: 700; }
    .body em { font-style: italic; }
    .body del { text-decoration: line-through; opacity: 0.7; }
    .body code {
      font-family: "SF Mono", "Fira Code", "Fira Mono", "Roboto Mono", monospace;
      font-size: 0.88em;
      background: var(--sv-code-bg);
      border: 1px solid var(--sv-border);
      border-radius: 4px;
      padding: 1px 5px;
    }
    .body pre {
      margin: 0.5em 0;
      padding: 10px 12px;
      border: 1px solid var(--sv-border);
      border-radius: 6px;
      background: var(--sv-pre-bg);
      overflow: auto;
      max-height: 220px;
    }
    .body pre code {
      background: none;
      border: none;
      padding: 0;
      font-size: 0.84em;
      white-space: pre;
    }
    .body blockquote {
      margin: 0.5em 0;
      padding: 4px 0 4px 12px;
      border-left: 3px solid var(--sv-accent);
      color: var(--sv-muted);
    }
    .body ul, .body ol {
      margin: 0.3em 0;
      padding-left: 1.5em;
    }
    .body li {
      margin: 0.1em 0;
    }
    .body hr {
      border: none;
      border-top: 1px solid var(--sv-border);
      margin: 0.7em 0;
    }
    .body a {
      color: var(--sv-accent);
      text-decoration: underline;
    }
    .body table {
      border-collapse: collapse;
      width: 100%;
      margin: 0.5em 0;
      font-size: 0.9em;
    }
    .body th, .body td {
      border: 1px solid var(--sv-border);
      padding: 5px 8px;
      text-align: left;
    }
    .body th {
      background: var(--sv-code-bg);
      font-weight: 700;
    }
    .body .math-inline {
      padding: 0 2px;
    }
    .body .math-block {
      margin: 0.5em 0;
      overflow: auto;
    }
    .body .math-error {
      color: var(--sv-muted);
      font-family: monospace;
      font-size: 0.9em;
    }
    @keyframes pulse {
      from { opacity: .45; transform: scale(.9); }
      to { opacity: 1; transform: scale(1.12); }
    }
  `;

  const root = document.createElement("section");
  root.className = "screenvibe";
  root.setAttribute("role", "status");
  root.setAttribute("aria-live", "polite");

  const head = document.createElement("div");
  head.className = "head";

  const indicator = document.createElement("span");
  indicator.className = "dot";

  const status = document.createElement("span");
  status.className = "status";

  const meta = document.createElement("span");
  meta.className = "meta";

  const closeBtn = document.createElement("button");
  closeBtn.className = "close-btn";
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Закрыть");
  closeBtn.textContent = "\u00d7";
  closeBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    host.hidden = true;
  });

  const text = document.createElement("div");
  text.className = "body";

  head.append(indicator, status, meta, closeBtn);
  root.append(head, text);
  shadow.append(style, root);
  document.documentElement.append(host);

  overlay = { host, root, status, text, meta, indicator };
  applyOverlaySettings();
  loadKatexCss(shadow);
  return overlay;
}

function applyOverlaySettings() {
  if (!overlay) return;
  const visual = settings.visual || DEFAULT_SETTINGS.visual;
  overlay.root.dataset.theme = visual.theme || "dark";
  overlay.root.dataset.position = visual.position || "bottom-center";
  overlay.root.style.width = `${clampNumber(visual.width, 280, 1200)}px`;
  overlay.root.style.fontSize = `${clampNumber(visual.fontSize, 12, 28)}px`;
  overlay.root.style.setProperty(
    "--sv-opacity",
    String(clampNumber(visual.opacity, 35, 100) / 100)
  );
  overlay.root.style.setProperty("--sv-shadow", shadowValue(visual.shadow));
}

function shadowValue(shadow) {
  const level = clampNumber(shadow == null ? 40 : shadow, 0, 100);
  if (level <= 0) return "none";
  const offsetY = Math.round(4 + (level / 100) * 22);
  const blur = Math.round(10 + (level / 100) * 52);
  const alpha = (0.08 + (level / 100) * 0.34).toFixed(3);
  return `0 ${offsetY}px ${blur}px rgba(0, 0, 0, ${alpha})`;
}

function getPageContext() {
  return {
    url: location.href,
    title: document.title,
    selection: String(getSelection()?.toString() || "").slice(0, 1500),
    visibleText: getVisibleText().slice(0, 4000),
    viewport: {
      width: innerWidth,
      height: innerHeight,
      devicePixelRatio
    }
  };
}

function getVisibleText() {
  const walker = document.createTreeWalker(
    document.body || document.documentElement,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        const value = node.nodeValue.trim();
        if (!value) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const style = getComputedStyle(parent);
        if (style.visibility === "hidden" || style.display === "none") {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    }
  );

  const chunks = [];
  while (walker.nextNode() && chunks.join(" ").length < 4500) {
    chunks.push(walker.currentNode.nodeValue.trim());
  }
  return chunks.join(" ").replace(/\s+/g, " ");
}

function canRunOnThisPage() {
  return (
    settings.enabled &&
    /^https?:\/\//i.test(location.href) &&
    matchesSite(location.href, settings.sitePatterns)
  );
}

function matchesSite(url, patterns) {
  const lines = String(patterns || "*")
    .split(/\r?\n|,/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return true;
  return lines.some((pattern) => matchPattern(url, pattern));
}

function matchPattern(url, pattern) {
  if (pattern === "*") return true;
  if (!pattern.includes("*") && !pattern.includes("://")) {
    return url.includes(pattern);
  }
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i").test(url);
}

function hotkeyMatches(event, combo) {
  const parsed = parseHotkey(combo);
  if (!parsed.key) return false;
  return (
    event.key.toLowerCase() === parsed.key &&
    event.ctrlKey === parsed.ctrl &&
    event.altKey === parsed.alt &&
    event.shiftKey === parsed.shift &&
    event.metaKey === parsed.meta
  );
}

function parseHotkey(combo) {
  const result = {
    key: "",
    ctrl: false,
    alt: false,
    shift: false,
    meta: false
  };

  String(combo || "")
    .split("+")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .forEach((part) => {
      if (part === "ctrl" || part === "control") result.ctrl = true;
      else if (part === "alt" || part === "option") result.alt = true;
      else if (part === "shift") result.shift = true;
      else if (part === "cmd" || part === "command" || part === "meta") {
        result.meta = true;
      } else {
        result.key = normalizeKey(part);
      }
    });

  return result;
}

function normalizeKey(key) {
  const aliases = {
    esc: "escape",
    space: " ",
    return: "enter"
  };
  return aliases[key] || key;
}

function mouseButtonName(event) {
  if (event.button === 0) return "left";
  if (event.button === 1) return "middle";
  if (event.button === 2) return "right";
  return "other";
}

function isEditableTarget(target) {
  const element = target instanceof Element ? target : target?.parentElement;
  if (!element) return false;
  return Boolean(
    element.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""]'
    )
  );
}

function stateLabel(state) {
  const labels = {
    loading: "Скриншота нет",
    screenshot: "Скриншот есть",
    answer: "Ответ",
    error: "Ошибка"
  };
  return labels[state] || "ScreenVibe";
}

function mergeSettings(defaults, stored) {
  const merged = { ...defaults, ...stored };
  for (const key of Object.keys(defaults)) {
    if (isPlainObject(defaults[key])) {
      merged[key] = { ...defaults[key], ...(stored?.[key] || {}) };
    }
  }
  return merged;
}

function isPlainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function clampNumber(value, min, max) {
  const number = Number(value);
  if (Number.isNaN(number)) return min;
  return Math.max(min, Math.min(max, number));
}

let katexCssLoaded = false;

async function loadKatexCss(shadow) {
  if (katexCssLoaded) return;
  katexCssLoaded = true;
  try {
    const url = chrome.runtime.getURL("katex.min.css");
    const response = await fetch(url);
    if (!response.ok) return;
    const css = await response.text();
    const style = document.createElement("style");
    style.textContent = css;
    shadow.append(style);
  } catch {
    // KaTeX CSS unavailable
  }
}

function renderMarkdown(text) {
  if (!text) return "";

  const placeholders = [];
  const save = (html) => {
    placeholders.push(html);
    return `\x00BLOCK${placeholders.length - 1}\x00`;
  };

  let result = text;

  // 1. Protect fenced code blocks
  result = result.replace(/```(\w*)\n?([\s\S]*?)```/g, (_full, lang, code) =>
    save(`<pre><code class="language-${lang}">${escapeHtml(code.trim())}</code></pre>`)
  );

  // 2. Protect display math $$...$$
  result = result.replace(/\$\$([\s\S]*?)\$\$/g, (_full, formula) =>
    save(renderKatex(formula.trim(), true))
  );

  // 3. Protect inline math $...$ (single $, not $$)
  result = result.replace(/(?<!\$)\$(?!\$)([^$\n]+?)\$(?!\$)/g, (_full, formula) =>
    save(renderKatex(formula.trim(), false))
  );

  // 4. Process block-level markdown
  const lines = result.split("\n");
  const output = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip empty lines
    if (line.trim() === "") {
      i++;
      continue;
    }

    // Heading
    const hMatch = line.trim().match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      output.push(`<h${level}>${processInline(hMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(?:---|\*\*\*|___)\s*$/.test(line.trim())) {
      output.push("<hr>");
      i++;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith("> ")) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith("> ")) {
        quoteLines.push(lines[i].trim().slice(2));
        i++;
      }
      output.push(`<blockquote><p>${processInline(quoteLines.join("<br>"))}</p></blockquote>`);
      continue;
    }

    // Unordered list
    if (/^[\s]*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[\s]*[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${processInline(lines[i].replace(/^[\s]*[-*+]\s+/, ""))}</li>`);
        i++;
      }
      output.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^[\s]*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[\s]*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${processInline(lines[i].replace(/^[\s]*\d+\.\s+/, ""))}</li>`);
        i++;
      }
      output.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Table
    if (line.trim().includes("|") && i + 1 < lines.length && /^[\s|:\-]+$/.test(lines[i + 1].trim().replace(/\|/g, ""))) {
      const headerCells = line.trim().split("|").map((c) => c.trim()).filter(Boolean);
      i++; // skip separator line
      i++; // move to first data row
      const bodyRows = [];
      while (i < lines.length && lines[i].trim().includes("|")) {
        bodyRows.push(lines[i].trim().split("|").map((c) => c.trim()).filter(Boolean));
        i++;
      }
      const thead = `<tr>${headerCells.map((c) => `<th>${processInline(c)}</th>`).join("")}</tr>`;
      const tbody = bodyRows.map((row) => `<tr>${row.map((c) => `<td>${processInline(c)}</td>`).join("")}</tr>`).join("");
      output.push(`<table><thead>${thead}</thead><tbody>${tbody}</tbody></table>`);
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (i < lines.length && lines[i].trim() !== "" && !isBlockStart(lines[i])) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length > 0) {
      output.push(`<p>${processInline(paraLines.join("<br>"))}</p>`);
    }
  }

  result = output.join("\n");

  // 5. Restore placeholders
  result = result.replace(/\x00BLOCK(\d+)\x00/g, (_full, idx) => placeholders[parseInt(idx)] || "");

  return result;
}

function processInline(text) {
  let result = escapeHtml(text);

  // Images ![alt](url)
  result = result.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1" style="max-width:100%">');

  // Links [text](url)
  result = result.replace(/\[([^\]]*)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  // Bold **text** or __text__
  result = result.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  result = result.replace(/__(.+?)__/g, "<strong>$1</strong>");

  // Italic *text* or _text_ (single, not double)
  result = result.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, "<em>$1</em>");
  result = result.replace(/(?<!_)_(?!_)(.+?)(?<!_)_(?!_)/g, "<em>$1</em>");

  // Strikethrough ~~text~~
  result = result.replace(/~~(.+?)~~/g, "<del>$1</del>");

  // Inline code `text`
  result = result.replace(/`([^`]+)`/g, "<code>$1</code>");

  return result;
}

function isBlockStart(line) {
  const t = line.trimStart();
  return /^(#{1,6}\s|>\s|[-*+]\s|\d+\.\s|```|---|\*\*\*|___)/.test(t);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderKatex(formula, displayMode) {
  if (typeof katex === "undefined") {
    return displayMode
      ? `<div class="math math-block math-error">$${escapeHtml(formula)}$</div>`
      : `<span class="math math-inline math-error">$${escapeHtml(formula)}$</span>`;
  }

  try {
    return katex.renderToString(formula, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false
    });
  } catch {
    return displayMode
      ? `<div class="math math-block math-error">$${escapeHtml(formula)}$</div>`
      : `<span class="math math-inline math-error">$${escapeHtml(formula)}$</span>`;
  }
}
})();
