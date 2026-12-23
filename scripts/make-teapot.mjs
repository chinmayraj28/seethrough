// Writes the sample model for the home page: the Utah teapot as a binary STL.
// Usage: node scripts/make-teapot.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Mesh } from 'three';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { TeapotGeometry } from 'three/examples/jsm/geometries/TeapotGeometry.js';

const out = join(dirname(fileURLToPath(import.meta.url)), '../public/samples/teapot.stl');
// Smooth enough up close, and under 400 KB.
const geometry = new TeapotGeometry(40, 11, true, true, true, false, true);
geometry.rotateX(Math.PI / 2); // STL files are z up
geometry.computeBoundingBox();
geometry.translate(0, 0, -geometry.boundingBox.min.z);
const data = new STLExporter().parse(new Mesh(geometry), { binary: true });
const bytes = new Uint8Array(data.buffer);
bytes.set(new TextEncoder().encode('Utah teapot, 1975, Martin Newell'.padEnd(80, ' ')));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, bytes);
console.log(out, `${Math.round(bytes.length / 1024)} KB`);
