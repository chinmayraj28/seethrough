// Writes the sample files the belt opens. Everything here is made from
// scratch, so there is nothing to license. key.pem is new on every build and
// is not committed.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';

const dir = new URL('../public/samples/', import.meta.url);
mkdirSync(dir, { recursive: true });
const save = (name, data) => writeFileSync(new URL(name, dir), data);
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

// ---- key.pem
save('key.pem', generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
if (process.argv.includes('--key')) process.exit();

// ---- tape.mid
{
  const PPQ = 480;
  const vlq = (n) => { const o = [n & 127]; while ((n >>= 7)) o.unshift((n & 127) | 128); return o; };
  const track = (name, channel, program, notes) => {
    const ev = [];
    for (const [at, len, pitch, vel] of notes) ev.push([at, 1, [0x90 | channel, pitch, vel]], [at + len - 12, 0, [0x80 | channel, pitch, 0]]);
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const out = [0, 0xff, 3, name.length, ...Buffer.from(name), ...(program === null ? [] : [0, 0xc0 | channel, program])];
    let t = 0;
    for (const [at, , b] of ev) { out.push(...vlq(at - t), ...b); t = at; }
    out.push(...vlq(PPQ), 0xff, 0x2f, 0);
    return chunk('MTrk', out);
  };
  const chunk = (id, b) => { const h = Buffer.alloc(8); h.write(id); h.writeUInt32BE(b.length, 4); return Buffer.concat([h, Buffer.from(b)]); };
  const B = PPQ, bar = B * 4, e = B / 2;
  const chords = [[45, 60, 64, 67, 71], [41, 57, 60, 64, 67], [48, 55, 60, 64, 71], [43, 59, 62, 64, 69], [45, 60, 64, 67, 71], [50, 57, 60, 65, 69], [41, 57, 60, 64, 69], [40, 56, 59, 62, 64]];
  const lines = [[76, 0, 3], [79, 3, 1], [77, 4, 3], [72, 7, 1], [71, 8, 2], [72, 10, 1], [74, 11, 1], [71, 12, 4], [76, 16, 3], [81, 19, 1], [81, 20, 2], [79, 22, 1], [77, 23, 1], [76, 24, 3], [72, 27, 1], [71, 28, 2], [68, 30, 2]];
  const arp = [], bass = [], lead = [], hat = [];
  for (let r = 0; r < 3; r++) chords.forEach((c, i) => {
    const at = (r * 8 + i) * bar;
    [1, 2, 3, 4, 3, 2, 4, 2].forEach((k, j) => arp.push([at + j * e, e * 1.6, c[k] + (r === 2 && j % 4 === 3 ? 12 : 0), 52 + (j % 4 === 0 ? 14 : 0)]));
    bass.push([at, B * 1.5, c[0] - 12, 78], [at + B * 1.5, e, c[0], 60], [at + B * 2.5, B, c[0] - 12, 70]);
    if (r) for (let j = 0; j < 8; j++) hat.push([at + j * e, e / 2, j % 4 === 2 ? 38 : 42, j % 4 === 2 ? 58 : 40]);
  });
  for (let r = 1; r < 3; r++) for (const [p, at, len] of lines) lead.push([r * 8 * bar + at * B, len * B, p, 84]);
  const end = 24 * bar;
  for (const p of [45, 57, 60, 64, 71]) arp.push([end, bar, p, 60]);
  const head = Buffer.alloc(14); head.write('MThd'); head.writeUInt32BE(6, 4); head.writeUInt16BE(1, 8); head.writeUInt16BE(5, 10); head.writeUInt16BE(PPQ, 12);
  const title = 'Conveyor';
  save('tape.mid', Buffer.concat([head, chunk('MTrk', [0, 0xff, 3, title.length, ...Buffer.from(title), 0, 0xff, 0x51, 3, 0x09, 0x27, 0xc0, 0, 0xff, 0x58, 4, 4, 2, 24, 8, 0, 0xff, 0x2f, 0]),
    track('Keys', 0, 4, arp), track('Bass', 1, 33, bass), track('Lead', 2, 80, lead), track('Drums', 9, null, hat)]));
}

// ---- xrays.epub
{
  const page = (title, body) => `<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" lang="en"><head><title>${title}</title><link rel="stylesheet" href="book.css"/></head><body><h1>${title}</h1>${body.map((p) => (p.startsWith('<') ? p : `<p>${p}</p>`)).join('\n')}</body></html>`;
  const hand = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 260"><rect width="300" height="260" fill="#12181c"/><g fill="none" stroke="#e9efe9" stroke-linecap="round" stroke-width="13" opacity=".85">${[[88, 150, 40, 96], [118, 130, 96, 34], [148, 124, 146, 18], [178, 130, 196, 32], [204, 146, 236, 72]].map(([a, b, c, d]) => `<path d="M${a} ${b} L${(a * 2 + c) / 3} ${(b * 2 + d) / 3} M${(a * 2 + c) / 3 + (c - a) * 0.12} ${(b * 2 + d) / 3 + (d - b) * 0.12} L${(a + c * 2) / 3} ${(b + d * 2) / 3} M${(a + c * 2) / 3 + (c - a) * 0.12} ${(b + d * 2) / 3 + (d - b) * 0.12} L${c} ${d}"/><path d="M${a} ${b + 14} L${148 + (a - 148) * 0.55} 206" stroke-width="11" opacity=".7"/>`).join('')}</g><ellipse cx="185" cy="98" rx="15" ry="8" fill="none" stroke="#fff" stroke-width="7" transform="rotate(17 185 98)"/></svg>`;
  const files = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OEBPS/book.opf': strToU8(`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">seethrough-sample-book</dc:identifier><dc:title>A Short Book About Seeing Through Things</dc:title><dc:creator>Seethrough</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="book.css" media-type="text/css"/><item id="hand" href="hand.svg" media-type="image/svg+xml"/><item id="c1" href="1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="2.xhtml" media-type="application/xhtml+xml"/><item id="c3" href="3.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>`),
    'OEBPS/nav.xhtml': strToU8('<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="1.xhtml">A glow across the room</a></li><li><a href="2.xhtml">What the colours mean</a></li><li><a href="3.xhtml">Files are luggage</a></li></ol></nav></body></html>'),
    'OEBPS/book.css': strToU8('body{font-family:Georgia,serif;line-height:1.6}h1{font-weight:normal}img{display:block;width:70%;margin:2em auto}'),
    'OEBPS/hand.svg': strToU8(hand),
    'OEBPS/1.xhtml': strToU8(page('A glow across the room', [
      'On the evening of 8 November 1895, in a darkened laboratory in Würzburg, Wilhelm Conrad Röntgen covered a glass discharge tube with black card and switched it on. No light should have escaped. Across the room, a screen painted with a barium compound began to glow.',
      'Something was leaving the tube, passing through the card and crossing the air. He did not know what it was, so he gave it the letter mathematicians use for an unknown. He called it X.',
      '<img src="hand.svg" alt="A drawing of the bones of a hand with a ring on one finger"/>',
      'That December he asked his wife, Anna Bertha, to rest her hand on a photographic plate. The picture showed her bones, and around one of them the dark band of her ring. It is still the best explanation of the idea: soft things let the rays by, and dense things stop them.',
      'He chose not to patent the discovery. In 1901 he was given the first Nobel Prize in Physics.'])),
    'OEBPS/2.xhtml': strToU8(page('What the colours mean', [
      'An airport scanner takes its picture twice, with rays of higher and lower energy. Light elements and heavy ones absorb the two differently, so the machine can guess what a thing is made of as well as how thick it is.',
      'Then it paints the guess. Orange is for organic matter: paper, food, cloth, plastic. Blue is for metal. Green sits between them, for mixtures and light metals. None of these colours were ever in the bag. They are a way of making a measurement easy to read.'])),
    'OEBPS/3.xhtml': strToU8(page('Files are luggage', [
      'A file has a name on the outside and something else on the inside, and the two do not have to agree. A photo can carry the place it was taken. A letter can carry a program. An archive can carry another archive, which carries another.',
      'You usually find out by opening it, which is also the moment it can do something to you. It would be better to look first.',
      'This book is a zip archive with a few web pages in it. Try the Files view to see them.'])),
  };
  save('xrays.epub', zipSync(files, { level: 9 }));
}

// ---- walk.gpx, an invented route
{
  let t = Date.UTC(2026, 4, 9, 7, 12);
  const pts = [];
  for (let i = 0; i <= 420; i++) {
    const u = i / 420, a = u * Math.PI * 2;
    const r = 0.021 + 0.006 * Math.sin(a * 3 + 0.6) + 0.003 * Math.sin(a * 7);
    t += (22 + rnd() * 9) * 1000;
    pts.push(`<trkpt lat="${(49.795 + r * Math.sin(a) * 0.72 + rnd() * 0.0001).toFixed(6)}" lon="${(9.915 + r * Math.cos(a) * 1.25 + rnd() * 0.0001).toFixed(6)}"><ele>${(222 + 96 * Math.sin(u * Math.PI) ** 2 + 26 * Math.sin(a * 4) * Math.sin(u * Math.PI) + rnd()).toFixed(1)}</ele><time>${new Date(t).toISOString()}</time></trkpt>`);
  }
  const wpt = (i, n) => pts[i].replace('trkpt', 'wpt').replace('</trkpt>', `<name>${n}</name></wpt>`);
  save('walk.gpx', `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Seethrough" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>Morning walk</name></metadata>\n${wpt(0, 'Start')}\n${wpt(196, 'Highest point')}\n${wpt(300, 'Coffee')}\n<trk><name>Morning walk</name><trkseg>\n${pts.join('\n')}\n</trkseg></trk>\n</gpx>\n`);
}

// ---- holiday.jpg, a harmless script wearing a photo's name
save('holiday.jpg', `#!/bin/sh
# This file is called holiday.jpg, but it is not a photo. It is a script.
#
# It does nothing harmful: it would print one line. But a real attacker counts
# on you reading the name and not the contents.
#
# Seethrough looks at what is in a file, not at what it is called, and it never
# runs anything it finds.
echo "A photo would not be able to print this."
`);

// ---- airports.sqlite
{
  const { default: init } = await import('sql.js');
  const SQL = await init();
  const db = new SQL.Database();
  const airports = `LHR|Heathrow|London|United Kingdom|51.47|-0.45
CDG|Charles de Gaulle|Paris|France|49.01|2.55
AMS|Schiphol|Amsterdam|Netherlands|52.31|4.76
FRA|Frankfurt|Frankfurt|Germany|50.03|8.57
MUC|Munich|Munich|Germany|48.35|11.79
ZRH|Zurich|Zurich|Switzerland|47.46|8.55
MAD|Barajas|Madrid|Spain|40.47|-3.56
LIS|Humberto Delgado|Lisbon|Portugal|38.77|-9.13
FCO|Fiumicino|Rome|Italy|41.80|12.25
CPH|Kastrup|Copenhagen|Denmark|55.62|12.66
ARN|Arlanda|Stockholm|Sweden|59.65|17.92
KEF|Keflavik|Reykjavik|Iceland|63.99|-22.61
IST|Istanbul|Istanbul|Turkey|41.26|28.74
CAI|Cairo|Cairo|Egypt|30.12|31.41
NBO|Jomo Kenyatta|Nairobi|Kenya|-1.32|36.93
CPT|Cape Town|Cape Town|South Africa|-33.97|18.60
JNB|O. R. Tambo|Johannesburg|South Africa|-26.13|28.24
DXB|Dubai|Dubai|United Arab Emirates|25.25|55.36
DOH|Hamad|Doha|Qatar|25.27|51.61
DEL|Indira Gandhi|Delhi|India|28.57|77.10
BOM|Chhatrapati Shivaji Maharaj|Mumbai|India|19.09|72.87
BLR|Kempegowda|Bengaluru|India|13.20|77.71
SIN|Changi|Singapore|Singapore|1.36|103.99
BKK|Suvarnabhumi|Bangkok|Thailand|13.69|100.75
HKG|Hong Kong|Hong Kong|Hong Kong|22.31|113.91
ICN|Incheon|Seoul|South Korea|37.46|126.44
HND|Haneda|Tokyo|Japan|35.55|139.78
NRT|Narita|Tokyo|Japan|35.77|140.39
SYD|Kingsford Smith|Sydney|Australia|-33.95|151.18
MEL|Tullamarine|Melbourne|Australia|-37.67|144.84
AKL|Auckland|Auckland|New Zealand|-37.01|174.79
JFK|John F. Kennedy|New York|United States|40.64|-73.78
ORD|O'Hare|Chicago|United States|41.98|-87.90
ATL|Hartsfield-Jackson|Atlanta|United States|33.64|-84.43
DEN|Denver|Denver|United States|39.86|-104.67
SFO|San Francisco|San Francisco|United States|37.62|-122.38
LAX|Los Angeles|Los Angeles|United States|33.94|-118.41
YYZ|Pearson|Toronto|Canada|43.68|-79.63
YVR|Vancouver|Vancouver|Canada|49.19|-123.18
MEX|Benito Juarez|Mexico City|Mexico|19.44|-99.07
GRU|Guarulhos|Sao Paulo|Brazil|-23.43|-46.47
EZE|Ezeiza|Buenos Aires|Argentina|-34.82|-58.54
SCL|Arturo Merino Benitez|Santiago|Chile|-33.39|-70.79`.split('\n').map((l) => l.split('|'));
  db.run(`CREATE TABLE airports (code TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT, country TEXT, lat REAL, lon REAL);
    CREATE TABLE bags (id INTEGER PRIMARY KEY, origin TEXT REFERENCES airports(code), destination TEXT REFERENCES airports(code), kilos REAL, organic REAL, mixed REAL, metal REAL, note TEXT);
    CREATE INDEX bags_by_origin ON bags(origin);
    CREATE VIEW heaviest AS SELECT b.id, a.city AS "from", c.city AS "to", b.kilos, b.note FROM bags b JOIN airports a ON a.code = b.origin JOIN airports c ON c.code = b.destination ORDER BY b.kilos DESC LIMIT 25;`);
  for (const [c, n, y, k, la, lo] of airports) db.run('INSERT INTO airports VALUES (?,?,?,?,?,?)', [c, n, y, k, +la, +lo]);
  const notes = [null, null, null, null, 'fragile', 'one ski', 'cello', 'smells of cheese', 'eleven snow globes', 'ticking, was a clock', 'mostly socks', 'a second, smaller bag'];
  const any = (a) => a[Math.floor(rnd() * a.length)];
  for (let i = 1; i <= 1200; i++) {
    const a = any(airports)[0]; let b = a; while (b === a) b = any(airports)[0];
    const o = 0.45 + rnd() * 0.4, m = (1 - o) * (0.3 + rnd() * 0.5);
    db.run('INSERT INTO bags VALUES (?,?,?,?,?,?,?,?)', [i, a, b, +(5 + rnd() * rnd() * 27).toFixed(1), +o.toFixed(2), +m.toFixed(2), +(1 - o - m).toFixed(2), any(notes)]);
  }
  save('airports.sqlite', Buffer.from(db.export()));
}

// ---- parcel.zip, with a parcel in it
{
  const ring = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><circle cx="100" cy="112" r="52" fill="none" stroke="#1c5fc4" stroke-width="14"/><path d="M100 22l24 20-24 26-24-26z" fill="#3d9c48" fill-opacity=".7"/></svg>';
  const smallest = zipSync({ 'ring.svg': strToU8(ring), 'you-found-it.txt': strToU8('Three boxes deep. Each one opened in its own sealed frame.\n') });
  const smaller = zipSync({ 'even-smaller-box.zip': smallest, 'wrapping.txt': strToU8('Crinkle.\n') });
  const rate = 22050, n = rate * 1.6, wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) { const t = i / rate; let v = 0; for (const [at, f] of [[0, 110], [0.4, 110], [0.6, 147], [0.8, 110], [1.2, 82]]) if (t >= at) { const q = t - at; v += Math.sin(2 * Math.PI * (f * q + 9 * (1 - Math.exp(-q * 30)))) * Math.exp(-q * 11); } wav.writeInt16LE(Math.max(-1, Math.min(1, v * 0.6)) * 32000, 44 + i * 2); }
  save('parcel.zip', zipSync({
    'smaller-box.zip': smaller,
    'toy-drum.wav': wav,
    'packing-list.csv': strToU8('item,material,grams\nsmaller box,cardboard,140\ntoy drum,tin,310\ntwo gears,steel,95\nspring,steel,12\npacking peanuts,starch,30\n'),
    'papers/customs.json': strToU8(JSON.stringify({ sender: 'Seethrough', contents: 'gifts', value: { amount: 12.5, currency: 'EUR' }, fragile: true }, null, 2)),
    'papers/thank-you.md': strToU8('# Thank you\n\nThe drum is for **the small one**. The box inside is for you.\n'),
  }, { level: 6, mtime: new Date(2026, 4, 9, 10, 30) }));
}

// ---- photo.jpg: adds camera details and a position to a picture of the belt
const shot = new URL('../shots/photo-raw.jpg', import.meta.url);
if (existsSync(shot)) {
  const jpg = readFileSync(shot);
  const ascii = (s) => Buffer.from(`${s}\0`);
  const rat = (...v) => { const b = Buffer.alloc(v.length * 8); v.forEach(([a, c], i) => { b.writeUInt32LE(a, i * 8); b.writeUInt32LE(c, i * 8 + 4); }); return b; };
  const ifd = (at, tags) => {
    const dirLen = 2 + tags.length * 12 + 4, d = Buffer.alloc(dirLen), extra = [];
    let off = at + dirLen;
    d.writeUInt16LE(tags.length, 0);
    tags.forEach(([tag, type, count, val], i) => {
      const p = 2 + i * 12;
      d.writeUInt16LE(tag, p); d.writeUInt16LE(type, p + 2); d.writeUInt32LE(count, p + 4);
      if (typeof val === 'number') d.writeUInt32LE(val, p + 8);
      else if (val.length <= 4) val.copy(d, p + 8);
      else { const v = val.length % 2 ? Buffer.concat([val, Buffer.alloc(1)]) : val; d.writeUInt32LE(off, p + 8); extra.push(v); off += v.length; }
    });
    return Buffer.concat([d, ...extra]);
  };
  const str = (tag, s) => [tag, 2, s.length + 1, ascii(s)];
  const main = (e, g) => ifd(8, [str(0x010f, 'Seethrough'), str(0x0110, 'Belt camera'), str(0x0132, '2026:05:09 10:42:00'), [0x8769, 4, 1, e], [0x8825, 4, 1, g]]);
  const e0 = 8 + main(0, 0).length;
  const exif = ifd(e0, [[0x829a, 5, 1, rat([1, 125])], [0x829d, 5, 1, rat([28, 10])], [0x8827, 3, 1, 200], str(0x9003, '2026:05:09 10:42:00'), [0x920a, 5, 1, rat([35, 1])]]);
  const g0 = e0 + exif.length;
  // The street in Würzburg where X-rays were first noticed.
  const gps = ifd(g0, [str(1, 'N'), [2, 5, 3, rat([49, 1], [48, 1], [612, 100])], str(3, 'E'), [4, 5, 3, rat([9, 1], [55, 1], [4872, 100])]]);
  const tiff = Buffer.concat([Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]), main(e0, g0), exif, gps]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 0]), Buffer.from('Exif\0\0'), tiff]);
  app1.writeUInt16BE(app1.length - 2, 2);
  save('photo.jpg', Buffer.concat([jpg.subarray(0, 2), app1, jpg.subarray(2)]));
}
