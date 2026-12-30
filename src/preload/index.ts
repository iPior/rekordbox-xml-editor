import { contextBridge, ipcRenderer } from 'electron';
import type { Bridge } from '../shared/messages.ts';

const rbm: Bridge = (name, ...input) => ipcRenderer.invoke('rbm', name, ...input);
contextBridge.exposeInMainWorld('rbm', rbm);
