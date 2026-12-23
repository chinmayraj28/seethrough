import { hexs, latin, Reader, utf8 } from './data-bin';

// Network captures: finds every packet, then explains one at a time.

export interface Packet { at: number; size: number; full: number; time: number; link: number }
export interface Capture { kind: string; packets: Packet[]; short: boolean; links: string[]; notes: [string, string][]; capped: boolean }
export interface Layer { name: string; rows: [string, string][] }
export interface Told { from: string; to: string; proto: string; text: string; layers: Layer[]; host?: string; plain?: string }

const LINK: Record<number, string> = { 0: 'BSD loopback', 1: 'Ethernet', 101: 'Raw IP', 105: 'Wi-Fi', 113: 'Linux cooked', 127: 'Wi-Fi with radio details', 276: 'Linux cooked v2', 12: 'Raw IP', 14: 'Raw IP', 195: '802.15.4', 220: 'USB on Linux', 228: 'IPv4', 229: 'IPv6', 251: 'Bluetooth LE', 201: 'Bluetooth' };
const MAX = 3_000_000;

export function capture(b: Uint8Array): Capture {
  const r = new Reader(b), m = r.u32(), out: Packet[] = [], links = new Set<string>(), notes: [string, string][] = [];
  const link = (n: number) => { links.add(LINK[n] ?? `type ${n}`); return n; };
  if (m !== 0x0a0d0d0a) {
    const nano = m === 0xa1b23c4d || m === 0x4d3cb2a1;
    if (m !== 0xa1b2c3d4 && !nano && m !== 0xd4c3b2a1) throw new Error('This is not a network capture.');
    r.le = m === 0xa1b2c3d4 || m === 0xa1b23c4d;
    const v = `${r.u16()}.${r.u16()}`;
    r.skip(8);
    const snap = r.u32(), l = link(r.u32() & 0xffff);
    let short = false;
    while (r.left && out.length < MAX) {
      if (r.left < 16) { short = true; break; }
      const s = r.u32(), f = r.u32(), n = r.u32(), full = r.u32();
      if (n > r.left) { short = true; break; }
      out.push({ at: r.p, size: n, full, time: s * 1000 + f / (nano ? 1e6 : 1e3), link: l });
      r.p += n;
    }
    return { kind: `pcap version ${v}`, packets: out, short, links: [...links], notes: [['Most bytes kept per packet', snap.toLocaleString('en')]], capped: out.length >= MAX };
  }
  let ifs: { link: number; per: number; base: number }[] = [], short = false;
  r.seek(0);
  while (r.left && out.length < MAX) {
    const at = r.p;
    try {
      let t = r.u32();
      if (t === 0x0a0d0d0a) { r.p += 4; const o = new DataView(b.buffer, b.byteOffset + r.p, 4).getUint32(0, true); r.le = o === 0x1a2b3c4d; r.p = at + 4; ifs = []; t = 0x0a0d0d0a; }
      const len = r.u32();
      if (len < 12 || len % 4 || at + len > b.length) throw 0;
      const end = at + len - 4;
      const opts = (f: (k: number, v: Uint8Array) => void) => { while (r.p + 4 <= end) { const k = r.u16(), n = r.u16(); if (!k) break; f(k, r.bytes(n)); r.p = Math.min(end, Math.ceil(r.p / 4) * 4); } };
      if (t === 0x0a0d0d0a) { r.skip(16); opts((k, v) => { const w = { 1: 'Comment', 2: 'Computer', 3: 'System', 4: 'Captured with' }[k]; if (w) notes.push([w, utf8(v)]); }); } else if (t === 1) {
        const i = { link: link(r.u16()), per: 1e3, base: 0 };
        r.skip(6);
        opts((k, v) => { if (k === 2) notes.push(['Network interface', utf8(v)]); if (k === 9) i.per = (v[0]! & 128 ? 2 ** (v[0]! & 127) : 10 ** v[0]!) / 1000; if (k === 11) notes.push(['Capture filter', utf8(v.subarray(1))]); });
        ifs.push(i);
      } else if (t === 6 || t === 2) {
        const i = ifs[t === 6 ? r.u32() : r.u16()] ?? { link: 1, per: 1e3, base: 0 };
        if (t === 2) r.u16();
        const hi = r.u32(), lo = r.u32(), n = r.u32(), full = r.u32();
        if (r.p + n > end) throw 0;
        out.push({ at: r.p, size: n, full, time: Number((BigInt(hi) << 32n) | BigInt(lo)) / i.per, link: i.link });
      } else if (t === 3) { const full = r.u32(), n = Math.min(full, end - r.p); out.push({ at: r.p, size: n, full, time: NaN, link: ifs[0]?.link ?? 1 }); }
      r.seek(at + len);
    } catch { if (at === 0) throw new Error('This network capture is damaged or cut short.'); short = true; break; }
  }
  return { kind: 'pcapng', packets: out, short, links: [...links], notes, capped: out.length >= MAX };
}

const mac = (b: Uint8Array) => hexs(b, ':');
const v4 = (b: Uint8Array) => b.join('.');
export function v6(b: Uint8Array): string {
  const g = Array.from({ length: 8 }, (_, i) => ((b[i * 2]! << 8) | b[i * 2 + 1]!).toString(16));
  let best = -1, n = 1;
  for (let i = 0; i < 8; i++) { let j = i; while (j < 8 && g[j] === '0') j++; if (j - i > n) { best = i; n = j - i; } }
  return best < 0 ? g.join(':') : `${g.slice(0, best).join(':')}::${g.slice(best + n).join(':')}`;
}
const ETH: Record<number, string> = { 0x0800: 'IPv4', 0x86dd: 'IPv6', 0x0806: 'ARP', 0x8100: 'VLAN', 0x88cc: 'LLDP', 0x888e: 'Wi-Fi or network sign-in', 0x8863: 'PPPoE', 0x8864: 'PPPoE' };
const IPP: Record<number, string> = { 1: 'ICMP', 2: 'IGMP', 6: 'TCP', 17: 'UDP', 41: 'IPv6 in IPv4', 47: 'GRE', 50: 'IPsec', 51: 'IPsec', 58: 'ICMPv6', 89: 'OSPF', 132: 'SCTP' };
const PORT: Record<number, string> = { 20: 'FTP data', 21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 67: 'DHCP', 68: 'DHCP', 69: 'TFTP', 80: 'HTTP', 88: 'Kerberos', 110: 'POP3', 123: 'NTP', 137: 'NetBIOS', 138: 'NetBIOS', 143: 'IMAP', 161: 'SNMP', 389: 'LDAP', 443: 'HTTPS', 445: 'SMB', 500: 'IPsec', 514: 'Syslog', 546: 'DHCPv6', 547: 'DHCPv6', 587: 'SMTP', 993: 'IMAP', 995: 'POP3', 1883: 'MQTT', 1900: 'SSDP', 3306: 'MySQL', 3389: 'Remote Desktop', 3478: 'STUN', 5060: 'SIP', 5353: 'mDNS', 5355: 'LLMNR', 5432: 'PostgreSQL', 6379: 'Redis', 51820: 'WireGuard' };
const QT: Record<number, string> = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV', 41: 'OPT', 43: 'DS', 46: 'RRSIG', 48: 'DNSKEY', 64: 'SVCB', 65: 'HTTPS', 255: 'ANY', 257: 'CAA' };

/** Explains one packet. Cut-off packets are explained as far as they go. */
export function dissect(b: Uint8Array, link: number): Told {
  const t: Told = { from: '', to: '', proto: LINK[link] ?? 'Unknown', text: '', layers: [] };
  const r = new Reader(b, false);
  try {
    if (link === 1) {
      const to = mac(r.bytes(6)), from = mac(r.bytes(6));
      let e = r.u16();
      const rows: [string, string][] = [['From', from], ['To', to === 'ff:ff:ff:ff:ff:ff' ? `${to} (everyone)` : to]];
      while (e === 0x8100 || e === 0x88a8) { rows.push(['VLAN', String(r.u16() & 4095)]); e = r.u16(); }
      rows.push(['Carries', e < 1536 ? 'LLC' : (ETH[e] ?? `0x${e.toString(16)}`)]);
      t.from = from; t.to = to;
      t.layers.push({ name: 'Ethernet', rows });
      ether(r, e, t);
    } else if (link === 113 || link === 276) {
      let e;
      if (link === 113) { r.skip(6); t.from = mac(r.bytes(8).subarray(0, 6)); e = r.u16(); } else { e = r.u16(); r.skip(10); t.from = mac(r.bytes(8).subarray(0, 6)); }
      t.layers.push({ name: 'Linux cooked capture', rows: [['From', t.from]] });
      ether(r, e, t);
    } else if (link === 0) { const f = r.u32(), f2 = f > 255 ? f >>> 24 : f; t.layers.push({ name: 'Loopback', rows: [] }); ether(r, f2 === 2 ? 0x800 : 0x86dd, t); } else if ([12, 14, 101, 228, 229].includes(link)) ether(r, (b[0]! >> 4) === 6 ? 0x86dd : 0x800, t);
    else if (link === 105 || link === 127) wifi(r, link, t);
    else t.text = `${b.length} bytes`;
  } catch { t.text = `${t.text ? `${t.text}, ` : ''}cut short`; }
  return t;
}

function wifi(r: Reader, link: number, t: Told) {
  if (link === 127) { r.skip(2); r.le = true; const n = r.u16(); r.le = false; r.seek(n); }
  const f = r.u8(), type = (f >> 2) & 3, sub = f >> 4;
  r.skip(3);
  t.proto = 'Wi-Fi';
  const to = mac(r.bytes(6));
  t.to = to;
  if (type === 1) { t.text = ({ 8: 'Block ack request', 9: 'Block ack', 10: 'Power save poll', 11: 'Request to send', 12: 'Clear to send', 13: 'Acknowledged' } as Record<number, string>)[sub] ?? 'Control'; return; }
  t.from = mac(r.bytes(6));
  t.layers.push({ name: 'Wi-Fi', rows: [['From', t.from], ['To', t.to]] });
  if (type === 0) {
    t.text = ({ 0: 'Join request', 1: 'Join answer', 4: 'Looking for networks', 5: 'Network answers', 8: 'Network announces itself', 10: 'Left', 11: 'Sign-in', 12: 'Removed from network' } as Record<number, string>)[sub] ?? 'Management';
    if (sub === 8 || sub === 5 || sub === 4) { r.skip(8 + (sub === 4 ? 0 : 12)); if (r.u8() === 0) { const s = r.utf8(r.u8()); t.text += s ? `: ${s}` : ': hidden name'; } }
  } else t.text = 'Data';
}

function ether(r: Reader, e: number, t: Told) {
  if (e === 0x800) {
    const at = r.p, h = r.u8(), hl = (h & 15) * 4;
    if (h >> 4 !== 4 || hl < 20) { t.proto = 'IPv4'; t.text = 'damaged header'; return; }
    r.u8();
    const len = r.u16(), id = r.u16(), fr = r.u16(), ttl = r.u8(), p = r.u8();
    r.u16();
    t.from = v4(r.bytes(4)); t.to = v4(r.bytes(4));
    t.layers.push({ name: 'IPv4', rows: [['From', t.from], ['To', t.to], ['Carries', IPP[p] ?? `protocol ${p}`], ['Hops left', String(ttl)], ['Length', `${len} bytes`], ['Packet number', String(id)], ['Fragment', fr & 0x3fff ? `at byte ${(fr & 0x1fff) * 8}${fr & 0x2000 ? ', more follow' : ', the last one'}` : '']] });
    r.seek(at + hl);
    if (fr & 0x1fff) { t.proto = IPP[p] ?? 'IPv4'; t.text = 'Later part of a split packet'; return; }
    carry(new Reader(r.b.subarray(0, len >= hl ? Math.min(r.b.length, at + len) : r.b.length), false).seek(r.p), p, t);
  } else if (e === 0x86dd) {
    const at = r.p;
    r.u32();
    const len = r.u16();
    let p = r.u8();
    const ttl = r.u8();
    t.from = v6(r.bytes(16)); t.to = v6(r.bytes(16));
    while ([0, 43, 44, 60, 51].includes(p)) { const k = p, n = r.u8(), l = r.u8(); r.skip(k === 44 ? 6 : k === 51 ? (l + 2) * 4 - 2 : l * 8 + 6); p = n; }
    t.layers.push({ name: 'IPv6', rows: [['From', t.from], ['To', t.to], ['Carries', IPP[p] ?? `protocol ${p}`], ['Hops left', String(ttl)], ['Length', `${len} bytes`]] });
    carry(new Reader(r.b.subarray(0, len ? Math.min(r.b.length, at + 40 + len) : r.b.length), false).seek(r.p), p, t);
  } else if (e === 0x806) {
    r.skip(6);
    const op = r.u16(), sm = mac(r.bytes(6)), si = v4(r.bytes(4));
    r.skip(6);
    const ti = v4(r.bytes(4));
    t.proto = 'ARP'; t.text = op === 1 ? (si === ti ? `${si} announces itself` : `Who has ${ti}? Tell ${si}`) : `${si} is at ${sm}`;
    t.layers.push({ name: 'ARP', rows: [['Kind', op === 1 ? 'Question' : 'Answer'], ['Sender', `${si}, ${sm}`], ['Target', ti]] });
  } else { t.proto = ETH[e] ?? (e < 1536 ? 'LLC' : `0x${e.toString(16)}`); t.text = `${r.left} bytes`; }
}

function carry(r: Reader, p: number, t: Told) {
  t.proto = IPP[p] ?? `IP protocol ${p}`;
  if (p === 6) {
    const s = r.u16(), d = r.u16(), seq = r.u32(), ack = r.u32(), h = r.u8() >> 4, f = r.u8(), win = r.u16();
    const flags = ['FIN', 'SYN', 'RST', 'PSH', 'ACK', 'URG'].filter((_, i) => f & (1 << i));
    r.skip(4 + Math.max(0, h * 4 - 20));
    t.layers.push({ name: 'TCP', rows: [['From port', port(s)], ['To port', port(d)], ['Flags', flags.join(', ')], ['Position', String(seq)], ['Received up to', f & 16 ? String(ack) : ''], ['Window', String(win)], ['Data', `${r.left} bytes`]] });
    t.from = at(t.from, s); t.to = at(t.to, d);
    const what = f & 2 ? (f & 16 ? 'Connection accepted' : 'Connection request') : f & 4 ? 'Connection reset' : f & 1 ? 'Connection closing' : r.left ? `${r.left} bytes of data` : 'Received';
    t.text = `${what}  [${flags.join(', ')}]`;
    if (r.left) app(r, s, d, t, true);
  } else if (p === 17) {
    const s = r.u16(), d = r.u16(), n = r.u16();
    r.u16();
    t.layers.push({ name: 'UDP', rows: [['From port', port(s)], ['To port', port(d)], ['Length', `${n} bytes`]] });
    t.from = at(t.from, s); t.to = at(t.to, d);
    t.text = `${r.left} bytes of data`;
    app(r, s, d, t, false);
  } else if (p === 1 || p === 58) {
    const k = r.u8(), c = r.u8();
    r.u16();
    const N = p === 1 ? { 0: 'Ping answer', 3: 'Cannot be reached', 5: 'Use another route', 8: 'Ping', 11: 'Took too many hops' } : { 1: 'Cannot be reached', 2: 'Packet too big', 3: 'Took too many hops', 128: 'Ping', 129: 'Ping answer', 133: 'Looking for routers', 134: 'Router announces itself', 135: 'Looking for a neighbour', 136: 'Neighbour answers', 143: 'Group membership' };
    t.text = (N as unknown as Record<number, string>)[k] ?? `type ${k}, code ${c}`;
    if (/^Ping/.test(t.text)) { const id = r.u16(); t.text += `, number ${r.u16()} of ${id}`; }
    t.layers.push({ name: t.proto, rows: [['Kind', t.text], ['Type and code', `${k}, ${c}`]] });
  } else t.text = `${r.left} bytes`;
}
const port = (n: number) => (PORT[n] ? `${n} (${PORT[n]})` : String(n));
const at = (ip: string, p: number) => (ip.includes(':') ? `[${ip}]:${p}` : `${ip}:${p}`);

function app(r: Reader, s: number, d: number, t: Told, tcp: boolean) {
  const b = r.b.subarray(r.p), either = (...p: number[]) => p.includes(s) || p.includes(d);
  if (!tcp && either(53, 5353, 5355)) return dns(new Reader(b, false), t, either(5353) ? 'mDNS' : either(5355) ? 'LLMNR' : 'DNS');
  if (tcp && either(53) && b.length > 14) return dns(new Reader(b.subarray(2), false), t, 'DNS');
  if (tcp && b[0] === 0x16 && b[1] === 3) return tls(new Reader(b, false), t);
  if (tcp && b[0]! >= 0x14 && b[0]! <= 0x17 && b[1] === 3) { t.proto = 'TLS'; t.text = { 0x14: 'Switches to encryption', 0x15: 'Alert', 0x17: `Encrypted data, ${b.length} bytes` }[b[0]!]!; return; }
  const head = latin(b.subarray(0, 4000));
  if (tcp && (/^(GET|POST|PUT|HEAD|DELETE|OPTIONS|PATCH|CONNECT) \S+ HTTP\/1/.test(head) || /^HTTP\/1\.\d \d{3}/.test(head))) {
    const lines = head.split('\r\n\r\n')[0]!.split('\r\n');
    t.proto = 'HTTP'; t.text = lines[0]!;
    const rows = lines.slice(1).map((l): [string, string] => { const i = l.indexOf(':'); return [l.slice(0, i), l.slice(i + 1).trim()]; }).filter(([k]) => k);
    t.host = rows.find(([k]) => /^host$/i.test(k))?.[1];
    if (t.host) t.text += `  ${t.host}`;
    if (rows.some(([k, v]) => /^authorization$/i.test(k) && /^basic /i.test(v))) t.plain = 'a web sign-in';
    t.layers.push({ name: 'HTTP', rows: [['First line', lines[0]!], ...rows] });
    return;
  }
  if (tcp && either(21, 23, 25, 110, 143, 587) && b.length) {
    t.proto = PORT[PORT[d] ? d : s]!;
    const l = head.split(/\r?\n/)[0]!.replace(/[^\x20-\x7e]/g, '·');
    const secret = /^(PASS |\S+ LOGIN )/i.test(l);
    if (secret) t.plain = `${/^[FIS]/.test(t.proto) ? 'an' : 'a'} ${t.proto} password`;
    t.text = secret ? `${l.split(' ')[0]} (password sent in readable form)` : l.slice(0, 200);
    return;
  }
  if (tcp && /^SSH-/.test(head)) { t.proto = 'SSH'; t.text = head.split(/\r?\n/)[0]!; return; }
  if (!tcp && either(67, 68) && b.length > 240) {
    const k = { 1: 'Looking for an address', 2: 'Address offered', 3: 'Address asked for', 5: 'Address given', 6: 'Refused', 7: 'Address released' } as Record<number, string>, rows: [string, string][] = [['Client', mac(b.subarray(28, 34))], ['Address', v4(b.subarray(16, 20))]];
    t.proto = 'DHCP'; t.text = 'DHCP';
    for (let i = 240; i + 1 < b.length && b[i] !== 255; i += b[i] ? 2 + b[i + 1]! : 1) { const v = b.subarray(i + 2, i + 2 + b[i + 1]!); if (b[i] === 53) t.text = k[v[0]!] ?? 'DHCP'; if (b[i] === 12) rows.push(['Computer name', utf8(v)]); if (b[i] === 50) rows.push(['Address asked for', v4(v)]); if (b[i] === 3) rows.push(['Router', v4(v.subarray(0, 4))]); }
    t.layers.push({ name: 'DHCP', rows });
    return;
  }
  if (!tcp && either(443) && b[0]! & 0xc0) { t.proto = 'QUIC'; t.text = b[0]! & 0x80 ? 'Encrypted connection starting' : 'Encrypted data'; return; }
  if (!tcp && either(1900)) { t.proto = 'SSDP'; t.text = head.split('\r\n')[0]!.slice(0, 200); return; }
  const known = PORT[d] ?? PORT[s];
  if (known && known !== 'HTTPS' && known !== 'HTTP') t.proto = known;
}

function name(r: Reader): string {
  const out: string[] = [];
  let back = -1;
  for (let i = 0; i < 128; i++) {
    const n = r.u8();
    if (!n) break;
    if (n >= 192) { const to = ((n & 63) << 8) | r.u8(); if (back < 0) back = r.p; r.seek(to); continue; }
    out.push(r.utf8(n));
  }
  if (back >= 0) r.seek(back);
  return out.join('.') || '.';
}

function dns(r: Reader, t: Told, proto: string) {
  t.proto = proto;
  r.u16();
  const f = r.u16(), q = r.u16(), a = r.u16();
  r.u32();
  const qs = Array.from({ length: Math.min(q, 20) }, () => { const n = name(r), k = r.u16(); r.u16(); return `${QT[k] ?? `type ${k}`} ${n}`; });
  t.host = qs[0]?.split(' ')[1];
  const rows: [string, string][] = qs.map((x) => ['Question', x]), said: string[] = [];
  for (let i = 0; i < Math.min(a, 100); i++) {
    const n = name(r), k = r.u16();
    r.u16();
    const ttl = r.u32(), len = r.u16(), at = r.p;
    let v = '';
    if (k === 1) v = v4(r.bytes(4)); else if (k === 28) v = v6(r.bytes(16)); else if (k === 5 || k === 12 || k === 2) v = name(r); else if (k === 15) { r.u16(); v = name(r); } else if (k === 16) v = JSON.stringify(r.utf8(r.u8())); else if (k === 33) { r.u32(); const p = r.u16(); v = `${name(r)}:${p}`; } else v = `${len} bytes`;
    r.seek(at + len);
    said.push(v);
    rows.push(['Answer', `${n}  ${QT[k] ?? k}  ${v}  (keep ${ttl} s)`]);
  }
  const err = ['', 'Format error', 'Server failed', 'No such name', 'Not supported', 'Refused'][f & 15] ?? 'Error';
  t.text = f & 0x8000 ? `Answer for ${qs[0] ?? said[0] ?? ''}: ${err || said.slice(0, 4).join(', ') || 'nothing'}` : `Question: ${qs.join(', ')}`;
  t.layers.push({ name: proto, rows });
}

function tls(r: Reader, t: Told) {
  t.proto = 'TLS';
  r.skip(5);
  const k = r.u8();
  r.u24();
  t.text = ({ 1: 'Client says hello', 2: 'Server says hello', 11: 'Certificate', 12: 'Key exchange', 14: 'Server ready', 16: 'Key exchange' } as Record<number, string>)[k] ?? 'Encrypted handshake';
  if (k > 2) return;
  let ver = r.u16();
  r.skip(32);
  r.skip(r.u8());
  const rows: [string, string][] = [];
  if (k === 1) { const n = r.u16(); rows.push(['Ciphers offered', String(n / 2)]); r.skip(n); r.skip(r.u8()); } else { rows.push(['Cipher chosen', `0x${r.u16().toString(16).padStart(4, '0')}`]); r.u8(); }
  const end = r.p + 2 + r.u16();
  while (r.p + 4 <= end) {
    const x = r.u16(), n = r.u16(), e = new Reader(r.bytes(n), false);
    if (x === 0 && k === 1) { e.skip(3); t.host = e.utf8(e.u16()); rows.push(['Website', t.host]); t.text += ` to ${t.host}`; }
    if (x === 16) { e.u16(); const p: string[] = []; while (e.left) p.push(e.utf8(e.u8())); rows.push(['Offers', p.join(', ')]); }
    if (x === 43) { if (k === 2) ver = e.u16(); else { e.u8(); while (e.left) { const v = e.u16(); if (v < 0x0a00 && v > ver) ver = v; } } }
  }
  rows.unshift(['Version', { 0x301: 'TLS 1.0', 0x302: 'TLS 1.1', 0x303: 'TLS 1.2', 0x304: 'TLS 1.3' }[ver] ?? `0x${ver.toString(16)}`]);
  t.layers.push({ name: 'TLS', rows });
}
