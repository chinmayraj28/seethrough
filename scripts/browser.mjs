// Uses an already installed Chromium when the exact Playwright build is missing.
import { chromium } from '@playwright/test';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function browser() {
  if (process.env.CHROMIUM) return { executablePath: process.env.CHROMIUM };
  if (existsSync(chromium.executablePath()) && !process.env.HEADED) {
    const shell = chromium.executablePath().replace(/chromium-(\\d+)/, 'chromium_headless_shell-$1');
    if (existsSync(shell.split('/').slice(0, -3).join('/'))) return {};
  }
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  if (!existsSync(cache)) return {};
  const dirs = readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse();
  for (const d of dirs) for (const sub of readdirSync(join(cache, d))) {
    const p = join(cache, d, sub, 'chrome-headless-shell');
    if (existsSync(p)) return { executablePath: p };
  }
  return {};
}
