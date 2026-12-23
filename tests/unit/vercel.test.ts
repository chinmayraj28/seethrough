import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('vercel.json carries the same headers as every other server', () => {
  const made = execFileSync('node', ['--input-type=module', '-e', "import { text } from './scripts/vercel.mjs'; process.stdout.write(text)"], { encoding: 'utf8' });
  expect(readFileSync('vercel.json', 'utf8')).toBe(made);
});
