// Build check: the scripts a page loads up front must not contain three.js,
// the guess game, the arena or zod; three.js loads lazily, through dynamic import(), when
// the Street Explorer opens, the arena loads the same way when it is joined, and zod is
// server-only. Run after `astro build`.
//
// Roots are taken from the serialised server manifest: every processed
// <script> of an .astro component (emitted as a chunk, or inlined into the
// HTML and listed in inlinedScripts), every Svelte island and the Svelte
// renderer. Everything they import statically is eager too.
//
// Preload lists: Vite writes the chunks a dynamic import() needs into a
// `__vite__mapDeps` list in the importing chunk and preloads them all when the
// import runs. Only the drag chunk (itself loaded on first touch of the figure)
// may list the session chunk, the arena chunk or a chunk with three.js in it; an eager
// chunk listing one would fetch three.js with the first lazy import of anything.
//
// Positive control: the same patterns must be found where the heavy code does
// live (the lazy explorer session chunk or a chunk it imports statically, since
// Rollup moves three.js into a shared chunk once another lazy chunk imports it
// too, and zod in the server build), and the drag chunk's preload list must name
// the session chunk, so a renamed export or a changed list format cannot make the
// check pass by matching nothing. The arena pattern must match exactly one client
// chunk once the arena is wired in (arenaChunkExpected), and none before.
//
// Style sheets: Astro links the CSS of every module a page may import
// dynamically into that page's <head>, so a lazy chunk's `import './x.css'`
// still costs every page. The arena's sheets are imported with ?inline and
// mounted only while it is open (scripts/arena/styles.ts); no emitted .css file
// may hold an arena selector, and the arena chunk must carry them as text.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../dist/', import.meta.url).pathname;
const clientDir = join(root, 'client/_astro');
const serverDir = join(root, 'server');
const PATTERNS = {
  three: /WebGLRenderer|WebGLRenderTarget/,
  zod: /ZodError|ZodType/,
  // The guess game (scripts/explorer/game), which names its world map asset.
  game: /countries-50m[\w.-]*\.json/,
  // The arena client (scripts/arena), which names its protocol version.
  arena: /arena\.v1/,
};
// Flipped to true in the commit that adds the arena import to drag.ts.
const arenaChunkExpected = true;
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

/** Adds a chunk and every chunk it imports statically to a set. */
const closure = (into) => {
  const visit = (file) => {
    if (into.has(file)) return;
    into.add(file);
    const code = readFileSync(join(clientDir, file), 'utf8');
    for (const match of code.matchAll(STATIC_IMPORT)) visit(match[1]);
  };
  return visit;
};
const eager = new Set();
const visit = closure(eager);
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

const sessionId = Object.keys(entryModules).find((id) =>
  id.endsWith('scripts/explorer/scene/session.ts'),
);
// Not listed once another lazy chunk (the guess game) imports from it; then found by name.
const sessionFile =
  (sessionId && clientEntry(sessionId)) ||
  readdirSync(clientDir).find((file) => /^session\.[\w-]+\.js$/.test(file));
if (!sessionFile) fail('the explorer session chunk is missing from the manifest');

const MAP_DEPS = /__vite__mapDeps=\([^)]*m\.f=(\[[^\]]*\])/;
/** The chunk files (relative to _astro) a chunk's preload list names. */
const preloadsOf = (code) => {
  const match = code.match(MAP_DEPS);
  if (!match) return [];
  return JSON.parse(match[1])
    .filter((f) => f.endsWith('.js'))
    .map((f) => f.replace(/^_astro\//, ''));
};
const heavy = (file) => {
  if (file === sessionFile) return true;
  const code = readFileSync(join(clientDir, file), 'utf8');
  return PATTERNS.three.test(code) || PATTERNS.arena.test(code);
};
const mayPreloadHeavy = (file) => /^drag\.[\w-]+\.js$/.test(file);
const preloadSources = [
  ...[...eager].map((file) => [file, readFileSync(join(clientDir, file), 'utf8')]),
  ...inlinedScripts.map(([id, code]) => [`inline script ${id}`, code]),
];
for (const [name, code] of preloadSources) {
  if (mayPreloadHeavy(name)) continue;
  for (const dep of preloadsOf(code)) if (heavy(dep)) failures.push(`${name} preloads ${dep}`);
}
if (failures.length) fail(`heavy code in eagerly loaded chunks:\n  ${failures.join('\n  ')}`);

// Positive control.
const sessionClosure = new Set();
closure(sessionClosure)(sessionFile);
const threeFile = [...sessionClosure].find((file) =>
  PATTERNS.three.test(readFileSync(join(clientDir, file), 'utf8')),
);
if (!threeFile)
  fail(
    `positive control: the three pattern matches neither ${sessionFile} nor the ${sessionClosure.size - 1} chunks it imports`,
  );
const dragFile = readdirSync(clientDir).find(mayPreloadHeavy);
if (!dragFile) fail('positive control: no drag chunk in the client build');
if (!preloadsOf(readFileSync(join(clientDir, dragFile), 'utf8')).includes(sessionFile))
  fail(`positive control: the preload list of ${dragFile} does not name ${sessionFile}`);
const gameFile = readdirSync(clientDir).find(
  (file) => file.endsWith('.js') && PATTERNS.game.test(readFileSync(join(clientDir, file), 'utf8')),
);
if (!gameFile) fail('positive control: no client chunk names the guess game map');
if (!serverCode.some((code) => PATTERNS.zod.test(code)))
  fail('positive control: the zod pattern matches nothing in the server build');
const arenaFiles = readdirSync(clientDir).filter(
  (file) =>
    file.endsWith('.js') && PATTERNS.arena.test(readFileSync(join(clientDir, file), 'utf8')),
);
if (arenaChunkExpected && arenaFiles.length !== 1)
  fail(
    `positive control: the arena pattern matches ${arenaFiles.length} client chunks, not one${arenaFiles.length ? `: ${arenaFiles.join(', ')}` : ''}`,
  );
if (!arenaChunkExpected && arenaFiles.length)
  fail(
    `the arena pattern matches client chunks before the arena is wired in: ${arenaFiles.join(', ')}`,
  );

const ARENA_SELECTOR = /\.arena-[\w-]/;
const arenaCss = readdirSync(clientDir).filter(
  (file) =>
    file.endsWith('.css') && ARENA_SELECTOR.test(readFileSync(join(clientDir, file), 'utf8')),
);
if (arenaCss.length)
  fail(`arena selectors in style sheets a page can link: ${arenaCss.join(', ')}`);
if (
  arenaChunkExpected &&
  !arenaFiles.some((file) => /\.arena-hud\b/.test(readFileSync(join(clientDir, file), 'utf8')))
)
  fail(`positive control: ${arenaFiles[0]} does not carry the arena styles as text`);

console.log(
  `check-eager-chunks: ${eager.size} eager chunks from ${roots.length} entries and ${inlinedScripts.length} inline scripts clean (no ${Object.keys(PATTERNS).join(', ')}); no eager preload of ${sessionFile}; patterns confirmed in ${threeFile}, ${dragFile}, ${gameFile}${arenaChunkExpected ? `, ${arenaFiles[0]}` : ''} and the server build; arena chunk ${arenaChunkExpected ? 'present' : 'absent'} as expected; no arena selector in any style sheet`,
);
