const SETTINGS_KEY = "screenvibe.settings";

const captureButton = document.getElementById("capture");
const status = document.getElementById("status");
const enabledToggle = document.getElementById("enabledToggle");

const ui = {
  stateDot: document.getElementById("stateDot"),
  stateValue: document.getElementById("stateValue"),
  providerDot: document.getElementById("providerDot"),
  providerValue: document.getElementById("providerValue"),
  tokenDot: document.getElementById("tokenDot"),
  tokenValue: document.getElementById("tokenValue"),
  siteDot: document.getElementById("siteDot"),
  siteValue: document.getElementById("siteValue")
};

const PROVIDER_LABELS = {
  opencodeGo: "Opencode GO",
  openRouter: "OpenRouter"
};

let state = {
  settings: null,
  tab: null,
  isFilePreview: location.protocol === "file:"
};

init();

async function init() {
  if (state.isFilePreview) {
    setStatus(
      "Это file:// preview. Для теста открой расширение через иконку Chrome после Load unpacked.",
      "warn"
    );
  }

  const [settings, tab] = await Promise.all([loadSettings(), getPopupTargetTab()]);
  state.settings = settings;
  state.tab = tab;

  applyUiTheme(settings.visual?.theme);
  enabledToggle.checked = Boolean(settings.enabled);
  renderStatusCard();
  updateCaptureAvailability();
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return stored[SETTINGS_KEY] || {};
}

function applyUiTheme(theme) {
  document.documentElement.dataset.theme = theme === "dark" ? "dark" : "light";
}

function renderStatusCard() {
  const s = state.settings || {};
  const enabled = Boolean(s.enabled);

  setRow(ui.stateDot, ui.stateValue, enabled ? "ok" : "off", enabled ? "Включено" : "Выключено");

  const provider = s.provider === "openRouter" ? "openRouter" : "opencodeGo";
  setRow(ui.providerDot, ui.providerValue, "", PROVIDER_LABELS[provider]);
  ui.providerDot.classList.add("ok");

  const token = provider === "openRouter" ? s.openRouter?.token : s.opencodeGo?.token;
  const hasToken = Boolean(String(token || "").trim());
  setRow(
    ui.tokenDot,
    ui.tokenValue,
    hasToken ? "ok" : "warn",
    hasToken ? "Настроен" : "Не задан"
  );

  const site = evaluateSite();
  setRow(ui.siteDot, ui.siteValue, site.tone, site.label);
}

function setRow(dot, valueEl, tone, text) {
  dot.className = "dot" + (tone ? ` ${tone}` : "");
  valueEl.className = "value" + (tone && tone !== "ok" ? ` ${tone}` : "");
  valueEl.textContent = text;
}

function evaluateSite() {
  const url = state.tab?.url || "";
  if (!isAllowedUrl(url)) {
    return { tone: "off", label: "Недоступно" };
  }
  const patterns = state.settings?.sitePatterns ?? "*";
  if (matchesSite(url, patterns)) {
    return { tone: "ok", label: hostOf(url) };
  }
  return { tone: "warn", label: "Не в списке" };
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "—";
  }
}

function updateCaptureAvailability() {
  if (state.isFilePreview) {
    captureButton.disabled = true;
    return;
  }
  const s = state.settings || {};
  if (!s.enabled) {
    captureButton.disabled = true;
    setStatus("Расширение выключено. Включите тумблером выше.", "warn");
    return;
  }
  const site = evaluateSite();
  if (site.tone === "off") {
    captureButton.disabled = true;
    setStatus("Откройте обычный http(s) сайт во вкладке.", "warn");
    return;
  }
  if (site.tone === "warn") {
    captureButton.disabled = true;
    setStatus("Этот сайт не входит в список разрешённых.", "warn");
    return;
  }
  captureButton.disabled = false;
  if (status.classList.contains("warn")) setStatus("");
}

enabledToggle.addEventListener("change", async () => {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  const settings = stored[SETTINGS_KEY] || {};
  settings.enabled = enabledToggle.checked;
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  state.settings = settings;
  renderStatusCard();
  updateCaptureAvailability();
});

captureButton.addEventListener("click", async () => {
  captureButton.disabled = true;
  setStatus("Запускаю скриншот...");

  try {
    const targetTab = state.tab || (await getPopupTargetTab());
    if (!targetTab?.id) {
      setStatus(
        "Не нашел активную вкладку. Открой обычный сайт и запускай через иконку расширения.",
        "error"
      );
      captureButton.disabled = false;
      return;
    }

    const response = await sendRuntimeMessageWithTimeout(
      {
        type: "SCREENVIBE_TRIGGER_CAPTURE",
        trigger: "popup",
        respondAfterStart: true,
        tabId: targetTab.id
      },
      5000
    );

    if (!response?.ok) {
      setStatus(response?.error || "Не удалось сделать скриншот.", "error");
      captureButton.disabled = false;
      return;
    }

    setStatus("Запущено. Ответ или ошибка появится на странице.");
    captureButton.disabled = false;
  } catch (error) {
    setStatus(error?.message || "Background service worker не ответил.", "error");
    captureButton.disabled = false;
  }
});

document.getElementById("options").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

function setStatus(text, tone) {
  status.textContent = text || "";
  status.className = tone || "";
}

function sendRuntimeMessageWithTimeout(message, timeoutMs) {
  return Promise.race([
    chrome.runtime.sendMessage(message),
    new Promise((_, reject) => {
      window.setTimeout(
        () =>
          reject(
            new Error("Background не ответил за 5 секунд. Нажмите Reload у расширения.")
          ),
        timeoutMs
      );
    })
  ]);
}

async function getPopupTargetTab() {
  const [currentWindowTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true
  });
  if (isUsableTab(currentWindowTab)) return currentWindowTab;

  const [lastFocusedTab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true
  });
  if (isUsableTab(lastFocusedTab)) return lastFocusedTab;

  const response = await chrome.runtime.sendMessage({
    type: "SCREENVIBE_GET_TARGET_TAB"
  });
  return response?.tab || null;
}

function isUsableTab(tab) {
  return Boolean(tab?.id && /^https?:\/\//i.test(tab.url || ""));
}

/* ---- site matching (mirrors background.js) ---- */

function isAllowedUrl(url) {
  return /^https?:\/\//i.test(url);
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
