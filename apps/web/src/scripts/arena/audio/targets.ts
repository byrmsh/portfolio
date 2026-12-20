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
  gaussFire: {
    duration: 1.399,
    centroid: 1109,
    source: 'measured',
    note: 'gauss shot: 3 kHz crack, 58.7 Hz buzz 0.4 s, 662 and 715 Hz ring, low tail',
  },
  gaussCharged: {
    duration: 1.4,
    centroid: 800,
    source: 'design',
    note: 'the gauss shot plus a boom falling from 120 to 38 Hz',
  },
  gaussOvercharge: {
    duration: 0.847,
    centroid: 1918,
    source: 'measured',
    note: 'overcharge shock: arc jumping 350 to 650 Hz, 6 kHz crackle, cut off',
  },
  gaussZing: {
    duration: 0.25,
    centroid: 1800,
    source: 'design',
    note: 'a short arc where a beam glances off a wall',
  },
  shotgunFire: {
    duration: 0.564,
    centroid: 603,
    source: 'measured',
    note: 'shotgun blast: 5 ms attack, low-mid body at 270 and 630 Hz, plateau and swell to 0.56 s',
  },
  shotgunDouble: {
    duration: 0.898,
    centroid: 670,
    source: 'measured',
    note: 'both barrels (inferred): two blasts 0.15 s apart, a longer tail',
  },
  gaussEmpty: {
    duration: 0.05,
    centroid: 3000,
    source: 'design',
    note: 'gauss dry fire: one dry 3.2 kHz click, no ring',
  },
  shotgunPump: {
    duration: 0.465,
    centroid: 2118,
    source: 'measured',
    note: 'pump: 2.4 kHz clack and 1.57 kHz click, then a 4.4 kHz clack and 773 Hz ring at 0.3 s',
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
  pickupPower: {
    duration: 0.9,
    centroid: 1500,
    source: 'design',
    note: 'power battery: a rising charge sweep under three climbing battery blips',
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
  longJump: {
    duration: 0.42,
    centroid: 900,
    source: 'design',
    note: 'long jump module: air band rising to 1.5 kHz then falling, a take-off hiss',
  },
  bombPin: {
    duration: 0.13,
    centroid: 3400,
    source: 'design',
    note: 'pin pulled: a 2.9 kHz snap and a softer second click 55 ms later',
  },
  bombThrow: {
    duration: 0.27,
    centroid: 900,
    source: 'design',
    note: 'bomb thrown: an air band rising 500 to 1400 Hz and falling',
  },
  bombBounce: {
    duration: 0.12,
    centroid: 2300,
    dominant: 1720,
    source: 'design',
    note: 'bomb on the ground: a hollow metal tick over a dull knock',
  },
  grenadeExplode: {
    duration: 1.9,
    centroid: 400,
    source: 'design',
    note: 'frag blast: crack, a boom falling 70 to 32 Hz, a debris crackle out to 1.8 s',
  },
  smokeHiss: {
    duration: 3.05,
    centroid: 3500,
    source: 'design',
    note: 'smoke canister venting: a steady bright hiss',
  },
  flashBang: {
    duration: 0.3,
    centroid: 3000,
    source: 'design',
    note: 'flash going off: a dry crack with a 150 Hz pop',
  },
  flashRing: {
    duration: 3.05,
    centroid: 3520,
    dominant: 3520,
    source: 'design',
    note: 'tinnitus after a flash: 3.52 kHz beating at 6 Hz, fading over 3 s',
  },
} as const satisfies Record<string, Target>;

export interface LoopTarget {
  centroid: number;
  dominant: number;
  /** Amplitude-modulation rate in Hz. */
  am: number;
  /** The loop's pitch scale when measured (1 when omitted). */
  pitch?: number;
  source: 'measured';
  note: string;
}

export const LOOP_TARGETS = {
  gaussSpin: {
    centroid: 830,
    dominant: 1160,
    am: 18.2,
    pitch: 2.5,
    source: 'measured',
    note: 'gauss spin-up at full charge: 1160 Hz pulsing at 18 Hz; 464 Hz and 7.3 Hz at pitch 1',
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
