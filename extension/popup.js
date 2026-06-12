const captureButton = document.getElementById("capture");
const status = document.getElementById("status");

if (location.protocol === "file:") {
  status.textContent =
    "Это file:// preview. Для теста открой расширение через иконку Chrome после Load unpacked.";
  status.className = "warn";
  captureButton.disabled = true;
}

captureButton.addEventListener("click", async () => {
  const button = captureButton;
  button.disabled = true;
  status.textContent = "Запускаю скриншот...";
  status.className = "";

  try {
    const targetTab = await getPopupTargetTab();
    if (!targetTab?.id) {
      status.textContent =
        "Не нашел активную вкладку. Открой обычный сайт и запускай через иконку расширения.";
      button.disabled = false;
      return;
    }
    status.textContent = `Запускаю для: ${targetTab.url || "активная вкладка"}`;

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
      status.textContent = response?.error || "Не удалось сделать скриншот.";
      button.disabled = false;
      return;
    }

    status.textContent = "Запущено. Ответ или ошибка появится на странице.";
  } catch (error) {
    status.textContent = error?.message || "Background service worker не ответил.";
    button.disabled = false;
  }
});

document.getElementById("options").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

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
