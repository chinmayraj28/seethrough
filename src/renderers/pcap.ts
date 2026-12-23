import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { hexdump, num, pause, when } from './lib/data-bin';
import { capture, dissect, type Told } from './lib/data-pcap';
import { dataTable, doc, finder, kv, modes, sect, table } from './lib/data-ui';

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes();
  if (b.length < 24) throw new Error('This network capture is damaged or cut short.');
  const c = capture(b), p = c.packets;
  const start = p.find((x) => !Number.isNaN(x.time))?.time ?? 0;
  let last = start, bytes = 0;
  for (const x of p) { if (x.time > last) last = x.time; bytes += x.full; }
  const secs = (last - start) / 1000;
  ctx.facts([['Format', c.kind], ['Packets', num(p.length)], ['Started', p.length ? when(Math.round(start)) : ''], ['Lasted', secs ? (secs < 120 ? `${secs.toFixed(3)} s` : `${num(Math.round(secs / 60))} min`) : ''], ['Traffic', `${num(bytes)} bytes`], ['Network type', c.links.join(', ')], ...c.notes.slice(0, 12)]);
  if (c.short) ctx.finding('warn', 'The capture is damaged or cut short after the last packet shown.');
  if (c.capped) ctx.finding('info', 'Only the first three million packets are listed.');
  const seen = new Map<number, Told>();
  const tell = (i: number) => {
    let t = seen.get(i);
    if (!t) { const x = p[i]!; t = dissect(b.subarray(x.at, x.at + x.size), x.link); if (seen.size > 50_000) seen.clear(); seen.set(i, t); }
    return t;
  };
  const packets = dataTable({
    columns: ['Time (s)', 'From', 'To', 'Protocol', 'Bytes', 'Summary'], rows: p.length, empty: 'This capture holds no packets',
    row: (i) => { const t = tell(i), x = p[i]!; return [{ text: Number.isNaN(x.time) ? '' : ((x.time - start) / 1000).toFixed(6), num: true }, t.from, t.to, t.proto, x.full, t.text]; },
    about: (i) => {
      const t = tell(i), x = p[i]!;
      return h('div', { class: 'dv-about dv-packet' }, h('div', null, h('b', null, `Packet ${num(i + 1)}`), h('p', { class: 'dim' }, `${Number.isNaN(x.time) ? '' : `${when(Math.round(x.time))}. `}${x.size < x.full ? `Only ${num(x.size)} of ${num(x.full)} bytes were kept.` : ''}`),
        ...t.layers.map((l) => sect(l.name, kv(l.rows)))), h('pre', { class: 'mono', tabindex: 0 }, hexdump(b.subarray(x.at, x.at + x.size), 0, 4096)));
    },
    tools: finder(async (q, from, say) => {
      const s = q.toLowerCase();
      for (let i = from, t = performance.now(); i < p.length; i++) {
        const x = tell(i);
        if (`${x.from} ${x.to} ${x.proto} ${x.text}`.toLowerCase().includes(s)) return i;
        if (performance.now() - t > 40) { say(`Looking at packet ${num(i)}`); await pause(); if (ctx.signal.aborted) return -1; t = performance.now(); }
      }
      return -1;
    }, (i) => packets.jump(i), 'Find in packets'),
  });

  // Totals come after the list is on screen.
  const protos = new Map<string, [number, number]>(), pairs = new Map<string, [number, number]>(), hosts = new Map<string, number>(), plain = new Set<string>();
  const bare = (s: string) => s.replace(/^\[(.*)\]:\d+$/, '$1').replace(/^([\d.]+):\d+$/, '$1');
  const total = (async () => {
    const n = Math.min(p.length, 500_000);
    for (let i = 0, t = performance.now(); i < n; i++) {
      const x = tell(i), k = `${bare(x.from)}\0${bare(x.to)}`, k2 = `${bare(x.to)}\0${bare(x.from)}`, size = p[i]!.full;
      const add = (m: Map<string, [number, number]>, key: string) => { const v = m.get(key); if (v) { v[0]++; v[1] += size; } else m.set(key, [1, size]); };
      add(protos, x.proto);
      if (x.from) add(pairs, pairs.has(k2) ? k2 : k);
      if (x.host) hosts.set(x.host, (hosts.get(x.host) ?? 0) + 1);
      if (x.plain) plain.add(x.plain);
      if (performance.now() - t > 25) { await pause(); if (ctx.signal.aborted) return; t = performance.now(); }
    }
    if (plain.size) ctx.finding('warn', `This capture contains ${[...plain].slice(0, 3).join(' and ')} in readable form.`);
  })();
  ctx.root.append(modes([
    ['Packets', () => packets],
    ['Totals', async () => {
      await total;
      const top = <V>(m: Map<string, V>, by: (v: V) => number) => [...m].sort((x, y) => by(y[1]) - by(x[1])).slice(0, 200);
      return doc(p.length > 500_000 && sect('Totals of the first 500,000 packets'), sect('Protocols', table(['Protocol', 'Packets', 'Bytes'], top(protos, (v) => v[0]).map(([k, v]) => [k, num(v[0]), num(v[1])]), [1, 2])),
        hosts.size > 0 && sect('Names looked up or visited', table(['Name', 'Times'], top(hosts, (v) => v).map(([k, v]) => [k, num(v)]), [1])),
        sect('Who talked to whom', table(['One side', 'Other side', 'Packets', 'Bytes'], top(pairs, (v) => v[1]).map(([k, v]) => [...k.split('\0'), num(v[0]), num(v[1])]), [2, 3])));
    }],
  ]));
};

export default render;
