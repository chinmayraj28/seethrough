import { hexs, latin, Reader, utf8, when } from './data-bin';
import { inflate } from './unpack';

// SSH keys, OpenPGP packets and Java keystores.

export const b64 = (s: string): Uint8Array => {
  let t: string;
  try { t = atob(s.replace(/[^A-Za-z0-9+/=]/g, '')); } catch { throw new Error('The text form of this key or certificate is damaged.'); }
  return Uint8Array.from(t, (c) => c.charCodeAt(0));
};
export const toB64 = (b: Uint8Array) => btoa(latin(b));
export const sha = async (kind: 'SHA-1' | 'SHA-256', b: Uint8Array) => (crypto.subtle ? new Uint8Array(await crypto.subtle.digest(kind, b as BufferSource)) : new Uint8Array());
const bitsOf = (b: Uint8Array) => { let i = 0; while (i < b.length && !b[i]) i++; return i < b.length ? (b.length - i) * 8 - (Math.clz32(b[i]!) - 24) : 0; };

// ---- SSH

export interface Ssh { kind: string; bits: number; print: string; comment: string; rows: [string, string][]; until?: number }
const SSH: Record<string, [string, number]> = { 'ssh-ed25519': ['Ed25519', 256], 'ssh-rsa': ['RSA', 0], 'ssh-dss': ['DSA', 0], 'ecdsa-sha2-nistp256': ['ECDSA P-256', 256], 'ecdsa-sha2-nistp384': ['ECDSA P-384', 384], 'ecdsa-sha2-nistp521': ['ECDSA P-521', 521], 'sk-ssh-ed25519@openssh.com': ['Ed25519 on a security key', 256], 'sk-ecdsa-sha2-nistp256@openssh.com': ['ECDSA P-256 on a security key', 256] };
const field = (r: Reader) => r.bytes(r.u32());

export async function sshPublic(blob: Uint8Array, comment = ''): Promise<Ssh> {
  const r = new Reader(blob, false), type = latin(field(r)), cert = /-cert-v01@openssh\.com$/.test(type), base = type.replace(/-cert-v01@openssh\.com$/, ''), k = SSH[base] ?? SSH[`${base}@openssh.com`];
  if (!k && !/^[\w@.-]{3,60}$/.test(type)) throw new Error('This SSH key is damaged.');
  let bits = k?.[1] ?? 0;
  const rows: [string, string][] = [['Type', type]];
  let until: number | undefined;
  if (cert) field(r);
  const at = r.p;
  if (base === 'ssh-rsa') { field(r); bits = bitsOf(field(r)); } else if (base === 'ssh-dss') { bits = bitsOf(field(r)); field(r); field(r); field(r); } else if (k) { field(r); if (base.startsWith('ecdsa') || base.startsWith('sk-ecdsa')) field(r); if (base.startsWith('sk-')) field(r); }
  // A certificate is known by the fingerprint of the plain key in it.
  const plain = SSH[base] ? base : `${base}@openssh.com`;
  const whole = cert && k ? Uint8Array.of(0, 0, 0, plain.length, ...Uint8Array.from(plain, (c) => c.charCodeAt(0)), ...blob.subarray(at, r.p)) : blob;
  if (cert && k) {
    const serial = r.u64(), role = r.u32(), id = utf8(field(r)), who = new Reader(field(r), false), names: string[] = [];
    while (who.left) names.push(utf8(field(who)));
    const from = r.u64(), to = r.u64();
    until = to > 253402300799n ? undefined : Number(to) * 1000;
    rows.push(['Certificate for', role === 2 ? 'a computer' : 'a person'], ['Certificate name', id], ['Serial number', String(serial)], ['Allowed names', names.join(', ') || 'any'], ['Valid from', from ? when(Number(from) * 1000) : 'always'], ['Valid until', until === undefined ? 'for ever' : when(until)]);
  }
  return { kind: `${k?.[0] ?? type}${cert ? ' certificate' : ''}`, bits, print: `SHA256:${toB64(await sha('SHA-256', whole)).replace(/=+$/, '')}`, comment, rows, until };
}

/** The outside of an OpenSSH private key. The secret part is never read. */
export async function sshPrivate(b: Uint8Array): Promise<Ssh & { locked: boolean }> {
  if (latin(b.subarray(0, 15)) !== 'openssh-key-v1\0') throw new Error('This SSH key is damaged.');
  const r = new Reader(b, false).seek(15), cipher = latin(field(r)), kdf = latin(field(r)), opts = field(r), n = r.u32();
  const pub = await sshPublic(field(r));
  const rounds = kdf === 'bcrypt' && opts.length > 8 ? new Reader(opts, false) : null;
  let turns = 0;
  if (rounds) { field(rounds); turns = rounds.u32(); }
  return { ...pub, locked: cipher !== 'none', rows: [...pub.rows, ['Keys inside', n > 1 ? String(n) : ''], ['Locked with', cipher === 'none' ? '' : `${cipher}, ${kdf}${turns ? ` with ${turns} rounds` : ''}`]] };
}

// ---- OpenPGP

export interface Packet { title: string; rows: [string, string][]; data?: { name: string; bytes: Uint8Array }; secret?: 'open' | 'locked'; until?: number; depth: number }
const PUB: Record<number, string> = { 1: 'RSA', 2: 'RSA, encrypting only', 3: 'RSA, signing only', 16: 'Elgamal', 17: 'DSA', 18: 'ECDH', 19: 'ECDSA', 22: 'EdDSA', 25: 'X25519', 26: 'X448', 27: 'Ed25519', 28: 'Ed448' };
const SYM: Record<number, string> = { 1: 'IDEA', 2: '3DES', 3: 'CAST5', 4: 'Blowfish', 7: 'AES-128', 8: 'AES-192', 9: 'AES-256', 10: 'Twofish', 11: 'Camellia-128', 12: 'Camellia-192', 13: 'Camellia-256' };
const HASH: Record<number, string> = { 1: 'MD5', 2: 'SHA-1', 3: 'RIPEMD-160', 8: 'SHA-256', 9: 'SHA-384', 10: 'SHA-512', 11: 'SHA-224', 12: 'SHA3-256', 14: 'SHA3-512' };
const SIG: Record<number, string> = { 0: 'a file', 1: 'a text', 2: 'nothing by itself', 0x10: 'a name on a key', 0x11: 'a name on a key', 0x12: 'a name on a key, lightly checked', 0x13: 'a name on a key, well checked', 0x18: 'a subkey', 0x19: 'its main key', 0x1f: 'a key', 0x20: 'cancelling a key', 0x28: 'cancelling a subkey', 0x30: 'cancelling a name', 0x40: 'a time' };
const CURVE: Record<string, string> = { '2b06010401da470f01': 'Ed25519', '2b060104019755010501': 'Curve25519', '2a8648ce3d030107': 'P-256', '2b81040022': 'P-384', '2b81040023': 'P-521', '2b8104000a': 'secp256k1', '2b2403030208010107': 'brainpoolP256r1' };
const spaced = (b: Uint8Array) => hexs(b).toUpperCase().replace(/(.{4})(?=.)/g, '$1 ');

export async function pgp(b: Uint8Array, depth = 0): Promise<{ packets: Packet[]; short: boolean }> {
  const out: Packet[] = [], r = new Reader(b, false);
  let keyMade = 0, keyAt: Packet | undefined;
  while (r.left > 0) {
    if (out.length > 5000) break;
    try {
      const h = r.u8();
      if (!(h & 128)) throw 0;
      let tag, d: Uint8Array;
      if (h & 64) {
        tag = h & 63;
        const parts: Uint8Array[] = [];
        for (;;) {
          const l = r.u8();
          if (l >= 224 && l < 255) { parts.push(r.bytes(2 ** (l & 31))); continue; }
          parts.push(r.bytes(l < 192 ? l : l === 255 ? r.u32() : ((l - 192) << 8) + r.u8() + 192));
          break;
        }
        d = parts.length === 1 ? parts[0]! : new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
      } else { tag = (h >> 2) & 15; const t = h & 3; d = t === 3 ? r.bytes(r.left) : r.bytes(t === 0 ? r.u8() : t === 1 ? r.u16() : r.u32()); }
      const q = new Reader(d, false), p: Packet = { title: '', rows: [], depth };
      switch (tag) {
        case 5: case 6: case 7: case 14: {
          const v = q.u8(), made = q.u32();
          if (v === 3) q.u16();
          const alg = q.u8();
          if (v >= 5) q.u32();
          const at = q.p;
          let bits = 0, curve = '';
          if (alg <= 3 || alg === 16 || alg === 17) bits = q.u16(); else if (alg === 18 || alg === 19 || alg === 22) { const o = q.bytes(q.u8()); curve = CURVE[hexs(o)] ?? 'unknown curve'; }
          // Steps over the public numbers, to hash the public part alone.
          q.seek(at);
          const mpi = () => q.bytes(Math.ceil(q.u16() / 8));
          if (v < 5) { if (alg <= 3) { mpi(); mpi(); } else if (alg === 16) { mpi(); mpi(); mpi(); } else if (alg === 17) { mpi(); mpi(); mpi(); mpi(); } else if (curve) { q.bytes(q.u8()); mpi(); if (alg === 18) q.bytes(q.u8()); } else q.skip({ 25: 32, 26: 56, 27: 32, 28: 57 }[alg] ?? 0); } else { q.seek(v === 3 ? 8 : 6); const n = q.u32(); q.skip(n); }
          const pub = d.subarray(0, q.p), secret = tag === 5 || tag === 7;
          const print = v === 4 ? await sha('SHA-1', Uint8Array.of(0x99, pub.length >> 8, pub.length & 255, ...pub)) : v === 6 ? await sha('SHA-256', Uint8Array.of(0x9b, pub.length >>> 24, (pub.length >> 16) & 255, (pub.length >> 8) & 255, pub.length & 255, ...pub)) : null;
          p.title = `${secret ? 'Private' : 'Public'} ${tag === 7 || tag === 14 ? 'subkey' : 'key'}`;
          if (secret) p.secret = q.left && d[q.p] ? 'locked' : 'open';
          p.rows.push(['Kind', `${PUB[alg] ?? `type ${alg}`}${curve ? `, ${curve}` : ''}${bits ? `, ${bits} bits` : ''}`], ['Made', when(made * 1000)], ['Fingerprint', print ? spaced(print) : ''], ['Key ID', print ? hexs(v === 6 ? print.subarray(0, 8) : print.subarray(-8)).toUpperCase() : ''], ['Version', String(v)], ['Locked with a password', secret ? (p.secret === 'locked' ? 'Yes' : 'No') : '']);
          keyMade = made; keyAt = p;
          break;
        }
        case 13: p.title = 'Name'; p.rows.push(['Belongs to', utf8(d)]); break;
        case 17: p.title = 'Picture or other detail'; p.rows.push(['Size', `${d.length} bytes`]); break;
        case 2: {
          const v = q.u8();
          p.title = 'Signature';
          if (v < 4) { q.u8(); const t = q.u8(), at = q.u32(), id = q.bytes(8); p.rows.push(['Signs', SIG[t] ?? `type ${t}`], ['Made', when(at * 1000)], ['By key', hexs(id).toUpperCase()]); break; }
          const t = q.u8(), alg = q.u8(), ha = q.u8();
          p.rows.push(['Signs', SIG[t] ?? `type ${t}`], ['Kind', `${PUB[alg] ?? alg} with ${HASH[ha] ?? ha}`]);
          let print = '', id = '';
          for (let pass = 0; pass < 2; pass++) {
            const s = new Reader(q.bytes(v >= 6 ? q.u32() : q.u16()), false);
            while (s.left) {
              const l = s.u8(), n = l < 192 ? l : l === 255 ? s.u32() : ((l - 192) << 8) + s.u8() + 192, x = new Reader(s.bytes(n), false), k = x.u8() & 127;
              if (k === 2) p.rows.push(['Made', when(x.u32() * 1000)]);
              if (k === 3) p.rows.push(['Expires after', `${Math.round(x.u32() / 86400)} days`]);
              if (k === 9 && keyAt) { const e = x.u32(); if (e) { keyAt.until = (keyMade + e) * 1000; p.rows.push(['Key valid until', when(keyAt.until)]); } }
              if (k === 16) id = hexs(x.bytes(8)).toUpperCase();
              if (k === 33) { x.u8(); print = spaced(x.bytes(x.left)); }
              if (k === 28) p.rows.push(['Signer', utf8(x.bytes(x.left))]);
              if (k === 27) { const f = x.u8(); p.rows.push(['Key may be used for', [f & 1 && 'certifying', f & 2 && 'signing', f & 12 && 'encrypting', f & 32 && 'signing in'].filter(Boolean).join(', ')]); }
              if (k === 20) { x.u32(); const a = x.u16(), c = x.u16(); p.rows.push([`Note ${utf8(x.bytes(a))}`.slice(0, 80), utf8(x.bytes(c)).slice(0, 500)]); }
              if (k === 29) { x.u8(); p.rows.push(['Reason', utf8(x.bytes(x.left))]); }
            }
          }
          p.rows.push(['By key', print || id]);
          break;
        }
        case 1: { const v = q.u8(); p.title = 'Locked for a key'; if (v === 3) { const id = q.bytes(8); p.rows.push(['Key ID', id.every((x) => !x) ? 'Hidden' : hexs(id).toUpperCase()], ['Kind', PUB[q.u8()] ?? '']); } break; }
        case 3: q.u8(); p.title = 'Locked with a password'; p.rows.push(['Cipher', SYM[q.u8()] ?? '']); break;
        case 4: { q.u8(); const t = q.u8(), ha = q.u8(), alg = q.u8(); p.title = 'Signed message starts'; p.rows.push(['Signs', SIG[t] ?? ''], ['Kind', `${PUB[alg] ?? alg} with ${HASH[ha] ?? ha}`]); break; }
        case 8: {
          const a = q.u8();
          p.title = 'Compressed part';
          p.rows.push(['Method', ['None', 'ZIP', 'ZLIB', 'BZip2'][a] ?? String(a)]);
          out.push(p);
          if (depth < 4 && a < 3) { const z = q.bytes(q.left), i = await pgp(a ? await inflate(z, a === 1 ? 'deflate-raw' : 'deflate') : z, depth + 1); out.push(...i.packets); } else p.rows.push(['State', 'Cannot be unpacked here']);
          continue;
        }
        case 9: case 18: case 20: p.title = 'Encrypted contents'; p.rows.push(['Size', `${d.length.toLocaleString('en')} bytes`], ['Protected against changes', tag === 9 ? 'No' : 'Yes']); break;
        case 11: { const f = String.fromCharCode(q.u8()), n = utf8(q.bytes(q.u8())), t = q.u32(); p.title = 'Contents, not encrypted'; p.data = { name: n && n !== '_CONSOLE' ? n : `message.${f === 'b' ? 'bin' : 'txt'}`, bytes: q.bytes(q.left) }; p.rows.push(['File name', n], ['Dated', when(t * 1000)], ['Size', `${p.data.bytes.length.toLocaleString('en')} bytes`]); break; }
        case 10: case 12: case 21: continue;
        case 19: p.title = 'Change check'; break;
        default: p.title = `Packet of type ${tag}`; p.rows.push(['Size', `${d.length} bytes`]);
      }
      out.push(p);
    } catch { if (!out.length) throw new Error('This OpenPGP data is damaged or cut short.'); return { packets: out, short: true }; }
  }
  return { packets: out, short: false };
}

// ---- Java keystores

export interface JksEntry { alias: string; made: number; kind: 'key' | 'certificate' | 'secret'; certs: Uint8Array[] }
export function jks(b: Uint8Array): { entries: JksEntry[]; short: boolean; type: string } {
  const r = new Reader(b, false), type = r.u32() === 0xcececece ? 'JCEKS' : 'JKS', v = r.u32(), n = r.u32(), entries: JksEntry[] = [];
  if (v > 2 || n > 100_000) throw new Error('This Java keystore is damaged.');
  const cert = () => { if (v === 2) r.skip(r.u16()); return r.bytes(r.u32()); };
  for (let i = 0; i < n; i++) {
    try {
      const t = r.u32(), alias = r.utf8(r.u16()), made = Number(r.u64());
      if (t === 1) { r.skip(r.u32()); entries.push({ alias, made, kind: 'key', certs: Array.from({ length: Math.min(r.u32(), 100) }, cert) }); } else if (t === 2) entries.push({ alias, made, kind: 'certificate', certs: [cert()] }); else { entries.push({ alias, made, kind: 'secret', certs: [] }); return { entries, short: i + 1 < n, type }; }
    } catch { if (!entries.length) throw new Error('This Java keystore is damaged or cut short.'); return { entries, short: true, type }; }
  }
  return { entries, short: r.left < 20, type };
}
