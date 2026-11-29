'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fstApi', {
  openHtml: () => ipcRenderer.invoke('file:open'),
  pickSavePath: (opts) => ipcRenderer.invoke('file:pickSave', opts),
  writeFiles: (payload) => ipcRenderer.invoke('file:write', payload),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  setDirty: (dirty) => ipcRenderer.send('app:dirty', !!dirty),
  ws: {
    openFolder: () => ipcRenderer.invoke('ws:openFolder'),
    info: () => ipcRenderer.invoke('ws:info'),
    list: (rel) => ipcRenderer.invoke('ws:list', rel),
    create: (rel, isDir, content) => ipcRenderer.invoke('ws:create', rel, isDir, content),
    rename: (from, to) => ipcRenderer.invoke('ws:rename', from, to),
    remove: (rel) => ipcRenderer.invoke('ws:delete', rel),
    reveal: (rel) => ipcRenderer.invoke('ws:reveal', rel),
    importFiles: (destRel) => ipcRenderer.invoke('ws:import', destRel),
    openPage: (rel) => ipcRenderer.invoke('ws:openPage', rel),
    readText: (rel) => ipcRenderer.invoke('ws:readText', rel)
  },
  preview: {
    open: (data, mode) => ipcRenderer.invoke('preview:open', data, mode),
    update: (data) => ipcRenderer.invoke('preview:update', data)
  },
  omg: {
    state: () => ipcRenderer.invoke('omg:state'),
    pick: () => ipcRenderer.invoke('omg:pick'),
    confirmInstall: (token, opts) => ipcRenderer.invoke('omg:install:confirm', token, opts),
    cancelInstall: (token) => ipcRenderer.invoke('omg:install:cancel', token),
    setEnabled: (id, on) => ipcRenderer.invoke('omg:setEnabled', id, on),
    setGranted: (id, list) => ipcRenderer.invoke('omg:setGranted', id, list),
    uninstall: (id) => ipcRenderer.invoke('omg:uninstall', id),
    block: (id, reason) => ipcRenderer.invoke('omg:block', id, reason),
    recordError: (id, message) => ipcRenderer.invoke('omg:recordError', id, message),
    clearErrors: (id) => ipcRenderer.invoke('omg:clearErrors', id),
    readText: (id, rel) => ipcRenderer.invoke('omg:readText', id, rel),
    setSetting: (key, value) => ipcRenderer.invoke('omg:setSetting', key, value),
    markBootOk: () => ipcRenderer.invoke('omg:markBootOk'),
    storage: (op, id, key, value) => ipcRenderer.invoke('omg:storage', op, id, key, value),
    restart: (safe) => ipcRenderer.invoke('omg:restart', safe === true),
    exportFiles: (files) => ipcRenderer.invoke('omg:export', files),
    projectList: (id, rel) => ipcRenderer.invoke('omg:project:list', id, rel),
    projectReadText: (id, rel) => ipcRenderer.invoke('omg:project:readText', id, rel)
  },
  onMenu: (cb) => ipcRenderer.on('menu', (_e, action) => cb(action))
});
