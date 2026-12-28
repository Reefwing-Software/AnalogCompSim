// The only way from the page to the computer. web/src/desktop.ts describes it.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('acsDesktop', {
  ready: () => ipcRenderer.send('ready'),
  save: (name, bytes) => ipcRenderer.invoke('save', name, bytes),
  write: (path, text) => ipcRenderer.invoke('write', path, text),
  read: (path) => ipcRenderer.invoke('read', path),
  open: (path) => ipcRenderer.invoke('open', path),
  clearRecent: () => ipcRenderer.send('clear-recent'),
  // Only a file that the user dropped or chose has a path, so a page cannot ask for one by name.
  pathOf: (file) => { const path = webUtils.getPathForFile(file); if (path) ipcRenderer.send('allow', path); return path; },
  title: (name, edited, path) => ipcRenderer.send('title', name, edited, path),
  menus: (menus) => ipcRenderer.send('menus', menus),
  onMenu: (run) => { ipcRenderer.on('menu', (_, id) => run(id)); },
  onOpen: (open) => { ipcRenderer.on('open', (_, path, name, text) => open(path, name, text)); },
});
