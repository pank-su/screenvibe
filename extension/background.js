const SETTINGS_KEY = "screenvibe.settings";
const PROVIDER_TIMEOUT_MS = 60000;
const SYSTEM_PROMPT =
  "Ты ScreenVibe. Верни только финальный ответ пользователю на русском языке. Запрещено выводить ход рассуждений, внутренний анализ, chain-of-thought, JSON API, фразы вроде 'The user wants', 'Looking at the screenshot', 'I should', 'Let me'. Максимум 3 коротких предложения.";
let lastUserTabId = null;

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

chrome.runtime.onInstalled.addListener(async () => {
  await seedSettings();
  await rememberActiveTab();
  await injectIntoAllUsableTabs();
});

chrome.runtime.onStartup.addListener(() => {
  rememberActiveTab();
  injectIntoAllUsableTabs();
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId).then(rememberTabIfUsable).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || tab.active) rememberTabIfUsable(tab);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (lastUserTabId === tabId) lastUserTabId = null;
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  rememberActiveTab(windowId);
});

chrome.commands.onCommand.addListener(async (command) => {
  const tab = await getActiveTab();
  if (!tab?.id) return;

  if (command === "capture-screen") {
    await runCaptureWithReport(tab, "browser-hotkey");
  }

  if (command === "toggle-overlay") {
    await ensureContentScript(tab.id);
    await sendToTab(tab.id, { type: "SCREENVIBE_TOGGLE_OVERLAY" });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  if (message.type === "SCREENVIBE_TRIGGER_CAPTURE") {
    const tabPromise = getMessageTab(message, sender);
    if (message.respondAfterStart) {
      tabPromise.then((tab) => {
        if (!tab?.id) {
          console.error("[ScreenVibe] no active tab found");
          return;
        }
        runCaptureWithReport(tab, message.trigger || "popup");
      });
      sendResponse({ ok: true, started: true });
      return false;
    }

    tabPromise
      .then((tab) => runCaptureWithReport(tab, message.trigger || "content"))
      .then(
        (result) => sendResponse(result),
        (error) => sendResponse({ ok: false, error: readableError(error) })
      );
    return true;
  }

  if (message.type === "SCREENVIBE_GET_SETTINGS") {
    getSettings().then((settings) => sendResponse({ ok: true, settings }));
    return true;
  }

  if (message.type === "SCREENVIBE_GET_TARGET_TAB") {
    getActiveTab().then((tab) =>
      sendResponse({
        ok: Boolean(tab?.id),
        tab: tab ? publicTab(tab) : null
      })
    );
    return true;
  }

  return false;
});

async function runCaptureWithReport(tab, trigger) {
  try {
    await runCapture(tab, trigger);
    return { ok: true };
  } catch (error) {
    console.error("[ScreenVibe] capture failed", error);
    if (tab?.id) {
      await sendToTab(tab.id, {
        type: "SCREENVIBE_SHOW_ERROR",
        error: readableError(error)
      }).catch(() => {});
    }
    return { ok: false, error: readableError(error) };
  }
}

async function runCapture(tab, trigger) {
  if (!tab?.id || typeof tab.windowId !== "number") return;
  console.info("[ScreenVibe] capture requested", {
    trigger,
    tabId: tab.id,
    url: tab.url
  });
  await ensureContentScript(tab.id);

  const settings = await getSettings();
  const url = tab.url || "";
  console.info("[ScreenVibe] provider selected", {
    provider: settings.provider,
    model: currentModel(settings)
  });

  if (!settings.enabled) {
    await sendToTab(tab.id, {
      type: "SCREENVIBE_SHOW_ERROR",
      error: "ScreenVibe выключен в настройках."
    });
    return;
  }

  if (!isAllowedUrl(url) || !matchesSite(url, settings.sitePatterns)) {
    await sendToTab(tab.id, {
      type: "SCREENVIBE_SHOW_ERROR",
      error: "Этот сайт не входит в список разрешенных для ScreenVibe."
    });
    return;
  }

  ensureProviderReady(settings);

  await sendToTab(tab.id, {
    type: "SCREENVIBE_PREPARE_CAPTURE",
    trigger
  });
  await sleep(120);

  const imageDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
    format: "jpeg",
    quality: clampNumber(settings.screenshotQuality, 40, 95)
  });
  console.info("[ScreenVibe] screenshot captured", {
    bytesApprox: imageDataUrl.length
  });

  await sendToTab(tab.id, {
    type: "SCREENVIBE_SCREENSHOT_READY"
  });

  const pageContext = await getPageContext(tab.id);
  const answer = await askProvider(settings, imageDataUrl, pageContext);
  console.info("[ScreenVibe] provider answered", {
    chars: answer.length
  });

  await sendToTab(tab.id, {
    type: "SCREENVIBE_SHOW_ANSWER",
    answer,
    provider: settings.provider,
    model: currentModel(settings)
  });
}

async function askProvider(settings, imageDataUrl, pageContext) {
  if (settings.provider === "opencodeGo") {
    return askOpenAiCompatible({
      endpoint: settings.opencodeGo.endpoint,
      token: settings.opencodeGo.token,
      model: "kimi-k2.6",
      prompt: buildPrompt(settings, pageContext),
      imageDataUrl,
      temperature: settings.temperature
    });
  }

  if (settings.provider === "openRouter") {
    return askOpenRouter({
      endpoint: settings.openRouter.endpoint,
      token: settings.openRouter.token,
      model: settings.openRouter.model,
      prompt: buildPrompt(settings, pageContext),
      imageDataUrl,
      temperature: settings.temperature
    });
  }

  throw new Error("Неизвестный провайдер.");
}

async function askOpenAiCompatible({
  endpoint,
  token,
  model,
  prompt,
  imageDataUrl,
  temperature
}) {
  const content = [{ type: "text", text: prompt }];
  if (imageDataUrl) {
    content.push({
      type: "image_url",
      image_url: { url: imageDataUrl }
    });
  } else {
    content[0].text +=
      "\n\nВажно: выбранная модель может не поддерживать изображения, поэтому скриншот не был отправлен.";
  }

  console.info("[ScreenVibe] calling chat completions endpoint", {
    endpoint,
    model
  });
  const response = await fetchWithTimeout(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content }
      ],
      temperature: clampNumber(temperature, 0, 2)
    })
  }, PROVIDER_TIMEOUT_MS);

  const data = await parseJsonResponse(response);
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("Провайдер не вернул текст ответа.");
  return normalizeAnswer(text);
}

async function askOpenRouter({
  endpoint,
  token,
  model,
  prompt,
  imageDataUrl,
  temperature
}) {
  console.info("[ScreenVibe] calling OpenRouter endpoint", {
    endpoint,
    model
  });
  const response = await fetchWithTimeout(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://screenvibe.local",
      "X-Title": "ScreenVibe"
    },
    body: JSON.stringify({
      model,
      modalities: ["text"],
      messages: [
        {
          role: "system",
          content: SYSTEM_PROMPT
        },
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            {
              type: "image_url",
              image_url: { url: imageDataUrl }
            }
          ]
        }
      ],
      temperature: clampNumber(temperature, 0, 2)
    })
  }, PROVIDER_TIMEOUT_MS);

  const data = await parseJsonResponse(response);
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("OpenRouter не вернул текст ответа.");
  return normalizeAnswer(text);
}

async function getPageContext(tabId) {
  await ensureContentScript(tabId);
  const response = await sendToTab(tabId, {
    type: "SCREENVIBE_GET_PAGE_CONTEXT"
  });
  return response?.context || {};
}

async function ensureContentScript(tabId) {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => Boolean(globalThis.__screenvibeContentLoaded)
    });
    if (result?.result) return;
  } catch {
    // Some protected pages do not allow injection. The later sendMessage path
    // will surface the browser error in the extension console.
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });
  } catch (error) {
    throw new Error(`Не удалось подключить ScreenVibe к вкладке: ${readableError(error)}`);
  }
}

async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    if (message.type === "SCREENVIBE_GET_PAGE_CONTEXT") return { context: {} };
    throw error;
  }
}

async function getActiveTab() {
  const [currentWindowTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true
  });
  if (isUsableTab(currentWindowTab)) {
    rememberTabIfUsable(currentWindowTab);
    return currentWindowTab;
  }

  const [lastFocusedTab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true
  });
  if (isUsableTab(lastFocusedTab)) {
    rememberTabIfUsable(lastFocusedTab);
    return lastFocusedTab;
  }

  if (lastUserTabId) {
    try {
      const remembered = await chrome.tabs.get(lastUserTabId);
      if (isUsableTab(remembered)) return remembered;
    } catch {
      lastUserTabId = null;
    }
  }

  return null;
}

async function getMessageTab(message, sender) {
  if (sender.tab) return sender.tab;

  if (Number.isInteger(message.tabId)) {
    try {
      const tab = await chrome.tabs.get(message.tabId);
      if (isUsableTab(tab)) {
        rememberTabIfUsable(tab);
        return tab;
      }
    } catch (error) {
      console.warn("[ScreenVibe] requested tab not available", {
        tabId: message.tabId,
        error: readableError(error)
      });
    }
  }

  return getActiveTab();
}

async function rememberActiveTab(windowId) {
  const query = { active: true };
  if (Number.isInteger(windowId)) query.windowId = windowId;
  else query.lastFocusedWindow = true;

  const [tab] = await chrome.tabs.query(query);
  rememberTabIfUsable(tab);
}

async function injectIntoAllUsableTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs.filter(isUsableTab).map((tab) =>
      ensureContentScript(tab.id).catch((error) => {
        console.debug("[ScreenVibe] skipped content injection", {
          tabId: tab.id,
          url: tab.url,
          error: readableError(error)
        });
      })
    )
  );
}

function rememberTabIfUsable(tab) {
  if (!isUsableTab(tab)) return;
  lastUserTabId = tab.id;
  console.info("[ScreenVibe] remembered active tab", {
    tabId: tab.id,
    windowId: tab.windowId,
    url: tab.url
  });
}

function isUsableTab(tab) {
  return Boolean(tab?.id && /^https?:\/\//i.test(tab.url || ""));
}

function publicTab(tab) {
  return {
    id: tab.id,
    windowId: tab.windowId,
    url: tab.url,
    title: tab.title
  };
}

async function getSettings() {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return normalizeSettings(mergeSettings(DEFAULT_SETTINGS, stored[SETTINGS_KEY] || {}));
}

async function seedSettings() {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  if (!stored[SETTINGS_KEY]) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: DEFAULT_SETTINGS });
  }
}

function normalizeSettings(settings) {
  if (settings.provider !== "opencodeGo" && settings.provider !== "openRouter") {
    settings.provider = "opencodeGo";
  }
  return settings;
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

function ensureProviderReady(settings) {
  if (settings.provider === "opencodeGo") {
    if (!settings.opencodeGo.token) {
      throw new Error("Укажите токен Opencode GO в настройках.");
    }
    return;
  }

  if (settings.provider === "openRouter" && !settings.openRouter.token) {
    throw new Error("Укажите OpenRouter API key в настройках.");
  }
}

function currentModel(settings) {
  if (settings.provider === "opencodeGo") return "kimi-k2.6";
  if (settings.provider === "openRouter") return settings.openRouter.model;
  return "";
}

function buildPrompt(settings, pageContext) {
  const context = [
    `URL: ${pageContext.url || ""}`,
    `Title: ${pageContext.title || ""}`,
    pageContext.selection ? `Selected text: ${pageContext.selection}` : "",
    pageContext.visibleText ? `Visible text: ${pageContext.visibleText}` : ""
  ]
    .filter(Boolean)
    .join("\n");

  return `${settings.prompt}

Контекст страницы:
${context}`.trim();
}

function normalizeAnswer(value) {
  const text = extractTextFromMaybeJson(value).trim().replace(/\n{3,}/g, "\n\n");
  return stripReasoningLeak(text);
}

function extractTextFromMaybeJson(value) {
  if (typeof value !== "string") return String(value || "");
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return trimmed;

  try {
    const parsed = JSON.parse(trimmed);
    return (
      parsed?.choices?.[0]?.message?.content ||
      parsed?.message?.content ||
      parsed?.content ||
      trimmed
    );
  } catch {
    return trimmed;
  }
}

function stripReasoningLeak(text) {
  text = stripPromptEcho(text);
  const markerPatterns = [
    /(?:^|\n)\s*(?:final answer|final|answer|ответ|итог|краткий ответ)\s*[:：]\s*/i,
    /(?:^|\n)\s*(?:let me provide|here'?s|so,? the answer is|concise answer)\b[^:\n]*[:：]\s*/i
  ];

  for (const pattern of markerPatterns) {
    const match = pattern.exec(text);
    if (match?.index >= 0) {
      const candidate = text.slice(match.index + match[0].length).trim();
      if (candidate.length > 0) return trimToUsefulAnswer(candidate);
    }
  }

  const reasoningSignals = [
    "the user wants",
    "looking at the screenshot",
    "i should",
    "let me",
    "actually,",
    "wait,",
    "i need to",
    "the screenshot",
    "the visible text",
    "this appears"
  ];
  const lower = text.toLowerCase();
  if (!reasoningSignals.some((signal) => lower.includes(signal))) {
    return trimToUsefulAnswer(text);
  }

  const cleaned = removeReasoningSentences(text, reasoningSignals);
  if (!cleaned) {
    return "Не удалось получить короткий финальный ответ: модель вернула внутренние рассуждения. Попробуйте уменьшить max tokens или выбрать другую модель.";
  }

  return trimToUsefulAnswer(cleaned);
}

function stripPromptEcho(text) {
  const lines = text.split(/\n+/);
  const kept = [];
  let skippingRequirements = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const lower = line.toLowerCase();

    if (/^(требования к ответу|контекст страницы)\s*:?\s*$/i.test(line)) {
      skippingRequirements = lower.startsWith("требования");
      continue;
    }

    if (skippingRequirements) {
      if (/^(что на скриншоте|краткий ответ|ответ|итог)\s*:?\s*$/i.test(line)) {
        skippingRequirements = false;
        continue;
      }
      if (/^[-*]\s*(верни|не пересказывай|не возвращай|пиши|только готовый|без размышлений)/i.test(line)) {
        continue;
      }
      if (line === "") continue;
    }

    if (/^[-*]\s*(верни|не пересказывай|не возвращай|пиши|только готовый|без размышлений)/i.test(line)) {
      continue;
    }
    if (/^(нужно|надо)\s+кратко\s+описать/i.test(line)) continue;
    if (/^что на скриншоте\s*:?\s*$/i.test(line)) continue;

    kept.push(rawLine);
  }

  return kept.join("\n").trim();
}

function trimToUsefulAnswer(text) {
  return text.trim().slice(0, 900);
}

function removeReasoningSentences(text, signals) {
  const normalized = text.replace(/\s+/g, " ").trim();
  const sentences = normalized
    .split(/(?<=[.!?。！？])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .filter((sentence) => {
      const value = sentence.toLowerCase();
      return !signals.some((signal) => value.includes(signal));
    })
    .filter((sentence) => !/^(but|since|because|however|so)\b/i.test(sentence));

  const cyrillic = sentences.filter((sentence) => /[А-Яа-яЁё]/.test(sentence));
  const selected = cyrillic.length > 0 ? cyrillic : sentences;
  return selected.slice(-3).join(" ");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function splitDataUrl(dataUrl) {
  const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl || "");
  if (!match) throw new Error("Не удалось подготовить скриншот.");
  return { mimeType: match[1], base64: match[2] };
}

async function parseJsonResponse(response) {
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  if (!response.ok) {
    const message =
      data?.error?.message ||
      data?.message ||
      data?.raw ||
      `HTTP ${response.status}`;
    throw new Error(message);
  }

  return data;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error(`Провайдер не ответил за ${Math.round(timeoutMs / 1000)} секунд.`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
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

function isAllowedUrl(url) {
  return /^https?:\/\//i.test(url);
}

function clampNumber(value, min, max) {
  const number = Number(value);
  if (Number.isNaN(number)) return min;
  return Math.max(min, Math.min(max, number));
}

function readableError(error) {
  return error?.message || String(error || "Неизвестная ошибка.");
}
