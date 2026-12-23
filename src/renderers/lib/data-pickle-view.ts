import type { Ctx } from '../../frame/contract';
import { num } from './data-bin';
import { readPickle } from './data-pickle';
import { tree } from './data-tree';
import { dataTable, doc, modes, sect, table } from './data-ui';

/** Outline, imports and instructions of a pickle. Shared with .npy files that hold objects. */
export function pickleView(ctx: Ctx, b: Uint8Array): HTMLElement {
  const p = readPickle(b);
  const bad = p.imports.filter((i) => i.risky && !i.hidden), secret = p.imports.filter((i) => i.hidden);
  if (bad.length) ctx.finding('danger', `Loading this file in Python would use ${bad.slice(0, 5).map((i) => i.name).join(', ')}, which can run commands on the computer. It was not loaded here.`);
  if (secret.length) ctx.finding('danger', 'This file hides the name of something it would load in Python. Honest files do not do that. It was not loaded here.');
  if (!bad.length && p.imports.some((i) => i.name.startsWith('__main__.'))) ctx.facts([['Needs', 'Classes defined in the program that made it']]);
  ctx.facts([['Pickle protocol', p.protocol], ['Instructions', num(p.count)], ['Imports', num(p.imports.length)], ...(p.roots.length > 1 ? [['Objects', num(p.roots.length)] as [string, string]] : [])]);
  const names = [...p.imports].sort((x, y) => +y.risky - +x.risky || x.name.localeCompare(y.name));
  return modes([
    ['Outline', () => tree({ root: p.roots.length === 1 ? p.roots[0] : p.roots, depth: 3, signal: ctx.signal, openChild: ctx.openChild })],
    ['Imports', () => doc(names.length ? sect('Python names this file asks for', table(['Name', 'Used as', 'Risk', 'Byte'], names.map((i) => [i.name, i.called ? 'called' : 'referred to', i.hidden ? 'hidden' : i.risky ? 'can run code' : '', i.at]), [3]))
      : sect('No imports', 'This pickle holds plain values only. It does not ask Python to load any code.'))],
    ['Instructions', () => dataTable({ columns: ['Byte', 'Instruction', 'Value'], rows: p.ops.length, row: (i) => [p.ops[i]!.at, p.ops[i]!.name, p.ops[i]!.arg] })],
  ]);
}
