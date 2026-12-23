// Writes vercel.json from server/headers.mjs, so the headers have one source.
// Run it after changing them. A unit test fails if the two differ.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { allowlist, assets, frame, shell } from '../server/headers.mjs';

/** The public addresses. They are written into the frame's allowlist, so viewers do not load on any other one. */
export const hosts = ['seethrough.chinmayraj.tech', 'seethrough-files.vercel.app'];

const list = (h) => Object.entries(h).map(([key, value]) => ({ key, value }));
export const config = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  framework: null,
  installCommand: 'npm ci --no-audit --no-fund',
  buildCommand: 'node scripts/make-samples.mjs --key && npm run build',
  outputDirectory: 'dist',
  headers: [
    // Sealed unless it is the home page, however the address is spelled.
    { source: '/((?!assets/|index\\.html$|$).*)', headers: list({ ...frame, 'Connection-Allowlist': allowlist(...hosts) }) },
    { source: '/', headers: list(shell) },
    { source: '/index.html', headers: list(shell) },
    { source: '/assets/(.*)', headers: list(assets) },
  ],
};
export const text = `${JSON.stringify(config, null, 2)}\n`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) writeFileSync('vercel.json', text);
