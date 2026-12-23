import type { Renderer } from '../frame/contract';
import { Plain } from './lib/media-plain';
import { MB } from '../core/bytes';
import { h } from '../core/dom';
import { namer, readFonts, type Face } from './lib/media-font';
import { choice, plural, slider } from './lib/media-ui';
import './font.css';

/** A line for each kind of writing, with a word that shows whether the font covers it. */
const SAMPLES: [string, string, string][] = [
  ['Latin', 'Hamburg', 'Sphinx of black quartz, judge my vow'], ['Greek', 'αβγδε', 'Ξεσκεπάζω την ψυχοφθόρα βδελυγμία'], ['Cyrillic', 'абвгд', 'Съешь же ещё этих мягких французских булок'],
  ['Arabic', 'ابتثج', 'صِف خَلقَ خَودِ كَمِثلِ الشَمسِ إِذ بَزَغَت'], ['Hebrew', 'אבגדה', 'דג סקרן שט בים מאוכזב ולפתע מצא חברה'], ['Devanagari', 'अआइकख', 'ऋषियों को सताने वाले दुष्ट राक्षसों के राजा'], ['Bengali', 'অআইকখ', 'আমি বাংলায় গান গাই'], ['Tamil', 'அஆஇகச', 'யாமறிந்த மொழிகளிலே தமிழ்மொழி போல்'], ['Thai', 'กขคงจ', 'เป็นมนุษย์สุดประเสริฐเลิศคุณค่า'],
  ['Georgian', 'აბგდე', 'გთხოვთ ახლავე გაიაროთ რეგისტრაცია'], ['Armenian', 'աբգդե', 'Բել դղյակի ձախ ժամն օֆ ազգությանը'], ['Japanese', 'あいうアイ', 'いろはにほへと ちりぬるを 色は匂へど'], ['Korean', '가나다라', '키스의 고유조건은 입술끼리 만나야 하고'], ['Chinese', '天地玄黄', '天地玄黄 宇宙洪荒 日月盈昃'], ['Figures', '0123456789', '0123456789'],
];
/** Features that are on already or only make sense between letters, so a switch would show nothing. */
const FIXED = new Set('ccmp locl mark mkmk rlig curs dist init medi fina isol rvrn aalt vert vrt2 kern abvm blwm abvs blws pres psts pref half haln akhn rphf nukt vatu cjct rkrf pstf cfar ljmo vjmo tjmo med2 fin2 fin3 stch size valt vhal vkrn vpal'.split(' '));
const BY_DEFAULT = new Set(['liga', 'calt', 'clig']);
const quote = (s: string) => `"${s.replace(/["\\]/g, '')}"`;
let count = 0;

const render: Renderer = async (ctx) => {
  const fonts = await readFonts(await ctx.bytes(512 * MB));
  const root = h('div', { class: 'type' });
  if (fonts.length > 1) {
    const label = (f: Face, i: number) => f.names.get(4) ?? `Font ${i + 1}`;
    ctx.root.append(h('div', { class: 'media' }, h('div', { class: 'tools' }, choice('Font', fonts.map(label), (i) => void show(fonts[i]!).catch((e: Error) => root.replaceChildren(h('p', { class: 'stop' }, e.message)))), h('span', { class: 'dim' }, `${fonts.length} fonts in this collection`)), h('div', { class: 'media-body' }, root)));
  } else ctx.root.append(root);

  let stop: AbortController | null = null;
  let loaded: FontFace | null = null;
  ctx.signal.addEventListener('abort', () => { stop?.abort(); if (loaded) document.fonts.delete(loaded); });

  const show = async (f: Face) => {
    stop?.abort();
    const mine = (stop = new AbortController());
    const n = (id: number) => f.names.get(id) ?? '';
    const family = n(16) || n(1), style = n(17) || n(2), has = new Set(f.chars);
    ctx.facts([
      ['Family', family], ['Style', style], ['Version', n(5).replace(/^Version\s+/i, '')], ['Characters', f.chars.length.toLocaleString('en')], ['Glyphs', f.glyphs.toLocaleString('en')],
      ['Embedding', f.embed], ['Designer', n(9)], ['Maker', n(8)], ['Copyright', n(0)], ['Trademark', n(7)], ['Licence', n(13).slice(0, 300) || n(14)], ['Web page', n(11)],
      ['Format', f.kind === 'TrueType' && f.outlines === 'TrueType curves' ? 'TrueType' : [f.kind, f.outlines].filter(Boolean).join(', ')], ['Colour', f.colour], ['Weight', String(f.weight)], ['Spacing', f.monospace ? 'Every character has the same width' : ''], ['Units per em', f.unitsPerEm || ''], ['Made', f.created ? f.created.toISOString().slice(0, 10) : ''], ['Internal name', n(6)],
    ]);
    const css = `seen-${++count}`;
    let refused = false;
    if (loaded) document.fonts.delete(loaded);
    try { loaded = new FontFace(css, f.data as BufferSource); await loaded.load(); document.fonts.add(loaded); } catch { refused = true; loaded = null; }
    if (mine.signal.aborted) return;
    if (refused && !f.chars.length) throw new Plain('This font is damaged. It lists no characters and the browser refused to load it.');
    root.style.setProperty('--face', css);

    // ---- the line you can type on
    const writes = SAMPLES.filter(([, probe]) => [...probe].every((c) => has.has(c.codePointAt(0)!)));
    const letters = String.fromCodePoint(...[...f.chars].filter((c) => c > 32 && !(c >= 0x7f && c < 0xa0) && !(c >= 0x300 && c < 0x370)).slice(0, 28));
    const samples = [...writes.map(([name, , line]) => ({ name, line })), ...(writes.length ? [] : [{ name: 'Characters', line: letters }])];
    let text = samples[0]!.line;
    const line = h('div', { class: 'line face', contenteditable: 'plaintext-only', spellcheck: 'false', role: 'textbox', 'aria-label': 'Sample text. Type to change it.' }, text);
    const falls = h('dl', { class: 'falls' });
    const steps = [96, 72, 48, 36, 24, 18, 14, 12, 10].map((px) => { const d = h('dd', { class: 'face' }, text); d.style.fontSize = `${px}px`; falls.append(h('div', null, h('dt', null, px), d)); return d; });
    line.addEventListener('input', () => { text = line.textContent ?? ''; for (const s of steps) s.textContent = text || ' '; });
    line.dir = 'auto';
    const narrow = root.clientWidth < 700;
    const size = slider('Size', { min: 12, max: 320, value: narrow ? 48 : 96, show: (v) => `${v} px` }, (v) => { line.style.fontSize = `${v}px`; });
    line.style.fontSize = `${size.get()}px`;

    // ---- axes
    const at = f.axes.map((a) => a.def);
    const vary = () => { root.style.fontVariationSettings = f.axes.length ? f.axes.map((a, i) => `${quote(a.tag)} ${at[i]}`).join(', ') : ''; };
    vary();
    const sliders = f.axes.map((a, i) => slider(a.name, { min: a.min, max: a.max, step: a.max - a.min > 20 ? 1 : 0.01, value: a.def, show: (v) => String(Number(v.toFixed(2))) }, (v) => { at[i] = v; vary(); if (named) named.value = '-1'; }));
    const pick = (i: number) => f.instances[i]?.at.forEach((v, k) => { at[k] = v; sliders[k]?.set(v); });
    const start = f.instances.findIndex((x) => x.at.every((v, k) => v === f.axes[k]!.def));
    const named = f.instances.length ? choice('Named style', f.instances.map((x) => x.name), (i) => { pick(i); vary(); }, start) : null;
    if (named) { named.prepend(h('option', { value: -1 }, 'Custom style')); named.value = String(start); }

    // ---- features
    const on = new Map<string, boolean>();
    const feats = f.features.filter((x) => !FIXED.has(x.tag));
    const feature = () => { root.style.fontFeatureSettings = [...on].map(([t, v]) => `${quote(t)} ${v ? 1 : 0}`).join(', ') || 'normal'; };
    feature();
    const switches = feats.map((x) => { const b = h('button', { class: 'btn', type: 'button', 'aria-pressed': String(BY_DEFAULT.has(x.tag)), onclick: () => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(v)); on.set(x.tag, v); feature(); } }, h('span', null, x.tag), x.name || 'No name given'); return b; });

    const legal = [...new Set([n(13), n(14), n(10)])].filter(Boolean);
    root.replaceChildren(
      ...(refused ? [h('p', { class: 'stop' }, 'The browser refused to load this font, so the text below is in a stand-in. The details and character list still come from the file.')] : []),
      line,
      h('div', { class: 'set' }, size.el, samples.length > 1 && choice('Writing', samples.map((s) => s.name), (i) => { text = samples[i]!.line; line.textContent = text; for (const s of steps) s.textContent = text; }), named, ...sliders.map((s) => s.el)),
      ...(switches.length ? [h('section', null, h('h2', null, 'Features', h('span', null, 'Turn one on to see it in the text')), h('div', { class: 'feats' }, ...switches))] : []),
      h('section', null, h('h2', null, 'Sizes'), falls),
      glyphs(f, mine.signal),
      ...(legal.length ? [h('section', null, h('h2', null, 'Terms and description'), ...legal.map((t) => h('p', { class: 'legal' }, t)))] : []),
    );
    root.scrollTop = 0;
  };

  /** Only the characters on screen exist as elements, so a font with 60,000 of them is no slower. */
  const glyphs = (f: Face, signal: AbortSignal): HTMLElement => {
    const cells = h('div', { class: 'cells', role: 'group', 'aria-label': 'Characters' }), big = h('div', { class: 'big face' }), what = h('dl');
    const live = new Map<number, HTMLButtonElement>();
    let cols = 1, side = 64, chosen = Math.max(0, f.chars.indexOf(0x41)), name: ((c: number) => string) | null = null;
    const hex = (c: number) => `U+${c.toString(16).toUpperCase().padStart(4, '0')}`;
    const row = (k: string, v: string) => (v ? h('div', null, h('dt', null, k), h('dd', null, v)) : null);
    const glyph = (c: number) => ((c >= 0x300 && c < 0x370) || (c >= 0x20d0 && c < 0x2100) ? '\u25cc' : '') + String.fromCodePoint(c);
    const tell = () => {
      const c = f.chars[chosen];
      if (c === undefined) return;
      big.textContent = glyph(c);
      const s = name?.(c) ?? '';
      what.replaceChildren(...[row('Name', s ? s[0]! + s.slice(1).toLowerCase().replace(/ [a-z](?= |$)/g, (x) => x.toUpperCase()) : name ? 'No name' : ''), row('Code point', hex(c)), row('In HTML', `&#x${c.toString(16).toUpperCase()};`), row('In UTF-8', Array.from(new TextEncoder().encode(String.fromCodePoint(c)), (x) => x.toString(16).toUpperCase().padStart(2, '0')).join(' '))].filter((x) => x !== null));
      for (const [i, b] of live) b.setAttribute('aria-pressed', String(i === chosen));
    };
    const draw = () => {
      if (signal.aborted) return;
      const w = cells.clientWidth;
      if (!w) return;
      cols = Math.max(1, Math.floor(w / 60));
      side = w / cols;
      cells.style.height = `${Math.ceil(f.chars.length / cols) * side}px`;
      const top = root.getBoundingClientRect().top - cells.getBoundingClientRect().top;
      const a = Math.max(0, Math.floor(top / side) - 2) * cols, z = Math.min(f.chars.length, (Math.ceil((top + root.clientHeight) / side) + 2) * cols);
      // The chosen character always exists, so the Tab key can reach the map from above.
      for (const [i, b] of live) if ((i < a || i >= z) && i !== chosen) { b.remove(); live.delete(i); }
      for (let i = a; i < z; i++) put(i);
      if (chosen < a || chosen >= z) put(chosen);
    };
    const put = (i: number) => {
      if (i < f.chars.length) {
        let b = live.get(i);
        if (!b) { b = h('button', { type: 'button', class: 'face', tabindex: i === chosen ? 0 : -1, 'aria-label': hex(f.chars[i]!), 'aria-pressed': String(i === chosen) }, glyph(f.chars[i]!)); b.dataset.i = String(i); live.set(i, b); cells.append(b); }
        b.style.cssText = `left:${(i % cols) * side}px;top:${Math.floor(i / cols) * side}px;width:${side}px;height:${side}px`;
      }
    };
    const choose = (i: number, focus: boolean) => {
      i = Math.max(0, Math.min(f.chars.length - 1, i));
      live.get(chosen)?.setAttribute('tabindex', '-1');
      chosen = i;
      const y = cells.getBoundingClientRect().top - root.getBoundingClientRect().top + Math.floor(i / cols) * side;
      if (y < 0) root.scrollTop += y; else if (y + side > root.clientHeight) root.scrollTop += y + side - root.clientHeight;
      draw(); tell();
      live.get(i)?.setAttribute('tabindex', '0');
      if (focus) live.get(i)?.focus({ preventScroll: true });
    };
    cells.addEventListener('click', (e) => { const i = (e.target as HTMLElement).closest('button')?.dataset.i; if (i) choose(+i, false); });
    cells.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key]; if (d) { e.preventDefault(); choose(chosen + d, true); } });
    let queued = false;
    root.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; draw(); }); } }, { passive: true, signal });
    const ro = new ResizeObserver(draw);
    ro.observe(cells); ro.observe(root);
    signal.addEventListener('abort', () => ro.disconnect());
    tell();
    void import('./lib/media-uninames').then((m) => { if (!signal.aborted) { name = namer(m.default); tell(); } }).catch(() => {});
    return h('section', null, h('h2', null, 'Characters', h('span', null, plural(f.chars.length, 'character'))), f.chars.length ? h('div', { class: 'map' }, cells, h('div', { class: 'one' }, big, what)) : h('p', { class: 'dim' }, 'This font lists no characters.'));
  };
  await show(fonts[0]!);
};
export default render;
