import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { url } from '../frame/kit';
import { readFilm, type Film, type Track } from './lib/media-av';
import { position } from './lib/media-exif';
import { button, choice, layout, Plain, span } from './lib/media-ui';
import './video.css';

const CH: Record<number, string> = { 1: 'mono', 2: 'stereo', 6: '5.1', 8: '7.1' };
const about = (t: Track) => [
  t.codec, t.detail, t.width && t.height ? `${t.width} × ${t.height}` : '', t.fps && t.fps < 1000 ? `${Number(t.fps.toFixed(2))} frames per second` : '',
  t.type === 'Audio' && t.channels ? CH[t.channels] ?? `${t.channels} channels` : '', t.type === 'Audio' && t.rate ? `${t.rate / 1000} kHz` : '',
].filter(Boolean).join(', ');

const table = (f: Film) => {
  const columns = ([['Track', (_, i) => i + 1], ['Kind', (t) => t.type], ['What it is', about], ['Language', (t) => t.language], ['Name', (t) => t.name]] as [string, (t: Film['tracks'][number], i: number) => string | number][])
    .filter(([, get]) => f.tracks.some((t, i) => get(t, i)));
  return h('div', { class: 'wide' }, h('table', null,
    h('thead', null, h('tr', null, ...columns.map(([x]) => h('th', { scope: 'col' }, x)))),
    h('tbody', null, ...f.tracks.map((t, i) => h('tr', null, ...columns.map(([x, get]) => h('td', x === 'Track' ? { class: 'mono' } : null, get(t, i))))))));
};

const render: Renderer = async (ctx) => {
  const f = await readFilm(ctx.file);
  const vids = f.tracks.filter((t) => t.type === 'Video'), auds = f.tracks.filter((t) => t.type === 'Audio'), subs = f.tracks.filter((t) => t.type === 'Subtitles');
  const video = h('video', { controls: true, preload: 'metadata', playsinline: true, 'aria-label': 'Video' });
  ctx.signal.addEventListener('abort', () => { video.pause(); video.removeAttribute('src'); video.load(); });
  // A moment past the start, so the first picture shows before anything plays.
  video.src = url(ctx.file, ctx.signal);
  const state = await new Promise<'ok' | 'no'>((done) => {
    video.onloadedmetadata = () => done('ok');
    video.onerror = () => done('no');
    setTimeout(() => done(video.readyState > 0 ? 'ok' : 'no'), 15_000);
  });
  const picture = state === 'ok' && video.videoWidth > 0;
  if (state === 'no' && f.cut) throw new Plain(f.container ? 'The index of this video is missing, which happens when a recording or download stops early. It cannot be played.' : 'This is not a video the browser knows. It is cut off or damaged.');

  const seconds = state === 'ok' && Number.isFinite(video.duration) ? video.duration : f.seconds;
  ctx.facts([
    ['Length', seconds ? span(seconds) : ''], ['Dimensions', picture ? `${video.videoWidth} × ${video.videoHeight}` : ''], ['Container', f.container],
    ...vids.slice(0, 4).map((t, i): [string, string] => [vids.length > 1 ? `Video ${i + 1}` : 'Video', about(t)]),
    ...auds.slice(0, 12).map((t, i): [string, string] => [auds.length > 1 ? `Sound ${i + 1}` : 'Sound', [about(t), t.language, t.name].filter(Boolean).join(', ')]),
    ['Subtitles inside', subs.map((t) => [t.language, t.name, t.codec].filter(Boolean).join(' ')).join(', ')], ['Other tracks', f.tracks.filter((t) => t.type === 'Other').map((t) => t.codec).filter(Boolean).join(', ')],
    ['Bit rate', seconds ? `${Math.round((ctx.file.size * 8) / seconds / 1000).toLocaleString('en')} kbps` : ''], ['Made', f.created ? `${f.created.toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''], ['Chapters', f.chapters || ''],
    ...f.tags.map(([k, v]): [string, string] => [k, v.slice(0, 1500)]),
  ]);
  if (f.short) ctx.finding('warn', 'The end of this file is missing, so the video stops early.');
  if (f.where) { ctx.facts([['Location', position(...f.where)]]); ctx.finding('warn', `This video stores the place it was recorded: ${position(...f.where)}.`); }
  if (f.buyer) ctx.finding('warn', `The shop left the buyer's account in this file: ${f.buyer}.`);
  if (f.locked) ctx.finding('info', 'This video is copy-protected. Only the app that sold it can play it.');

  const inside = f.attachments?.length ? h('section', null, h('h2', null, 'Files attached inside'), h('ul', null, ...f.attachments.map((a) => h('li', null, h('button', { class: 'link', type: 'button', onclick: () => ctx.openChild(a.name, ctx.file.slice(a.at, a.at + a.size)) }, a.name))))) : null;

  if (!picture) {
    const why = f.locked ? 'It is copy-protected, so the picture cannot be shown here.'
      : state === 'ok' && !vids.length && f.tracks.length ? 'It holds sound and no picture.'
         : f.short || (state === 'no' && /^(H\.264|VP8|VP9|AV1)/.test(vids[0]?.codec ?? '')) ? 'The browser could not decode it. The file is probably damaged. Here is what it holds.'
        : `This browser cannot show ${vids[0]?.codec && !/^\W*$/.test(vids[0].codec) ? `${vids[0].codec} video` : f.container ? `the video in this ${f.container} file` : 'this kind of video'}${state === 'ok' ? ', but it can play the sound' : ''}. Here is what the file holds.`;
    const page = h('div', null, h('h1', null, state === 'ok' && !vids.length && f.tracks.length ? 'No picture' : 'This video cannot play here'), h('p', null, why));
    if (state === 'ok') { const a = h('audio', { controls: true }); a.src = url(ctx.file, ctx.signal); ctx.signal.addEventListener('abort', () => a.pause()); page.append(a); }
    if (f.tracks.length) page.append(h('h2', null, 'Tracks'), table(f));
    if (inside) page.append(inside);
    ctx.root.append(h('div', { class: 'tracks' }, page));
    return;
  }

  const fps = vids[0]?.fps && vids[0].fps > 0 && vids[0].fps < 1000 ? vids[0].fps : 30;
  const step = (n: number) => { video.pause(); video.currentTime = Math.max(0, Math.min(video.duration || 1e9, video.currentTime + n / fps + n * 1e-4)); };
  const rates = [0.25, 0.5, 1, 1.5, 2];
  const again = button('Repeat', () => { video.loop = !video.loop; again.setAttribute('aria-pressed', String(video.loop)); }, false);
  const at = h('span', { class: 'mono dim' });
  const tell = () => { at.textContent = `Frame ${Math.round(video.currentTime * fps) + 1}`; };
  video.addEventListener('timeupdate', tell);
  video.addEventListener('seeked', tell);
  tell();
  const watch = h('div', { class: 'watch' }, video);
  const detail = f.tracks.length > 2 || inside ? button('Tracks', () => {
    const on = detail!.getAttribute('aria-pressed') !== 'true';
    detail!.setAttribute('aria-pressed', String(on));
    video.pause();
    body.replaceChildren(on ? h('div', { class: 'tracks' }, h('div', null, h('h1', null, 'Tracks'), table(f), inside)) : watch);
  }, false) : null;
  const { body } = layout(ctx, button('Back one frame', () => step(-1)), button('Forward one frame', () => step(1)),
    choice('Speed', rates.map((r) => (r === 1 ? 'Normal speed' : `${r}× speed`)), (i) => { video.playbackRate = rates[i]!; }, 2), again, vids[0]?.fps ? at : null, detail);
  body.append(watch);
  video.onerror = () => ctx.finding('warn', 'The video is damaged from this point on.');
  if (video.duration > 0.2) video.currentTime = Math.min(0.1, video.duration / 2);
};
export default render;
