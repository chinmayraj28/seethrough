import { defineConfig, type Plugin } from 'vite';
import { readFile } from 'node:fs/promises';
import { headersFor } from './server/headers.mjs';

const secure: Plugin = {
  name: 'seethrough-headers',
  configurePreviewServer(server) {
    server.middlewares.use((req, res, next) => {
      const path = (req.url ?? '/').split('?')[0]!;
      for (const [k, v] of Object.entries(headersFor(path, req.headers.host ?? 'localhost'))) res.setHeader(k, v);
      next();
    });
  },
};

/**
 * `import data from 'x.wasm?bytes'` gives a Uint8Array packed inside a script
 * chunk. The sealed frame has no network, so it cannot fetch files itself.
 */
const bytes: Plugin = {
  name: 'seethrough-bytes',
  enforce: 'pre',
  async resolveId(id, importer) {
    if (!id.endsWith('?bytes')) return;
    const r = await this.resolve(id.slice(0, -6), importer, { skipSelf: true });
    return r && `\0bytes:${r.id.split('?')[0]}.js`;
  },
  async load(id) {
    if (!id.startsWith('\0bytes:')) return;
    const b64 = (await readFile(id.slice(7, -3))).toString('base64');
    return `export default Uint8Array.from(atob("${b64}"), (c) => c.charCodeAt(0));`;
  },
};

export default defineConfig({
  plugins: [secure, bytes],
  // The frame has an opaque origin, so everything it loads is cross-origin.
  server: { cors: { origin: '*' }, port: 5180 },
  preview: { cors: { origin: '*' }, port: 4180 },
  build: {
    target: 'es2022',
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: { index: 'index.html', frame: 'frame.html' } },
  },
  test: { include: ['tests/unit/**/*.test.ts'] },
} as Parameters<typeof defineConfig>[0]);
