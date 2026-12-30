import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

// The page may load nothing from the network. `bun run dev` needs a connection to Vite and an inline script from React.
const devAccess: Plugin = {
  name: 'dev-access',
  apply: 'serve',
  transformIndexHtml: (html) => html
    .replace("default-src 'none';", "default-src 'none'; connect-src 'self' ws:;")
    .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
};

export default defineConfig({
  main: {},
  // The window is sandboxed, and there Electron only accepts CommonJS.
  preload: { build: { rolldownOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: {
    plugins: [react(), devAccess],
    // Both windows until the React one can replace the old one.
    build: { rolldownOptions: { input: ['src/renderer/index.html', 'src/renderer/react.html'] } },
  },
});
