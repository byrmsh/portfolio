// Bakes the arena map: reads apps/web/src/lib/arena/town-blocks.json, runs
// buildArenaMap and writes packages/arena-core/src/map/town.json as canonical
// JSON (sorted keys, numbers rounded to 1 mm), laid out by prettier the way
// the commit hook would, so the hook leaves it as written. `version` hashes
// the canonical form, not the layout. Run from the repo root:
//
//   pnpm exec tsx apps/web/scripts/bake-arena-map.ts
//
// town-blocks.json is the home page read once, and only read again when the
// arena should follow a new home page:
//
//   1. pnpm -C apps/web dev, so http://localhost:4321/ serves the page.
//   2. Open it with playwright-cli in a 1440 x 900 window and wait for
//      document.fonts.ready.
//   3. Evaluate
//      import('/src/scripts/explorer/layout-reader.ts').then((m) => JSON.stringify(m.readPage().blocks))
//   4. Write the result, pretty-printed, to apps/web/src/lib/arena/town-blocks.json.
//
// A rebake changes `version`, so clients on an older page get close 4003 and
// the reload card; town-sync.test.ts fails until the bake is rerun after any
// explorer change that moves the town.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { canonicalJson, mapHash, parseArenaMap } from '@portfolio/arena-core';
import { buildArenaMap } from '../src/lib/arena/build-map';
import type { BlockSpec } from '../src/lib/explorer/types';

const here = dirname(fileURLToPath(import.meta.url));
const input = resolve(here, '../src/lib/arena/town-blocks.json');
const output = resolve(here, '../../../packages/arena-core/src/map/town.json');

const blocks = JSON.parse(readFileSync(input, 'utf8')) as BlockSpec[];
const map = buildArenaMap(blocks);
const canonical = canonicalJson(map);
const parsed = parseArenaMap(JSON.parse(canonical));
const json = await format(canonical, { ...(await resolveConfig(output)), filepath: output });
writeFileSync(output, json);
console.log(
  `wrote ${output}: ${json.length} bytes (${canonical.length} canonical), version ${map.version} (hash ${mapHash(parsed)}), ` +
    `${map.statics.length} statics, ${map.spawns.length} spawns, ${map.pickups.length} pickups, ` +
    `${map.props.length} props`,
);
