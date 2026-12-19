// Build check: the scripts a page loads up front must not contain three.js,
// modern-screenshot or zod; those load lazily, through dynamic import(), when
// the Street Explorer opens. Run after `astro build`.
//
// Roots are taken from the serialised server manifest: every processed
// <script> of an .astro component (emitted as a chunk, or inlined into the
// HTML and listed in inlinedScripts), every Svelte island and the Svelte
// renderer. Everything they import statically is eager too.
//
// Positive control: the same patterns must be found where the heavy code does
// live (the lazy explorer session chunk, and zod in the server build), so a
// renamed export cannot make the check pass by matching nothing.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../dist/', import.meta.url).pathname;
const clientDir = join(root, 'client/_astro');
const serverDir = join(root, 'server');
const PATTERNS = {
  three: /WebGLRenderer|WebGLRenderTarget/,
  'modern-screenshot': /modern-screenshot|destroyContext/,
  zod: /ZodError|ZodType/,
};
const STATIC_IMPORT = /(?:\bfrom\s*|\bimport\s*)["']\.\/([^"']+\.js)["']/g;

const fail = (message) => {
  console.error(`check-eager-chunks: ${message}`);
  process.exit(1);
};

/** Every file under a directory, recursively. */
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );

const serverCode = walk(serverDir)
  .filter((f) => f.endsWith('.mjs'))
  .map((f) => readFileSync(f, 'utf8'));

/** The JSON value after `"key":` in serialised code, read by matching brackets outside strings. */
function jsonAfter(code, key) {
  const start = code.indexOf(`"${key}":`);
  if (start < 0) return undefined;
  let i = start + key.length + 3;
  const open = i;
  let depth = 0;
  let inString = false;
  for (; i < code.length; i++) {
    const c = code[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') {
      depth--;
      if (depth === 0) return JSON.parse(code.slice(open, i + 1));
    }
  }
  return undefined;
}

// entryModules: { "<source id>": "_astro/<chunk>.js" }; inlinedScripts: [["<source id>", "<code>"]].
const entryModules = {};
const inlinedScripts = [];
for (const code of serverCode) {
  Object.assign(entryModules, jsonAfter(code, 'entryModules') ?? {});
  inlinedScripts.push(...(jsonAfter(code, 'inlinedScripts') ?? []));
}
const inlined = new Set(inlinedScripts.map(([id]) => id));
const clientEntry = (id) => {
  const file = entryModules[id];
  return typeof file === 'string' && file.startsWith('_astro/')
    ? file.slice('_astro/'.length)
    : null;
};

const roots = Object.keys(entryModules)
  .filter(
    (id) =>
      (id.includes('?astro&type=script') && !inlined.has(id)) ||
      id.endsWith('.svelte') ||
      id === '@astrojs/svelte/client.js',
  )
  .map(clientEntry)
  .filter(Boolean);
if (!roots.length) fail(`no page script or island entries in the manifest under ${serverDir}`);

const eager = new Set();
const visit = (file) => {
  if (eager.has(file)) return;
  eager.add(file);
  const code = readFileSync(join(clientDir, file), 'utf8');
  for (const match of code.matchAll(STATIC_IMPORT)) visit(match[1]);
};
roots.forEach(visit);

const failures = [];
const INLINE_IMPORT = /["']\/_astro\/([^"']+\.js)["']/g;
for (const [id, code] of inlinedScripts) {
  for (const [name, pattern] of Object.entries(PATTERNS))
    if (pattern.test(code)) failures.push(`inline script ${id} contains ${name}`);
  for (const match of code.matchAll(INLINE_IMPORT)) visit(match[1]);
}
for (const file of eager) {
  const code = readFileSync(join(clientDir, file), 'utf8');
  for (const [name, pattern] of Object.entries(PATTERNS))
    if (pattern.test(code)) failures.push(`${file} contains ${name}`);
}
if (failures.length) fail(`heavy code in eagerly loaded chunks:\n  ${failures.join('\n  ')}`);

// Positive control.
const sessionId = Object.keys(entryModules).find((id) =>
  id.endsWith('scripts/explorer/scene/session.ts'),
);
const sessionFile = sessionId && clientEntry(sessionId);
if (!sessionFile) fail('the explorer session chunk is missing from the manifest');
const sessionCode = readFileSync(join(clientDir, sessionFile), 'utf8');
for (const name of ['three', 'modern-screenshot'])
  if (!PATTERNS[name].test(sessionCode))
    fail(`positive control: the ${name} pattern no longer matches ${sessionFile}`);
if (!serverCode.some((code) => PATTERNS.zod.test(code)))
  fail('positive control: the zod pattern matches nothing in the server build');

console.log(
  `check-eager-chunks: ${eager.size} eager chunks from ${roots.length} entries and ${inlinedScripts.length} inline scripts clean (no ${Object.keys(PATTERNS).join(', ')}); patterns confirmed in ${sessionFile} and the server build`,
);
