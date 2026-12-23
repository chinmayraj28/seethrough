import type { Renderer } from '../frame/contract';
import { MB } from '../core/bytes';
import { h } from '../core/dom';
import { url } from '../frame/kit';
import { peaks, spectrum } from './lib/media-sound';
import { readSound, tag } from './lib/media-tags';
import { button, choice, clock, ink, onTheme, Plain, rest, slider, span } from './lib/media-ui';
import './audio.css';

const MIME: Record<string, string> = { MP3: 'audio/mpeg', MP2: 'audio/mpeg', FLAC: 'audio/flac', Ogg: 'audio/ogg', WAV: 'audio/wav', 'AAC stream': 'audio/aac', 'MPEG-4 audio': 'audio/mp4', MP4: 'audio/mp4', 'QuickTime movie': 'audio/mp4', '3GP': 'audio/mp4', Matroska: 'audio/webm', WebM: 'audio/webm' };
const CHANNELS: Record<number, string> = { 1: 'Mono', 2: 'Stereo', 6: '5.1 surround', 8: '7.1 surround' };

const render: Renderer = async (ctx) => {
  const whole = ctx.file.size <= 700 * MB;
  const b = new Uint8Array(await ctx.file.slice(0, whole ? ctx.file.size : 64 * MB).arrayBuffer());
  const s = await readSound(ctx.file, b, ctx.ext);
  if (!whole) s.wav = undefined;
  const src = s.wav ?? new Blob([ctx.file], { type: MIME[s.kind] ?? ctx.file.type });

  const audio = h('audio', { preload: 'metadata' });
  ctx.signal.addEventListener('abort', () => { audio.pause(); audio.removeAttribute('src'); audio.load(); });
  audio.src = url(src, ctx.signal);
  const plays = await new Promise<boolean>((done) => {
    audio.onloadedmetadata = () => done(true);
    audio.onerror = () => done(false);
    setTimeout(() => done(audio.readyState > 0), 15_000);
  });
  if (!plays && !s.kind) throw new Plain('This is not a sound file the browser knows. It is cut off or damaged.');
  let length = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : s.seconds ?? 0;

  const title = tag(s, 'Title'), artist = tag(s, 'Artist', 'Album artist', 'Composer'), album = tag(s, 'Album'), lyrics = tag(s, 'Lyrics');
  ctx.facts([
    ['Length', length ? span(length) : ''], ['Format', s.codec.startsWith(s.kind) ? s.codec : [s.kind, s.codec].filter(Boolean).join(', ')],
    ['Channels', s.channels ? CHANNELS[s.channels] ?? String(s.channels) : ''], ['Sample rate', s.rate ? `${s.rate / 1000} kHz` : ''], ['Bit depth', s.bits ? `${s.bits}-bit` : ''], ['Bit rate', s.kbps ? `${s.kbps.toLocaleString('en')} kbps` : ''],
    ['Chapters', s.chapters || ''], ...s.tags.filter(([k]) => k !== 'Lyrics').map(([k, v]): [string, string] => [k, v.slice(0, 1500)]),
  ]);
  if (s.buyer) ctx.finding('warn', `The shop left the buyer's account in this file: ${s.buyer}.`);
  if (s.cut && whole) ctx.finding('warn', 'The end of this file is missing, so the sound stops early.');
  if (s.locked) ctx.finding('info', 'This file is copy-protected. Only the app that sold it can play it.');

  const page = h('div');
  ctx.root.append(h('div', { class: 'listen' }, page));
  const head = h('header', null, h('div', null, h('h1', null, title || ctx.name), (artist || album) && h('p', null, [artist, album].filter(Boolean).join(', '))));
  page.append(head);
  if (s.cover) {
    const img = h('img', { alt: 'Cover art' });
    img.onerror = () => img.remove();
    img.src = url(new Blob([s.cover.data as BlobPart], { type: s.cover.type }), ctx.signal);
    head.prepend(img);
  }
  const words = () => { if (lyrics) page.append(h('section', null, h('h2', null, 'Lyrics'), h('p', { class: 'lyrics' }, lyrics))); };
  if (!plays) {
    page.append(h('p', { class: 'said' }, s.locked ? 'This sound is copy-protected, so it cannot be played here. Its details are still readable.'  : /^(PCM|MP3|AAC|FLAC|Vorbis|Opus)/.test(s.codec || s.kind) ? `The browser could not decode this ${s.codec || s.kind} sound. The file is probably damaged. Its details are still readable.` : `This browser cannot play ${s.codec || s.kind} sound. Its details are still readable.`));
    words();
    return;
  }

  // ---- controls
  const time = h('output');
  const play = button('Play', () => { if (audio.paused) void audio.play().catch(() => ctx.finding('warn', 'The browser could not play this sound. It may be damaged.')); else audio.pause(); });
  const seekTo = (t: number) => { audio.currentTime = Math.max(0, Math.min(length, t)); tick(); };
  const wave = h('div', { class: 'wave', role: 'slider', tabindex: 0, 'aria-label': 'Position', 'aria-valuemin': 0 });
  const heads = [h('i'), h('i')];
  const tick = () => {
    const t = audio.currentTime, at = length ? Math.min(1, t / length) : 0;
    for (const e of heads) e.style.left = `${at * 100}%`;
    time.textContent = `${clock(t)} / ${clock(length)}`;
    wave.setAttribute('aria-valuenow', String(Math.round(t)));
    wave.setAttribute('aria-valuetext', time.textContent);
  };
  let raf = 0;
  const run = () => { tick(); raf = audio.paused ? 0 : requestAnimationFrame(run); };
  audio.onplay = () => { play.textContent = 'Pause'; if (!raf) run(); };
  audio.onpause = () => { play.textContent = 'Play'; tick(); };
  audio.ontimeupdate = tick;
  audio.ondurationchange = () => { if (Number.isFinite(audio.duration) && audio.duration > 0) { length = audio.duration; wave.setAttribute('aria-valuemax', String(Math.round(length))); tick(); } };
  const rates = [0.5, 0.75, 1, 1.25, 1.5, 2];
  const again = button('Repeat', () => { audio.loop = !audio.loop; again.setAttribute('aria-pressed', String(audio.loop)); }, false);
  const seek = (e: PointerEvent) => { const r = wave.getBoundingClientRect(); seekTo(((e.clientX - r.left) / r.width) * length); };
  wave.addEventListener('pointerdown', (e) => { wave.setPointerCapture(e.pointerId); seek(e); });
  wave.addEventListener('pointermove', (e) => { if (wave.hasPointerCapture(e.pointerId)) seek(e); });
  wave.addEventListener('keydown', (e) => {
    const jump = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 30, PageDown: -30, Home: -Infinity, End: Infinity }[e.key];
    if (jump !== undefined) { e.preventDefault(); seekTo(jump === -Infinity ? 0 : jump === Infinity ? length : audio.currentTime + jump); }
    if (e.key === ' ') { e.preventDefault(); play.click(); }
  });
  wave.setAttribute('aria-valuemax', String(Math.round(length)));
  const canvas = h('canvas'), said = h('p', null, 'Drawing the waveform');
  wave.append(canvas, said, heads[0]!);
  page.append(wave, h('div', { class: 'row' }, play, time, choice('Speed', rates.map((r) => (r === 1 ? 'Normal speed' : `${r}× speed`)), (i) => { audio.playbackRate = rates[i]!; }, 2), again,
    slider('Volume', { min: 0, max: 100, value: 100, show: (v) => `${v}%` }, (v) => { audio.volume = v / 100; }).el));
  tick();

  // ---- pictures of the sound. Playback works without them.
  const spectrumBox = h('section');
  page.append(spectrumBox);
  words();
  const rate = length > 3600 ? 8000 : length > 900 ? 16000 : Math.min(48000, Math.max(8000, s.rate || 44100));
  const heavy = length * (s.channels || 2) * rate * 4;
  if (src.size > 80 * MB || heavy > 700 * MB) { said.textContent = 'This file is too long to draw. Click here to move through it.'; return; }
  void (async () => {
    await rest();
    let buf: AudioBuffer;
    try { buf = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await src.arrayBuffer()); } catch { said.textContent = 'The waveform could not be drawn. Click here to move through the sound.'; return; }
    if (ctx.signal.aborted) return;
    if (!length || Math.abs(buf.duration - length) > 1) { length = buf.duration; tick(); }
    said.remove();
    const chans = Array.from({ length: Math.min(8, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i));
    const p = peaks(chans, 1600), loud = p.hi.reduce((a, v, i) => Math.max(a, v, -p.lo[i]!), 0);
    const drawWave = () => {
      const w = (canvas.width = Math.max(1, Math.round(wave.clientWidth * devicePixelRatio))), ht = (canvas.height = Math.max(1, Math.round(wave.clientHeight * devicePixelRatio))), g = canvas.getContext('2d')!;
      const k = (ht / 2 - 6 * devicePixelRatio) / Math.max(loud, 0.02), mid = ht / 2;
      for (let x = 0; x < w; x++) {
        const a = Math.floor((x / w) * 1600), z = Math.max(a + 1, Math.floor(((x + 1) / w) * 1600));
        let lo = 0, hi = 0, r = 0;
        for (let i = a; i < z; i++) { lo = Math.min(lo, p.lo[i]!); hi = Math.max(hi, p.hi[i]!); r = Math.max(r, p.rms[i]!); }
        g.fillStyle = BLUE; g.globalAlpha = 0.45;
        g.fillRect(x, mid - hi * k, 1, Math.max(1, (hi - lo) * k));
        g.globalAlpha = 1;
        g.fillRect(x, mid - r * k, 1, Math.max(1, r * 2 * k));
      }
    };
    let BLUE = ink('blue');
    let sp: ReturnType<typeof spectrum> | null = null;
    const W = 900, H = 160, sc = h('canvas', { width: W, height: H });
    const drawSpectrum = () => {
      if (!sp) return;
      const stops = ['card', 'blue', 'ink'].map((n) => { const m = /^#(..)(..)(..)/.exec(ink(n)); return m ? m.slice(1).map((x) => parseInt(x, 16)) : [128, 128, 128]; });
      const img = new ImageData(W, H);
      for (let i = 0; i < sp.data.length; i++) { const v = sp.data[i]! * 2, a = stops[Math.min(1, Math.floor(v))]!, z = stops[Math.min(2, Math.floor(v) + 1)]!, t = Math.min(1, v - Math.min(1, Math.floor(v))); for (let c = 0; c < 3; c++) img.data[i * 4 + c] = a[c]! + (z[c]! - a[c]!) * t; img.data[i * 4 + 3] = 255; }
      sc.getContext('2d')!.putImageData(img, 0, 0);
    };
    drawWave();
    const ro = new ResizeObserver(drawWave);
    ro.observe(wave);
    ctx.signal.addEventListener('abort', () => ro.disconnect());
    onTheme(ctx.signal, () => { BLUE = ink('blue'); drawWave(); drawSpectrum(); });
    if (loud === 0) { ctx.finding('info', 'The recording is completely silent.'); return; }
    await rest();
    sp = spectrum(chans[0]!, buf.sampleRate, W, H);
    drawSpectrum();
    const box = h('div', { class: 'spectrum', role: 'img', 'aria-label': 'Spectrogram' }, sc, heads[1]!);
    for (const hz of [100, 1000, 10000]) if (hz < sp.top) { const e = h('span', null, hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`); e.style.bottom = `calc(${(Math.log(hz / 40) / Math.log(sp.top / 40)) * 100}% - 8px)`; box.append(e); }
    spectrumBox.append(h('h2', null, 'Pitches over time'), box);
  })();
};
export default render;
