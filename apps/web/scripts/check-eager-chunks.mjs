// Build check: the scripts every page loads up front (Astro's processed
// <script> entries and everything they import statically) must not contain
// three.js, modern-screenshot or zod. Those load lazily, through dynamic
// import(), when the Street Explorer opens. Run after `astro build`.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../dist/client/_astro/', import.meta.url).pathname;
const FORBIDDEN = [
  ['three', /WebGLRenderer|WebGLRenderTarget/],
  ['modern-screenshot', /modern-screenshot|destroyContext/],
  ['zod', /ZodError|ZodType/],
];
const STATIC_IMPORT = /(?:\bfrom\s*|\bimport\s*)["']\.\/([^"']+\.js)["']/g;

const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
const entries = files.filter((f) => f.includes('_astro_type_script'));
if (!entries.length) {
  console.error('check-eager-chunks: no page script entries found in', dir);
  process.exit(1);
}

const eager = new Set();
const visit = (file) => {
  if (eager.has(file)) return;
  eager.add(file);
  const code = readFileSync(join(dir, file), 'utf8');
  for (const match of code.matchAll(STATIC_IMPORT)) visit(match[1]);
};
entries.forEach(visit);

const failures = [];
for (const file of eager) {
  const code = readFileSync(join(dir, file), 'utf8');
  for (const [name, pattern] of FORBIDDEN)
    if (pattern.test(code)) failures.push(`${file} contains ${name}`);
}
if (failures.length) {
  console.error(
    'check-eager-chunks: heavy code in eagerly loaded chunks:\n  ' + failures.join('\n  '),
  );
  process.exit(1);
}
console.log(
  `check-eager-chunks: ${eager.size} eager chunks clean (no ${FORBIDDEN.map(([n]) => n).join(', ')})`,
);
