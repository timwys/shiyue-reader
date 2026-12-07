const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('readerAPI', {
  fetchPage: (id, url, mode) => ipcRenderer.invoke('online:fetch', id, url, mode).catch(error => { throw new Error(error.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')); }),
  onBrowserStatus: callback => ipcRenderer.on('online:browser-status', (_event, status) => callback(status)),
  cancelFetch: id => ipcRenderer.send('online:cancel', id),
  saveOnlineBook: data => ipcRenderer.invoke('online:save', data),
  openFile: () => ipcRenderer.invoke('file:open-dialog'),
  importPath: (filePath) => ipcRenderer.invoke('file:import-path', filePath),
  listBooks: () => ipcRenderer.invoke('library:list'),
  readBook: (id) => ipcRenderer.invoke('library:read', id),
  updateBookMeta: (id, updates) => ipcRenderer.invoke('library:update-meta', id, updates),
  getDroppedPath: (file) => webUtils.getPathForFile(file),
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
  toggleFullscreen: () => ipcRenderer.send('window:toggle-fullscreen'),
  exitFullscreen: () => ipcRenderer.send('window:exit-fullscreen'),
  isFullscreen: () => ipcRenderer.invoke('window:is-fullscreen'),
  getZoom: () => ipcRenderer.invoke('window:get-zoom'),
  setZoom: (value) => ipcRenderer.invoke('window:set-zoom', value),
  adjustZoom: (direction) => ipcRenderer.invoke('window:adjust-zoom', direction),
  onZoomChanged: (callback) => ipcRenderer.on('window:zoom-changed', (_event, value) => callback(value)),
  onFullscreenChanged: (callback) => ipcRenderer.on('window:fullscreen-changed', (_event, value) => callback(value))
});
