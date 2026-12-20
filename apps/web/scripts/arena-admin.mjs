#!/usr/bin/env node
// Bans, unbans or kicks an arena player by GitHub login, from arch:
//
//   node apps/web/scripts/arena-admin.mjs <ban|unban|kick> <login> [hours]
//
// It posts to POST /api/arena/admin with the session cookie of Bayram's admin session,
// read from the playwright-cli persistent profile `arena-admin`
// (~/.local/share/playwright-cli/profiles/arena-admin). arch has no kubectl, so this
// route is the arena's only control path. The arena acts on the change within 5 s.
//
// Overrides for local runs: ARENA_ADMIN_ORIGIN (default https://bayram.sh),
// ARENA_ADMIN_COOKIE (default __Host-arena_sid), ARENA_ADMIN_PROFILE (profile path).

import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ORIGIN = new URL(process.env.ARENA_ADMIN_ORIGIN || 'https://bayram.sh').origin;
const COOKIE = process.env.ARENA_ADMIN_COOKIE || '__Host-arena_sid';
const PROFILE =
  process.env.ARENA_ADMIN_PROFILE ||
  join(homedir(), '.local/share/playwright-cli/profiles/arena-admin');
const SESSION = 'arena-admin-script';

const EXPIRED = [
  `The admin session in the playwright-cli profile ${PROFILE} is missing or expired (sessions last 7 days).`,
  'Bayram needs to attend one GitHub sign-in in that profile through the attended-browser skill:',
  `open ${ORIGIN}/api/arena/preview?on=1, then drop the armed figure and sign in with GitHub as byrmsh.`,
].join('\n');

function usage(message) {
  if (message) console.error(message);
  console.error('usage: node apps/web/scripts/arena-admin.mjs <ban|unban|kick> <login> [hours]');
  process.exit(2);
}

const [op, login, hoursArg, ...extra] = process.argv.slice(2);
if (!['ban', 'unban', 'kick'].includes(op ?? '')) usage();
if (!login || !/^[A-Za-z0-9-]{1,39}$/.test(login)) usage('login must be a GitHub login');
if (extra.length) usage();
let hours;
if (hoursArg !== undefined) {
  if (op !== 'ban') usage('hours apply to ban only');
  hours = Number(hoursArg);
  if (!(hours > 0)) usage('hours must be a positive number');
}

const cli = (...args) =>
  execFileSync('playwright-cli', [`-s=${SESSION}`, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/** The admin session cookie for ORIGIN's host from the persistent profile, or null. */
function readSessionCookie() {
  const host = new URL(ORIGIN).hostname;
  try {
    cli('open', '--persistent', '--profile', PROFILE);
    const out = cli('cookie-get', COOKIE, '--raw');
    for (const line of out.split('\n')) {
      const m = line.match(/^(\S+?)=(\S+) \(domain: ([^,]+),/);
      if (m && m[1] === COOKIE && m[3].replace(/^\./, '') === host) return m[2];
    }
    return null;
  } finally {
    try {
      cli('close');
    } catch {
      // The browser may not have started.
    }
  }
}

const sid = readSessionCookie();
if (!sid) {
  console.error(EXPIRED);
  process.exit(3);
}

const res = await fetch(`${ORIGIN}/api/arena/admin`, {
  method: 'POST',
  headers: {
    origin: ORIGIN,
    'x-arena-admin': '1',
    'content-type': 'application/json',
    cookie: `${COOKIE}=${sid}`,
  },
  body: JSON.stringify(hours === undefined ? { op, login } : { op, login, hours }),
  signal: AbortSignal.timeout(10_000),
});
const body = await res.text();
if (res.ok) {
  const { gid } = JSON.parse(body);
  const what = {
    ban: hours ? `banned for ${hours} h` : 'banned',
    unban: 'unbanned',
    kick: 'kicked',
  }[op];
  console.log(`${login} (GitHub id ${gid}) ${what}.`);
  process.exit(0);
}
if (res.status === 403 && body.includes('not_admin')) {
  console.error(EXPIRED);
  process.exit(3);
}
const reasons = {
  404: `no arena login for ${login} (they must have signed in within the last 30 days), or the arena is hidden`,
  403: `refused: ${body}`,
  400: `bad request: ${body}`,
};
console.error(`${op} ${login} failed with HTTP ${res.status}: ${reasons[res.status] ?? body}`);
process.exit(1);
