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

document.addEventListener("DOMContentLoaded", async () => {
  bindFields();
  fields.save.addEventListener("click", saveSettings);
  fields.reset.addEventListener("click", resetSettings);
  fields.openRouterRefresh.addEventListener("click", refreshOpenRouterModels);
  fields.provider.addEventListener("change", updateProviderBlocks);

  const settings = await loadSettings();
  renderSettings(settings);
  updateProviderBlocks();
});

function bindFields() {
  for (const element of document.querySelectorAll("[id]")) {
    fields[element.id] = element;
  }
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
  fields.screenshotQuality.value = settings.screenshotQuality;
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
  fields.width.value = settings.visual.width;
  fields.fontSize.value = settings.visual.fontSize;
  fields.opacity.value = settings.visual.opacity;
  fields.shadow.value = settings.visual.shadow == null ? 40 : settings.visual.shadow;
  fields.indicatorEnabled.checked = settings.indicator.enabled;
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
  renderSettings(settings);
  updateProviderBlocks();
  showStatus("Сохранено");
}

async function resetSettings() {
  await chrome.storage.local.set({ [SETTINGS_KEY]: DEFAULT_SETTINGS });
  renderSettings(DEFAULT_SETTINGS);
  updateProviderBlocks();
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
  fields.status.textContent = text;
  window.setTimeout(() => {
    fields.status.textContent = "";
  }, 1800);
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
