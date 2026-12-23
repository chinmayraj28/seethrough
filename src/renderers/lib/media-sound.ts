/** Loudest, quietest and average level for each column of a waveform. */
export function peaks(chans: Float32Array[], columns: number): { lo: Float32Array; hi: Float32Array; rms: Float32Array } {
  const n = chans[0]?.length ?? 0, lo = new Float32Array(columns), hi = new Float32Array(columns), rms = new Float32Array(columns);
  for (let c = 0; c < columns; c++) {
    const a = Math.floor((c / columns) * n), z = Math.max(a + 1, Math.floor(((c + 1) / columns) * n)), step = Math.max(1, Math.floor((z - a) / 2000));
    let mn = 0, mx = 0, sum = 0, k = 0;
    for (const d of chans) for (let i = a; i < z && i < n; i += step) { const v = d[i]!; if (v < mn) mn = v; if (v > mx) mx = v; sum += v * v; k++; }
    lo[c] = mn; hi[c] = mx; rms[c] = k ? Math.sqrt(sum / k) : 0;
  }
  return { lo, hi, rms };
}

/** In-place FFT. The length must be a power of two. */
export function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const a = re[i]!; re[i] = re[j]!; re[j] = a; const b = im[i]!; im[i] = im[j]!; im[j] = b; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half, xr = re[b]! * cr - im[b]! * ci, xi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - xr; im[b] = im[a]! - xi; re[a] = re[a]! + xr; im[a] = im[a]! + xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/** Loudness from 0 to 1 for each column and row, lowest pitch at the bottom, spaced by octave. */
export function spectrum(d: Float32Array, rate: number, columns: number, rows: number, low = 40): { data: Float32Array; top: number } {
  const N = 2048, top = rate / 2, out = new Float32Array(columns * rows), win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const re = new Float32Array(N), im = new Float32Array(N), mag = new Float32Array(N / 2);
  const edge = Array.from({ length: rows + 1 }, (_, r) => ((low * (top / low) ** (r / rows)) / rate) * N);
  for (let c = 0; c < columns; c++) {
    const at = Math.floor(((c + 0.5) / columns) * d.length - N / 2);
    for (let i = 0; i < N; i++) { re[i] = (d[at + i] ?? 0) * win[i]!; im[i] = 0; }
    fft(re, im);
    for (let i = 0; i < N / 2; i++) mag[i] = Math.hypot(re[i]!, im[i]!) / (N / 4);
    for (let r = 0; r < rows; r++) {
      const a = edge[r]!, z = edge[r + 1]!;
      let m: number;
      if (z - a < 1) { const i = Math.min(N / 2 - 2, Math.floor(a)), t = a - i; m = mag[i]! * (1 - t) + mag[i + 1]! * t; } else { m = 0; for (let i = Math.floor(a); i < Math.min(N / 2, Math.ceil(z)); i++) m = Math.max(m, mag[i]!); }
      out[(rows - 1 - r) * columns + c] = Math.max(0, Math.min(1, (20 * Math.log10(m + 1e-9) + 90) / 80));
    }
  }
  return { data: out, top };
}
