import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

// server (default): the page talks to apps/server. browser: everything runs in the page, for static hosting.
const backend = process.env.VITE_BACKEND || 'server';
if (backend !== 'server' && backend !== 'browser')
  throw new Error(`VITE_BACKEND must be "server" or "browser", got "${backend}"`);
const browser = backend === 'browser';

const browserPlatform: Plugin = {
  name: 'browser-platform',
  enforce: 'pre',
  resolveId: (id, importer) =>
    /^\.\.?\/platform$/.test(id) && importer?.includes('/apps/server/')
      ? fileURLToPath(new URL('./src/browser/platform.ts', import.meta.url))
      : null,
};

export default defineConfig({
  plugins: [tailwindcss(), svelte(), browser && browserPlatform],
  define: { __BROWSER_BACKEND__: JSON.stringify(browser) },
  base: browser ? './' : '/', // relative, so it also works under github.io/<repo>/
  build: { outDir: browser ? 'dist-browser' : 'dist', target: 'es2022' },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:3001',
      '/ws': { target: 'ws://127.0.0.1:3001', ws: true },
    },
  },
});
