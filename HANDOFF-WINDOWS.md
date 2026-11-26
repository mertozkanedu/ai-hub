# Handoff: install and test AI Hub on Windows

For a Claude Code session running **on Mert's Windows PC** (Merts-PC). Paste this whole file as the first message.

## Who I am / how to work with me
- Mert, first-year Aerospace Engineering student (Uni Stuttgart). I know some C; I'm new to JavaScript and Electron.
- I want to **understand** what you do: explain why you do each step and define new terms. Now and then, check my understanding with a short question.
- Be direct and precise. Don't oversimplify.
- Ask before you install system-wide software (winget) or change anything outside the project folder.

## What AI Hub is
An Electron desktop app: ChatGPT, Claude, Gemini and NotebookLM as tabs that stay alive in one window, plus a shared memory panel. It was built on macOS. A cloud session (2026-11-26) ported it to Windows without being able to run it on Windows. **Your job is to install it here, run it, and fix whatever breaks.**

- Repo (private): https://github.com/mertozkanedu/ai-hub
- Windows code is on branch **`claude/wizardly-franklin-n8kg8c`** (not on `main` yet)
- After cloning, read `CLAUDE.md` in the repo first. It has the full design notes, including a "Windows port" section.

## Steps
1. **Check the tools.** Run `node -v`, `npm -v` and `git --version`. If any is missing, ask me, then use `winget install OpenJS.NodeJS.LTS` / `winget install Git.Git`. PowerShell must be restarted afterwards so PATH picks the tools up.
2. **Get the code** (into the folder this session is in, unless I say otherwise):
   ```powershell
   git clone https://github.com/mertozkanedu/ai-hub
   cd ai-hub
   git checkout claude/wizardly-franklin-n8kg8c
   ```
   The repo is private: git opens a browser window to sign in to GitHub.
3. **Run from source:** `npm install`, then `npm start`. With step-by-step logs: `$env:AIHUB_DEBUG=1; npm start`.
4. **Build and install:** `npm run dist:win`, then run `dist\AI Hub Setup 0.1.0.exe`. It is a per-user NSIS installer (no admin rights needed) that adds a Start menu entry. It isn't code-signed, so SmartScreen warns: **More info → Run anyway**. Quit the `npm start` copy first: the app has a single-instance lock.

## What to verify (this has never run on Windows)
Ask me to click and report what I see where you can't check something yourself.
1. **Shortcuts without a visible menu bar.** Do Ctrl+1–4 switch tabs? Also check Ctrl+Shift+M (memory panel), Ctrl+Shift+U (Tabs window), Ctrl+R, and Ctrl+C/V inside a chat. This is the biggest risk. If they fail, a fallback is to handle keys in each view's `before-input-event`, but make sure shortcuts don't then fire twice.
2. **Title bar.** Minimize/maximize/close appear at the top right, their colors match the bar in light and dark mode, and the window can be dragged by the tab bar.
3. **☰ button** (top left) opens the menu. File → Exit works.
4. **Google sign-in** (Gemini/NotebookLM, and ChatGPT via "Continue with Google") opens the small "Firefox" sign-in window and returns to the tab.
5. **Code button** (Ctrl+Shift+C): does `%LOCALAPPDATA%\AnthropicClaude\claude.exe` exist? Is the Claude app installed somewhere else (e.g. Microsoft Store → `WindowsApps`)? Check that the green dot follows the app (it means ≥ 3 `claude.exe` processes; see `checkClaudeApp` in `main.js`), and that right-click → Quit works, including the Force Quit dialog.
   Careful: **this session's own Claude Code may itself be a `claude.exe` process or run inside the Claude app.** Don't force-quit Claude while you're running in it. If you are, test the quit path last, or have me test it.
6. **Notifications:** ask in one tab, switch to another, and check that a Windows toast "… finished answering" appears.
7. **Tabs window** (Ctrl+Shift+U): RAM numbers, the Claude app's RAM, and the sleep timers.
8. **Memory panel:** "Insert into chat" and "+ Add selection" on each AI. "Show memory file in Explorer" opens `%APPDATA%\ai-hub`.

## Rules for changes
- Keep **one codebase** for macOS and Windows. Branch with `IS_MAC` / `IS_WIN` (top of `main.js`) only where the OSes really differ. Never break the macOS path.
- Never change a webContents inside its own navigation event; defer the work with `setImmediate`. That pattern crashed Electron before.
- Electron 45's clipboard API is async: always `await` it.
- Commit after each working fix and push to `claude/wizardly-franklin-n8kg8c`. Update the "Windows port" section of `CLAUDE.md` with what you verified or changed: tick off the "To verify" items.
- Explain each fix to me: what broke, why, and what the fix does.
