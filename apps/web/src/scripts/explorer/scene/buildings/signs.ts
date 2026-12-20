// Signage: every sign of a building is drawn into one canvas atlas (shelf
// packed) and placed as quads of one merged mesh, so a building's signs cost a
// single texture and a single draw call. Text is IBM Plex (the page's own
// fonts); signs drawn before the fonts finish loading are redrawn once they
// have. Without a DOM (unit tests) the quads keep a plain board colour.
//
// Sizes are in metres; a sign is a quad centred on its placement, facing +z
// before its rotation about Y.

import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fitText, packShelves, pow2, splitTwoLines } from './layout';
import type { TownPalette } from './palette';

export type SignStyle =
  | 'board' // dark painted board, cream letters (fascias)
  | 'paper' // cream board, dark letters
  | 'accent' // site accent, white letters
  | 'enamel' // blue enamel street sign with a white rule
  | 'brass' // brass plaque, dark engraved letters
  | 'neon' // dark panel, glowing accent letters
  | 'paint' // letters only, painted on a wall (transparent)
  | 'stencil'; // industrial: warning-yellow plate, black mono letters

export interface SignOptions {
  style: SignStyle;
  font?: 'sans' | 'mono';
  weight?: 400 | 500 | 600 | 700;
  upper?: boolean;
  /** Letter height as a share of the sign height. */
  scale?: number;
  arrow?: boolean;
  /** Ink colour override (CSS) for 'paint'. */
  ink?: string;
  /** Two-sided (hanging and blade signs): a back face mirrors the text the right way round. */
  twoSided?: boolean;
  /** Board thickness for two-sided signs: the faces sit on either side of the placement (m). */
  thickness?: number;
  /** Rotation about the sign's own normal (radians); -PI/2 runs the text top to bottom. */
  roll?: number;
  /** Small second line under the main text. */
  caption?: string;
  /** Break onto two lines when one line would have to shrink a lot (square blade signs). */
  wrap?: boolean;
}

/**
 * One face of a sign in the built mesh, in triangle order (two triangles a
 * face), on the mesh's `userData.signFaces`: what picking needs to tell which
 * sign was hit and to outline it.
 */
export interface SignFace {
  text: string;
  /** Where the sign leads (a page path), for signs the building tags as links. */
  link?: string;
  w: number;
  h: number;
  /** The sign's placement in the building's frame (centre, facing +z). */
  matrix: Matrix4;
  /** The face's offset from the placement along the sign's normal (m); negative for a back face. */
  offset: number;
}

interface SignRequest extends SignOptions {
  text: string;
  w: number;
  h: number;
  matrix: Matrix4;
}

const FONT = {
  sans: '"IBM Plex Sans", system-ui, sans-serif',
  mono: '"IBM Plex Mono", ui-monospace, monospace',
};

const hasDom = () =>
  typeof document !== 'undefined' && typeof document.createElement === 'function';

let fontsPromise: Promise<unknown> | null = null;
/** Resolves once the sign fonts are usable (loads them if the page has not yet). */
export function signFontsReady(): Promise<unknown> {
  if (!hasDom() || !document.fonts) return Promise.resolve();
  fontsPromise ??= Promise.all([
    document.fonts.load(`600 64px ${FONT.sans}`),
    document.fonts.load(`700 64px ${FONT.sans}`),
    document.fonts.load(`500 64px ${FONT.mono}`),
  ])
    .then(() => document.fonts.ready)
    .catch(() => undefined);
  return fontsPromise;
}
const fontsLoaded = () =>
  !hasDom() ||
  !document.fonts ||
  (document.fonts.check(`600 64px ${FONT.sans}`) && document.fonts.check(`500 64px ${FONT.mono}`));

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawArrow(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - s * 0.5);
  ctx.lineTo(x + s * 0.55, y);
  ctx.lineTo(x, y + s * 0.5);
  ctx.lineWidth = s * 0.16;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

/** Draws one sign into its atlas cell. */
function drawSign(
  ctx: CanvasRenderingContext2D,
  s: SignRequest,
  x: number,
  y: number,
  w: number,
  h: number,
  p: TownPalette,
) {
  const css = p.css;
  const accent = css.accent;
  const styles: Record<
    SignStyle,
    { bg: string | null; ink: string; rule?: string; radius: number }
  > = {
    board: { bg: css.board, ink: css.boardInk, rule: 'rgba(255,255,255,0.14)', radius: 0.08 },
    paper: { bg: css.paper, ink: css.ink, rule: 'rgba(0,0,0,0.18)', radius: 0.06 },
    accent: { bg: accent, ink: '#ffffff', radius: 0.1 },
    enamel: { bg: p.dusk ? '#22406a' : '#2c5282', ink: '#f8f8f4', rule: '#f8f8f4', radius: 0.18 },
    brass: {
      bg: p.dusk ? '#9c8450' : '#c9a862',
      ink: '#3a2d16',
      rule: 'rgba(58,45,22,0.45)',
      radius: 0.08,
    },
    neon: { bg: '#18181d', ink: accent, rule: accent, radius: 0.16 },
    paint: { bg: null, ink: s.ink ?? css.ink, radius: 0 },
    stencil: { bg: '#e0b341', ink: '#1c1c1c', rule: '#1c1c1c', radius: 0.04 },
  };
  const st = styles[s.style];
  ctx.save();
  ctx.translate(x, y);
  const r = Math.min(w, h) * st.radius;
  if (st.bg) {
    ctx.fillStyle = st.bg;
    roundRect(ctx, 0, 0, w, h, r);
    ctx.fill();
    // A soft top highlight and bottom shade: reads as a board, not a sticker.
    const shade = ctx.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, 'rgba(255,255,255,0.10)');
    shade.addColorStop(0.5, 'rgba(255,255,255,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.12)');
    ctx.fillStyle = shade;
    ctx.fill();
  }
  if (st.rule) {
    const inset = Math.min(h * 0.09, w * 0.05);
    ctx.strokeStyle = st.rule;
    ctx.lineWidth = Math.max(1.5, h * (s.style === 'neon' ? 0.035 : 0.025));
    if (s.style === 'neon') {
      ctx.shadowColor = accent;
      ctx.shadowBlur = h * 0.12;
    }
    roundRect(ctx, inset, inset, w - 2 * inset, h - 2 * inset, Math.max(0, r - inset * 0.6));
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  const family = FONT[s.font ?? 'sans'];
  const weight = s.weight ?? 600;
  const upper = s.upper ?? false;
  const text = upper ? s.text.toUpperCase() : s.text;
  const caption = s.caption ? (upper ? s.caption.toUpperCase() : s.caption) : '';
  const arrowSize = s.arrow ? h * 0.36 : 0;
  const padX = s.wrap ? w * 0.09 : Math.max(h * 0.28, w * 0.04);
  const maxTextW = w - 2 * padX - (s.arrow ? arrowSize * 1.4 : 0);
  const mainShare = caption ? 0.5 : (s.scale ?? 0.56);
  ctx.letterSpacing = upper ? `${Math.round(h * 0.03)}px` : '0px';
  const measure = (t: string, size: number) => {
    ctx.font = `${weight} ${size}px ${family}`;
    return ctx.measureText(t).width;
  };
  const fit = fitText(text, maxTextW, h * mainShare, h * mainShare * 0.42, measure);
  ctx.font = `${weight} ${fit.size}px ${family}`;
  ctx.fillStyle = st.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cx = padX + maxTextW / 2;
  const cy = caption ? h * 0.4 : h * 0.53;
  if (s.style === 'neon') {
    ctx.shadowColor = accent;
    ctx.shadowBlur = fit.size * 0.35;
  }
  const lines = s.wrap && !caption && fit.size < h * mainShare * 0.8 ? splitTwoLines(text) : null;
  if (lines) {
    // Two lines share one size (the smaller of the two fits) so they read as one name.
    const pair = lines.map((t) => fitText(t, maxTextW, h * 0.34, h * 0.12, measure));
    const size = Math.min(pair[0].size, pair[1].size);
    ctx.font = `${weight} ${size}px ${family}`;
    ctx.fillText(pair[0].text, cx, h * 0.5 - size * 0.6);
    ctx.fillText(pair[1].text, cx, h * 0.5 + size * 0.62);
  } else {
    ctx.fillText(fit.text, cx, cy);
  }
  ctx.shadowBlur = 0;
  if (caption) {
    const cf = fitText(caption, maxTextW, h * 0.2, h * 0.12, (t, size) => {
      ctx.font = `500 ${size}px ${FONT.mono}`;
      return ctx.measureText(t).width;
    });
    ctx.font = `500 ${cf.size}px ${FONT.mono}`;
    ctx.globalAlpha = 0.75;
    ctx.fillText(cf.text, cx, h * 0.74);
    ctx.globalAlpha = 1;
  }
  if (s.arrow) {
    ctx.strokeStyle = st.ink;
    drawArrow(ctx, w - padX - arrowSize * 0.7, h / 2, arrowSize);
  }
  ctx.restore();
}

const MAX_ATLAS = 2048;
const BASE_DENSITY = 180; // texels per metre

export class Signs {
  private readonly requests: SignRequest[] = [];

  /** `linkOf` tags a sign whose text is a link (see SignFace.link). */
  constructor(
    private readonly palette: TownPalette,
    private readonly linkOf?: (text: string) => string | undefined,
  ) {}

  get count() {
    return this.requests.length;
  }

  /** A sign `w` x `h` m centred at (x, y, z), turned `ry` about Y. Empty text adds nothing. */
  add(
    text: string,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    ry: number,
    options: SignOptions,
  ) {
    if (!text.trim() || w <= 0.05 || h <= 0.05) return;
    const matrix = new Matrix4().makeRotationY(ry);
    if (options.roll) matrix.multiply(new Matrix4().makeRotationZ(options.roll));
    matrix.setPosition(x, y, z);
    this.requests.push({ ...options, text, w, h, matrix });
  }

  /** Sign geometry and its atlas material; null when the building has no signs. */
  build(): { mesh: Mesh; dispose(): void } | null {
    if (!this.requests.length) return null;
    const p = this.palette;
    // One atlas cell per request; two-sided signs reuse the same cell for their back.
    const area = this.requests.reduce((a, r) => a + r.w * r.h, 0);
    let density = Math.min(BASE_DENSITY, Math.sqrt((MAX_ATLAS * MAX_ATLAS * 0.45) / area));
    let packed = packShelves(this.cells(density), MAX_ATLAS);
    while (packed.height > MAX_ATLAS && density > 24) {
      density *= 0.85;
      packed = packShelves(this.cells(density), MAX_ATLAS);
    }
    const atlasW = pow2(packed.width);
    const atlasH = pow2(packed.height);

    const quads: BufferGeometry[] = [];
    const faces: SignFace[] = [];
    this.requests.forEach((s, i) => {
      const cell = packed.rects[i];
      const u0 = cell.x / atlasW;
      const u1 = (cell.x + cell.w) / atlasW;
      const v1 = 1 - cell.y / atlasH;
      const v0 = 1 - (cell.y + cell.h) / atlasH;
      const thickness = s.thickness ?? 0;
      const link = this.linkOf?.(s.text.trim());
      const face = { text: s.text, link, w: s.w, h: s.h, matrix: s.matrix };
      quads.push(quad(s.w, s.h, u0, u1, v0, v1, s.matrix, false, thickness));
      faces.push({ ...face, offset: faceOffset(false, thickness) });
      if (s.twoSided) {
        quads.push(quad(s.w, s.h, u0, u1, v0, v1, s.matrix, true, thickness));
        faces.push({ ...face, offset: faceOffset(true, thickness) });
      }
    });
    const geometry = mergeGeometries(quads)!;
    for (const q of quads) q.dispose();

    const dusk = p.dusk;
    const material = new MeshStandardMaterial({
      roughness: 0.7,
      metalness: 0,
      transparent: true,
      alphaTest: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    let texture: CanvasTexture | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let disposed = false;
    if (hasDom()) {
      canvas = document.createElement('canvas');
      canvas.width = atlasW;
      canvas.height = atlasH;
      const draw = () => {
        if (disposed || !canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, atlasW, atlasH);
        this.requests.forEach((s, i) => {
          const c = packed.rects[i];
          drawSign(ctx, s, c.x, c.y, c.w, c.h, p);
        });
        if (texture) texture.needsUpdate = true;
      };
      draw();
      texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      texture.minFilter = LinearMipmapLinearFilter;
      texture.anisotropy = 4;
      material.map = texture;
      if (dusk) {
        material.emissiveMap = texture;
        material.emissive = new Color(1, 1, 1);
        material.emissiveIntensity = 0.55;
      }
      if (!fontsLoaded()) void signFontsReady().then(draw);
    } else {
      material.color = new Color(p.css.board);
    }
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.name = 'signs';
    mesh.userData.signFaces = faces;
    return {
      mesh,
      dispose() {
        disposed = true;
        geometry.dispose();
        material.dispose();
        texture?.dispose();
        if (canvas) canvas.width = canvas.height = 0;
      },
    };
  }

  private cells(density: number) {
    return this.requests.map((r) => ({
      w: Math.min(MAX_ATLAS - 4, Math.max(8, Math.round(r.w * density))),
      h: Math.max(8, Math.round(r.h * density)),
    }));
  }
}

const faceOffset = (back: boolean, thickness: number) => (back ? -1 : 1) * (0.002 + thickness / 2);

/** A quad w x h centred at the origin facing +z (or -z for a back face), with atlas UVs. */
function quad(
  w: number,
  h: number,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  matrix: Matrix4,
  back: boolean,
  thickness: number,
): BufferGeometry {
  const hw = w / 2;
  const hh = h / 2;
  const z = faceOffset(back, thickness);
  // A back face is mirrored in x, so its left edge (seen from behind) takes u0 and the text reads correctly.
  const pos = back
    ? [hw, -hh, z, -hw, -hh, z, -hw, hh, z, hw, -hh, z, -hw, hh, z, hw, hh, z]
    : [-hw, -hh, z, hw, -hh, z, hw, hh, z, -hw, -hh, z, hw, hh, z, -hw, hh, z];
  const uv = [u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1];
  const nz = back ? -1 : 1;
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute(
    'normal',
    new Float32BufferAttribute([0, 0, nz, 0, 0, nz, 0, 0, nz, 0, 0, nz, 0, 0, nz, 0, 0, nz], 3),
  );
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.applyMatrix4(matrix);
  return g;
}

/**
 * A scrolling LED ticker board (the office's rooftop display): its own small
 * canvas, wrapped horizontally, scrolled by moving the texture offset.
 */
export function createTicker(
  text: string,
  w: number,
  h: number,
  palette: TownPalette,
): { mesh: Mesh; tick(t: number): void; dispose(): void } {
  const geometry = new BufferGeometry();
  const hw = w / 2;
  const hh = h / 2;
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute(
      [-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, -hh, 0, hw, hh, 0, -hw, hh, 0],
      3,
    ),
  );
  geometry.setAttribute(
    'normal',
    new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3),
  );
  // The board shows a third of the loop at once.
  const span = 0.34;
  geometry.setAttribute(
    'uv',
    new Float32BufferAttribute([0, 0, span, 0, span, 1, 0, 0, span, 1, 0, 1], 2),
  );
  const material = new MeshStandardMaterial({
    color: 0x111114,
    roughness: 0.5,
    emissive: new Color(1, 1, 1),
    emissiveIntensity: palette.dusk ? 1 : 0.85,
  });
  let texture: CanvasTexture | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let disposed = false;
  if (hasDom()) {
    canvas = document.createElement('canvas');
    const ch = 64;
    const cw = pow2((w / span / h) * ch);
    canvas.width = Math.min(4096, cw);
    canvas.height = ch;
    const draw = () => {
      if (disposed || !canvas) return;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#0c0d10';
      ctx.fillRect(0, 0, canvas.width, ch);
      // LED dot grid.
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      for (let x = 2; x < canvas.width; x += 4)
        for (let y = 2; y < ch; y += 4) ctx.fillRect(x, y, 2, 2);
      ctx.font = `500 ${ch * 0.6}px ${FONT.mono}`;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = palette.css.accent;
      ctx.shadowColor = palette.css.accent;
      ctx.shadowBlur = 6;
      const item = `${text.toUpperCase()}  ●  `;
      const iw = ctx.measureText(item).width;
      for (let x = 0; x < canvas.width + iw; x += iw) ctx.fillText(item, x, ch * 0.54);
      if (texture) texture.needsUpdate = true;
    };
    draw();
    texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.wrapS = RepeatWrapping;
    texture.minFilter = LinearMipmapLinearFilter;
    material.map = texture;
    material.emissiveMap = texture;
    material.color = new Color(1, 1, 1);
    if (!fontsLoaded()) void signFontsReady().then(draw);
  }
  const mesh = new Mesh(geometry, material);
  mesh.name = 'ticker';
  return {
    mesh,
    tick(t: number) {
      if (texture) texture.offset.x = (t * 0.045) % 1;
    },
    dispose() {
      disposed = true;
      geometry.dispose();
      material.dispose();
      texture?.dispose();
      if (canvas) canvas.width = canvas.height = 0;
    },
  };
}
