# AI Hub

One window with Claude, ChatGPT, Gemini and NotebookLM as tabs that stay alive, plus a shared memory panel.

## Run it (macOS)

1. Install Node.js (LTS) from https://nodejs.org, or run `brew install node`
2. In Terminal:
   ```
   cd path/to/ai-hub
   npm install
   npm start
   ```
3. Log in to each AI once. Logins are saved.

## Install as a real app

```
npm run install-app
```

Builds `AI Hub.app` and copies it to /Applications. Then open it from Spotlight (⌘Space, "AI Hub") or Launchpad, and right-click its Dock icon → Options → Keep in Dock.
After changing the code, run `npm run install-app` again (quit the app first). `npm start` still works for development; both share the same logins and memory.

## Run it (Windows)

1. Install Node.js (LTS) from https://nodejs.org (or `winget install OpenJS.NodeJS.LTS`)
2. In PowerShell:
   ```
   cd path\to\ai-hub
   npm install
   npm start
   ```
3. To install it as an app: `npm run dist:win`, then run `dist\AI Hub Setup 0.1.0.exe`. It installs for your user only (no admin rights), adds a Start menu entry and starts AI Hub. The app isn't code-signed, so SmartScreen may say "Windows protected your PC": click **More info → Run anyway**. To pin it, right-click its taskbar icon → Pin to taskbar.

Everything works the same, with **Ctrl** instead of **⌘**. The menu is the **☰** button at the left of the tab bar. Data folder: `%APPDATA%\ai-hub` (memory.md, settings.json, logins).
Debug logging in PowerShell: `$env:AIHUB_DEBUG=1; npm start`.

## Shortcuts

| Keys | Action |
|---|---|
| ⌘1 to ⌘4 | Switch AI |
| ⌘⇧M | Memory panel |
| ⌘R | Reload current AI |
| ⌘⇧H | Home: send current AI back to its start page |
| ⌘⇧U | Tabs & Memory window (also AI menu → Tabs & Memory…): RAM per tab, sleep timer per tab, Sleep now |
| Right-click selected text | "Check with <other AI>": pastes it into that AI with a request to check it (not sent automatically) |
| ⌘⇧C | Open the Claude desktop app (for Claude Code). Right-click the Code button to quit it |
| ⌘[ | Back |
| ⌥⌘I | DevTools for the current AI |

## Files

| File | Role |
|---|---|
| `main.js` | Main process: window, tabs, memory file, menu |
| `build/icon.png` | App icon (regenerate: `swift build/make-icon.swift`) |
| `preload.js` | Safe bridge between the UI and main |
| `index.html` + `renderer.js` | Tab bar and memory panel |
| `tabs.html` + `tabs.js` | Tabs & Memory window (⌘⇧U) |
| `~/Library/Application Support/ai-hub/memory.md` (Windows: `%APPDATA%\ai-hub\memory.md`) | Your shared memory (plain Markdown) |

To add another AI, add a line to `SERVICES` at the top of `main.js`.

## Saving memory

- **Tab sleep:** a tab you haven't looked at for a while (default 30 min, set per tab in the Tabs & Memory window, ⌘⇧U; "Never" possible) is closed in the background (dimmed in the tab bar). Clicking it reloads the same chat. Test with a short time: `AIHUB_SLEEP_MIN=0.2 npm start` (12 s, overrides all timers).
- **Answer notifications:** when an AI finishes writing in a tab you're not looking at, macOS shows "<AI> finished answering"; click it to open the tab. Turn off in the AI menu → "Notify When an Answer Finishes".
- **RAM numbers** are resident memory, like `ps` shows. They go up and down because macOS compresses memory of idle apps; Activity Monitor's "Memory" column counts compressed memory too, so it shows somewhat more.
- **Code button:** the Claude tab is the web app. The Code button opens the full Claude desktop app only when you need Claude Code; a green dot means it's running. Right-click → Quit Claude App when done (macOS asks once to allow AI Hub to control Claude).
