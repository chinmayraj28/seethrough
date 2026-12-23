import { hexs, latin } from './data-bin';
import { asn1, body, int, isTime, named, oid, oidName, str, time, type Node1, whole } from './data-asn1';

// X.509 certificates, requests, revocation lists and the containers they travel in.

export type Rows = [string, string][];
export interface Cert { subject: Rows; issuer: Rows; name: string; by: string; serial: string; from: Date | null; to: Date | null; version: number; key: Key; signed: string; extensions: { name: string; critical: boolean; lines: string[] }[]; names: string[]; ca: boolean; self: boolean; der: Uint8Array; tree: Node1 }
export interface Key { kind: string; bits: number; rows: Rows }

const kid = (n: Node1 | undefined, i: number): Node1 => { const k = n?.kids[i]; if (!k) throw new Error('A certificate in this file is damaged.'); return k; };
export const colons = (b: Uint8Array) => hexs(b, ':').toUpperCase();
const big = (b: Uint8Array) => { let i = 0; while (i < b.length && !b[i]) i++; return b.length - i ? (b.length - i) * 8 - Math.clz32(b[i]!) + 24 : 0; };

export function dn(n: Node1): Rows {
  return n.kids.flatMap((rdn) => rdn.kids.map((a): [string, string] => [oidName(oid(kid(a, 0))), str(kid(a, 1))]));
}
const SHORT: Record<string, string> = { commonName: 'CN', organization: 'O', organizationalUnit: 'OU', country: 'C', locality: 'L', state: 'ST', emailAddress: 'E', domainComponent: 'DC' };
export const dnText = (r: Rows) => r.map(([k, v]) => `${SHORT[k] ?? k}=${v}`).join(', ');
export const dnName = (r: Rows) => r.find(([k]) => k === 'commonName')?.[1] ?? r.find(([k]) => k === 'organization')?.[1] ?? dnText(r);

const CURVES: Record<string, number> = { 'P-256': 256, 'P-384': 384, 'P-521': 521, secp256k1: 256, brainpoolP256r1: 256 };
/** A public key, from a SubjectPublicKeyInfo. */
export function key(n: Node1): Key {
  const alg = kid(n, 0), kind = named(kid(alg, 0)), bits = body(kid(n, 1)).subarray(1);
  if (kind === 'RSA' || kind === 'RSA-PSS') {
    const k = asn1(bits), m = body(kid(k, 0)), e = int(kid(k, 1));
    return { kind, bits: big(m), rows: [['Exponent', String(e)], ['Modulus', colons(m[0] ? m : m.subarray(1))]] };
  }
  if (kind === 'elliptic curve') { const c = alg.kids[1] ? named(alg.kids[1]) : 'unknown curve'; return { kind: `Elliptic curve ${c}`, bits: CURVES[c] ?? 0, rows: [['Point', colons(bits)]] }; }
  if (kind === 'DSA') return { kind, bits: alg.kids[1]?.kids[0] ? big(body(alg.kids[1].kids[0])) : 0, rows: [['Value', colons(bits)]] };
  return { kind, bits: 0, rows: [['Value', colons(bits.subarray(0, 256))]] };
}

const ip = (b: Uint8Array): string => (b.length === 4 ? b.join('.') : b.length === 8 ? `${b.subarray(0, 4).join('.')}/${b.subarray(4).join('.')}` : b.length === 16 ? hexs(b).replace(/(.{4})(?=.)/g, '$1:').replace(/\b0{1,3}/g, '').replace(/(^|:)0(:0)+(:|$)/, '::') : hexs(b));
function general(n: Node1): string {
  switch (n.tag) {
    case 1: return `email ${latin(body(n))}`; case 2: return latin(body(n)); case 4: return `name ${n.kids[0] ? dnText(dn(n.kids[0])) : ''}`;
    case 6: return latin(body(n)); case 7: return ip(body(n)); case 8: return `id ${oidName(oid(n))}`;
    case 0: { const v = n.kids[1]?.kids[0]; return `${n.kids[0] ? named(n.kids[0]) : 'other name'} ${v ? str(v) : ''}`; }
  }
  return `type ${n.tag}`;
}
const USES = ['digital signature', 'non-repudiation', 'key encipherment', 'data encipherment', 'key agreement', 'signing certificates', 'signing revocation lists', 'encipher only', 'decipher only'];

export function extension(name: string, v: Uint8Array): string[] {
  try {
    const n = asn1(v);
    switch (name) {
      case 'subjectAltName': case 'issuerAltName': return n.kids.map(general);
      case 'keyUsage': { const b = body(n); return USES.filter((_, i) => (b[1 + (i >> 3)] ?? 0) & (128 >> (i & 7))); }
      case 'extendedKeyUsage': return n.kids.map((k) => named(k));
      case 'basicConstraints': { const ca = n.kids[0]?.tag === 1 && !!body(n.kids[0])[0], path = n.kids.find((k) => k.tag === 2); return [ca ? 'Can issue certificates' : 'Cannot issue certificates', ...(path ? [`At most ${int(path)} below it`] : [])]; }
      case 'subjectKeyIdentifier': return [colons(body(n))];
      case 'authorityKeyIdentifier': return n.kids.map((k) => (k.tag === 0 ? colons(body(k)) : k.tag === 2 ? `serial ${colons(body(k))}` : k.kids.map(general).join(', '))).filter(Boolean);
      case 'cRLDistributionPoints': return n.kids.flatMap((p) => p.kids.flatMap((x) => (x.tag === 0 ? x.kids.flatMap((y) => (y.tag === 0 ? y.kids.map(general) : [])) : [])));
      case 'authorityInfoAccess': return n.kids.map((k) => `${named(k.kids[0])}: ${k.kids[1] ? general(k.kids[1]) : ''}`);
      case 'certificatePolicies': return n.kids.map((k) => `${named(k.kids[0])}${(k.kids[1]?.kids ?? []).map((q) => (q.kids[1] && !q.kids[1].made ? `, ${str(q.kids[1])}` : '')).join('')}`);
      case 'nameConstraints': return n.kids.flatMap((k) => k.kids.map((s) => `${k.tag === 0 ? 'only' : 'never'} ${s.kids[0] ? general(s.kids[0]) : ''}`));
      case 'cRLNumber': case 'inhibitAnyPolicy': return [String(int(n))];
      case 'reasonCode': return [['unspecified', 'key compromised', 'issuer compromised', 'affiliation changed', 'superseded', 'no longer used', 'on hold', '', 'removed from list', 'privilege withdrawn', 'authority compromised'][Number(int(n))] ?? String(int(n))];
      case 'certificate transparency timestamps': { const b = body(n); let c = 0; for (let p = 2; p + 2 <= b.length; c++) p += 2 + ((b[p]! << 8) | b[p + 1]!); return [`${c} ${c === 1 ? 'timestamp' : 'timestamps'} from public logs`]; }
      case 'netscapeComment': return [str(n)];
      case 'tlsFeature': return n.kids.map((k) => (int(k) === 5n ? 'must staple OCSP' : String(int(k))));
    }
  } catch { /* shown as bytes */ }
  return [`${v.length} bytes  ${hexs(v.subarray(0, 48), ' ')}${v.length > 48 ? '…' : ''}`];
}
const exts = (n: Node1 | undefined) => (n?.kids ?? []).map((e) => { const name = oidName(oid(kid(e, 0))); return { name, critical: e.kids[1]?.tag === 1 && !!body(e.kids[1])[0], lines: extension(name, body(e.kids.at(-1)!)) }; });

export function cert(n: Node1): Cert {
  const t = kid(n, 0);
  let i = 0;
  let version = 1;
  if (t.kids[0]?.cls === 2) { version = Number(int(kid(t.kids[0], 0))) + 1; i = 1; }
  const serial = colons(body(kid(t, i))), issuer = dn(kid(t, i + 2)), when = kid(t, i + 3), subject = dn(kid(t, i + 4));
  if (!isTime(kid(when, 0))) throw new Error('A certificate in this file is damaged.');
  const extensions = exts(t.kids.find((k) => k.cls === 2 && k.tag === 3)?.kids[0]);
  const names = extensions.find((e) => e.name === 'subjectAltName')?.lines ?? [];
  let k: Key;
  try { k = key(kid(t, i + 5)); } catch { k = { kind: 'Unreadable key', bits: 0, rows: [] }; }
  return { subject, issuer, name: dnName(subject) || names[0] || 'No name', by: dnName(issuer), serial, from: time(kid(when, 0)), to: time(kid(when, 1)), version, key: k, signed: named(kid(kid(n, 1), 0)), extensions, names, ca: extensions.some((e) => e.name === 'basicConstraints' && e.lines[0]?.startsWith('Can ')), self: dnText(subject) === dnText(issuer), der: whole(n), tree: n };
}
/** True when a piece of ASN.1 has the outline of a certificate. */
export const isCert = (n: Node1) => { const t = n.kids[0]; const o = t?.kids[0]?.cls === 2 ? 1 : 0; return n.kids.length === 3 && !!t && t.kids.length >= 6 + o && t.kids[o]?.tag === 2 && t.kids[o + 3]?.kids.length === 2 && isTime(t.kids[o + 3]!.kids[0]!); };
export const isRequest = (n: Node1) => { const t = n.kids[0]; return n.kids.length === 3 && t?.kids.length === 4 && t.kids[0]?.tag === 2 && t.kids[3]?.cls === 2; };
export const isRevoked = (n: Node1) => { const t = n.kids[0]; const o = t?.kids[0]?.tag === 2 ? 1 : 0; return n.kids.length === 3 && !!t?.kids[o + 2] && isTime(t.kids[o + 2]!); };

export function request(n: Node1) {
  const t = kid(n, 0), subject = dn(kid(t, 1));
  const attrs = t.kids[3]!.kids, want = attrs.find((a) => named(a.kids[0]) === 'extensionRequest')?.kids[1]?.kids[0];
  return { subject, key: key(kid(t, 2)), signed: named(kid(kid(n, 1), 0)), extensions: exts(want), password: attrs.some((a) => named(a.kids[0]) === 'challengePassword') };
}
export function revoked(n: Node1) {
  const t = kid(n, 0), o = t.kids[0]?.tag === 2 ? 1 : 0, rest = t.kids.slice(o + 3);
  const next = rest[0] && isTime(rest[0]) ? rest.shift()! : null, list = rest[0]?.cls === 0 ? rest.shift()!.kids : [];
  return { issuer: dn(kid(t, o + 1)), made: time(kid(t, o + 2)), next: next && time(next), signed: named(kid(kid(n, 1), 0)), count: list.length, extensions: exts(rest[0]?.kids[0]), row: (i: number) => { const e = list[i]!; return [colons(body(kid(e, 0))), time(kid(e, 1)), exts(e.kids[2]).filter((x) => x.name === 'reasonCode').map((x) => x.lines[0]).join('')]; } };
}

/** Everything a PKCS#7 signed message says about who signed it. */
export function signedData(n: Node1) {
  const kind = named(kid(n, 0)), d = n.kids[1]?.kids[0];
  if (kind !== 'signedData' || !d) return { kind, certs: [] as Cert[], signers: [] as { issuer: string; serial: string; digest: string; at: Date | null; program: string }[], content: '' };
  const certs = (d.kids.find((k) => k.cls === 2 && k.tag === 0)?.kids ?? []).filter(isCert).map(cert);
  const last = d.kids.at(-1)!;
  const signers = (last.cls === 0 && last.tag === 17 ? last.kids : []).map((s) => {
    const who = s.kids[1], attrs = [...(s.kids.find((k) => k.cls === 2 && k.tag === 0)?.kids ?? [])], un = s.kids.find((k) => k.cls === 2 && k.tag === 1)?.kids ?? [];
    const find = (l: Node1[], o: string) => l.find((a) => named(a.kids[0]) === o)?.kids[1]?.kids[0];
    const at = find(attrs, 'signingTime'), counter = find(un, 'counterSignature');
    const t2 = counter && (counter.kids.find((k) => k.cls === 2 && k.tag === 0)?.kids ?? []), t3 = t2 && find(t2, 'signingTime');
    const info = find(attrs, 'Authenticode program details')?.kids.find((k) => k.tag === 0)?.kids[0];
    return { issuer: who?.kids[0] && who.kids[1] ? dnName(dn(who.kids[0])) : '', serial: who?.kids[1] ? colons(body(who.kids[1])) : '', digest: named(s.kids[2]?.kids[0]), at: at ? time(at) : t3 ? time(t3) : null, program: info ? new TextDecoder(info.tag === 0 ? 'utf-16be' : 'latin1').decode(body(info)) : '' };
  });
  return { kind, certs, signers, content: named(d.kids[2]?.kids[0]) };
}
