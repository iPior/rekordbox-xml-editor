import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

// The page may load nothing from the network. Live updates during `bun run dev` need a connection to Vite.
const devConnection: Plugin = {
  name: 'dev-connection',
  apply: 'serve',
  transformIndexHtml: (html) => html.replace("default-src 'none';", "default-src 'none'; connect-src 'self' ws:;"),
};

export default defineConfig({
  main: {},
  // The window is sandboxed, and there Electron only accepts CommonJS.
  preload: { build: { rolldownOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: { plugins: [devConnection] },
});
