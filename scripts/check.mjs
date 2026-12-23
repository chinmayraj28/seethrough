// Opens many files in the sealed frame and prints one line each.
// Usage: node scripts/check.mjs [--port 4180] file...
import { execFile } from 'node:child_process';
import { basename } from 'node:path';
const args = process.argv.slice(2);
const i = args.indexOf('--port');
const port = i >= 0 ? args.splice(i, 2)[1] : '4180';
const work = [...args];
let bad = 0;
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let f; (f = work.shift()); ) await new Promise((done) => execFile('node', ['scripts/shot.mjs', f, '--port', port, '--out', `shots/check/${basename(f)}.png`], (err, out, errText) => {
    try {
      const r = JSON.parse(out);
      // Software WebGL in headless Chromium complains about its own speed.
      r.problems = r.problems.filter((x) => !/GL Driver Message \(OpenGL, Performance/.test(x));
      const ok = !r.failed.length && !r.problems.length && (r.text.trim() || r.drawn);
      if (!ok) bad++;
      console.log(`${ok ? 'ok  ' : 'BAD '} ${basename(f)}  ${r.ms}ms  ${r.failed.join(' ')} ${r.problems.join(' ')} | ${r.text.replace(/\s+/g, ' ').slice(0, 110)} | ${r.findings.join('; ')}`);
    } catch { bad++; console.log(`BAD  ${basename(f)}  ${(errText || out).slice(0, 300)}`); }
    done();
  }));
}));
console.log(bad ? `${bad} need a look` : 'all opened');
