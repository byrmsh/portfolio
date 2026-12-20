// Dev page fixture for the HUD (pages/arena-hud.astro, 404 in production).
// ?scene=<name> picks a state, ?theme=light|dark, ?touch=1 forces the touch
// layout, ?shot hides the scene picker for screenshots. window.__hud exposes
// the instance for browser checks.

import { DEFAULT_LOCALE, translations } from '../../../i18n/translations';
import { ArenaHud, type ArenaLabels, type HudAction } from './index';
import './hud.css';
import '../touch.css';

// The real strings, so the fixture cannot drift from what the page sends.
const LABELS = translations[DEFAULT_LOCALE].arena as ArenaLabels;

const XSS = '<img src=x onerror=alert(1)>';
const ROWS = [
  { login: 'byrmsh', frags: 7, deaths: 3, ping: 24, me: true },
  { login: 'octocat', frags: 9, deaths: 2, ping: 61 },
  { login: XSS, frags: 4, deaths: 5, ping: 88 },
  { login: 'a-very-long-github-login-name', frags: 7, deaths: 3, ping: 140 },
  { login: 'hubot', frags: 7, deaths: 1, ping: 33 },
  { login: 'monalisa', frags: -1, deaths: 6, ping: 212 },
  { login: 'defunkt', frags: 2, deaths: 2, ping: 45 },
].map((r) => ({ ...r, me: !!r.me, avatar: '' }));

export const SCENES = [
  'loading',
  'signin',
  'connecting',
  'connecting-restarting',
  'connecting-updating',
  'enter',
  'start',
  'paused',
  'settings',
  'playing',
  'playing-grabber',
  'playing-low',
  'scoreboard',
  'dead',
  'dead-ready',
  'dead-self',
  'error-4000',
  'error-4001',
  'error-4002',
  'error-4003',
  'error-4004',
  'error-4005',
  'error-4006',
  'error-4007',
  'error-4008',
  'error-4009',
  'error-offline',
  'error-lost',
] as const;

const params = new URLSearchParams(location.search);
const scene = params.get('scene') ?? 'playing';
const theme = params.get('theme');
if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;

const log: HudAction[] = [];
const hud = new ArenaHud(LABELS, (a) => {
  log.push(a);
  console.info('[hud action]', JSON.stringify(a));
});
if (params.has('touch')) hud.root.dataset.arenaTouch = params.get('touch') === '0' ? '0' : '1';
(window as unknown as { __hud: unknown }).__hud = { hud, log, rows: ROWS, labels: LABELS };

function feed() {
  hud.killFeed({ killer: 'hubot', victim: 'defunkt', weapon: 'prop', mine: false });
  hud.killFeed({ killer: null, victim: 'monalisa', weapon: 'fall', mine: false });
  hud.quick('octocat', 'nice one');
  hud.killFeed({
    killer: XSS,
    victim: 'a-very-long-github-login-name',
    weapon: 'crowbar',
    mine: false,
  });
  hud.killFeed({ killer: 'byrmsh', victim: 'octocat', weapon: 'crowbar', mine: true });
}

function play() {
  hud.scoreboard(ROWS, false);
  hud.setVitals(100, 45);
  hud.setWeapon(1, { charge: 1, holdingKg: null });
  hud.setState('playing');
  hud.nameTags([
    { id: 2, login: 'octocat', x: innerWidth * 0.32, y: innerHeight * 0.44, visible: true },
    { id: 3, login: XSS, x: innerWidth * 0.7, y: innerHeight * 0.4, visible: true },
  ]);
}

function run() {
  if (scene.startsWith('error-')) return hud.setState('error', scene.slice(6));
  if (scene.startsWith('connecting-')) return hud.setState('connecting', scene.slice(11));
  switch (scene) {
    case 'loading':
    case 'signin':
    case 'connecting':
      return hud.setState(scene);
    case 'enter':
    case 'start':
    case 'settings':
      return hud.setState('paused', scene);
    case 'paused':
      play();
      feed();
      return hud.setState('paused');
    case 'playing':
      play();
      feed();
      hud.crosshair('protected', 0.6);
      return;
    case 'playing-grabber':
      play();
      feed();
      hud.setVitals(64, 15);
      hud.setWeapon(2, { charge: 0.55, holdingKg: 25 });
      hud.crosshair('grab');
      hud.pickup(LABELS.pickup_armour.replace('{n}', '15'));
      return;
    case 'playing-low':
      play();
      feed();
      hud.setVitals(18, 0);
      hud.setWeapon(2, { charge: 1, holdingKg: null });
      // Repeats so a screenshot at any moment catches the arcs and the marker.
      setInterval(() => {
        hud.damageFrom(Math.PI / 3);
        hud.damageFrom(-Math.PI * 0.9);
        hud.hitMarker();
      }, 400);
      hud.announce('octocat: π!');
      return;
    case 'scoreboard':
      play();
      feed();
      return hud.scoreboard(ROWS, true);
    case 'dead':
    case 'dead-ready':
    case 'dead-self':
      play();
      feed();
      hud.setVitals(0, 0);
      hud.setState('dead');
      return hud.deathCard({
        by: scene === 'dead-self' ? null : 'octocat',
        weapon: scene === 'dead-self' ? 'fall' : 'crowbar',
        canRespawnIn: scene === 'dead' ? 2 : 0,
        forcedIn: scene === 'dead' ? 5 : 3,
      });
  }
}
run();

if (!params.has('shot')) {
  const nav = document.createElement('nav');
  nav.className = 'dev-nav';
  for (const s of SCENES) {
    const a = document.createElement('a');
    const q = new URLSearchParams(params);
    q.set('scene', s);
    a.href = `?${q}`;
    a.textContent = s;
    if (s === scene) a.setAttribute('aria-current', 'page');
    nav.append(a);
  }
  const t = document.createElement('a');
  const q = new URLSearchParams(params);
  q.set('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  t.href = `?${q}`;
  t.textContent = 'toggle theme';
  nav.append(t);
  document.body.append(nav);
}
