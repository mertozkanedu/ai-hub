// main.js — the "main process": owns the window, the AI tabs, and the memory file.
// Electron apps have two kinds of processes:
//   • main process (this file, Node.js): windows, menus, files on disk
//   • renderer processes (web pages): the tab bar UI and each AI website
// They talk to each other over IPC (inter-process communication) messages.

const { app, BrowserWindow, WebContentsView, Menu, ipcMain, shell, clipboard, ClipboardItem, session, nativeTheme, dialog, Notification } = require('electron');
const path = require('path');

// ── Platform ──────────────────────────────────────────────────────────────
// process.platform is 'darwin' on macOS and 'win32' on Windows (also on 64-bit Windows).
// The app is the same on both; only the window frame, the Code button and a few labels differ.
const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';
const KEY = IS_MAC ? '⌘' : 'Ctrl+'; // for messages shown to you

// Data folder (logins, memory.md, settings.json): ~/Library/Application Support/ai-hub on macOS,
// %APPDATA%\ai-hub (C:\Users\<you>\AppData\Roaming\ai-hub) on Windows. Electron names it after the app, and the packaged
// app is called "AI Hub" while `npm start` is "ai-hub". Pinning it means both use the same folder.
app.setPath('userData', path.join(app.getPath('appData'), 'ai-hub'));

// Only one copy may run: two processes would fight over the same cookie database.
// A second launch (e.g. Dock while `npm start` is running) just focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.exit(0); // exit() is immediate; quit() would still let 'ready' fire and open a window
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}
const fs = require('fs');
const { execFile, spawn } = require('child_process'); // runs a command-line tool without a shell

// ── Config ────────────────────────────────────────────────────────────────
// Add/remove AIs here. Order = shortcut number (⌘1, ⌘2, … / Ctrl+1, Ctrl+2, … on Windows).
const SERVICES = [
  { id: 'chatgpt',    name: 'ChatGPT',    url: 'https://chatgpt.com/' },
  { id: 'claude',     name: 'Claude',     url: 'https://claude.ai/new' },
  { id: 'gemini',     name: 'Gemini',     url: 'https://gemini.google.com/app' },
  { id: 'notebooklm', name: 'NotebookLM', url: 'https://notebooklm.google.com/' },
];

const TOPBAR_HEIGHT = 44;   // px, must match --topbar in index.html
const PANEL_WIDTH = 360;    // px, must match --panel in index.html
const PARTITION = 'persist:ai-hub'; // "persist:" = cookies/logins are saved to disk

// Sign-in popups we allow to open inside the app (everything else → your normal browser)
const AUTH_HOSTS = [
  'accounts.google.com', 'appleid.apple.com', 'login.microsoftonline.com',
  'login.live.com', 'auth.openai.com', 'auth0.openai.com',
];

// Google refuses sign-in from "Chromium that isn't Chrome" (it checks the Sec-CH-UA headers,
// not just the user-agent string). Firefox sends no such headers, so on Google's login pages
// we present a Firefox user agent. Firefox ships a new version every 4 weeks; we estimate the
// current one from the date (v128 = 9 Jul 2024), minus 1 to stay on a version surely released.
const GOOGLE_LOGIN_HOST = 'accounts.google.com';
const FIREFOX_VERSION = 128 + Math.floor((Date.now() - Date.UTC(2024, 6, 9)) / (28 * 864e5)) - 1;
// The platform part must match the real OS: Google compares it with other signals.
const FIREFOX_PLATFORM = IS_WIN ? 'Windows NT 10.0; Win64; x64' : 'Macintosh; Intel Mac OS X 10.15';
const FIREFOX_UA =
  `Mozilla/5.0 (${FIREFOX_PLATFORM}; rv:${FIREFOX_VERSION}.0) Gecko/20100101 Firefox/${FIREFOX_VERSION}.0`;

// Files live in the data folder (see app.setPath above)
const memoryFile = () => path.join(app.getPath('userData'), 'memory.md');
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

const MEMORY_TEMPLATE = `# Shared memory
Facts about me and what I'm working on. Gets inserted into whichever AI is open.

## About me
-

## Current projects
-

## Saved snippets
`;

const INSERT_PREFIX =
  'Here is shared context about me and my current work, from my personal notes. ' +
  'Use it for this conversation:\n\n';

// ── State ─────────────────────────────────────────────────────────────────
let win = null;
const views = {};      // id → WebContentsView (created lazily, on first open)
let activeId = null;
let panelOpen = false;
let sleepMinutes = {};   // id → minutes a hidden tab may stay unused before it sleeps (0 = never)
let codeRunning = false;  // is the Claude desktop app (for Claude Code) running right now?
let notifyDone = true;    // "Notify When an Answer Finishes" menu checkbox

// ── Small helpers ─────────────────────────────────────────────────────────
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function saveSettings() {
  fs.writeFileSync(settingsFile(), JSON.stringify({ lastTab: activeId, panelOpen, sleepMinutes, notifyDone }, null, 2));
}
function readMemory() {
  if (!fs.existsSync(memoryFile())) fs.writeFileSync(memoryFile(), MEMORY_TEMPLATE);
  return fs.readFileSync(memoryFile(), 'utf8');
}
// Step-by-step logging for troubleshooting: `AIHUB_DEBUG=1 npm start` prints it in Terminal.
const debug = (...args) => { if (process.env.AIHUB_DEBUG) console.log('[debug]', ...args); };
// For menu clicks that start async work: show a failure instead of failing silently.
const showError = (err) => { console.error(err); dialog.showMessageBox(win, { type: 'error', message: 'Something went wrong', detail: String(err?.message || err) }); };
// Debug only: log every Ctrl/⌘ key combination a page receives, before the page itself sees it.
// Shows whether a shortcut that "does nothing" reaches AI Hub at all.
const logShortcutKeys = (wc, where) => {
  if (!process.env.AIHUB_DEBUG) return;
  wc.on('before-input-event', (_e, i) => {
    if (i.type === 'keyDown' && (i.control || i.meta)) debug('key in', where, '|', [i.control && 'Ctrl', i.meta && 'Meta', i.alt && 'Alt', i.shift && 'Shift', i.key].filter(Boolean).join('+'), `(code ${i.code})`);
  });
};
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
// Windows only: small windows (sign-in, Tabs) would otherwise show the app's menu bar.
const SMALL_WINDOW = IS_MAC ? {} : { autoHideMenuBar: true };
const isAuthUrl = (url) => AUTH_HOSTS.some((h) => hostOf(url) === h || hostOf(url).endsWith('.' + h));
const sendState = () => win?.webContents.send('state', {
  activeId, panelOpen, codeRunning, asleep: Object.keys(sleptUrl),
});

// ── Google sign-in window ────────────────────────────────────────────────
// Changing a page's user agent *while it is navigating* crashes Chromium, so we never do that.
// Instead, Google's login runs in its own window whose UA is set before its first page load.
// When Google sends the window back to the AI site (end of login), we close the window and load
// that return URL in the original tab. Both share PARTITION, so the login cookies carry over.
// Google's login hops across several Google hosts before it is finished (accounts.google.com,
// accounts.google.de/SetSID to set country cookies, accounts.youtube.com, …). All of those are
// "still logging in". Login is done when Google sends us to a non-Google site (auth.openai.com,
// chatgpt.com) or to one of our own Google apps (gemini.google.com, notebooklm.google.com).
const APP_HOSTS = SERVICES.map((s) => hostOf(s.url));
const isGoogleLoginStep = (url) => {
  const h = hostOf(url);
  return /(^|\.)(google\.[a-z.]+|youtube\.com)$/.test(h) && !APP_HOSTS.includes(h);
};

function openGoogleLogin(tabWc, url) {
  const login = new BrowserWindow({
    width: 520, height: 720, parent: win, title: 'Sign in with Google', ...SMALL_WINDOW,
    webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true },
  });
  login.webContents.setUserAgent(FIREFOX_UA); // safe: nothing is loading yet

  let done = false;
  const backToTab = (e) => {
    if (done || !e.isMainFrame || isGoogleLoginStep(e.url)) return; // still inside Google login
    done = true;
    e.preventDefault(); // don't show the AI site in the small window
    // Never destroy a window *inside* its own navigation event: Electron is still using it, and
    // closing it here crashes the app. setImmediate runs our code right after this event finishes.
    setImmediate(() => {
      tabWc.loadURL(e.url).catch(() => {}); // finish the login in the real tab
      if (!login.isDestroyed()) login.close();
    });
  };
  login.webContents.on('will-navigate', backToTab); // page-initiated navigation (JS, links, forms)
  login.webContents.on('will-redirect', backToTab); // server redirects (HTTP 302)
  login.loadURL(url).catch(() => {});
}

// ── Tabs ──────────────────────────────────────────────────────────────────
function createView(service, url = service.url) {
  const view = new WebContentsView({
    webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true },
  });
  const wc = view.webContents;

  // Links that try to open a new window: sign-in popups stay in-app, the rest go to your browser.
  wc.setWindowOpenHandler(({ url }) => {
    if (isAuthUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { width: 520, height: 720, ...SMALL_WINDOW, webPreferences: { partition: PARTITION } },
      };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // The tab wants to go to Google's login page → cancel that, and use the sign-in window instead.
  // 'will-navigate' = the page navigates itself (you click "Sign in");
  // 'will-redirect' = a server redirects there (e.g. auth.openai.com → accounts.google.com).
  // isMainFrame matters: Google pages also load accounts.google.com in hidden iframes; leave those alone.
  const toGoogleLogin = (e) => {
    if (e.isMainFrame && hostOf(e.url) === GOOGLE_LOGIN_HOST) {
      e.preventDefault();
      setImmediate(() => openGoogleLogin(wc, e.url)); // same rule: act after the event, not inside it
    }
  };
  wc.on('will-navigate', toGoogleLogin);
  wc.on('will-redirect', toGoogleLogin);
  logShortcutKeys(wc, service.id);
  if (!IS_MAC) wc.on('before-input-event', runAppShortcut);

  // Right-click menu. Web pages in Electron get none by default, so we build one:
  // "Check with <other AI>" for selected text, plus the usual Copy/Paste and link actions.
  // `params` describes what was right-clicked (selected text, editable field, link…).
  wc.on('context-menu', (_e, params) => {
    const items = [];
    const selected = params.selectionText.trim();
    debug('right-click in', service.id, '| selected chars:', selected.length, '| editable:', params.isEditable);
    if (selected) {
      for (const other of SERVICES.filter((s) => s.id !== service.id)) {
        items.push({ label: `Check with ${other.name}`, click: () => askOtherAI(service.name, other.id, selected).catch(showError) });
      }
      items.push({ type: 'separator' });
    }
    if (params.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    else if (selected) items.push({ role: 'copy' });
    if (params.linkURL) {
      items.push({ type: 'separator' },
        { label: 'Open Link in Browser', click: () => shell.openExternal(params.linkURL) },
        { label: 'Copy Link', click: () => clipboard.writeText(params.linkURL) });
    }
    debug('menu items:', items.map((i) => i.label || i.role || '—').join(', '));
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });

  wc.loadURL(url);
  win.contentView.addChildView(view);
  views[service.id] = view;
  return view;
}

// Every AI view sits below the tab bar; it gets narrower when the memory panel is open.
function layout() {
  if (!win) return;
  const [w, h] = win.getContentSize();
  const bounds = {
    x: 0,
    y: TOPBAR_HEIGHT,
    width: w - (panelOpen ? PANEL_WIDTH : 0),
    height: h - TOPBAR_HEIGHT,
  };
  for (const v of Object.values(views)) v.setBounds(bounds);
}

// Switching only hides/shows views — nothing reloads, so half-typed prompts survive.
function switchTo(id) {
  const service = SERVICES.find((s) => s.id === id);
  if (!service) return;
  if (activeId && activeId !== id) lastUsed[activeId] = Date.now(); // the tab we leave starts its idle clock
  // A sleeping tab wakes up on the page it was on (e.g. the same chat), not on the start page.
  const view = views[id] || createView(service, sleptUrl[id]);
  delete sleptUrl[id];
  for (const [vid, v] of Object.entries(views)) v.setVisible(vid === id);
  activeId = id;
  layout();
  view.webContents.focus();
  sendState();
  saveSettings();
}

function setPanel(open) {
  debug('memory panel →', open ? 'open' : 'closed');
  panelOpen = open;
  layout();
  sendState();
  saveSettings();
}

// ── Memory actions ────────────────────────────────────────────────────────
// Runs inside the AI page: finds the message box (usually the lowest text field on screen) and focuses it.
const FOCUS_COMPOSER_JS = `(() => {
  const candidates = [...document.querySelectorAll('textarea, [contenteditable="true"]')]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 50 && r.height > 10 && getComputedStyle(el).visibility !== 'hidden';
    })
    .sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
  const el = candidates[0];
  if (!el) return false;
  el.focus();
  if (el.isContentEditable) { const s = getSelection(); s.selectAllChildren(el); s.collapseToEnd(); }
  else { el.selectionStart = el.selectionEnd = el.value.length; }
  return true;
})()`;

// Save and restore the clipboard around our paste. Electron 45 made the clipboard ASYNCHRONOUS
// (like the web's navigator.clipboard): read(), readText(), write() and writeText() return Promises,
// so they must be awaited. (Older Electron, and most tutorials, use synchronous readText()/readImage();
// readImage() no longer exists, and an un-awaited readText() gives a Promise, which looks like {}.)
// We copy every format that's on the clipboard (text, rich text, image, …) so it can be put back exactly.
async function saveClipboard() {
  try {
    const items = await clipboard.read();
    const copies = [];
    for (const item of items) {
      const data = {};
      for (const type of item.types) data[type] = await item.getType(type).catch(() => undefined);
      for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
      if (Object.keys(data).length) copies.push(new ClipboardItem(data));
    }
    return copies;
  } catch (err) {
    debug('could not save the clipboard:', err.message);
    return null; // null = unknown: leave the clipboard alone afterwards
  }
}
async function restoreClipboard(saved) {
  if (saved === null) return;
  try {
    if (saved.length) await clipboard.write(saved); else clipboard.clear();
  } catch (err) {
    console.warn('Could not restore the clipboard:', err.message); // never crash the app over this
  }
}

// Pastes `text` into a tab's message box (used by memory Insert and by "Check with …").
// `tries`: how often to look for the message box, 0.5 s apart. A tab that was just opened or woken
// from sleep needs a few seconds before the site has drawn its message box.
async function pasteIntoTab(id, text, tries = 1) {
  const view = views[id];
  if (!view) return { ok: false, message: 'No AI tab is open.' };
  const wc = view.webContents;

  wc.focus();
  let found = false;
  for (let i = 0; i < tries && !found; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 500));
    found = await wc.executeJavaScript(FOCUS_COMPOSER_JS, true).catch((err) => { debug('focus script error:', err.message); return false; });
  }
  debug('paste into', id, '| message box found:', found, '| url:', wc.getURL().slice(0, 60));
  const saved = await saveClipboard();
  await clipboard.writeText(text); // wait until it's really on the clipboard, or paste() would paste the old content
  debug('clipboard saved:', saved?.map((i) => i.types.join('+')), '| now holds our text:', (await clipboard.readText()) === text);

  if (!found) {
    return { ok: false, message: `Couldn't find the message box. It's on your clipboard: click into the chat and press ${KEY}V.` };
  }
  // Pasting (instead of simulated typing) works with every site's editor and keeps line breaks.
  wc.paste();
  setTimeout(() => restoreClipboard(saved).then(() => debug('clipboard restored')), 600); // put your old clipboard back
  return { ok: true, message: 'Inserted. Review it, then write your question and send.' };
}

const insertIntoActive = (memory) => pasteIntoTab(activeId, INSERT_PREFIX + memory.trim() + '\n\n---\n\n');

// "Check with <AI>": switch to that tab and paste the selected answer with a request to check it.
// It is NOT sent automatically: you can add a question first, then press Enter yourself.
async function askOtherAI(fromName, toId, selected) {
  debug('Check with: from', fromName, 'to', toId, '| chars:', selected.length);
  switchTo(toId);
  const text = `Check this answer from ${fromName}. Is it correct? Point out any mistakes:\n\n"""\n${selected}\n"""\n`;
  const result = await pasteIntoTab(toId, text, 20); // up to 10 s, in case the tab is still loading
  debug('Check with result:', JSON.stringify(result));
  if (!result.ok) dialog.showMessageBox(win, { message: result.message });
}

async function grabSelection() {
  const view = views[activeId];
  if (!view) return { text: '' };
  const text = await view.webContents
    .executeJavaScript('window.getSelection().toString()')
    .catch(() => '');
  const source = SERVICES.find((s) => s.id === activeId)?.name ?? 'AI';
  const date = new Date().toISOString().slice(0, 10);
  return { text, source, date };
}

// ── Tab sleep ─────────────────────────────────────────────────────────────
// A hidden tab still runs its own renderer process (≈150–500 MB each). After SLEEP_AFTER_MS without
// being shown, we close that page completely, which frees the process. We remember its URL, so
// clicking the tab reloads the same chat. Costs: a few seconds of loading, and an unsent prompt is lost.
// Each tab has its own timer, set in the Tabs window (⌘⇧U); 0 means "never sleep".
// AIHUB_SLEEP_MIN overrides all timers for testing, e.g. `AIHUB_SLEEP_MIN=0.2 npm start` (12 s).
const DEFAULT_SLEEP_MIN = 30;
const TEST_SLEEP_MIN = process.env.AIHUB_SLEEP_MIN ? Number(process.env.AIHUB_SLEEP_MIN) : null;
const SLEEP_CHECK_MS = TEST_SLEEP_MIN ? Math.min(60 * 1000, (TEST_SLEEP_MIN * 60 * 1000) / 2) : 60 * 1000;
const sleepMinutesFor = (id) => TEST_SLEEP_MIN ?? sleepMinutes[id] ?? DEFAULT_SLEEP_MIN;
const lastUsed = {}; // id → time (ms) the tab was last hidden
const sleptUrl = {}; // id → URL to reopen when a sleeping tab wakes

function sleepTab(id) {
  const view = views[id];
  if (!view || id === activeId) return;                    // never the tab you're looking at
  sleptUrl[id] = view.webContents.getURL();
  win.contentView.removeChildView(view);
  view.webContents.close();                                 // ends the page's process → RAM is freed
  delete views[id];
  sendState();
}

function sleepUnusedTabs() {
  if (!win) return;
  const now = Date.now();
  for (const [id, view] of Object.entries(views)) {
    const minutes = sleepMinutesFor(id);
    if (!minutes || id === activeId) continue;
    if (now - (lastUsed[id] ?? now) < minutes * 60 * 1000) continue;
    if (view.webContents.isCurrentlyAudible()) continue;   // voice mode / read-aloud still playing
    sleepTab(id);
  }
}

// ── Tabs window (⌘⇧U): RAM per tab and sleep timers, hidden until you open it ──
// app.getAppMetrics() lists every process of AI Hub with its memory use (in KB).
// A tab can use several processes (embedded frames from other sites run separately), and two
// tabs of the same site can share one process; shared processes are marked, not double-counted.
function tabInfo() {
  const metrics = app.getAppMetrics();
  const kbOf = (pid) => metrics.find((m) => m.pid === pid)?.memory.workingSetSize ?? 0;
  const owner = {}; // pid → first tab that uses it
  const tabs = SERVICES.map((s) => {
    const view = views[s.id];
    let kb = 0, shared = false;
    if (view) {
      const pids = new Set(view.webContents.mainFrame.framesInSubtree.map((f) => f.osProcessId));
      for (const pid of pids) {
        if (owner[pid]) { shared = true; continue; }
        owner[pid] = s.id;
        kb += kbOf(pid);
      }
    }
    const state = s.id === activeId ? 'active' : view ? 'open' : sleptUrl[s.id] ? 'asleep' : 'not opened';
    return { id: s.id, name: s.name, state, mb: Math.round(kb / 1024), shared, sleepMinutes: sleepMinutesFor(s.id) };
  });
  const totalMb = Math.round(metrics.reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024);
  return { tabs, totalMb, testMode: TEST_SLEEP_MIN !== null };
}

let tabsWin = null;
function openTabsWindow() {
  if (tabsWin) { tabsWin.focus(); return; }
  tabsWin = new BrowserWindow({
    width: 520, height: 330, minWidth: 420, minHeight: 260, title: 'Tabs & Memory', ...SMALL_WINDOW,
    backgroundColor: windowBackground(),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  tabsWin.loadFile('tabs.html');
  tabsWin.on('closed', () => { tabsWin = null; });
}

// ── "Answer finished" notifications ───────────────────────────────────────
// While an AI is writing, its page shows a Stop button ("Stop response", "Stop streaming"…).
// Every 1.5 s we ask each open tab whether such a button is visible. When it disappears in a tab
// you're not looking at (or while AI Hub isn't in front), a system notification tells you.
const IS_WRITING_JS = `[...document.querySelectorAll('button')].some((b) => {
  const label = [b.getAttribute('aria-label'), b.title, b.dataset.testid].join(' ');
  return /\\bstop\\b/i.test(label) && b.getClientRects().length > 0; // no boxes = not displayed (display:none)
})`;
const writing = {}; // id → was the tab writing at the last check?

async function checkAnswers() {
  for (const [id, view] of Object.entries(views)) {
    const now = await view.webContents.executeJavaScript(IS_WRITING_JS, true).catch(() => false);
    const finished = writing[id] && !now;
    writing[id] = now;
    const youAreWatching = id === activeId && win?.isFocused();
    if (finished && notifyDone && !youAreWatching && Notification.isSupported()) {
      const name = SERVICES.find((s) => s.id === id)?.name ?? 'AI';
      const note = new Notification({ title: `${name} finished answering`, body: 'Click to open it in AI Hub.', silent: false });
      note.on('click', () => { app.focus({ steal: true }); win?.show(); switchTo(id); });
      note.show();
      console.log(`[notify] ${name} finished answering`); // visible when started from Terminal
    }
  }
}

// ── Claude Code = the Claude desktop app, opened only when you need it ───────
// The Claude tab stays the light web app. The "Code" button starts or shows the desktop app
// (it has Claude Code), and can quit it again so it stops using RAM.
// The same four jobs (is it running? how much RAM? open it, quit it) need different tools per OS.
const CLAUDE_APP_ID = 'com.anthropic.claudefordesktop'; // macOS: the app's bundle identifier

// Windows: Claude comes in two forms.
//  • Microsoft Store (MSIX) version: installed under C:\Program Files\WindowsApps\Claude_<version>_…,
//    package name "Claude_…". Opened via its claude:// link type.
//  • Classic installer: %LOCALAPPDATA%\AnthropicClaude. The claude.exe directly in that folder is a
//    small launcher that starts the newest app-<version>\claude.exe.
// Problem: the Claude Code *command-line tool* is also called claude.exe (and the Claude app itself
// runs Claude Code sessions as extra claude.exe processes). How we tell them apart:
//  • Store version (every 3 s): `tasklist /APPS` lists only processes that belong to Store apps, with
//    their package name. CLI processes never appear there. Any process of package Claude_… = running.
//  • Classic version (every 3 s): tasklist can't show paths, so we count. The desktop app is Electron
//    and always runs several processes (main, GPU, renderers…); the CLI is one per terminal. ≥ 3 = app.
//  • exact (only when quitting): PowerShell can read each process's file path.
const CLAUDE_WIN_DIR = path.join(process.env.LOCALAPPDATA || '', 'AnthropicClaude');
const CLAUDE_WIN_MIN_PROCESSES = 3;
// PowerShell filter: claude.exe processes that belong to the desktop app (installer or Store version).
const PS_CLAUDE_APP = `Get-Process claude -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*\\AnthropicClaude\\*' -or $_.Path -like '*\\WindowsApps\\*' }`;
const powershell = (script, done) =>
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }, done);

// Windows: `tasklist` (built in) lists processes. /FO CSV /NH = comma-separated, no header line.
// RAM cells look like "123,456 K"; the thousands separator depends on the language of Windows,
// so we keep only the digits.
const kbOfCell = (cell) => parseInt(String(cell).replace(/\D/g, ''), 10) || 0;
const tasklist = (args) => new Promise((resolve) =>
  execFile('tasklist', [...args, '/FI', 'IMAGENAME eq claude.exe', '/FO', 'CSV', '/NH'], { windowsHide: true },
    (_err, out) => resolve(String(out).split(/\r?\n/).filter((l) => /^"claude\.exe/i.test(l)).map((l) => l.slice(1, -1).split('","')))));

// Resolves to { running, kb: [RAM of each desktop-app process in KB] }.
async function claudeWinProcesses() {
  // Store version. With /APPS a row is: "claude.exe (Claude)","55012","330,232 K","Claude_6.6395.0.0_x64__…"
  const store = (await tasklist(['/APPS'])).filter((cells) => /^Claude_/i.test(cells[3] || ''));
  if (store.length) return { running: true, kb: store.map((cells) => kbOfCell(cells[2])) };
  // Classic version. A row is: "claude.exe","1234","Console","1","123,456 K". Only count when that
  // version is installed at all; otherwise a few Claude Code terminals would look like the app.
  if (!fs.existsSync(path.join(CLAUDE_WIN_DIR, 'claude.exe'))) return { running: false, kb: [] };
  const kb = (await tasklist([])).map((cells) => kbOfCell(cells[4]));
  return { running: kb.length >= CLAUDE_WIN_MIN_PROCESSES, kb };
}

function checkClaudeApp() {
  const update = (running) => { if (running !== codeRunning) { codeRunning = running; sendState(); } };
  if (IS_WIN) {
    claudeWinProcesses().then(({ running }) => update(running));
  } else if (IS_MAC) {
    // lsappinfo (built into macOS) lists running apps by bundle ID; its output has "pid = 1234" if running.
    execFile('lsappinfo', ['info', '-only', 'pid', '-app', CLAUDE_APP_ID], (_err, out) => update(/pid\s*=\s*\d+/.test(String(out))));
  }
}

// RAM of the Claude desktop app (all its processes), for comparison in the Tabs window.
function claudeAppMb() {
  if (IS_WIN) {
    return claudeWinProcesses().then(({ running, kb }) => (running ? Math.round(kb.reduce((a, b) => a + b, 0) / 1024) : null));
  }
  // macOS: `ps` prints each process's resident memory (RSS, in KB) and path; we add up those inside Claude.app.
  return new Promise((resolve) => {
    execFile('ps', ['-axo', 'rss=,comm='], (_err, out) => {
      const kb = String(out).split('\n')
        .filter((line) => line.includes('/Claude.app/'))
        .reduce((sum, line) => sum + (parseInt(line, 10) || 0), 0);
      resolve(codeRunning ? Math.round(kb / 1024) : null);
    });
  });
}

// Start the app, or bring it to the front if it's already running.
function openClaudeApp() {
  const recheck = () => setTimeout(checkClaudeApp, 1500);
  if (IS_MAC) {
    execFile('open', ['-b', CLAUDE_APP_ID], recheck); // = what clicking the app in the Dock does
    return;
  }
  // Windows: run the launcher. A second start of an already running Claude just shows its window.
  // detached + unref(): Claude becomes its own independent process, so it keeps running if AI Hub quits.
  const launcher = path.join(CLAUDE_WIN_DIR, 'claude.exe');
  if (fs.existsSync(launcher)) {
    spawn(launcher, [], { detached: true, stdio: 'ignore' }).unref();
    recheck();
    return;
  }
  // Not found there (e.g. the Microsoft Store version, which registers claude://): ask Windows to open Claude's own link type.
  shell.openExternal('claude://').then(recheck).catch(() => dialog.showMessageBox(win, {
    type: 'info', message: 'Claude desktop app not found',
    detail: `Looked in ${CLAUDE_WIN_DIR}. Install it from claude.ai/download.`,
  }));
}

// Ask the app to quit normally (macOS: like ⌘Q in it; asks you once to allow AI Hub to control Claude).
function quitClaudeApp() {
  const recheck = () => setTimeout(checkClaudeApp, 1500);
  if (IS_MAC) {
    execFile('osascript', ['-e', `tell application id "${CLAUDE_APP_ID}" to quit`], recheck);
    return;
  }
  // Windows has no "quit this app" message. CloseMainWindow() = clicking its ✕, which is polite
  // (Claude can save its state), but Claude may only hide in the system tray. So we check again
  // after 3 s and offer to end its processes for good (Stop-Process = Task Manager's "End task").
  powershell(`${PS_CLAUDE_APP} | ForEach-Object { [void]$_.CloseMainWindow() }`, () => {
    setTimeout(async () => {
      const { running } = await claudeWinProcesses();
      if (!running) { checkClaudeApp(); return; }
      const { response } = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['Force Quit', 'Leave Running'], defaultId: 0, cancelId: 1,
        message: 'Claude is still running',
        detail: 'It probably went to the system tray. Force quit ends it completely (a running Claude Code task would stop).',
      });
      if (response === 0) powershell(`${PS_CLAUDE_APP} | Stop-Process -Force`, recheck);
      else checkClaudeApp();
    }, 3000);
  });
}
function showCodeMenu() {
  Menu.buildFromTemplate([
    { label: codeRunning ? 'Show Claude App' : 'Open Claude App', click: openClaudeApp },
    { label: 'Quit Claude App', enabled: codeRunning, click: quitClaudeApp },
  ]).popup({ window: win });
}

// ── IPC: messages from the tab bar / memory panel (renderer.js via preload.js) ──
ipcMain.handle('init', () => ({
  platform: process.platform,
  services: SERVICES.map(({ id, name }) => ({ id, name })),
  activeId,
  panelOpen,
  codeRunning,
  asleep: Object.keys(sleptUrl),
  memory: readMemory(),
}));
ipcMain.on('code:open', () => openClaudeApp());
ipcMain.handle('tabs:info', async () => ({ ...tabInfo(), claudeAppMb: await claudeAppMb() }));
ipcMain.on('tabs:setSleep', (_e, id, minutes) => { sleepMinutes[id] = Math.max(0, Number(minutes) || 0); saveSettings(); });
ipcMain.on('tabs:sleepNow', (_e, id) => sleepTab(id));
ipcMain.on('code:menu', () => showCodeMenu());
ipcMain.on('app:menu', () => Menu.getApplicationMenu()?.popup({ window: win })); // Windows ☰ button
ipcMain.on('switch', (_e, id) => switchTo(id));
ipcMain.on('panel', (_e, open) => setPanel(Boolean(open)));
ipcMain.handle('memory:save', (_e, text) => { fs.writeFileSync(memoryFile(), String(text)); return true; });
ipcMain.handle('memory:insert', (_e, text) => insertIntoActive(String(text)));
ipcMain.handle('memory:grab', () => grabSelection());
ipcMain.on('memory:reveal', () => shell.showItemInFolder(memoryFile()));

// ── Menu (also gives you ⌘C/⌘V — on macOS those only work if an Edit menu exists) ──
// On macOS it sits at the top of the screen. On Windows the window has no menu bar (the tab bar
// replaces the title bar), so the ☰ button in the tab bar opens the same menu as a popup.
// The shortcuts (accelerators) work either way. CmdOrCtrl = ⌘ on macOS, Ctrl on Windows.
function buildMenu() {
  const active = () => views[activeId]?.webContents;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    // 'appMenu' (About, Hide, Quit…) only exists on macOS; Windows gets a File menu with Exit.
    IS_MAC ? { role: 'appMenu' } : { label: 'File', submenu: [{ role: 'quit' }] },
    { role: 'editMenu' },
    {
      label: 'AI',
      submenu: [
        ...SERVICES.map((s, i) => ({
          label: s.name, accelerator: `CmdOrCtrl+${i + 1}`, click: () => switchTo(s.id),
        })),
        { type: 'separator' },
        { label: 'Toggle Memory Panel', accelerator: 'CmdOrCtrl+Shift+M', click: () => setPanel(!panelOpen) },
        { label: 'Open Claude App (Code)', accelerator: 'CmdOrCtrl+Shift+C', click: openClaudeApp },
        { label: 'Quit Claude App', click: quitClaudeApp },
        { label: 'Tabs & Memory…', accelerator: 'CmdOrCtrl+Shift+U', click: openTabsWindow },
        {
          label: 'Notify When an Answer Finishes', type: 'checkbox', checked: notifyDone,
          click: (item) => { notifyDone = item.checked; saveSettings(); },
        },
        { label: 'Reload Current AI', accelerator: 'CmdOrCtrl+R', click: () => active()?.reload() },
        {
          // If a tab drifted to another site, load its own start address from SERVICES again.
          label: 'Home (Current AI)', accelerator: 'CmdOrCtrl+Shift+H',
          click: () => { const s = SERVICES.find((x) => x.id === activeId); if (s) active()?.loadURL(s.url).catch(() => {}); },
        },
        {
          label: 'Back', accelerator: 'CmdOrCtrl+[',
          click: () => { const wc = active(); if (wc?.navigationHistory?.canGoBack()) wc.navigationHistory.goBack(); },
        },
        { type: 'separator' },
        { label: 'Developer Tools (current AI)', accelerator: 'Alt+CmdOrCtrl+I', click: () => active()?.toggleDevTools() },
        { label: 'Developer Tools (tab bar)', click: () => win?.webContents.toggleDevTools() },
      ],
    },
    { role: 'windowMenu' },
  ]));
}

// ── App shortcuts inside the AI pages (Windows) ─────────────────────────────
// On Windows, Electron gives a key press to the web page FIRST; the menu's accelerator only runs if
// the page didn't claim the key with preventDefault(). Gemini claims Ctrl+Shift+M, so our memory
// shortcut silently did nothing there. (macOS is the other way round: menu key equivalents run
// before the page, so it never happened on the Mac.)
// Fix: 'before-input-event' fires before the page sees the key. If the key is one of our menu
// shortcuts, we run that menu item ourselves and call preventDefault(), which hides the key from
// the page AND cancels the menu accelerator, so a shortcut can never fire twice.
// The shortcut list is read from the menu itself, so buildMenu() stays the only place to define them.

// 'CmdOrCtrl+Shift+M' → { ctrl: true, shift: true, alt: false, key: 'm' }
function parseAccelerator(acc) {
  const parts = acc.split('+');
  const key = parts.pop().toLowerCase();
  const mods = parts.map((p) => p.toLowerCase());
  return {
    ctrl: mods.some((m) => ['cmdorctrl', 'commandorcontrol', 'ctrl', 'control'].includes(m)),
    shift: mods.includes('shift'),
    alt: mods.includes('alt'),
    key,
  };
}

// Keys are compared by physical position (input.code: 'KeyM', 'Digit1', 'BracketLeft'), like the menu
// itself does on Windows. input.key (the character) depends on the keyboard layout: on Turkish Q the
// key where US keyboards have '[' types 'ğ' (the menu even shows "Ctrl+ğ" for Back), and with
// Ctrl+Alt (= AltGr on Turkish/German layouts) letters can produce other characters.
const PUNCTUATION_CODES = { '[': 'BracketLeft', ']': 'BracketRight' };
const keyMatches = (input, key) =>
  /^[a-z]$/.test(key) ? input.code === `Key${key.toUpperCase()}`
    : /^[0-9]$/.test(key) ? input.code === `Digit${key}`
      : PUNCTUATION_CODES[key] ? input.code === PUNCTUATION_CODES[key]
        : input.key.toLowerCase() === key;

// All menu items with our own accelerator and click handler (not roles like Copy/Paste: the page handles those).
function shortcutItems(menu = Menu.getApplicationMenu()) {
  const out = [];
  for (const item of menu?.items ?? []) {
    if (item.submenu) out.push(...shortcutItems(item.submenu));
    else if (item.accelerator && !item.role && item.enabled) out.push(item);
  }
  return out;
}

function runAppShortcut(event, input) {
  if (input.type !== 'keyDown' || !input.control) return; // all our shortcuts use Ctrl
  const item = shortcutItems().find((it) => {
    const a = parseAccelerator(it.accelerator);
    return a.ctrl && a.shift === input.shift && a.alt === input.alt && keyMatches(input, a.key);
  });
  if (!item) return; // not ours: the page gets the key as usual
  event.preventDefault();
  if (input.isAutoRepeat) return; // holding the keys down shouldn't toggle the panel back and forth
  debug('app shortcut', item.accelerator, '→', item.label);
  item.click(); // runs the item's click handler (and flips it, if it's a checkbox)
}

// Must match --bg in index.html for each theme. shouldUseDarkColors = is the system in dark mode right now.
const windowBackground = () => (nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#ffffff');
// Windows: the minimize/maximize/close buttons are drawn by Windows on top of our tab bar
// ("title bar overlay"). Their background must match --bar, their symbols --text.
const titleBarOverlay = () => (nativeTheme.shouldUseDarkColors
  ? { color: '#2c2c2e', symbolColor: '#f2f2f7', height: TOPBAR_HEIGHT - 1 }   // -1: keep the bar's bottom line visible
  : { color: '#f2f2f4', symbolColor: '#1c1c1e', height: TOPBAR_HEIGHT - 1 });

// ── Startup ───────────────────────────────────────────────────────────────
function createWindow() {
  win = new BrowserWindow({
    width: 1300,
    height: 850,
    minWidth: 700,
    minHeight: 500,
    // macOS: 'hiddenInset' = the traffic lights sit inside our tab bar.
    // Windows: 'hidden' removes the title bar; titleBarOverlay puts the window buttons back, top right.
    titleBarStyle: IS_MAC ? 'hiddenInset' : 'hidden',
    ...(IS_MAC ? {} : { titleBarOverlay: titleBarOverlay() }),
    backgroundColor: windowBackground(), // what shows before index.html has drawn
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  win.loadFile('index.html');
  logShortcutKeys(win.webContents, 'tab bar');
  // nativeTheme 'updated' fires when the system switches light/dark (e.g. your sunset schedule).
  const onTheme = () => {
    win?.setBackgroundColor(windowBackground());
    if (!IS_MAC) win?.setTitleBarOverlay(titleBarOverlay());
  };
  nativeTheme.on('updated', onTheme);
  win.on('closed', () => nativeTheme.off('updated', onTheme));
  win.on('resize', layout);
  win.on('closed', () => {
    win = null;
    for (const k of Object.keys(views)) delete views[k];
    tabsWin?.close(); // otherwise the app keeps running (and using RAM) for the Tabs window alone
  });

  const settings = readJSON(settingsFile(), {});
  panelOpen = Boolean(settings.panelOpen);
  win.webContents.once('did-finish-load', () => switchTo(settings.lastTab || SERVICES[0].id));
}

// Windows only shows notifications for an app with an "App User Model ID". The installed app uses
// its appId from package.json; under `npm start` Electron's own path is the documented choice.
if (IS_WIN) app.setAppUserModelId(app.isPackaged ? 'local.ai-hub' : process.execPath);

app.whenReady().then(() => {
  // Look like normal Chrome. Google refuses sign-in from browsers that announce "Electron".
  // Electron adds "<app name>/<version>": "ai-hub/0.1.0" under `npm start`, but "AIHub/0.1.0" in the
  // packaged app (productName "AI Hub" without the space). Remove every form, plus "Electron/…".
  const cleanUA = app.userAgentFallback.replace(/ (Electron|ai-hub|AIHub|AI Hub)\/\S+/g, '');
  app.userAgentFallback = cleanUA;

  const ses = session.fromPartition(PARTITION);
  ses.setUserAgent(cleanUA);

  // 1) Network level: every request to Google's login host gets the Firefox UA and loses the
  //    Chromium-only "Client Hints" headers (sec-ch-ua, sec-ch-ua-platform, …).
  ses.webRequest.onBeforeSendHeaders({ urls: [`https://${GOOGLE_LOGIN_HOST}/*`] }, (details, callback) => {
    const headers = details.requestHeaders;
    headers['User-Agent'] = FIREFOX_UA;
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase().startsWith('sec-ch-ua')) delete headers[name];
    }
    callback({ requestHeaders: headers });
  });

  // 2) JavaScript level: the login page also reads navigator.userAgent. That is handled by
  //    openGoogleLogin(), which shows Google's pages in a window that is Firefox from the start.
  // Let the AI sites use the mic (voice mode), clipboard, notifications, fullscreen.
  const allowed = ['media', 'clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen'];
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.includes(permission)));

  // Sleep timers. Older settings had one on/off switch ("sleepTabs"); off there means "never" for all.
  const saved = readJSON(settingsFile(), {});
  notifyDone = saved.notifyDone ?? true;
  sleepMinutes = saved.sleepMinutes ?? (saved.sleepTabs === false
    ? Object.fromEntries(SERVICES.map((s) => [s.id, 0])) : {});
  buildMenu();
  createWindow();
  setInterval(sleepUnusedTabs, SLEEP_CHECK_MS);
  checkClaudeApp();
  setInterval(checkAnswers, 1500); // "answer finished" notifications
  setInterval(checkClaudeApp, 3000);       // keeps the Code button's "running" dot up to date
  app.on('activate', () => { if (!win) createWindow(); });
});

// Quit fully when the window closes: frees all the RAM, which is the whole point.
app.on('window-all-closed', () => app.quit());

// debug-only hook: lets a debugger trigger "Check with" without the right-click menu.
if (process.env.AIHUB_DEBUG) global.__askOtherAI = askOtherAI;
