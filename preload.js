// preload.js — the bridge. The tab-bar page can't touch Node/Electron directly (safer),
// so we expose exactly these functions to it as `window.hub`.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hub', {
  init: () => ipcRenderer.invoke('init'),
  switchTo: (id) => ipcRenderer.send('switch', id),
  setPanel: (open) => ipcRenderer.send('panel', open),
  saveMemory: (text) => ipcRenderer.invoke('memory:save', text),
  insertMemory: (text) => ipcRenderer.invoke('memory:insert', text),
  grabSelection: () => ipcRenderer.invoke('memory:grab'),
  revealMemory: () => ipcRenderer.send('memory:reveal'),
  openCode: () => ipcRenderer.send('code:open'),
  codeMenu: () => ipcRenderer.send('code:menu'),
  appMenu: () => ipcRenderer.send('app:menu'), // Windows: the ☰ button opens the app menu
  // Tabs window (tabs.html)
  tabsInfo: () => ipcRenderer.invoke('tabs:info'),
  setTabSleep: (id, minutes) => ipcRenderer.send('tabs:setSleep', id, minutes),
  sleepTabNow: (id) => ipcRenderer.send('tabs:sleepNow', id),
  onState: (callback) => ipcRenderer.on('state', (_event, state) => callback(state)),
});
