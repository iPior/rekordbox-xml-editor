const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rbm', (name, input) => ipcRenderer.invoke('rbm', name, input));
