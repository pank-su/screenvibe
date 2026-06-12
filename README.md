# ScreenVibe

> Capture the page you're looking at, ask an AI about it, and read the answer in a clean on-page overlay — without leaving the tab.

ScreenVibe is an unpacked **Chrome / Chromium Manifest V3** extension. It grabs a screenshot of the active page, sends it to an AI provider, and renders the response as a floating overlay rendered directly on the site, complete with **Markdown** and **LaTeX** formatting.

---

## Features

- **Multiple capture triggers** — browser command, page-level hotkey, mouse shortcut, mouse gesture, or automatic capture on URL change.
- **Rich answer overlay** — answers render with full **Markdown** (headings, lists, tables, code, links) and **LaTeX** math via [KaTeX](https://katex.org/).
- **Quick toggle & close** — show/hide the overlay with **Option (Alt) + click**, or dismiss it with the **×** button in the top-right corner.
- **Customizable appearance** — position, theme, width, font size, opacity, **shadow intensity**, and an optional screenshot indicator.
- **Site allowlist** — restrict where the extension runs using simple comma/newline patterns (`*`, substrings, or `*`-wildcard URLs).
- **Two AI providers** — Opencode GO (fixed model) or OpenRouter (any vision model).
- **Local-only storage** — all settings and tokens live in `chrome.storage.local`; nothing is sent anywhere except your chosen provider.

---

## Providers

### Opencode GO

A minimal, fixed configuration:

| Setting   | Value                                              |
| --------- | -------------------------------------------------- |
| Model     | `kimi-k2.6`                                        |
| Endpoint  | `https://opencode.ai/zen/go/v1/chat/completions`   |

Runs only when an Opencode GO token is provided in settings.

### OpenRouter

Bring your own OpenRouter token and pick any vision-capable model. ScreenVibe suggests known vision models, sends the screenshot as image input, and renders the text response.

---

## Controls

| Action                     | Default                                  |
| -------------------------- | ---------------------------------------- |
| Capture (command)          | `Cmd+Shift+S` (mac) · `Alt+Shift+S`      |
| Toggle overlay (command)   | `Cmd+Shift+H` (mac) · `Alt+Shift+H`      |
| Capture (mouse)            | `Cmd + left click`                       |
| Toggle overlay (mouse)     | `Option (Alt) + left click`              |
| Close overlay              | **×** button (top-right of the overlay)  |

All mouse and keyboard shortcuts are configurable on the options page.

---

## Installation

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome / Chromium.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `extension/` directory.
5. Open the extension's **Options** page and add your provider token.

---

## Project structure

```
extension/
├── manifest.json     MV3 manifest
├── background.js      Service worker: capture, provider calls, settings
├── content.js         Content script: overlay UI, Markdown/LaTeX rendering, shortcuts
├── options.html/js    Settings page
├── popup.html/js      Toolbar popup
├── katex.min.js/css   Bundled KaTeX for formula rendering
```

No build step — the extension is plain JavaScript and loads as-is.

---

## License

MIT
