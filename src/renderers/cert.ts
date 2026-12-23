import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { hexs, num, utf8, when } from './lib/data-bin';
import { asn1, body, inside, int, named, oid, said, tagName, type Node1 } from './lib/data-asn1';
import { b64, jks, pgp, sha, sshPrivate, sshPublic, type Packet, type Ssh } from './lib/data-keys';
import { cert, colons, dnText, isCert, isRequest, isRevoked, key, request, revoked, signedData, type Cert, type Key, type Rows } from './lib/data-x509';
import { tree } from './lib/data-tree';
import type { Model } from './lib/data-values';
import { dataTable, doc, kv, mono, picker, pre, sect, type Item, type KV } from './lib/data-ui';

const FIELD: Record<string, string> = { commonName: 'Common name', organization: 'Organization', organizationalUnit: 'Unit', country: 'Country', locality: 'City', state: 'State', street: 'Street', postalCode: 'Postcode', emailAddress: 'Email', serialNumber: 'Serial number', domainComponent: 'Domain part', userId: 'User', jurisdictionCountry: 'Registered in', businessCategory: 'Business kind', givenName: 'Given name', surname: 'Surname', title: 'Title' };
const EXT: Record<string, string> = { subjectAltName: 'Valid for', keyUsage: 'Key may be used for', extendedKeyUsage: 'Purposes', basicConstraints: 'Issuing rights', subjectKeyIdentifier: 'Key identifier', authorityKeyIdentifier: 'Issuer key identifier', cRLDistributionPoints: 'Revocation lists at', authorityInfoAccess: 'Issuer information', certificatePolicies: 'Policies', nameConstraints: 'Name limits', cRLNumber: 'List number', tlsFeature: 'TLS features' };
const words = (k: string) => { const s = EXT[k] ?? k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
const dnRows = (r: Rows): KV[] => r.map(([k, v]) => [FIELD[k] ?? k, v]);
const keyRows = (k: Key): KV[] => [['Kind', k.kind], ['Size', k.bits ? `${k.bits} bits` : ''], ...k.rows.map(([a, b]): KV => [a, a === 'Exponent' ? b : mono(b)])];
const extSect = (e: Cert['extensions']) => e.length > 0 && sect('Extensions', kv(e.map((x) => [`${words(x.name)}${x.critical ? ' (must be understood)' : ''}`, h('div', null, x.lines.length ? x.lines.slice(0, 300).map((l) => h('div', null, l)) : 'none')])));

/** The encoded structure, with bytes that hold more structure opened up. */
const deep = new WeakMap<Node1, Node1 | null>();
const more = (n: Node1) => { if (!deep.has(n)) deep.set(n, inside(n)); return deep.get(n)!; };
const model: Model = {
  describe: (v) => { const n = v as Node1; const k = n.made || more(n); return { text: k ? tagName(n) : said(n), cls: k ? 'dim' : n.tag === 2 ? 'num' : n.tag === 6 ? 'k' : n.tag === 3 || n.tag === 4 ? 'dim' : 'str', type: k ? (n.made ? `${n.kids.length} ${n.kids.length === 1 ? 'item' : 'items'}` : `${n.end - n.at} bytes`) : tagName(n), full: k ? undefined : n.tag === 3 || n.tag === 4 || (n.tag === 2 && n.end - n.at > 8) ? hexs(body(n)) : said(n) }; },
  words: (v) => { const n = v as Node1; return n.made ? '' : said(n); },
  kids: (v) => { const n = v as Node1, l = n.made ? n.kids : more(n) ? [more(n)!] : []; return l.length ? { n: l.length, at: (i) => ({ key: String(i), value: l[i]!, seg: `.${i}` }) } : null; },
};

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(64 << 20);
  const items: Item[] = [], certs: Cert[] = [];
  let open = 0, locked = 0;
  const raw = (n: Node1, group: string): void => void items.push({ label: 'Encoded structure', group, open: () => tree({ root: n, rootPath: 'root', model, depth: 3, signal: ctx.signal }) });
  const add = (label: string, group: string, make: () => Node | Promise<Node>, side = '') => items.push({ label, group, side, open: make });

  const addCert = (n: Node1, group = 'Certificates', alone = false) => {
    const c = cert(n), now = Date.now();
    certs.push(c);
    const state = c.to && +c.to < now ? 'Expired' : c.from && +c.from > now ? 'Not valid yet' : '';
    add(c.name, group, async () => doc(
      sect('Belongs to', kv(c.subject.length ? dnRows(c.subject) : [['Name', 'Left empty']])),
      sect(c.self ? 'Issued by itself' : 'Issued by', kv(dnRows(c.issuer))),
      sect('Validity', kv([['From', c.from ? when(+c.from) : 'unreadable'], ['Until', c.to ? when(+c.to) : 'unreadable'], ['State', state || `Valid for ${num(Math.max(0, Math.floor((+(c.to ?? 0) - now) / 86400000)))} more days`]])),
      sect('Fingerprints', kv([['SHA-256', mono(colons(await sha('SHA-256', c.der)))], ['SHA-1', mono(colons(await sha('SHA-1', c.der)))]])),
      sect('Public key', kv(keyRows(c.key))),
      extSect(c.extensions),
      sect('Certificate', kv([['Serial number', mono(c.serial)], ['Version', c.version], ['Signed with', c.signed]]))), state.toLowerCase());
    if (alone) raw(n, group);
  };
  const secret = (kind: string, safe: boolean, rows: KV[], group = 'Keys') => {
    if (safe) locked++; else open++;
    add('Private key', group, () => doc(sect('Private key', kv([['Kind', kind], ['Locked with a password', safe ? 'Yes' : 'No'], ...rows]), h('p', { class: 'dim' }, 'The secret numbers are not shown.'))));
  };
  const lockName = (n: Node1): string => { const a = named(n.kids[0]); return a === 'PBES2' ? [n.kids[1]?.kids[0]?.kids[0], n.kids[1]?.kids[1]?.kids[0]].map((x) => named(x)).reverse().join(' with ') : a; };

  /** Works out what a piece of DER is from its outline. */
  const der = (n: Node1, alone = false): void => {
    const k = n.kids;
    if (isCert(n)) return addCert(n, 'Certificates', alone);
    if (isRequest(n)) {
      const q = request(n);
      add('Certificate request', 'Requests', () => doc(sect('Asked for by', kv(q.subject.length ? dnRows(q.subject) : [['Name', 'Left empty']])), sect('Public key', kv(keyRows(q.key))), extSect(q.extensions), sect('Request', kv([['Signed with', q.signed], ['Includes a password', q.password ? 'Yes' : 'No']]))));
      if (q.password) ctx.finding('warn', 'This request has a challenge password in it, in readable form.');
      ctx.facts([['Kind', 'Certificate request'], ['For', dnText(q.subject)], ['Key', `${q.key.kind}${q.key.bits ? `, ${q.key.bits} bits` : ''}`]]);
      return raw(n, 'Requests');
    }
    if (isRevoked(n)) {
      const q = revoked(n);
      add('Revocation list', 'Lists', () => doc(sect('Issued by', kv(dnRows(q.issuer))), sect('List', kv([['Made', q.made ? when(+q.made) : ''], ['Next one due', q.next ? when(+q.next) : ''], ['Revoked certificates', num(q.count)], ['Signed with', q.signed]])), extSect(q.extensions)));
      add('Revoked certificates', 'Lists', () => dataTable({ columns: ['Serial number', 'Revoked', 'Reason'], rows: q.count, row: q.row, empty: 'Nothing has been revoked' }), num(q.count));
      if (q.next && +q.next < Date.now()) ctx.finding('warn', 'This revocation list is out of date. A newer one should exist.');
      ctx.facts([['Kind', 'Revocation list'], ['Issuer', dnText(q.issuer)], ['Revoked', num(q.count)]]);
      return raw(n, 'Lists');
    }
    if (k[0]?.tag === 6 && k[0].cls === 0) {
      const s = signedData(n);
      if (s.kind === 'signedData') {
        s.certs.forEach((c) => addCert(c.tree));
        s.signers.forEach((x) => add('Signature', 'Signatures', () => doc(sect('Signature, not checked here', kv([['Certificate from', x.issuer], ['Certificate serial number', x.serial], ['Hash', x.digest], ['Signed at', x.at ? when(+x.at) : ''], ['Program name given', x.program]])))));
        ctx.facts([['Kind', s.signers.length ? 'PKCS#7 signed message' : 'PKCS#7 certificate bundle'], ['Signatures', s.signers.length || '']]);
      } else { add(s.kind === 'envelopedData' ? 'Encrypted message' : 'Message', 'Message', () => doc(sect('PKCS#7 message', kv([['Kind', s.kind]])))); ctx.facts([['Kind', `PKCS#7 ${s.kind}`]]); }
      return raw(n, 'Message');
    }
    if (k[0]?.tag === 2 && k[1]?.kids[0]?.tag === 6 && k[1].kids[0].cls === 0 && /^1\.2\.840\.113549\.1\.7\./.test(oid(k[1].kids[0]))) return p12(n);
    if (k[0]?.tag === 2 && k[1]?.kids[0]?.tag === 6 && k[2]?.tag === 4) {
      const alg = named(k[1].kids[0]);
      let bits: number | string = '';
      try { if (alg === 'RSA') bits = `${body(asn1(body(k[2])).kids[1]!).filter((_, i, a) => i || a[0]).length * 8} bits`; } catch { /* size not known */ }
      return secret(alg === 'elliptic curve' ? `Elliptic curve ${named(k[1].kids[1])}` : alg, false, [['Size', bits], ['Form', 'PKCS#8']]);
    }
    if (k.length === 2 && k[1]?.tag === 4 && k[0]?.kids[0]?.tag === 6) return secret('Hidden until it is unlocked', true, [['Locked with', lockName(k[0])], ['Form', 'PKCS#8']]);
    if (k.length >= 9 && k.every((x) => x.tag === 2 || x.tag === 16)) return secret('RSA', false, [['Size', `${body(k[1]!).filter((_, i, a) => i || a[0]).length * 8} bits`], ['Form', 'PKCS#1']]);
    if (k.length === 6 && k.every((x) => x.tag === 2)) return secret('DSA', false, []);
    if (k[0]?.tag === 2 && k[1]?.tag === 4 && int(k[0]) === 1n) return secret(`Elliptic curve ${k[2]?.kids[0]?.tag === 6 ? named(k[2].kids[0]) : ''}`.trim(), false, [['Form', 'SEC1']]);
    if (k.length === 2 && k[0]?.kids[0]?.tag === 6 && k[1]?.tag === 3) {
      const p = key(n);
      add('Public key', 'Keys', () => doc(sect('Public key', kv(keyRows(p)))));
      ctx.facts([['Kind', 'Public key'], ['Key', `${p.kind}${p.bits ? `, ${p.bits} bits` : ''}`]]);
      return raw(n, 'Keys');
    }
    add('Encoded data', 'Other', () => doc(sect('Encoded data', 'This is valid ASN.1, but not a certificate or key in a form known here.')));
    raw(n, 'Other');
  };
  const p12 = (n: Node1) => {
    const rows: KV[] = [], mac = n.kids[2];
    if (mac) rows.push(['Password check', named(mac.kids[0]?.kids[0]?.kids[0])], ['Rounds', mac.kids[2] ? num(int(mac.kids[2])) : '1']);
    let bags = 0;
    const bag = (s: Node1) => {
      for (const x of s.kids) {
        bags++;
        const t = named(x.kids[0]), v = x.kids[1]?.kids[0], label = x.kids[2]?.kids.find((a) => named(a.kids[0]) === 'friendlyName')?.kids[1]?.kids[0];
        const name = label ? new TextDecoder('utf-16be').decode(body(label)) : '';
        if (t === 'encrypted key' && v) secret('Hidden until it is unlocked', true, [['Name', name], ['Locked with', v.kids[0] ? lockName(v.kids[0]) : '']]);
        else if (t === 'key' && v) der(v);
        else if (t === 'certificate' && v?.kids[1]?.kids[0]) addCert(asn1(body(v.kids[1].kids[0])));
        else if (t === 'nested contents' && v) bag(v);
      }
    };
    try {
      for (const c of asn1(body(n.kids[1]!.kids[1]!.kids[0]!)).kids) {
        const t = named(c.kids[0]);
        if (t === 'data') bag(asn1(body(c.kids[1]!.kids[0]!)));
        else { const e = c.kids[1]?.kids[0]?.kids[1]; rows.push(['Locked part', e?.kids[1] ? `${lockName(e.kids[1])}, usually the certificates` : t]); }
      }
    } catch { if (!bags) throw new Error('This key bundle is damaged.'); }
    items.unshift({ label: 'Bundle', group: 'Bundle', open: () => doc(sect('PKCS#12 bundle', kv(rows), h('p', { class: 'dim' }, 'Locked parts need the password of the file. It is not asked for here.'))) });
    ctx.facts([['Kind', 'PKCS#12 bundle'], ['Locked parts', rows.filter(([k]) => k === 'Locked part').length || '']]);
    raw(n, 'Structure');
  };
  const sshRows = (s: Ssh): KV[] => [['Kind', s.kind], ['Size', s.bits ? `${s.bits} bits` : ''], ['Fingerprint', mono(s.print)], ['Comment', s.comment], ...s.rows];
  const packets = async (d: Uint8Array) => {
    const { packets: ps, short } = await pgp(d);
    if (short) ctx.finding('warn', 'The OpenPGP data is damaged or cut short after the last part shown.');
    const has = (t: RegExp) => ps.some((p) => t.test(p.title));
    ctx.facts([['Kind', `OpenPGP ${has(/^Private/) ? 'private key' : has(/^Public/) ? 'public key' : has(/^Encrypted/) ? 'encrypted message' : has(/^Contents/) ? 'message' : 'signature'}`], ['Name', ps.find((p) => p.title === 'Name')?.rows[0]![1] ?? ''], ['Fingerprint', ps.find((p) => /key$/.test(p.title))?.rows.find(([k]) => k === 'Fingerprint')?.[1] ?? '']]);
    for (const p of ps) if (p.secret) { if (p.secret === 'open') open++; else locked++; }
    const main = ps.find((p) => p.title.endsWith(' key'));
    if (main?.until && main.until < Date.now()) ctx.finding('warn', `This key expired on ${when(main.until).slice(0, 10)}.`);
    const one = (p: Packet) => sect(p.title, kv(p.rows), p.data && h('button', { class: 'btn', onclick: () => ctx.openChild(p.data!.name, new Blob([p.data!.bytes as BlobPart])) }, 'Open the contents'));
    add('All parts', 'OpenPGP', () => doc(...ps.slice(0, 500).map(one)), num(ps.length));
  };

  const text = b.length < 32 << 20 && b.subarray(0, 4096).every((v) => v > 8 && (v < 127 || v > 159)) ? utf8(b) : '';
  const blocks = [...text.matchAll(/^-----BEGIN ([^\r\n-]+)-----\s*?\r?\n([\s\S]*?)^-----END \1-----/gm)];
  const damaged: string[] = [];
  if (/-----BEGIN PGP/.test(text)) {
    const clear = /-----BEGIN PGP SIGNED MESSAGE-----\r?\n(?:[^\r\n]+\r?\n)*\r?\n([\s\S]*?)\r?\n-----BEGIN PGP SIGNATURE/.exec(text);
    if (clear) add('Signed text', 'OpenPGP', () => doc(sect('Signed text, signature not checked here', pre(clear[1]!.replace(/^- /gm, '').slice(0, 500_000)))));
    const found = [...text.matchAll(/^-----BEGIN PGP (?!SIGNED)[^\r\n-]+-----\r?\n([\s\S]*?)^-----END PGP/gm)];
    if (!found.length) throw new Error('The end of this OpenPGP block is missing. It is probably cut short.');
    for (const m of found.slice(0, 100)) await packets(b64(m[1]!.replace(/^[\s\S]*?\r?\n\r?\n/, '').replace(/^=[A-Za-z0-9+/]{4}\s*$/m, '')));
  } else if (blocks.length) {
    for (const [, name, inner] of blocks.slice(0, 5000)) {
      try {
        if (name === 'OPENSSH PRIVATE KEY') { const s = await sshPrivate(b64(inner!)); secret(s.kind, s.locked, sshRows(s).slice(1)); ctx.facts([['Key', s.kind], ['Fingerprint', s.print]]); continue; }
        if (/Proc-Type: 4,ENCRYPTED/.test(inner!)) { secret(name!.replace(/ ?PRIVATE KEY/, ''), true, [['Locked with', /DEK-Info: ([\w-]+)/.exec(inner!)?.[1] ?? '']]); continue; }
        if (/PARAMETERS$/.test(name!)) { const n = asn1(b64(inner!)); add(name!.toLowerCase().replace(/^./, (c) => c.toUpperCase()), 'Other', () => tree({ root: n, model, depth: 3, signal: ctx.signal })); continue; }
        der(asn1(b64(inner!)), blocks.length === 1);
      } catch (e) { damaged.push((e as Error).message); }
    }
    if (!items.length) throw new Error(damaged[0]);
  } else if (/-----BEGIN /.test(text)) throw new Error('The end of this certificate or key is missing. It is probably cut short.');
  else if (/^(?:[^\n#]*\s)?((?:sk-)?(?:ssh|ecdsa)-[\w@.-]+) AAAA/m.test(text) || /^---- BEGIN SSH2/m.test(text)) {
    const two = /^---- BEGIN SSH2 PUBLIC KEY ----\s([\s\S]*?)---- END/m.exec(text);
    const lines = two ? [['', two[1]!.replace(/^[\w-]+: .*(?:\\\r?\n.*)*$/gm, ''), /Comment: "?([^"\r\n]*)/.exec(two[1]!)?.[1] ?? '']] : text.split(/\r?\n/).slice(0, 5000).flatMap((l) => { const m = /^([^#]*?)\s?((?:sk-)?(?:ssh|ecdsa)-[\w@.-]+) (AAAA[\w+/=]+)\s*(.*)$/.exec(l); return m ? [[m[1]!, m[3]!, m[4]!]] : []; });
    let first: Ssh | undefined;
    for (const [opts, data, comment] of lines as [string, string, string][]) try {
      const s = await sshPublic(b64(data), comment);
      first ??= s;
      if (s.until && s.until < Date.now()) ctx.finding('warn', 'This SSH certificate has expired.');
      add(comment || s.kind, 'SSH public keys', () => doc(sect(s.kind, kv([...sshRows(s), ['Options or host', opts]]))));
    } catch (e) { damaged.push((e as Error).message); }
    if (!first) throw new Error(damaged[0] ?? 'This SSH key is damaged.');
    ctx.facts(items.length === 1 ? [['Kind', 'SSH public key'], ['Key', `${first.kind}${first.bits ? `, ${first.bits} bits` : ''}`], ['Fingerprint', first.print]] : [['Kind', 'SSH public keys'], ['Keys', num(items.length)]]);
  } else if ([0xfeedfeed, 0xcececece].includes(new DataView(b.buffer).getUint32(0))) {
    const j = jks(b);
    ctx.facts([['Kind', `Java keystore (${j.type})`], ['Entries', num(j.entries.length)]]);
    if (j.short) ctx.finding('warn', 'This keystore is cut short or has entries that cannot be read.');
    for (const e of j.entries) {
      if (e.kind !== 'certificate') { locked++; add(e.alias, 'Keys', () => doc(sect(e.kind === 'key' ? 'Private key, locked' : 'Secret, locked', kv([['Name', e.alias], ['Added', when(e.made)], ['Certificates with it', e.certs.length]])))); }
      for (const c of e.certs) try { addCert(asn1(c)); } catch (x) { damaged.push((x as Error).message); }
    }
  } else if (b[0] === 0x30) der(asn1(b), true);
  else if (b[0]! & 128) await packets(b);
  else if (/^PuTTY-User-Key-File/.test(text)) { const enc = /Encryption: (\S+)/.exec(text)?.[1]; secret(/File-\d: (\S+)/.exec(text)?.[1] ?? 'SSH', enc !== 'none', [['Comment', /Comment: (.*)/.exec(text)?.[1] ?? ''], ['Form', 'PuTTY']]); } else {
    let n: Node1 | null = null;
    try { if (/^[\sA-Za-z0-9+/=]{40,}$/.test(text)) n = asn1(b64(text)); } catch { /* not base64 of DER */ }
    if (!n) throw new Error('No certificate or key was found in this file.');
    der(n, true);
  }

  if (open) ctx.finding('danger', open === 1 ? 'This file holds a private key that is not locked with a password. Anyone who gets it can act as its owner, so do not share it.' : `This file holds ${num(open)} private keys that are not locked with a password. Do not share it.`);
  else if (locked) ctx.finding('warn', 'This file holds a private key. It is locked with a password, but it should still be kept private.');
  if (open || locked) ctx.facts([['Private keys', open + locked]]);
  if (damaged.length) ctx.finding('warn', damaged.length === 1 ? 'One block in this file is damaged and was skipped.' : `${num(damaged.length)} blocks in this file are damaged and were skipped.`);
  const now = Date.now(), old = certs.filter((c) => c.to && +c.to < now), early = certs.filter((c) => c.from && +c.from > now);
  if (old.length) ctx.finding('warn', certs.length === 1 ? `This certificate expired on ${when(+old[0]!.to!).slice(0, 10)}.` : `${num(old.length)} of ${num(certs.length)} certificates here have expired.`);
  if (early.length) ctx.finding('warn', certs.length === 1 ? `This certificate is not valid until ${when(+early[0]!.from!).slice(0, 10)}.` : `${num(early.length)} of ${num(certs.length)} certificates here are not valid yet.`);
  if (certs.some((c) => c.key.kind === 'RSA' && c.key.bits < 2048 && c.key.bits > 0)) ctx.finding('warn', 'A certificate here uses an RSA key shorter than 2048 bits, which is too weak today.');
  if (certs.some((c) => !c.self && /^(MD5|SHA-1) /.test(c.signed))) ctx.finding('warn', 'A certificate here is signed with an old hash that can be forged.');
  if (certs.length) {
    const c = certs[0]!;
    ctx.facts(certs.length === 1 ? [['Name', c.name], ['Issued by', c.self ? 'Itself' : c.by], ['Valid until', c.to ? when(+c.to) : ''], ['Key', `${c.key.kind}${c.key.bits ? `, ${c.key.bits} bits` : ''}`], ['Fingerprint (SHA-256)', colons(await sha('SHA-256', c.der))]] : [['Certificates', num(certs.length)]]);
  }
  ctx.root.append(picker(items, { label: 'Parts', signal: ctx.signal }));
};

export default render;
