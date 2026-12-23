/** Bzip2 decompressor for single files, which libarchive's build here cannot open. */
export function bunzip2(b: Uint8Array, cap: number): Uint8Array {
  const bad = () => new Error('The compressed data is damaged.');
  let out = new Uint8Array(Math.min(cap, Math.max(65536, b.length * 5)));
  let o = 0, p = 0, bit = 0, have = 0;
  const bits = (n: number): number => {
    let r = 0;
    while (n > 0) {
      if (!have) { if (p >= b.length) throw bad(); bit = b[p++]!; have = 8; }
      const t = Math.min(n, have);
      r = r * 2 ** t + ((bit >> (have - t)) & ((1 << t) - 1));
      have -= t; n -= t;
    }
    return r;
  };
  const put = (v: number) => {
    if (o === out.length) {
      if (o >= cap) throw new Error('That file unpacks to more than the limit, so it was stopped.');
      const x = new Uint8Array(Math.min(cap, o * 2)); x.set(out); out = x;
    }
    out[o++] = v;
  };
  while (p + 4 < b.length) {
    if (bits(24) !== 0x425a68) { if (o) break; throw bad(); }
    const max = (bits(8) - 48) * 100_000;
    if (!(max >= 100_000 && max <= 900_000)) throw bad();
    for (;;) {
      const magic = bits(48);
      bits(32);
      if (magic === 0x177245385090) break;
      if (magic !== 0x314159265359) throw bad();
      if (bits(1)) throw bad();
      const orig = bits(24), map = bits(16), syms: number[] = [];
      for (let i = 0; i < 16; i++) if (map & (0x8000 >> i)) { const m = bits(16); for (let j = 0; j < 16; j++) if (m & (0x8000 >> j)) syms.push(i * 16 + j); }
      const groups = bits(3), nsel = bits(15), alpha = syms.length + 2;
      if (groups < 2 || groups > 6 || !nsel || !syms.length) throw bad();
      const mtfG = Array.from({ length: groups }, (_, i) => i);
      const sel = new Uint8Array(nsel);
      for (let i = 0; i < nsel; i++) { let j = 0; while (bits(1)) if (++j >= groups) throw bad(); const g = mtfG.splice(j, 1)[0]!; mtfG.unshift(g); sel[i] = g; }
      const tables = mtfG.map(() => {
        const len = new Uint8Array(alpha);
        let l = bits(5);
        for (let i = 0; i < alpha; i++) { for (;;) { if (l < 1 || l > 20) throw bad(); if (!bits(1)) break; l += bits(1) ? -1 : 1; } len[i] = l; }
        const perm: number[] = [], limit = new Int32Array(22), base = new Int32Array(22), count = new Int32Array(22);
        for (let n = 1; n <= 20; n++) for (let i = 0; i < alpha; i++) if (len[i] === n) { perm.push(i); count[n]!++; }
        let code = 0, at = 0;
        for (let n = 1; n <= 20; n++) { base[n] = at - code; code += count[n]!; at += count[n]!; limit[n] = code - 1; code <<= 1; if (!count[n]) limit[n] = -1; }
        return { perm, limit, base };
      });
      const tt = new Uint32Array(max), freq = new Uint32Array(256), mtf = [...syms];
      let n = 0, run = 0, weight = 1, left = 0, g = 0, t = tables[0]!;
      for (;;) {
        if (!left) { if (g >= nsel) throw bad(); t = tables[sel[g++]!]!; left = 50; }
        left--;
        let len = 1, code = bits(1);
        while (t.limit[len]! < code) { if (++len > 20) throw bad(); code = code * 2 + bits(1); }
        const s = t.perm[code + t.base[len]!];
        if (s === undefined) throw bad();
        if (s < 2) { run += weight << s; weight <<= 1; if (run > max) throw bad(); continue; }
        if (run) { if (n + run > max) throw bad(); const v = mtf[0]!; freq[v]! += run; while (run--) tt[n++] = v; run = 0; weight = 1; }
        if (s === alpha - 1) break;
        if (n >= max) throw bad();
        const v = mtf.splice(s - 1, 1)[0]!; mtf.unshift(v); freq[v]!++; tt[n++] = v;
      }
      if (orig >= n) throw bad();
      let sum = 0;
      for (let i = 0; i < 256; i++) { const c = freq[i]!; freq[i] = sum; sum += c; }
      for (let i = 0; i < n; i++) tt[freq[tt[i]! & 255]!++]! |= i << 8;
      let at = tt[orig]! >>> 8, same = 0, last = -1;
      for (let i = 0; i < n; i++) {
        const x = tt[at]!, v = x & 255; at = x >>> 8;
        if (same === 4) { for (let k = 0; k < v; k++) put(last); same = 0; last = -1; continue; }
        same = v === last ? same + 1 : 1; last = v; put(v);
      }
    }
    have = 0;
  }
  return out.slice(0, o);
}
