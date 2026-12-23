// Makes the picture grids in the README from real files opened in the real
// sealed frame. node scripts/gallery.mjs [--port 4180] [sheet...]
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { browser } from './browser.mjs';

const sheets = {
  models: { cols: 3, dir: 'tests/fixtures/space', files: ['colour.stp', 'parts.obj', 'machine.glb', 'protein.pdb', 'drawing.dxf', 'knot.stl', 'caffeine.mol', 'vase.gcode', 'hill.las', 'tree.vox', 'assembly.stp', 'two.amf'] },
  media: { cols: 4, dir: 'tests/fixtures/media', files: ['brain.nii', 'galaxy.fits', 'layers.psd', 'steps.flac', 'tune.mid', 'b612.ttf', 'head.dcm', 'photo.cr2', 'light.hdr', 'shapes.lottie', 'board.excalidraw', 'film.mp4', 'photo.heic', 'icon.ico', 'drawing.svg', 'paint.kra'] },
  data: { cols: 4, dir: 'tests/fixtures/data', files: ['fleet.sqlite', 'walk.gpx', 'harbour.pcap', 'launcher.exe', 'book.xlsx', 'ports.geojson', 'tide.nes', 'survey.h5', 'chain.pem', 'server.img', 'wave.npy', 'ports-zstd.parquet', 'compose.yaml', 'bad.pkl', 'invoice.lnk', 'zones.shp'] },
  documents: { cols: 4, dir: 'tests/fixtures/docs', files: ['active.pdf', 'plan.docx', 'deck.pptx', 'gauge.eml', 'study.ipynb', 'book.epub', 'log.odt', 'people.vcf', 'fix.patch', 'notes.md', 'hand.rtf', 'gulls.cbz', 'works.odp', 'tides.ics', 'page.html', 'dredge.ppt'] },
};
const args = process.argv.slice(2);
const i = args.indexOf('--port');
const port = i >= 0 ? args.splice(i, 2)[1] : '4180';
mkdirSync('docs/pictures', { recursive: true });
mkdirSync('shots/gallery', { recursive: true });

const run = (f) => new Promise((ok, no) => execFile('node', ['scripts/shot.mjs', f, '--port', port, '--size', '1120x700', '--scale', '1.5', '--wait', '1200', '--out', `shots/gallery/${basename(f)}.png`], (e, out) => {
  if (e) return no(new Error(`${f}: ${e.message}`));
  // A picture of a failure must never end up in the README.
  const failed = /"failed": \[\s*"/.test(out);
  failed ? no(new Error(`${f} did not open`)) : ok();
}));
const b = await chromium.launch(browser());
for (const [name, s] of Object.entries(sheets)) {
  if (args.length && !args.includes(name)) continue;
  const work = s.files.map((f) => (f.includes('/') ? f : `${s.dir}/${f}`));
  const queue = [...work];
  await Promise.all(Array.from({ length: 4 }, async () => { for (let f; (f = queue.shift()); ) await run(f); }));
  const width = 2400;
  const p = await b.newPage({ viewport: { width, height: 800 } });
  const img = (f) => `<figure><img src="data:image/png;base64,${readFileSync(resolve(`shots/gallery/${basename(f)}.png`)).toString('base64')}"><figcaption>${basename(f)}</figcaption></figure>`;
  await p.setContent(`<style>body{margin:0;padding:28px;background:#dbe4e4;display:grid;grid-template-columns:repeat(${s.cols},1fr);gap:26px 22px;font:18px Menlo,monospace;color:#0d1f2a}figure{margin:0}img{width:100%;display:block;border-radius:6px}figcaption{padding:8px 2px 0}</style>${work.map(img).join('')}`);
  await p.waitForLoadState('load');
  await p.screenshot({ path: `docs/pictures/${name}.jpg`, type: 'jpeg', quality: 86, fullPage: true });
  await p.close();
  console.log(`docs/pictures/${name}.jpg`);
}
await b.close();
