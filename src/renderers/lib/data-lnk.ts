import { cstrAt, hexs, latin, Reader, utf16, zstr } from './data-bin';

export interface Link { target: string; args: string; icon: string; folder: string; about: string; rows: [string, string][]; extra: { title: string; rows: [string, string][] }[]; made: number; size: number; runs: string }

const filetime = (n: bigint) => (n ? Number(n / 10000n) - 11644473600000 : 0);
export const HKEY: Record<number, string> = { 0: '', 1: 'Alt', 2: 'Ctrl', 4: 'Shift' };
const FOLDER: Record<string, string> = { '20d04fe0-3aea-1069-a2d8-08002b30309d': 'This PC', '031e4825-7b94-4dc3-b131-e946b44c8dd5': 'Libraries', '208d2c60-3aea-1069-a2d7-08002b30309d': 'Network', '21ec2020-3aea-1069-a2dd-08002b30309d': 'Control Panel', '26ee0668-a00a-44d7-9371-beb064c98683': 'Control Panel', '450d8fba-ad25-11d0-98a8-0800361b1103': 'Documents', '645ff040-5081-101b-9f08-00aa002f954e': 'Recycle Bin', '871c5380-42a0-1069-a2ea-08002b30309d': 'Internet Explorer', '59031a47-3f72-44a7-89c5-5595fe6b30ee': 'User folder', '679f85cb-0220-4080-b29b-5540cc05aab6': 'Quick access', 'f3364ba0-65b9-11ce-a9ba-00aa004ae837': 'Users' };
const guid = (b: Uint8Array) => { const r = new Reader(b), p = (n: number, w: number) => n.toString(16).padStart(w, '0'); return `${p(r.u32(), 8)}-${p(r.u16(), 4)}-${p(r.u16(), 4)}-${hexs(r.bytes(2))}-${hexs(r.bytes(6))}`; };

/** Reads a Windows shell link (.lnk). */
export function readLnk(b: Uint8Array): Link {
  const r = new Reader(b);
  if (r.u32() !== 0x4c) throw new Error('This is not a Windows shortcut.');
  r.skip(16);
  const flags = r.u32(), attrs = r.u32(), made = filetime(r.u64()), used = filetime(r.u64()), changed = filetime(r.u64()), size = r.u32(), iconN = r.i32(), show = r.u32(), key = r.u8(), mod = r.u8();
  r.skip(10);
  const wide = !!(flags & 128), rows: [string, string][] = [], extra: Link['extra'] = [];
  let ids = '', target = '', label = '';
  if (flags & 1) {
    const end = r.u16() + r.p, parts: string[] = [];
    while (r.p + 2 <= end) {
      const n = r.u16();
      if (n < 2) break;
      const d = r.bytes(n - 2), t = d[0]!;
      if (t === 0x1f && d.length >= 18) parts.push(FOLDER[guid(d.subarray(2, 18))] ?? `{${guid(d.subarray(2, 18))}}`);
      else if ((t & 0x70) === 0x20) parts.push(latin(d.subarray(1)).replace(/\0[\s\S]*$/, '').replace(/\\$/, ''));
      else if ((t & 0x70) === 0x30) {
        let nm = t & 4 ? utf16(d.subarray(12)) : zstr(d.subarray(12));
        // The long name is in an extension block that ends with its own offset.
        const x = d.length > 2 ? new DataView(d.buffer, d.byteOffset + d.length - 2, 2).getUint16(0, true) - 2 : 0;
        if (x > 12 && x + 20 < d.length && new DataView(d.buffer, d.byteOffset + x + 4, 4).getUint32(0, true) === 0xbeef0004) {
          const v = new DataView(d.buffer, d.byteOffset + x + 2, 2).getUint16(0, true), s = utf16(d.subarray(x + (v >= 9 ? 46 : v === 8 ? 42 : v === 7 ? 38 : 20)));
          if (s && /^[^\0-\x1f]+$/.test(s)) nm = s;
        }
        parts.push(nm);
      } else if (t === 0x61) { const m = /https?:[^\0]+/.exec(latin(d)) ?? /https?:[^\0]+/.exec(utf16(d.subarray(d.length % 2 ? 1 : 0))); if (m) parts.push(m[0]); } else if (t === 0x71 || t === 0x74) parts.push('settings item');
    }
    r.seek(end);
    ids = parts.join('\\').replace(/^This PC\\(?=[A-Z]:)/, '');
  }
  if (flags & 2) {
    const at = r.p, n = r.u32(), hl = r.u32(), f = r.u32(), vol = r.u32(), base = r.u32(), net = r.u32(), tail = r.u32();
    const wb = hl >= 0x24 ? r.u32() : 0, wt = hl >= 0x28 ? r.u32() : 0;
    const w = (o: number) => utf16(b.subarray(at + o, at + n));
    const end = wt ? w(wt) : cstrAt(b, at + tail);
    if (f & 1) {
      target = (wb ? w(wb) : cstrAt(b, at + base)) + end;
      const k = r.seek(at + vol + 4).u32(), serial = r.u32();
      label = cstrAt(b, at + vol + r.u32());
      rows.push(['Drive', `${['Unknown', 'Unknown', 'Removable', 'Fixed', 'Network', 'CD or DVD', 'RAM disk'][k] ?? 'Unknown'}${label ? ` "${label}"` : ''}, number ${hexs(new Uint8Array([serial >>> 24, serial >> 16, serial >> 8, serial]))}`]);
    }
    if (f & 2) { r.seek(at + net + 8); const share = cstrAt(b, at + net + r.u32()); if (!target) target = `${share}${end ? `\\${end}` : ''}`; rows.push(['Network share', share]); }
    r.seek(at + n);
  }
  const text = () => { const n = r.u16(); return wide ? new TextDecoder('utf-16le').decode(r.bytes(n * 2)) : latin(r.bytes(n)); };
  const about = flags & 4 ? text() : '', rel = flags & 8 ? text() : '', folder = flags & 16 ? text() : '', args = flags & 32 ? text() : '', icon = flags & 64 ? text() : '';
  let env = '';
  while (r.left >= 8) {
    const n = r.u32();
    if (n < 8) break;
    const sig = r.u32(), d = new Reader(r.bytes(Math.min(n - 8, r.left)));
    if (sig === 0xa0000001) env = utf16(d.b.subarray(260)) || zstr(d.b.subarray(0, 260));
    if (sig === 0xa0000003 && d.b.length >= 88) {
      const m = guid(d.b.subarray(72, 88));
      extra.push({ title: 'Where it was made', rows: [['Computer name', zstr(d.b.subarray(8, 24))], ['Network card', m[14] === '1' ? hexs(d.b.subarray(82, 88), ':') : ''], ['File id', m]] });
    }
  }
  if (!target) target = env || ids || rel;
  if (env && env !== target) rows.push(['Written with variables', env]);
  if (rel && rel !== target) rows.push(['Relative path', rel]);
  rows.push(['Opens', { 1: 'In a normal window', 3: 'Maximised', 7: 'Minimised, out of sight' }[show] ?? ''], ['Shortcut key', key ? `${[HKEY[mod & 2], HKEY[mod & 4], HKEY[mod & 1]].filter(Boolean).join('+')}+${key >= 0x70 && key <= 0x87 ? `F${key - 0x6f}` : String.fromCharCode(key)}` : ''], ['Asks for administrator rights', flags & 0x2000 ? 'Yes' : '']);
  extra.unshift({ title: 'The target when the shortcut was made', rows: [['Kind', attrs & 16 ? 'Folder' : attrs ? 'File' : ''], ['Size', size ? `${size.toLocaleString('en')} bytes` : ''], ['Made', iso(made)], ['Changed', iso(changed)], ['Opened', iso(used)]] });
  return { target, args, icon: icon ? `${icon}${iconN ? `, picture ${iconN}` : ''}` : '', folder, about, rows, extra, made, size, runs: risky(target, args) };
}
const iso = (n: number) => (n ? new Date(n).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC') : '');

/** Names the risky program a shortcut starts, or ''. */
export function risky(target: string, args = ''): string {
  const all = `${target} ${args}`;
  const m = /(?:^|[\\/"'\s&|^(])(powershell|pwsh|cmd|mshta|wscript|cscript|rundll32|regsvr32|msiexec|certutil|bitsadmin|curl|wmic|forfiles|msbuild|installutil|conhost|schtasks|reg|bash|wsl|python\w*)(?:\.exe)?(?=$|[\s"'&|^,)])/i.exec(all);
  if (m) return m[1]!.toLowerCase();
  const f = /\.(js|jse|vbs|vbe|wsf|hta|ps1|bat|cmd|scr|pif)(?=$|["'\s])/i.exec(target);
  return f ? `a .${f[1]!.toLowerCase()} script` : '';
}
