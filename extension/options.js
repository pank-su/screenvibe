const SETTINGS_KEY = "screenvibe.settings";

const DEFAULT_SETTINGS = {
  enabled: true,
  sitePatterns: "*",
  autoOnUrlChange: false,
  urlChangeDelayMs: 1200,
  provider: "opencodeGo",
  prompt:
    "Посмотри на скриншот текущей страницы и дай короткий полезный ответ. Если на странице есть вопрос или задача, реши ее. Если вопроса нет, кратко опиши главное на экране.",
  screenshotQuality: 82,
  temperature: 0.2,
  opencodeGo: {
    token: "",
    model: "kimi-k2.6",
    endpoint: "https://opencode.ai/zen/go/v1/chat/completions"
  },
  openRouter: {
    token: "",
    model: "openai/gpt-5.5",
    endpoint: "https://openrouter.ai/api/v1/chat/completions"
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
  pageHotkeys: {
    capture: "Ctrl+Shift+S",
    hide: "Ctrl+Shift+H"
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

const fields = {};

const SLIDERS = [
  { id: "width", min: 280, max: 1200 },
  { id: "fontSize", min: 12, max: 28 },
  { id: "opacity", min: 35, max: 100 },
  { id: "shadow", min: 0, max: 100 },
  { id: "screenshotQuality", min: 40, max: 95 }
];

document.addEventListener("DOMContentLoaded", async () => {
  bindFields();
  fields.save.addEventListener("click", saveSettings);
  fields.reset.addEventListener("click", resetSettings);
  fields.openRouterRefresh.addEventListener("click", refreshOpenRouterModels);
  fields.provider.addEventListener("change", () => {
    updateProviderBlocks();
    markDirty();
  });

  setupSliders();
  setupTokenToggles();
  setupHotkeyCapture();
  setupDirtyTracking();
  fields.position.addEventListener("change", updatePreview);
  fields.theme.addEventListener("change", updatePreview);

  const settings = await loadSettings();
  applyUiTheme(settings.visual.theme);
  renderSettings(settings);
  updateProviderBlocks();
  clearDirty();

  watchThemeChanges();
});

function bindFields() {
  for (const element of document.querySelectorAll("[id]")) {
    fields[element.id] = element;
  }
}

/* ---- UI theme follows overlay setting ---- */

function applyUiTheme(theme) {
  document.documentElement.dataset.theme = theme === "dark" ? "dark" : "light";
}

function watchThemeChanges() {
  fields.theme.addEventListener("change", () => applyUiTheme(fields.theme.value));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[SETTINGS_KEY]) return;
    const next = changes[SETTINGS_KEY].newValue;
    if (next?.visual?.theme) applyUiTheme(next.visual.theme);
  });
}

/* ---- Sliders bound to hidden number fields ---- */

function setupSliders() {
  for (const { id } of SLIDERS) {
    const range = fields[`${id}Range`];
    const hidden = fields[id];
    const badge = fields[`${id}Val`];
    if (!range || !hidden) continue;
    range.addEventListener("input", () => {
      hidden.value = range.value;
      if (badge) badge.textContent = range.value;
      updatePreview();
      markDirty();
    });
  }
}

function syncSlider(id, value) {
  const range = fields[`${id}Range`];
  const hidden = fields[id];
  const badge = fields[`${id}Val`];
  if (hidden) hidden.value = value;
  if (range) range.value = value;
  if (badge) badge.textContent = value;
}

/* ---- Token show/hide ---- */

function setupTokenToggles() {
  for (const button of document.querySelectorAll("[data-toggle-token]")) {
    button.addEventListener("click", () => {
      const input = fields[button.dataset.toggleToken];
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      button.setAttribute(
        "aria-label",
        show ? "Скрыть токен" : "Показать токен"
      );
    });
  }
}

/* ---- Hotkey capture ---- */

function setupHotkeyCapture() {
  for (const input of document.querySelectorAll("[data-hotkey]")) {
    input.addEventListener("focus", () => {
      input.dataset.prev = input.value;
      input.value = "";
      input.placeholder = "Нажмите сочетание…";
    });
    input.addEventListener("blur", () => {
      if (!input.value) input.value = input.dataset.prev || "";
    });
    input.addEventListener("keydown", (event) => {
      event.preventDefault();
      if (event.key === "Escape") {
        input.value = input.dataset.prev || "";
        input.blur();
        return;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        input.value = "";
        return;
      }
      const combo = hotkeyFromEvent(event);
      if (!combo) return;
      input.value = combo;
      markDirty();
    });
  }
}

function hotkeyFromEvent(event) {
  const parts = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (event.metaKey) parts.push("Meta");

  const key = event.key;
  if (["Control", "Alt", "Shift", "Meta"].includes(key)) return null;

  let name = key;
  if (key === " ") name = "Space";
  else if (key.length === 1) name = key.toUpperCase();
  parts.push(name);
  return parts.join("+");
}

/* ---- Dirty tracking ---- */

let dirtyReady = false;

function setupDirtyTracking() {
  document.addEventListener("input", () => markDirty());
  document.addEventListener("change", () => markDirty());
  dirtyReady = true;
}

function markDirty() {
  if (!dirtyReady) return;
  document.body.classList.add("is-dirty");
}

function clearDirty() {
  document.body.classList.remove("is-dirty");
}

/* ---- Live preview ---- */

function updatePreview() {
  const card = fields.previewCard;
  if (!card) return;
  card.dataset.pos = fields.position.value;
  card.classList.toggle("dark", fields.theme.value === "dark");
  card.classList.toggle("light", fields.theme.value !== "dark");

  const stageWidth = 1200;
  const widthPct = Math.max(
    35,
    Math.min(92, (Number(fields.width.value) / stageWidth) * 100)
  );
  card.style.width = `${widthPct}%`;
  card.style.fontSize = `${Math.max(10, Number(fields.fontSize.value) * 0.7)}px`;
  card.style.opacity = String(Number(fields.opacity.value) / 100);
  card.style.boxShadow = previewShadow(Number(fields.shadow.value));
}

function previewShadow(level) {
  const v = Math.max(0, Math.min(100, Number.isNaN(level) ? 40 : level));
  if (v <= 0) return "none";
  const y = Math.round(2 + (v / 100) * 12);
  const blur = Math.round(6 + (v / 100) * 28);
  const alpha = (0.08 + (v / 100) * 0.34).toFixed(3);
  return `0 ${y}px ${blur}px rgba(0,0,0,${alpha})`;
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  const settings = mergeSettings(DEFAULT_SETTINGS, stored[SETTINGS_KEY] || {});
  if (settings.provider !== "opencodeGo" && settings.provider !== "openRouter") {
    settings.provider = "opencodeGo";
  }
  return settings;
}

function renderSettings(settings) {
  fields.enabled.checked = settings.enabled;
  fields.sitePatterns.value = settings.sitePatterns;
  fields.autoOnUrlChange.checked = settings.autoOnUrlChange;
  fields.urlChangeDelayMs.value = settings.urlChangeDelayMs;
  fields.provider.value = settings.provider;
  fields.prompt.value = settings.prompt;
  fields.temperature.value = settings.temperature;

  fields.opencodeToken.value = settings.opencodeGo.token;
  fields.opencodeModel.value = settings.opencodeGo.model || "kimi-k2.6";
  fields.opencodeEndpoint.value = settings.opencodeGo.endpoint;

  fields.openRouterToken.value = settings.openRouter.token;
  fields.openRouterEndpoint.value = settings.openRouter.endpoint;
  fields.openRouterModel.value = settings.openRouter.model;

  fields.captureHotkey.value = settings.pageHotkeys.capture;
  fields.hideHotkey.value = settings.pageHotkeys.hide;

  fields.mouseEnabled.checked = settings.mouseShortcut.enabled;
  fields.mouseButton.value = settings.mouseShortcut.button;
  fields.mouseCtrl.checked = settings.mouseShortcut.ctrl;
  fields.mouseAlt.checked = settings.mouseShortcut.alt;
  fields.mouseShift.checked = settings.mouseShortcut.shift;
  fields.mouseMeta.checked = settings.mouseShortcut.meta;

  fields.toggleMouseEnabled.checked = settings.toggleMouseShortcut.enabled;
  fields.toggleMouseButton.value = settings.toggleMouseShortcut.button;
  fields.toggleMouseCtrl.checked = settings.toggleMouseShortcut.ctrl;
  fields.toggleMouseAlt.checked = settings.toggleMouseShortcut.alt;
  fields.toggleMouseShift.checked = settings.toggleMouseShortcut.shift;
  fields.toggleMouseMeta.checked = settings.toggleMouseShortcut.meta;

  fields.gestureEnabled.checked = settings.gesture.enabled;
  fields.gesturePattern.value = settings.gesture.pattern;

  fields.position.value = settings.visual.position;
  fields.theme.value = settings.visual.theme;
  syncSlider("width", settings.visual.width);
  syncSlider("fontSize", settings.visual.fontSize);
  syncSlider("opacity", settings.visual.opacity);
  syncSlider("shadow", settings.visual.shadow == null ? 40 : settings.visual.shadow);
  syncSlider("screenshotQuality", settings.screenshotQuality);
  fields.indicatorEnabled.checked = settings.indicator.enabled;

  updatePreview();
}

async function saveSettings() {
  const settings = {
    enabled: fields.enabled.checked,
    sitePatterns: fields.sitePatterns.value.trim() || "*",
    autoOnUrlChange: fields.autoOnUrlChange.checked,
    urlChangeDelayMs: numberValue(fields.urlChangeDelayMs, 200, 10000),
    provider: fields.provider.value,
    prompt: fields.prompt.value.trim() || DEFAULT_SETTINGS.prompt,
    screenshotQuality: numberValue(fields.screenshotQuality, 40, 95),
    temperature: numberValue(fields.temperature, 0, 2),
    opencodeGo: {
      token: fields.opencodeToken.value.trim(),
      model: "kimi-k2.6",
      endpoint:
        fields.opencodeEndpoint.value.trim() ||
        DEFAULT_SETTINGS.opencodeGo.endpoint
    },
    openRouter: {
      token: fields.openRouterToken.value.trim(),
      model:
        fields.openRouterModel.value.trim() || DEFAULT_SETTINGS.openRouter.model,
      endpoint:
        fields.openRouterEndpoint.value.trim() ||
        DEFAULT_SETTINGS.openRouter.endpoint
    },
    visual: {
      position: fields.position.value,
      theme: fields.theme.value,
      width: numberValue(fields.width, 280, 1200),
      fontSize: numberValue(fields.fontSize, 12, 28),
      opacity: numberValue(fields.opacity, 35, 100),
      shadow: numberValue(fields.shadow, 0, 100)
    },
    indicator: {
      enabled: fields.indicatorEnabled.checked
    },
    pageHotkeys: {
      capture: normalizeHotkey(fields.captureHotkey.value, "Ctrl+Shift+S"),
      hide: normalizeHotkey(fields.hideHotkey.value, "Ctrl+Shift+H")
    },
    mouseShortcut: {
      enabled: fields.mouseEnabled.checked,
      button: fields.mouseButton.value,
      ctrl: fields.mouseCtrl.checked,
      alt: fields.mouseAlt.checked,
      shift: fields.mouseShift.checked,
      meta: fields.mouseMeta.checked
    },
    toggleMouseShortcut: {
      enabled: fields.toggleMouseEnabled.checked,
      button: fields.toggleMouseButton.value,
      ctrl: fields.toggleMouseCtrl.checked,
      alt: fields.toggleMouseAlt.checked,
      shift: fields.toggleMouseShift.checked,
      meta: fields.toggleMouseMeta.checked
    },
    gesture: {
      enabled: fields.gestureEnabled.checked,
      button: "right",
      pattern: fields.gesturePattern.value
    }
  };

  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  applyUiTheme(settings.visual.theme);
  renderSettings(settings);
  updateProviderBlocks();
  clearDirty();
  showStatus("Сохранено");
}

async function resetSettings() {
  await chrome.storage.local.set({ [SETTINGS_KEY]: DEFAULT_SETTINGS });
  applyUiTheme(DEFAULT_SETTINGS.visual.theme);
  renderSettings(DEFAULT_SETTINGS);
  updateProviderBlocks();
  clearDirty();
  showStatus("Сброшено");
}

function updateProviderBlocks() {
  const provider = fields.provider.value;
  for (const block of document.querySelectorAll("[data-provider-block]")) {
    block.hidden = block.dataset.providerBlock !== provider;
  }
}

async function refreshOpenRouterModels() {
  showStatus("Загружаю OpenRouter...");
  try {
    const response = await fetch("https://openrouter.ai/api/v1/models");
    if (!response.ok) throw new Error(`OpenRouter HTTP ${response.status}`);
    const data = await response.json();
    const models = (data.data || [])
      .filter((model) => openRouterSupportsImageInput(model))
      .map((model) => model.id)
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    fillDatalist(fields.openRouterModels, models);
    showStatus(`OpenRouter vision-модели: ${models.length}`);
  } catch (error) {
    showStatus(error?.message || "Не удалось загрузить OpenRouter");
  }
}

function openRouterSupportsImageInput(model) {
  const input = [
    ...(model?.architecture?.input_modalities || []),
    ...(model?.input_modalities || [])
  ].map((value) => String(value).toLowerCase());
  const output = [
    ...(model?.architecture?.output_modalities || []),
    ...(model?.output_modalities || [])
  ].map((value) => String(value).toLowerCase());
  const hasImageInput = input.includes("image") || input.includes("images");
  const hasTextOutput = output.length === 0 || output.includes("text");
  return hasImageInput && hasTextOutput;
}

function fillDatalist(datalist, values) {
  datalist.textContent = "";
  for (const value of values.slice(0, 300)) {
    const option = document.createElement("option");
    option.value = value;
    datalist.append(option);
  }
}

function normalizeHotkey(value, fallback) {
  return String(value || fallback)
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean)
    .join("+");
}

function numberValue(input, min, max) {
  const value = Number(input.value);
  if (Number.isNaN(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function showStatus(text) {
  fields.status.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  fields.status.append(document.createTextNode(text));
  window.setTimeout(() => {
    fields.status.textContent = "";
  }, 2200);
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
