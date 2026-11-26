// renderer.js — the tab bar + memory panel. Only talks to the app through `window.hub` (see preload.js).
const tabsEl = document.getElementById('tabs');
const memBtn = document.getElementById('memBtn');
const codeBtn = document.getElementById('codeBtn');
const panel = document.getElementById('panel');
const memoryEl = document.getElementById('memory');
const statusEl = document.getElementById('status');

let panelOpen = false;
let isMac = true;
// Shortcut labels: "⌘⇧M" on macOS, "Ctrl+Shift+M" on Windows.
const keys = (mac) => (isMac ? mac : mac.replace('⌘⇧', 'Ctrl+Shift+').replace('⌘', 'Ctrl+'));
const status = (msg) => { statusEl.textContent = msg; };

function render(state) {
  panelOpen = state.panelOpen;
  const asleep = state.asleep || [];
  for (const b of tabsEl.children) {
    b.classList.toggle('active', b.dataset.id === state.activeId);
    b.classList.toggle('asleep', asleep.includes(b.dataset.id));
    b.title = asleep.includes(b.dataset.id) ? 'Asleep to save memory. Click to reload it.' : '';
  }
  codeBtn.classList.toggle('running', Boolean(state.codeRunning));
  panel.hidden = !panelOpen;
  memBtn.classList.toggle('active', panelOpen);
}

async function start() {
  const init = await window.hub.init();
  isMac = init.platform === 'darwin';
  if (!isMac) {
    document.body.classList.add('win'); // index.html: window buttons on the right, ☰ menu button
    document.getElementById('reveal').textContent = 'Show memory file in Explorer';
    // Rewrite every ⌘ tooltip once, so index.html can keep the macOS text.
    for (const el of document.querySelectorAll('[title]')) el.title = keys(el.title);
  }
  init.services.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'tab';
    b.dataset.id = s.id;
    b.innerHTML = `${s.name}<span class="key">${keys('⌘')}${i + 1}</span>`;
    b.onclick = () => window.hub.switchTo(s.id);
    tabsEl.append(b);
  });
  memoryEl.value = init.memory;
  render(init);
}

window.hub.onState(render);
memBtn.onclick = () => window.hub.setPanel(!panelOpen);
document.getElementById('menuBtn').onclick = () => window.hub.appMenu();
codeBtn.onclick = () => window.hub.openCode();
// Right-click: the main process shows a native menu (Open/Show, Quit Claude App)
codeBtn.oncontextmenu = (e) => { e.preventDefault(); window.hub.codeMenu(); };

// Autosave 0.6 s after you stop typing ("debounce")
let saveTimer;
memoryEl.addEventListener('input', () => {
  clearTimeout(saveTimer);
  status('Editing…');
  saveTimer = setTimeout(async () => { await window.hub.saveMemory(memoryEl.value); status('Saved'); }, 600);
});

document.getElementById('insertBtn').onclick = async () => {
  await window.hub.saveMemory(memoryEl.value);
  const result = await window.hub.insertMemory(memoryEl.value);
  status(result.message);
};

document.getElementById('grabBtn').onclick = async () => {
  const { text, source, date } = await window.hub.grabSelection();
  if (!text || !text.trim()) return status('Select some text in the chat first.');
  memoryEl.value = memoryEl.value.trimEnd() + `\n\n### From ${source} (${date})\n${text.trim()}\n`;
  await window.hub.saveMemory(memoryEl.value);
  memoryEl.scrollTop = memoryEl.scrollHeight;
  status(`Added from ${source}.`);
};

document.getElementById('reveal').onclick = () => window.hub.revealMemory();

start();
