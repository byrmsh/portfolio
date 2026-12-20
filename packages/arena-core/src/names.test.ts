// The homage boundary (plan section 8.1): no banned names, no lambda, and no
// audio, model or texture files under the arena paths. The patterns are built
// from fragments at runtime so this file cannot match itself.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = fileURLToPath(import.meta.url);
const root = resolve(dirname(here), '../../..');

const ROOTS = [
  'packages/arena-core',
  'apps/arena',
  'apps/web/src/scripts/arena',
  'apps/web/src/lib/arena',
  'apps/web/src/i18n/translations.ts',
];
const PAGE_DIR = 'apps/web/src/pages';
const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo']);

const sep = '[- _]?';
const banned = [
  ['half', sep, 'life'],
  ['black', sep, 'mesa'],
  ['\\b', 'h', 'e', 'v', '\\b'],
  ['gordon', sep, 'free', 'man'],
  ['val', 've'],
].map((parts) => new RegExp(parts.join(''), 'i'));
const lambdas = [0x3bb, 0x39b, 0x1d27].map((c) => String.fromCodePoint(c));

function walk(path: string, out: string[]): void {
  if (!existsSync(path)) return;
  if (statSync(path).isFile()) {
    out.push(path);
    return;
  }
  for (const name of readdirSync(path)) {
    if (SKIP_DIRS.has(name)) continue;
    walk(join(path, name), out);
  }
}

function arenaFiles(): string[] {
  const files: string[] = [];
  for (const r of ROOTS) walk(join(root, r), files);
  const pages = join(root, PAGE_DIR);
  if (existsSync(pages))
    for (const name of readdirSync(pages)) if (/^arena/.test(name)) walk(join(pages, name), files);
  return files.filter((f) => resolve(f) !== here);
}

describe('arena homage boundary', () => {
  it('names no banned product, place or character, and draws no lambda', () => {
    const hits: string[] = [];
    for (const file of arenaFiles()) {
      const text = readFileSync(file, 'utf8');
      const rel = relative(root, file);
      for (const re of banned) if (re.test(text) || re.test(rel)) hits.push(`${rel}: ${re.source}`);
      for (const l of lambdas)
        if (text.includes(l)) hits.push(`${rel}: U+${l.codePointAt(0)!.toString(16)}`);
    }
    expect(hits).toEqual([]);
  });

  it('ships no audio, model or texture files', () => {
    let listed: string[];
    try {
      listed = execFileSync('git', ['ls-files', '--', ...ROOTS, `${PAGE_DIR}/arena*`], {
        cwd: root,
        encoding: 'utf8',
      })
        .split('\n')
        .filter(Boolean);
    } catch {
      return; // not a git checkout (for example inside an image build)
    }
    const media =
      /\.(wav|mp3|ogg|oga|opus|flac|aac|m4a|webm|glb|gltf|obj|fbx|dae|stl|png|jpe?g|gif|webp|avif|ktx2?|dds|tga|bmp|basis|exr|hdr)$/i;
    expect(listed.filter((f) => media.test(f))).toEqual([]);
  });
});
