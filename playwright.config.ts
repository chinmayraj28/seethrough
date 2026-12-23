import { defineConfig } from '@playwright/test';
import { browser } from './scripts/browser.mjs';

// BASE_URL points the same tests at a running container.
const base = process.env.BASE_URL;
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  workers: 4,
  fullyParallel: true,
  use: {
    baseURL: base ?? 'http://localhost:4190',
    launchOptions: { ...browser(), args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] },
  },
  ...(base ? {} : { webServer: { command: 'npx vite preview --outDir ' + (process.env.OUT_DIR ?? 'dist') + ' --port 4190 --strictPort', port: 4190, reuseExistingServer: false } }),
});
