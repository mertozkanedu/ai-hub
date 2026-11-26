# AI Hub — handoff for Claude Code

## Who I am / how to work with me
- Mert, first-year Aerospace Engineering student (Uni Stuttgart). Learning programming (C at uni); new to JavaScript and Electron.
- I want to **understand** the code, not just receive it: explain the reasoning behind changes, define new concepts, and check my understanding with a short question now and then.
- Be direct and precise. Don't oversimplify.
- Machine: **macOS**.

## Goal
One lightweight desktop app replacing the separate Claude, ChatGPT, Gemini and NotebookLM apps I keep open, which use too much RAM.
1. Every AI is a **tab that stays alive**: switching hides the tab and never reloads it.
2. **Shared memory / history across all AIs.** The chats live on each company's servers, so true shared history isn't possible through the websites. Chosen approach:
   - **A (done):** a local memory file that can be pasted into any AI's message box.
   - **B-lite (done):** select text in any chat → append it to memory with source and date.
   - **C (possible later):** my own chat client on the Claude/OpenAI/Gemini APIs, where history is truly shared. Downside: API usage is paid separately from subscriptions, and NotebookLM has no simple personal API.

**Decided against (2026-11-25): native apps as tabs** (focus/dock Claude.app, ChatGPT.app, Gemini.app from AI Hub). It would bring back their RAM cost, which defeats the goal. Instead: AI Hub (web tabs) for chatting; open the Claude desktop app only when Claude Code needs to change files on the Mac, and quit it afterwards. AI Hub has a **Code button** for this (⌘⇧C): `open -b com.anthropic.claudefordesktop` to start/focus, `lsappinfo` polled every 3 s for the green "running" dot, right-click → quit via `osascript … to quit` (needs the one-time Automation permission).

## Current state: v0.1 runs (Electron 45.5, first run 2026-11-25)
Runs with `npm install && npm start`. Google sign-in (Gemini, NotebookLM, ChatGPT via "Continue with Google") works.
Installed as `/Applications/AI Hub.app` via `npm run install-app` (electron-builder, `--dir` target, arm64, ad-hoc signed, hardenedRuntime off; Info.plist has mic/camera/Bluetooth usage strings).
Not yet tested: Insert into chat / + Add selection on each AI, voice mode.

**Git:** private repo https://github.com/mertozkanedu/ai-hub (branch `main`). Commit and push after each working change.

### Windows port (started 2026-11-26, not yet run on Windows)
Same codebase; `IS_MAC`/`IS_WIN` in `main.js` branch only where the OS differs:
- **Window:** `titleBarStyle: 'hidden'` + `titleBarOverlay` (Windows draws min/max/close at the right of the tab bar; colors follow `nativeTheme`, updated with `setTitleBarOverlay`). `body.win` in index.html reserves 150px on the right. No menu bar → **☰ button** pops up the app menu (`app:menu` IPC). `File → Exit` replaces macOS `appMenu`. Small windows use `autoHideMenuBar`.
- **Labels:** renderer rewrites `⌘` tooltips/tab keys to `Ctrl+`; "Show in Explorer".
- **Code button:** launcher `%LOCALAPPDATA%\AnthropicClaude\claude.exe` (fallback `claude://`). Running = `tasklist` shows **≥ 3 `claude.exe`** processes (the Claude Code CLI is also `claude.exe`, but one process; the Electron app has several). Quit = PowerShell `CloseMainWindow()` on processes whose path is in `AnthropicClaude`/`WindowsApps`, then after 3 s a Force Quit dialog (`Stop-Process`) because Claude may sit in the tray.
- **Notifications** need `app.setAppUserModelId` (`local.ai-hub` packaged, `process.execPath` under `npm start`).
- Firefox sign-in UA uses `Windows NT 10.0; Win64; x64` on Windows.
- **Packaging:** `npm run dist:win` → per-user NSIS installer (`oneClick`, no admin), unsigned (SmartScreen warning).
- **To verify on first Windows run:** Ctrl shortcuts work without a visible menu bar; title bar buttons/colors; Google sign-in; Code button path + running detection; notifications; Claude RAM in Tabs window.

### Files
| File | Role |
|---|---|
| `main.js` | Main process: window, `SERVICES` list, tab views, layout, memory IPC, menu, permissions, user agent |
| `preload.js` | `contextBridge` exposes `window.hub` API to the UI |
| `index.html` + `renderer.js` | Tab bar (top, 44px) and memory side panel (right, 360px) |
| `tabs.html` + `tabs.js` | Tabs & Memory window (⌘⇧U): RAM per tab (`app.getAppMetrics()` + each frame's `osProcessId`), Claude app RAM (`ps` sum), sleep timer per tab, Sleep now |
| `~/Library/Application Support/ai-hub/memory.md` (Win: `%APPDATA%\ai-hub`) | Shared memory (Markdown) |
| `~/Library/Application Support/ai-hub/settings.json` | `{ lastTab, panelOpen, sleepMinutes: { id: minutes, 0 = never } }` (old `sleepTabs: false` is migrated to all-never) |

### Key design decisions (and why)
- **Electron with `WebContentsView`** (not the deprecated `BrowserView` or the discouraged `<webview>` tag). One `BrowserWindow` loads `index.html`; each AI is a child `WebContentsView` placed below the tab bar.
- **Tab switching = `setVisible()`**, never reload → prompts and running answers are kept.
- **Lazy loading:** a view is created the first time its tab is opened.
- **One persistent partition** `persist:ai-hub` for all AIs → logins are saved, and the Google login is shared between Gemini and NotebookLM.
- **User agent stripped of `Electron/…`, `ai-hub/…` and `AIHub/…`** for all AI sites. The packaged app's name appears as `AIHub` (productName without the space); it leaked until 2026-11-25.
- **Debugging the installed app:** `open -a "AI Hub" --args --remote-debugging-port=9333`, then use the DevTools protocol on `http://127.0.0.1:9333/json`. Restart normally afterwards (the port gives local programs control of logged-in tabs).
- **Gemini "diagrams":** Gemini sometimes says "here is a diagram" without generating one (confirmed in Safari, 2026-11-25), so this isn't an AI Hub bug. Gemini's CSP also blocks its own `islands` scripts in AI Hub; that looked harmless. ChatGPT's generated images display fine.
- **Google sign-in in its own "Firefox" window** (`openGoogleLogin`). Google blocked the Chrome-like UA anyway ("This browser or app may not be secure"), because Electron's `Sec-CH-UA` Client Hints lack the "Google Chrome" brand. So: a tab's navigation to `accounts.google.com` is cancelled and opened in a small window whose UA is Firefox (set *before* its first load); `onBeforeSendHeaders` also sends the Firefox UA and strips `sec-ch-ua*` for that host. The window stays open across all Google login hops (`accounts.google.de/SetSID`, `accounts.youtube.com`, …) and closes when Google returns to a non-Google site or one of our apps; that return URL is loaded in the original tab. Shared partition → cookies carry over.
- **Clipboard in Electron 45 is asynchronous** (like the web's `navigator.clipboard`): `read()`, `readText()`, `write([ClipboardItem])`, `writeText()` return Promises and must be awaited; `readImage()`/`readHTML()` etc. no longer exist. Un-awaited `readText()` gives a Promise (looked like `{}`) — that was the real cause of the "Check with" crash, and calling the missing `readImage()` broke it silently afterwards. `saveClipboard()` copies every format into new `ClipboardItem`s; `pasteIntoTab` awaits `writeText` before `webContents.paste()`. Menu clicks that start async work end in `.catch(showError)` so failures show a dialog.
- **Debugging:** `AIHUB_DEBUG=1 npm start` prints `[debug]` step logs (context menu, Check with, paste, clipboard). With `--inspect=9229` the main process exposes `global.__askOtherAI(fromName, toId, text)` to test Check with without the right-click menu.
- **Never change a webContents during its own navigation event.** `setUserAgent()` in `did-start-navigation` and `close()` inside `will-redirect` both crashed Electron (SIGTRAP). Defer such work with `setImmediate`.
- **Popups:** sign-in hosts (`AUTH_HOSTS`) open in-app windows with the same partition; all other links → `shell.openExternal`.
- **Insert into chat:** JavaScript finds the lowest visible `textarea`/`[contenteditable]`, focuses it, then clipboard + `webContents.paste()` (works with ProseMirror/Quill editors and keeps line breaks). The previous clipboard is restored after 600ms. If no box is found, the text is left on the clipboard for a manual ⌘V.
- **macOS:** `titleBarStyle: 'hiddenInset'` (80px left padding for the traffic lights). The Edit menu role is required for ⌘C/⌘V to work. The app quits when its window closes, to free RAM.
- **Data folder pinned** to `~/Library/Application Support/ai-hub` with `app.setPath('userData', …)`: otherwise the packaged app ("AI Hub") and `npm start` ("ai-hub") would use different folders and lose logins/memory.
- **Single-instance lock**: a second launch focuses the first window (two processes can't share one cookie store).
- Permissions allowed: media (voice mode), clipboard, notifications, fullscreen.

### Shortcuts
⌘1–4 switch AI (ChatGPT, Claude, Gemini, NotebookLM) · ⌘⇧M memory panel · ⌘⇧C Claude app (Code) · ⌘⇧U Tabs & Memory · right-click selection → Check with … · ⌘R reload · ⌘⇧H home · ⌘[ back · ⌥⌘I DevTools for the current AI

## Known risks to verify on first run
1. ~~Google sign-in blocked~~ → solved with the Firefox sign-in window (see above). If Google tightens checks: `navigator.userAgentData` still reports "Chromium" in that window.
2. Composer detection may pick the wrong field on some site → add per-service selectors to `SERVICES`.
3. Mic permission for voice mode may need macOS entitlements once the app is packaged.

## Backlog (rough priority)
1. ~~Get v0.1 running~~ (done). Test memory Insert/Add selection on all four AIs.
2. ~~Tab sleep~~ (done, **on** by default at Mert's request; timer **per tab** in the Tabs window, default 30 min, 0 = never). Hidden tabs unused for 30 min get `webContents.close()`d; their URL is kept in `sleptUrl` and reopened on click. Skips the active tab and tabs playing audio. `AIHUB_SLEEP_MIN` env var for testing.
3. ~~RAM per tab~~ (done, in the Tabs window, hidden by default at Mert's request). Numbers are RSS and fluctuate with macOS memory compression.
3b. ~~"Check with <other AI>"~~ (done): right-click menu on selected text (`context-menu` event), pastes via `pasteIntoTab(id, text, tries)` with retries for loading/woken tabs; never auto-sends. The right-click menu also provides Cut/Copy/Paste and link actions.
3c. Global hotkey: built (⌃⌥Space) and **removed again at Mert's request**. Don't re-add.
3e. ~~Answer-finished notifications~~ (done): every 1.5 s `checkAnswers()` asks each open tab whether a visible button labelled "stop" (aria-label/title/data-testid) exists; when it disappears in a tab Mert isn't watching → `Notification`. Menu checkbox `notifyDone`. Visibility via `getClientRects().length` (not `offsetParent`, which is always null for `position: fixed`).
3d. Per-course memory files: explained, **Mert decided against it**.
4. Split view: two AIs side by side.
5. "Send same prompt to all AIs" broadcast.
6. Per-service composer selectors + "Insert selected memory section only".
7. ~~Package as a real `.app` with icon~~ (done: `npm run install-app`).
8. Later: approach C (API-based shared history).
