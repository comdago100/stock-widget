const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  init: () => ipcRenderer.invoke('init'),
  set: (patch) => ipcRenderer.invoke('set', patch),
  search: (q) => ipcRenderer.invoke('search', q),
  chart: (code, tf, need) => ipcRenderer.invoke('chart', code, tf, need),
  action: (name, arg) => ipcRenderer.send('action', name, arg),
  on: (name, fn) => { if (['state', 'update'].includes(name)) ipcRenderer.on(name, (_e, v) => fn(v)); },
});
