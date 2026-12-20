// What each recipe is tuned to. "measured" targets come from public reference
// clips analysed outside the repo (docs/arena-research-client.md, section 9,
// "Measured targets"); only these numbers were kept, never the audio.
// "design" targets have no reference and are the recipe's intended shape.

export interface Target {
  duration: number;
  centroid: number;
  /** Strongest partial, when the reference has a clear one. */
  dominant?: number;
  source: 'measured' | 'design';
  note: string;
}

export const ONE_SHOT_TARGETS = {
  swing: {
    duration: 0.334,
    centroid: 713,
    source: 'measured',
    note: 'crowbar miss: noise band falling 560 to 165 Hz, swell peaks at 0.2 s',
  },
  hitFlesh: {
    duration: 0.28,
    centroid: 330,
    source: 'measured',
    note: 'crowbar body hit: 58 Hz thump held 0.14 s, quiet wet tail',
  },
  clangMetal: {
    duration: 0.55,
    centroid: 1140,
    dominant: 1107,
    source: 'measured',
    note: 'crowbar metal hit: 1107 Hz ring beating at 25 Hz',
  },
  thudWorld: {
    duration: 0.22,
    centroid: 420,
    source: 'design',
    note: 'crowbar on concrete or wood',
  },
  grab: {
    duration: 0.93,
    centroid: 400,
    source: 'measured',
    note: 'grabber pickup: 125 Hz buzz with 6 to 8 kHz crackle',
  },
  drop: {
    duration: 0.85,
    centroid: 2800,
    source: 'measured',
    note: 'grabber drop: hiss, 557 and 240 Hz tone, crackle tail',
  },
  punt: {
    duration: 1.55,
    centroid: 380,
    source: 'measured',
    note: 'grabber punt: crack, 70 Hz body with 20 to 38 Hz flutter, hiss tail',
  },
  dry: {
    duration: 0.15,
    centroid: 300,
    dominant: 375,
    source: 'measured',
    note: 'grabber dry fire: 375 Hz and 117 Hz thunk',
  },
  pickupHealth: {
    duration: 0.77,
    centroid: 1450,
    dominant: 604,
    source: 'measured',
    note: 'medkit: 604 Hz tone 0.3 s, then a 6 kHz hiss',
  },
  pickupArmour: {
    duration: 0.58,
    centroid: 1960,
    source: 'measured',
    note: 'battery: two blips of a 690 to 850 Hz cluster',
  },
  spawn: {
    duration: 0.99,
    centroid: 568,
    dominant: 445,
    source: 'measured',
    note: 'respawn chime: 111 Hz buzz filtered at 773 then 445 Hz',
  },
  step: {
    duration: 0.165,
    centroid: 1175,
    source: 'measured',
    note: 'concrete step: 5 ms attack, low thump and grit',
  },
  stepGrass: {
    duration: 0.16,
    centroid: 2300,
    source: 'design',
    note: 'lawn step: no heel click, soft high rustle',
  },
  pain: {
    duration: 0.6,
    centroid: 700,
    source: 'measured',
    note: 'grunt, synthesized: energy at 280 to 340 Hz',
  },
  painHeavy: {
    duration: 0.8,
    centroid: 560,
    source: 'design',
    note: 'longer, lower grunt for hits over 25',
  },
  lowHealth: {
    duration: 0.32,
    centroid: 1050,
    dominant: 1050,
    source: 'design',
    note: 'suit warning beep pair',
  },
  flatline: {
    duration: 6.38,
    centroid: 1871,
    dominant: 1020,
    source: 'measured',
    note: '1020 Hz beeps at 0, 0.78, 1.46, 1.93 s, then a 4 s tone',
  },
  killConfirm: {
    duration: 0.14,
    centroid: 1300,
    dominant: 1300,
    source: 'design',
    note: 'bright ding to the killer',
  },
  land: { duration: 0.14, centroid: 400, source: 'design', note: 'landing thud' },
} as const satisfies Record<string, Target>;

export interface LoopTarget {
  centroid: number;
  dominant: number;
  /** Amplitude-modulation rate in Hz. */
  am: number;
  source: 'measured';
  note: string;
}

export const LOOP_TARGETS = {
  idle: {
    centroid: 132,
    dominant: 111,
    am: 5.2,
    source: 'measured',
    note: 'grabber hum: 111 Hz, partial at 357 Hz 16 dB down',
  },
  hold: {
    centroid: 139,
    dominant: 123,
    am: 12.3,
    source: 'measured',
    note: 'grabber hold: 123 Hz, 12.3 Hz throb',
  },
  chargeHealth: {
    centroid: 320,
    dominant: 275,
    am: 4.9,
    source: 'measured',
    note: 'health charger: 275 Hz tone',
  },
  chargeArmour: {
    centroid: 470,
    dominant: 480,
    am: 7.4,
    source: 'measured',
    note: 'suit charger: 480 Hz, partials 609 and 64 Hz',
  },
} as const satisfies Record<string, LoopTarget>;
