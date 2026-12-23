export interface DiffLine { kind: ' ' | '+' | '-' | '@' | '\\'; text: string; a?: number; b?: number }
export interface DiffFile { from: string; to: string; status: string; added: number; removed: number; lines: DiffLine[]; binary: boolean; note: string[] }

const name = (s: string) => {
  let t = s.split('\t')[0]!.trim();
  if (/^".*"$/.test(t)) t = t.slice(1, -1).replace(/\\(\d{3}|.)/g, (_, c: string) => (/^\d/.test(c) ? String.fromCharCode(parseInt(c, 8)) : c));
  return t === '/dev/null' ? '' : t.replace(/^[ab]\//, '');
};

/** Unified diffs, with or without git headers, and mail-style patches around them. */
export function parseDiff(text: string): { files: DiffFile[]; intro: string } {
  const files: DiffFile[] = [];
  const intro: string[] = [];
  const all = text.replace(/\r\n/g, '\n').split('\n');
  if (all.at(-1) === '') all.pop();
  let f: DiffFile | null = null;
  let a = 0, b = 0, leftA = 0, leftB = 0;
  const start = (): DiffFile => { const x: DiffFile = { from: '', to: '', status: 'changed', added: 0, removed: 0, lines: [], binary: false, note: [] }; files.push(x); return x; };
  for (let i = 0; i < all.length; i++) {
    const l = all[i]!;
    if (f && (leftA > 0 || leftB > 0)) {
      const k = l[0] ?? ' ';
      if (k === '+') { f.lines.push({ kind: '+', text: l.slice(1), b: b++ }); f.added++; leftB--; continue; }
      if (k === '-') { f.lines.push({ kind: '-', text: l.slice(1), a: a++ }); f.removed++; leftA--; continue; }
      if (k === ' ' || l === '') { f.lines.push({ kind: ' ', text: l.slice(1), a: a++, b: b++ }); leftA--; leftB--; continue; }
      if (k === '\\') { f.lines.push({ kind: '\\', text: 'No line break at the end of the file' }); continue; }
      leftA = leftB = 0; // the hunk is shorter than it said
    }
    const git = /^diff --git (?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/.exec(l);
    if (git || /^diff --(cc|combined) /.test(l)) { f = start(); f.from = git?.[1] ?? l.replace(/^diff --\w+ /, ''); f.to = git?.[2] ?? f.from; if (!git) f.note.push('This is a merge with several parents. Its lines are in the Source view.'); continue; }
    const idx = /^Index: (.+)$/.exec(l);
    if (idx) { f = start(); f.from = f.to = idx[1]!; continue; }
    if (l.startsWith('--- ') && all[i + 1]?.startsWith('+++ ')) {
      if (!f || f.lines.length) f = start();
      const x = name(l.slice(4)), y = name(all[i + 1]!.slice(4));
      if (!x) f.status = 'added'; else if (!y) f.status = 'deleted';
      f.from = x || y; f.to = y || x;
      i++;
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(l);
    if (hunk) {
      f ??= start();
      a = +hunk[1]!; b = +hunk[3]!; leftA = +(hunk[2] ?? 1); leftB = +(hunk[4] ?? 1);
      f.lines.push({ kind: '@', text: hunk[5]!, a, b });
      continue;
    }
    if (l.startsWith('\\ ') && f?.lines.length) { f.lines.push({ kind: '\\', text: 'No line break at the end of the file' }); continue; }
    if (!f) { intro.push(l); continue; }
    if (/^new file mode/.test(l)) f.status = 'added';
    else if (/^deleted file mode/.test(l)) f.status = 'deleted';
    else if (/^rename from /.test(l)) { f.status = 'renamed'; f.from = l.slice(12); }
    else if (/^rename to /.test(l)) f.to = l.slice(10);
    else if (/^copy from /.test(l)) { f.status = 'copied'; f.from = l.slice(10); }
    else if (/^copy to /.test(l)) f.to = l.slice(8);
    else if (/^(old|new) mode /.test(l)) f.note.push(l.replace(/^old mode/, 'Mode was').replace(/^new mode/, 'Mode is now'));
    else if (/^Binary files .* differ$|^GIT binary patch/.test(l)) f.binary = true;
  }
  return { files, intro: intro.join('\n').trim() };
}
