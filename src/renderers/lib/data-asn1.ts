import { hexs, latin, Reader, utf8 } from './data-bin';

// A strict-enough reader for ASN.1 (BER and DER), and the names of common object identifiers.

export interface Node1 { cls: number; tag: number; made: boolean; at: number; end: number; head: number; b: Uint8Array; kids: Node1[] }

const BAD = 'The encoded data is damaged or cut short.';

/** Reads one item, with everything inside it. */
export function asn1(b: Uint8Array, from = 0, to = b.length, deep = 0): Node1 {
  if (deep > 60) throw new Error('The encoded data is nested too deeply.');
  let p = from;
  const byte = () => { if (p >= to) throw new Error(BAD); return b[p++]!; };
  const t = byte();
  let tag = t & 31;
  if (tag === 31) { tag = 0; for (let i = 0; ; i++) { const x = byte(); tag = tag * 128 + (x & 127); if (x < 128) break; if (i > 4) throw new Error(BAD); } }
  let n = byte();
  const open = n === 128;
  if (n > 128) { let k = n & 127; if (k > 6) throw new Error(BAD); n = 0; while (k--) n = n * 256 + byte(); }
  const made = !!(t & 32), at = p, node: Node1 = { cls: t >> 6, tag, made, at, end: 0, head: from, b, kids: [] };
  if (open) {
    if (!made) throw new Error(BAD);
    while (b[p] !== 0 || b[p + 1] !== 0) { const k = asn1(b, p, to, deep + 1); node.kids.push(k); p = after(k); }
    node.end = p;
    ends.set(node, p + 2);
    return node;
  }
  if (p + n > to) throw new Error(BAD);
  node.end = p + n;
  if (made) while (p < node.end) { const k = asn1(b, p, node.end, deep + 1); node.kids.push(k); p = after(k); }
  return node;
}
const ends = new WeakMap<Node1, number>();
export const after = (n: Node1) => ends.get(n) ?? n.end;
export const body = (n: Node1): Uint8Array => (n.made && n.cls === 0 && n.tag === 4 ? join(n.kids.map(body)) : n.b.subarray(n.at, n.end));
export const whole = (n: Node1) => n.b.subarray(n.head, after(n));
const join = (l: Uint8Array[]) => { const o = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of l) { o.set(x, p); p += x.length; } return o; };

export function oid(n: Node1): string {
  const b = body(n), out: bigint[] = [];
  let v = 0n;
  for (const x of b.subarray(0, 200)) { v = (v << 7n) | BigInt(x & 127); if (x < 128) { out.push(v); v = 0n; } }
  if (!out.length) return '';
  const a = out[0]! < 80n ? out[0]! / 40n : 2n;
  return [a, out[0]! - a * 40n, ...out.slice(1)].join('.');
}
export const int = (n: Node1): bigint => { let v = 0n; const b = body(n); for (const x of b.subarray(0, 2100)) v = (v << 8n) | BigInt(x); return b.length ? BigInt.asIntN(b.length * 8, v) : 0n; };
export function str(n: Node1): string {
  const b = body(n);
  if (n.cls === 0 && n.tag === 30) return new TextDecoder('utf-16be').decode(b);
  if (n.cls === 0 && n.tag === 28) return Array.from({ length: b.length >> 2 }, (_, i) => { const c = (b[i * 4]! << 24) | (b[i * 4 + 1]! << 16) | (b[i * 4 + 2]! << 8) | b[i * 4 + 3]!; return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : '\ufffd'; }).join('');
  return n.tag === 20 ? latin(b) : utf8(b);
}
/** A date, or null when it is written in a way no reader accepts. */
export function time(n: Node1): Date | null {
  const s = latin(body(n)), m = (n.tag === 23 ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(Z|[+-]\d{4})?$/ : /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)?(\d\d)?(?:\.\d+)?(Z|[+-]\d{4})?$/).exec(s);
  if (!m) return null;
  let y = +m[1]!;
  if (n.tag === 23) y += y < 50 ? 2000 : 1900;
  const off = m[7] && m[7] !== 'Z' ? (+m[7].slice(1, 3) * 60 + +m[7].slice(3)) * (m[7][0] === '-' ? -1 : 1) : 0;
  const d = new Date(Date.UTC(y, +m[2]! - 1, +m[3]!, +m[4]!, +(m[5] ?? 0), +(m[6] ?? 0)) - off * 60000);
  return Number.isNaN(+d) ? null : d;
}
export const isTime = (n: Node1) => n.cls === 0 && (n.tag === 23 || n.tag === 24);

const NAMES = `2.5.4.3 commonName|2.5.4.4 surname|2.5.4.5 serialNumber|2.5.4.6 country|2.5.4.7 locality|2.5.4.8 state|2.5.4.9 street|2.5.4.10 organization|2.5.4.11 organizationalUnit|2.5.4.12 title|2.5.4.15 businessCategory|2.5.4.17 postalCode|2.5.4.42 givenName|2.5.4.97 organizationIdentifier|1.2.840.113549.1.9.1 emailAddress|0.9.2342.19200300.100.1.25 domainComponent|0.9.2342.19200300.100.1.1 userId|1.3.6.1.4.1.311.60.2.1.3 jurisdictionCountry|1.3.6.1.4.1.311.60.2.1.2 jurisdictionState
1.2.840.113549.1.1.1 RSA|1.2.840.113549.1.1.4 MD5 with RSA|1.2.840.113549.1.1.5 SHA-1 with RSA|1.2.840.113549.1.1.7 RSA-OAEP|1.2.840.113549.1.1.10 RSA-PSS|1.2.840.113549.1.1.11 SHA-256 with RSA|1.2.840.113549.1.1.12 SHA-384 with RSA|1.2.840.113549.1.1.13 SHA-512 with RSA|1.2.840.113549.1.1.14 SHA-224 with RSA|1.2.840.10040.4.1 DSA|1.2.840.10040.4.3 SHA-1 with DSA|2.16.840.1.101.3.4.3.2 SHA-256 with DSA|1.2.840.10045.2.1 elliptic curve|1.2.840.10045.4.1 SHA-1 with ECDSA|1.2.840.10045.4.3.1 SHA-224 with ECDSA|1.2.840.10045.4.3.2 SHA-256 with ECDSA|1.2.840.10045.4.3.3 SHA-384 with ECDSA|1.2.840.10045.4.3.4 SHA-512 with ECDSA|1.3.101.110 X25519|1.3.101.111 X448|1.3.101.112 Ed25519|1.3.101.113 Ed448|2.16.840.1.101.3.4.3.17 ML-DSA-44|2.16.840.1.101.3.4.3.18 ML-DSA-65|2.16.840.1.101.3.4.3.19 ML-DSA-87
1.2.840.10045.3.1.7 P-256|1.3.132.0.34 P-384|1.3.132.0.35 P-521|1.3.132.0.10 secp256k1|1.3.36.3.3.2.8.1.1.7 brainpoolP256r1|1.3.14.3.2.26 SHA-1|1.2.840.113549.2.5 MD5|2.16.840.1.101.3.4.2.1 SHA-256|2.16.840.1.101.3.4.2.2 SHA-384|2.16.840.1.101.3.4.2.3 SHA-512|1.2.840.113549.2.7 HMAC with SHA-1|1.2.840.113549.2.9 HMAC with SHA-256
2.5.29.14 subjectKeyIdentifier|2.5.29.15 keyUsage|2.5.29.16 privateKeyUsagePeriod|2.5.29.17 subjectAltName|2.5.29.18 issuerAltName|2.5.29.19 basicConstraints|2.5.29.20 cRLNumber|2.5.29.21 reasonCode|2.5.29.24 invalidityDate|2.5.29.27 deltaCRLIndicator|2.5.29.28 issuingDistributionPoint|2.5.29.30 nameConstraints|2.5.29.31 cRLDistributionPoints|2.5.29.32 certificatePolicies|2.5.29.32.0 anyPolicy|2.5.29.33 policyMappings|2.5.29.35 authorityKeyIdentifier|2.5.29.36 policyConstraints|2.5.29.37 extendedKeyUsage|2.5.29.37.0 any purpose|2.5.29.54 inhibitAnyPolicy|1.3.6.1.5.5.7.1.1 authorityInfoAccess|1.3.6.1.5.5.7.1.3 qcStatements|1.3.6.1.4.1.11129.2.4.2 certificate transparency timestamps|1.3.6.1.4.1.11129.2.4.3 certificate transparency poison|2.16.840.1.113730.1.1 netscapeCertType|2.16.840.1.113730.1.13 netscapeComment|1.3.6.1.5.5.7.1.24 tlsFeature
1.3.6.1.5.5.7.3.1 web server|1.3.6.1.5.5.7.3.2 client sign-in|1.3.6.1.5.5.7.3.3 code signing|1.3.6.1.5.5.7.3.4 email|1.3.6.1.5.5.7.3.8 time stamping|1.3.6.1.5.5.7.3.9 OCSP signing|1.3.6.1.4.1.311.10.3.3 Microsoft server gated crypto|1.3.6.1.4.1.311.20.2.2 smart card sign-in|1.3.6.1.5.5.7.48.1 OCSP|1.3.6.1.5.5.7.48.2 issuer certificate|1.3.6.1.5.5.7.2.1 practice statement|1.3.6.1.5.5.7.2.2 user notice|2.23.140.1.2.1 domain validated|2.23.140.1.2.2 organization validated|2.23.140.1.2.3 individual validated|2.23.140.1.1 extended validation
1.2.840.113549.1.7.1 data|1.2.840.113549.1.7.2 signedData|1.2.840.113549.1.7.3 envelopedData|1.2.840.113549.1.7.5 digestedData|1.2.840.113549.1.7.6 encryptedData|1.2.840.113549.1.9.3 contentType|1.2.840.113549.1.9.4 messageDigest|1.2.840.113549.1.9.5 signingTime|1.2.840.113549.1.9.6 counterSignature|1.2.840.113549.1.9.7 challengePassword|1.2.840.113549.1.9.14 extensionRequest|1.2.840.113549.1.9.15 smimeCapabilities|1.2.840.113549.1.9.20 friendlyName|1.2.840.113549.1.9.21 localKeyID|1.2.840.113549.1.9.22.1 x509Certificate|1.2.840.113549.1.9.16.2.47 signingCertificateV2|1.2.840.113549.1.9.16.1.4 timestampToken|1.3.6.1.4.1.311.2.1.4 Authenticode program hash|1.3.6.1.4.1.311.2.1.11 Authenticode statement type|1.3.6.1.4.1.311.2.1.12 Authenticode program details|1.3.6.1.4.1.311.3.3.1 Microsoft timestamp
1.2.840.113549.1.12.1.3 PKCS#12 3DES|1.2.840.113549.1.12.1.6 PKCS#12 RC2-40|1.2.840.113549.1.12.10.1.1 key|1.2.840.113549.1.12.10.1.2 encrypted key|1.2.840.113549.1.12.10.1.3 certificate|1.2.840.113549.1.12.10.1.4 revocation list|1.2.840.113549.1.12.10.1.5 secret|1.2.840.113549.1.12.10.1.6 nested contents|1.2.840.113549.1.5.13 PBES2|1.2.840.113549.1.5.12 PBKDF2|1.3.6.1.4.1.11591.4.11 scrypt|2.16.840.1.101.3.4.1.2 AES-128-CBC|2.16.840.1.101.3.4.1.22 AES-192-CBC|2.16.840.1.101.3.4.1.42 AES-256-CBC|2.16.840.1.101.3.4.1.46 AES-256-GCM|1.2.840.113549.3.7 3DES-CBC`;
const OIDS = new Map(NAMES.split(/[|\n]/).map((x) => { const i = x.indexOf(' '); return [x.slice(0, i), x.slice(i + 1)]; }));
export const oidName = (o: string) => OIDS.get(o) ?? o;
export const named = (n: Node1 | undefined) => (n ? oidName(oid(n)) : '');

const TAGS: Record<number, string> = { 1: 'true or false', 2: 'integer', 3: 'bits', 4: 'bytes', 5: 'null', 6: 'object identifier', 10: 'enumerated', 12: 'text', 13: 'relative identifier', 16: 'sequence', 17: 'set', 18: 'numeric text', 19: 'text', 20: 'text', 22: 'text', 23: 'time', 24: 'time', 26: 'text', 27: 'text', 28: 'text', 30: 'text' };
export const tagName = (n: Node1) => (n.cls === 0 ? (TAGS[n.tag] ?? `type ${n.tag}`) : `${['', 'application ', '', 'private '][n.cls]}[${n.tag}]`);

/** The value of a simple item in words. */
export function said(n: Node1): string {
  if (n.cls !== 0) { const b = body(n); return b.length && b.every((v) => v >= 32 && v < 127) ? JSON.stringify(latin(b)) : `0x${hexs(b.subarray(0, 64))}${b.length > 64 ? '…' : ''}`; }
  switch (n.tag) {
    case 1: return body(n)[0] ? 'true' : 'false';
    case 2: case 10: { const b = body(n); return b.length <= 8 ? String(int(n)) : `0x${hexs(b.subarray(0, 64))}${b.length > 64 ? '…' : ''}`; }
    case 5: return 'null';
    case 6: { const o = oid(n), m = OIDS.get(o); return m ? `${o}  ${m}` : o; }
    case 23: case 24: return time(n)?.toISOString().replace('.000', '') ?? latin(body(n));
    case 3: { const b = body(n); return `${Math.max(0, (b.length - 1) * 8 - (b[0] ?? 0))} bits  0x${hexs(b.subarray(1, 33))}${b.length > 33 ? '…' : ''}`; }
    case 4: { const b = body(n); return `${b.length} bytes  0x${hexs(b.subarray(0, 32))}${b.length > 32 ? '…' : ''}`; }
  }
  return JSON.stringify(str(n));
}

/** Bytes and bits often hold more ASN.1. Returns it when all of the bytes parse. */
export function inside(n: Node1): Node1 | null {
  if (n.made || n.cls !== 0 || (n.tag !== 4 && n.tag !== 3)) return null;
  const b = body(n), from = n.tag === 3 ? 1 : 0;
  if (b.length - from < 2 || ![0x30, 0x31, 0x02, 0x03, 0x04, 0x06, 0x16, 0x0c].includes(b[from]!)) return null;
  try { const k = asn1(b, from); return after(k) === b.length ? k : null; } catch { return null; }
}
export const be = (b: Uint8Array) => new Reader(b, false);
