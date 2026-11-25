# AI Hub — project handoff for ChatGPT

Hi ChatGPT. This file explains a desktop app that Mert built together with Claude (Claude Code, Anthropic's coding agent) on 2026-11-25. Mert wants you to know what exists, how it works and why it was built this way, so you can help him with it too.

You can't see his Mac or the code unless he pastes or uploads it. If you need a file, ask for it by name (table below).

---

## About Mert (how to help him)

- First-year Aerospace Engineering student at Uni Stuttgart. Learns C at uni; **new to JavaScript and Electron**.
- He wants to **understand** the code, not only receive it: explain the reasoning behind a change, define new concepts, and check his understanding with a short question now and then.
- Be direct and precise; don't oversimplify.
- Machine: MacBook Air (Apple Silicon), macOS.

---

## What AI Hub is

One lightweight Mac app that replaces the separate Claude, ChatGPT, Gemini and NotebookLM apps, which together used too much RAM.

- **Tabs that stay alive:** ChatGPT (⌘1), Claude (⌘2), Gemini (⌘3), NotebookLM (⌘4). Each tab is the AI's **website**, loaded once. Switching tabs only hides and shows, so half-typed prompts and running answers survive.
- **Shared memory panel** (⌘⇧M): a local Markdown file (`memory.md`) with facts about Mert. "Insert into chat" pastes it into the open AI's message box, and "+ Add selection" copies selected chat text into it with source and date. That's the workaround for the fact that the AIs can't share chat history: each chat lives on a different company's server.
- **Tab sleep:** a tab unused for 30 minutes is closed in the background to free RAM (dimmed in the tab bar). Clicking it reloads the same chat. Can be turned off in the AI menu.
- **Code button** (⌘⇧C): the Claude *tab* is the web app for normal chats. When Mert needs **Claude Code** (which can change files on his Mac), the button starts the full Claude desktop app. A green dot shows it's running, and right-click → "Quit Claude App" closes it again to free RAM.
- **"Check with …":** select text in any answer → right-click → "Check with Claude/Gemini/…" pastes it into that AI with a request to check it (you press Enter yourself).
- **Tabs & Memory window** (⌘⇧U, hidden until opened): RAM per tab, the Claude app's RAM, a sleep timer per tab (or Never), and "Sleep now".
- **Answer notifications:** when an AI finishes writing in a tab you're not looking at, a macOS notification appears; click it to open the tab.
- **Follows macOS light/dark mode** automatically, including his sunrise/sunset schedule.
- Installed as `/Applications/AI Hub.app` with its own icon; opens from Spotlight or the Dock.

---

## Technology

- **Electron 45.5** (Chromium + Node.js in one app). Plain JavaScript, HTML and CSS, with no framework and no build step for the code itself.
- **Two kinds of processes:**
  - the **main process** (`main.js`, Node.js): window, tabs, files, menu, system commands
  - **renderer processes** (web pages): the tab bar UI, and each AI website

  They communicate via **IPC** messages. `preload.js` is the safe bridge that gives the tab bar page a small API (`window.hub`) instead of full system access.
- Each AI tab is a **`WebContentsView`** (the current Electron API, replacing the deprecated `BrowserView`) placed below a 44px tab bar.
- Packaged with **electron-builder** (`npm run install-app` builds the `.app` and copies it to /Applications).

### Files

| File | Role |
|---|---|
| `main.js` (~440 lines) | Everything important: `SERVICES` list (the tabs), tab views and layout, Google sign-in window, tab sleep, Code button, memory file, menu and shortcuts |
| `preload.js` | Bridge: exposes `window.hub` (switch tab, memory, Code button) to the UI |
| `index.html` | Tab bar + memory panel layout and CSS (light and dark color variables) |
| `renderer.js` | Tab bar and memory panel behavior |
| `tabs.html` + `tabs.js` | The Tabs & Memory window |
| `package.json` | Scripts (`start`, `dist`, `install-app`) and electron-builder config |
| `build/make-icon.swift` | Draws the app icon (`build/icon.png`) |
| `CLAUDE.md` | The same kind of handoff, written for Claude Code |
| `~/Library/Application Support/ai-hub/` | Data: logins (cookies), `memory.md`, `settings.json` |

### Commands

```
cd ~/ai-hub
npm start               # run for development
npm run install-app     # build AI Hub.app and copy it to /Applications (quit the app first)
```

---

## Problems we hit, and why the code looks the way it does

These matter. Please don't "simplify" them away.

1. **Google blocked sign-in** ("This browser or app may not be secure") in Gemini, NotebookLM, and ChatGPT's "Continue with Google". Removing "Electron" from the user agent wasn't enough. Chromium also sends **Client Hints** headers (`Sec-CH-UA`), which list "Chromium" but not "Google Chrome", so Google detects an embedded browser.
   **Fix:** when a tab navigates to `accounts.google.com`, that navigation is cancelled and the login opens in a small separate window that identifies as **Firefox**: Firefox user agent, Client Hints headers removed. The window stays open across all of Google's login steps (`accounts.google.de/SetSID`, `accounts.youtube.com`, …). It closes when Google sends it back to a non-Google site or to Gemini/NotebookLM, and that return URL is loaded in the original tab. All tabs share one cookie store, so the login carries over.

2. **Two crashes (SIGTRAP)**, both from the same mistake: **changing a page or window while Electron is in the middle of navigating it.** Calling `setUserAgent()` during `did-start-navigation` crashed, and so did `close()` inside a `will-redirect` handler. **Rule:** never do that inside a navigation event; defer it with `setImmediate(() => …)`.

3. **Lost logins after packaging (prevented):** Electron names the data folder after the app. The packaged app is called "AI Hub" but `npm start` runs as "ai-hub", so they would have used different folders. Fixed by pinning the folder with `app.setPath('userData', …)`.

4. **Two copies at once** would corrupt the shared cookie database, so the app has a **single-instance lock**: a second launch just focuses the open window.

5. **Signing:** the app is **ad-hoc signed** (no Apple developer certificate), which is enough for his own Mac. "Hardened runtime" is off, because with ad-hoc signing it can stop the app from launching.

6. **User agent leak (fixed):** the packaged app added `AIHub/0.1.0` to its user agent (Electron adds the app name, without the space), so sites saw an unknown browser. It's now stripped along with `Electron/…`.

7. **Electron 45's clipboard is asynchronous:** `clipboard.readText()`/`writeText()`/`read()`/`write()` return Promises (await them), and `readImage()` no longer exists. Older examples online use the synchronous API; that broke "Check with …" twice.

8. **Detecting the Claude desktop app:** `pgrep` by process name didn't work reliably, and Claude Code has its own lowercase `claude.app` process that a loose match could confuse with it. The app uses macOS's `lsappinfo` with the bundle ID `com.anthropic.claudefordesktop` instead.

---

## Decisions Mert made

- **No native apps as tabs.** It's impossible to embed another app's window on macOS, and running the native apps would bring back their RAM cost. Websites in AI Hub are for chatting; the Claude desktop app opens only for coding.
- **Tab sleep is on** (30 min), even though tabs originally were meant to stay alive forever. The trade-off: a sleeping tab loses any unsent text and needs a few seconds to reload.
- **ChatGPT is the first tab**, because he uses it most.

---

## Not done yet (ideas, rough priority)

1. Test **Insert into chat** and **+ Add selection** on all four AIs. The message box is found by guessing ("lowest visible text field"), which may pick the wrong field on some sites. The fix would be per-site selectors in `SERVICES`.
2. RAM usage per tab indicator (`app.getAppMetrics()`).
3. Split view: two AIs side by side.
4. "Send the same prompt to all AIs".
5. Later, maybe: his own chat client on the AI companies' APIs, where history is truly shared. Downsides: API usage costs extra, and NotebookLM has no simple personal API.

---

## How you can help best

- Explain and teach: concepts, why code works, JavaScript and Electron questions.
- Review code he pastes, and suggest changes as **small, explained diffs** that respect the rules above (especially #1 and #2).
- If a change needs files on his Mac edited, he can paste your suggestion or take it to Claude Code. Tell him which file and function it belongs in.
