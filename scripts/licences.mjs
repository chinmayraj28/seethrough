// Collects the licence of every library that ships in the site.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages;
const out = ["Seethrough is MIT licensed: https://github.com/chinmayraj28/seethrough\n\nIt includes the libraries below. The LGPL ones (occt-import-js, libheif-js) are\nseparate files in the source tree, so you can swap in your own build of either\nand rebuild the site.\n"];
const plain = [];
for (const [path, p] of Object.entries(lock)) {
  if (!path || p.dev || p.optional || p.peer || !existsSync(path)) continue;
  const pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
  const text = readdirSync(path).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f)).map((f) => { try { return readFileSync(join(path, f), 'utf8').trim(); } catch { return ''; } }).filter(Boolean).join('\n\n');
  const type = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? pkg.licenses?.map((l) => l.type).join(', ') ?? 'see its site';
  plain.push(`${pkg.name} ${type}`);
  out.push(`${'='.repeat(72)}\n${pkg.name} ${pkg.version}\n${type}\n${pkg.homepage ?? ''}\n\n${text}\n`);
}
writeFileSync('public/licences.txt', out.join('\n'));
if (process.argv.includes('--list')) console.log(plain.join('\n'));
