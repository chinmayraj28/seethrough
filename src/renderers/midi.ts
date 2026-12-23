import type { Renderer } from '../frame/contract';
import { indexOf, MB, startsWith } from '../core/bytes';
import { h } from '../core/dom';
import { Synth, voice, type Note } from './lib/media-synth';
import { button, choice, clock, ink, layout, onTheme, Plain, plural, slider, span } from './lib/media-ui';
import './midi.css';

const COLOURS = ['blue', 'orange', 'green', 'ink', 'blue-ink', 'orange-ink', 'green-ink', 'ink-2'];
const NOTE = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

const render: Renderer = async (ctx) => {
  let b = await ctx.bytes(64 * MB);
  if (startsWith(b, 'RIFF')) { const at = indexOf(b, 'MThd'); if (at > 0) b = b.slice(at); }
  if (!startsWith(b, 'MThd')) throw new Plain('This is not a readable MIDI file.');
  const { Midi } = await import('@tonejs/midi');
  let m: InstanceType<typeof Midi>;
  try { m = new Midi(b); } catch { throw new Plain('This MIDI file is cut off or damaged.'); }
  const tracks = m.tracks.filter((t) => t.notes.length).slice(0, 256);
  if (!tracks.length) throw new Plain('This MIDI file holds no notes.');
  const total = tracks.reduce((n, t) => n + t.notes.length, 0);
  if (total > 1_000_000) throw new Plain(`This file has ${total.toLocaleString('en')} notes, which is more than can be played here.`);
  const notes: Note[] = tracks.flatMap((t, track) => t.notes.map((n) => ({ t: n.time, d: n.duration, midi: n.midi, v: n.velocity, track }))).filter((n) => Number.isFinite(n.t) && Number.isFinite(n.d)).sort((a, z) => a.t - z.t);
  const length = notes.reduce((x, n) => Math.max(x, n.t + n.d), 0), longest = notes.reduce((x, n) => Math.max(x, n.d), 0);
  if (!(length > 0) || length > 86400) throw new Plain('The timing in this MIDI file makes no sense. It is damaged.');
  const low = Math.max(0, notes.reduce((x, n) => Math.min(x, n.midi), 127) - 2), high = Math.min(127, notes.reduce((x, n) => Math.max(x, n.midi), 0) + 2);
  const bpm = m.header.tempos.map((t) => t.bpm), k = m.header.keySignatures[0], sig = m.header.timeSignatures[0]?.timeSignature;
  const slow = bpm.length ? Math.round(Math.min(...bpm.slice(0, 5000))) : 120, fast = bpm.length ? Math.round(Math.max(...bpm.slice(0, 5000))) : 120;
  ctx.facts([
    ['Title', m.header.name], ['Length', span(length)], ['Notes', total.toLocaleString('en')], ['Tracks', tracks.length],
    ['Tempo', slow === fast ? `${slow} beats per minute` : `${slow} to ${fast} beats per minute`], ['Key', k ? `${k.key} ${k.scale}` : ''], ['Time signature', sig ? sig.join('/') : ''],
    ['Range', `${NOTE[(low + 2) % 12]}${Math.floor((low + 2) / 12) - 1} to ${NOTE[(high - 2) % 12]}${Math.floor((high - 2) / 12) - 1}`],
    ['Text', m.header.meta.map((x) => x.text).filter(Boolean).slice(0, 40).join('\n').slice(0, 1500)],
  ]);

  const on = tracks.map(() => true);
  const synth = new Synth(notes, tracks.map((t) => voice(t.instrument.number, t.instrument.percussion || t.channel === 9)), length, on);
  ctx.signal.addEventListener('abort', () => synth.close());

  const canvas = h('canvas', { role: 'img', 'aria-label': `Piano roll, ${plural(total, 'note')}` });
  const space = h('div', null, canvas), view = h('div', { class: 'notes', tabindex: 0 }, space), KEYS = 44, TOP = 22;
  let scale = 60;
  let colours: string[] = [], look: Record<string, string> = {};
  const theme = () => { colours = COLOURS.map(ink); look = Object.fromEntries(['paper', 'paper-2', 'card', 'line', 'ink', 'ink-2'].map((n) => [n, ink(n)])); };
  theme();
  const when = h('span', { class: 'when', 'aria-live': 'off' });
  const MAXW = 15_000_000;
  const row = () => Math.max(5, Math.min(18, (view.clientHeight - TOP) / (high - low + 1)));
  const draw = () => {
    const r = devicePixelRatio, w = view.clientWidth, H = view.clientHeight, g = canvas.getContext('2d')!, rh = row(), y0 = view.scrollTop, left = view.scrollLeft / scale;
    if (!w || !H) return;
    if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(H * r)) { canvas.width = Math.round(w * r); canvas.height = Math.round(H * r); canvas.style.width = `${w}px`; canvas.style.height = `${H}px`; }
    g.setTransform(r, 0, 0, r, 0, 0);
    g.fillStyle = look.card!; g.fillRect(0, 0, w, H);
    const y = (n: number) => TOP + (high - n) * rh - y0;
    for (let n = low; n <= high; n++) {
      if ([1, 3, 6, 8, 10].includes(n % 12)) { g.fillStyle = look['paper-2']!; g.fillRect(KEYS, y(n), w, rh); }
      if (n % 12 === 11) { g.fillStyle = look.line!; g.fillRect(KEYS, y(n), w, 1); }
    }
    const every = [0.5, 1, 2, 5, 10, 15, 30, 60, 300, 600, 3600].find((s) => s * scale >= 70) ?? 3600, right = left + (w - KEYS) / scale;
    g.fillStyle = look.line!;
    for (let s = Math.floor(left / every) * every; s <= right; s += every) g.fillRect(KEYS + (s - left) * scale, TOP, 1, H);
    let i = 0, z = notes.length;
    while (i < z) { const mid = (i + z) >> 1; if (notes[mid]!.t < left - longest) i = mid + 1; else z = mid; }
    const now = synth.now;
    for (; i < notes.length && notes[i]!.t < right; i++) {
      const n = notes[i]!;
      if (n.t + n.d < left || !on[n.track]) continue;
      const x = KEYS + (n.t - left) * scale, live = synth.playing && n.t <= now && n.t + n.d > now;
      g.globalAlpha = live ? 1 : 0.45 + n.v * 0.45;
      g.fillStyle = colours[n.track % colours.length]!;
      const wide = Math.max(2, n.d * scale - 1), yy = y(n.midi);
      g.fillRect(x, yy + 0.5, wide, rh - 1);
      if (live) { g.strokeStyle = look.ink!; g.lineWidth = 1.5; g.strokeRect(x, yy, wide, rh); }
    }
    g.globalAlpha = 1;
    // keyboard and clock stay put while the notes move under them
    g.fillStyle = look.paper!; g.fillRect(0, 0, KEYS, H);
    g.font = '11px "B612 Mono", monospace'; g.textBaseline = 'middle';
    for (let n = low; n <= high; n++) {
      if ([1, 3, 6, 8, 10].includes(n % 12)) { g.fillStyle = look['ink-2']!; g.fillRect(KEYS - 20, y(n) + 0.5, 20, rh - 1); }
      if (n % 12 === 0) { g.fillStyle = look['ink-2']!; g.fillText(`C${n / 12 - 1}`, 4, y(n) + rh / 2); }
    }
    g.fillStyle = look.line!; g.fillRect(KEYS - 1, 0, 1, H);
    g.fillStyle = look.paper!; g.fillRect(0, 0, w, TOP);
    g.fillStyle = look.line!; g.fillRect(0, TOP - 1, w, 1);
    g.fillStyle = look['ink-2']!;
    for (let s = Math.floor(left / every) * every; s <= right; s += every) { const x = KEYS + (s - left) * scale; if (x >= KEYS) g.fillText(every < 1 ? s.toFixed(1) : clock(s), x + 4, TOP / 2); }
    const px = KEYS + (now - left) * scale;
    if (px >= KEYS) { g.fillStyle = look.ink!; g.fillRect(px - 0.75, 0, 1.5, H); }
    when.textContent = `${clock(now)} / ${clock(length)}`;
  };
  const size = () => { scale = Math.min(scale, MAXW / length); space.style.width = `${Math.ceil(length * scale) + KEYS + 40}px`; space.style.height = `${Math.max(view.clientHeight, TOP + (high - low + 1) * row())}px`; draw(); };
  let raf = 0;
  const tick = () => {
    if (!synth.playing) { raf = 0; draw(); return; }
    const x = (synth.now * scale) - view.scrollLeft, w = view.clientWidth - KEYS;
    if (x > w * 0.85 || x < 0) view.scrollLeft = synth.now * scale - w * 0.1;
    draw();
    raf = requestAnimationFrame(tick);
  };
  const play = button('Play', () => {
    if (synth.playing) { synth.pause(); play.textContent = 'Play'; draw(); return; }
    play.textContent = 'Pause';
    void synth.play().then(() => { if (!raf) tick(); }).catch(() => { play.textContent = 'Play'; ctx.finding('warn', 'The browser did not allow sound to start.'); });
  });
  synth.onend = () => { play.textContent = 'Play'; };
  const rates = [0.5, 0.75, 1, 1.5, 2];
  const { body } = layout(ctx, play, when,
    choice('Speed', rates.map((r) => (r === 1 ? 'Normal speed' : `${r}× speed`)), (i) => void synth.setSpeed(rates[i]!), 2),
    slider('Zoom', { min: 0, max: 100, value: 50, show: () => '' }, (v) => { const mid = (view.scrollLeft + view.clientWidth / 2) / scale; scale = 60 * 2 ** ((v - 50) / 12); size(); view.scrollLeft = mid * scale - view.clientWidth / 2; draw(); }).el);
  body.append(view);
  const side = h('aside', { 'aria-label': 'Tracks' }, h('h2', null, 'Tracks'), ...tracks.map((t, i) => {
    const drums = t.instrument.percussion || t.channel === 9, kind = drums ? 'Drums' : t.instrument.name.replace(/^./, (c) => c.toUpperCase());
    const box = h('input', { type: 'checkbox' }), dot = h('i');
    box.checked = true;
    dot.style.background = `var(--${COLOURS[i % COLOURS.length]})`;
    box.onchange = () => { synth.mute(i, box.checked); draw(); };
    return h('label', null, box, dot, h('span', null, t.name.trim() || kind, t.name.trim() ? h('span', null, kind) : null), h('span', { class: 'dim' }, t.notes.length.toLocaleString('en')));
  }));
  ctx.root.append(h('div', { class: 'roll' }, ctx.root.firstElementChild!, side));
  canvas.addEventListener('click', (e) => { const r = canvas.getBoundingClientRect(), x = e.clientX - r.left; if (x > KEYS) void synth.seek((x - KEYS + view.scrollLeft) / scale).then(draw); });
  view.addEventListener('scroll', () => { if (!raf) requestAnimationFrame(draw); }, { passive: true });
  view.addEventListener('keydown', (e) => { if (e.key === ' ') { e.preventDefault(); play.click(); } if (e.key === 'Home') { e.preventDefault(); void synth.seek(0).then(() => { view.scrollLeft = 0; draw(); }); } });
  onTheme(ctx.signal, () => { theme(); draw(); });
  const ro = new ResizeObserver(size);
  ro.observe(view);
  ctx.signal.addEventListener('abort', () => { ro.disconnect(); cancelAnimationFrame(raf); });
};
export default render;
