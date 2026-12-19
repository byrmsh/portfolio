import { describe, expect, it } from 'vitest';
import { planCity } from './city';
import { EYE_HEIGHT_M, PX_TO_M } from './constants';
import { edgeSpeed, edgeZone } from './autoscroll';
import {
  divePose,
  facadeFov,
  overviewHeight,
  eyeFov,
  lensSplit,
  LENS_SHIFT_FULL,
  lerpAngle,
  lookAtPose,
  pageMapFor,
  pagePose,
  pageToWorld,
  projectToNdc,
  tileState,
  timeline,
  type Pose,
} from './transition';
import { blockPageRect, type BlockSpec, type Building } from './types';

const block: BlockSpec = {
  id: 'b1',
  kind: 'content',
  nodeId: 1,
  rect: { x: 128, y: 900, w: 330, h: 240 },
  crop: { y0: 0, y1: 240 },
  part: { index: 0, count: 1 },
  label: 'Card',
};

describe('top-down page shot', () => {
  const plan = planCity([block]);
  const map = pageMapFor(blockPageRect(block), plan.buildings[0]);

  for (const [vw, vh] of [
    [1280, 800],
    [390, 844],
    [1920, 1080],
  ]) {
    it(`frames a ${vw}x${vh} viewport corner to corner within half a pixel`, () => {
      const view = { scrollX: 0, scrollY: 700, vw, vh };
      const pose = pagePose(view, map);
      const corners: [number, number, number, number][] = [
        [0, 0, -1, 1],
        [vw, 0, 1, 1],
        [0, vh, -1, -1],
        [vw, vh, 1, -1],
        [vw / 2, vh / 2, 0, 0],
      ];
      for (const [px, py, nx, ny] of corners) {
        const w = pageToWorld(map, view.scrollX + px, view.scrollY + py);
        const ndc = projectToNdc(pose, vw / vh, { x: w.x, y: 0, z: w.z });
        expect(Math.abs(ndc.x - nx) * (vw / 2)).toBeLessThan(0.5);
        expect(Math.abs(ndc.y - ny) * (vh / 2)).toBeLessThan(0.5);
      }
    });
  }

  it('lays the dropped block so its bottom edge is where its facade stands', () => {
    const b = plan.buildings[0];
    const bottom = pageToWorld(map, block.rect.x + block.rect.w / 2, block.rect.y + block.rect.h);
    expect(bottom.x).toBeCloseTo((b.x0 + b.x1) / 2);
    expect(bottom.z).toBeCloseTo(b.zFront);
    const top = pageToWorld(map, block.rect.x, block.rect.y);
    expect(bottom.z - top.z).toBeCloseTo(block.rect.h * PX_TO_M);
  });
});

describe('dive', () => {
  const top: Pose = { x: 3, y: 15, z: -2, yaw: 0, pitch: -Math.PI / 2, fov: 30 };
  const eye: Pose = { x: 1, y: EYE_HEIGHT_M, z: 4, yaw: 0.6, pitch: 0.1, fov: 62 };

  it('starts at the page shot and ends at eye level', () => {
    expect(divePose(top, eye, 0)).toEqual(top);
    const end = divePose(top, eye, 1);
    for (const k of ['x', 'y', 'z', 'yaw', 'pitch', 'fov'] as const)
      expect(end[k]).toBeCloseTo(eye[k]);
  });

  it('climbs once to an overview, then descends steadily to the eye', () => {
    const ys = Array.from({ length: 51 }, (_, i) => divePose(top, eye, i / 50).y);
    const peak = ys.indexOf(Math.max(...ys));
    expect(Math.max(...ys)).toBeLessThanOrEqual(overviewHeight(top) + 1e-9);
    for (let i = 1; i < ys.length; i++) {
      if (i <= peak) expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1] - 1e-9);
      else expect(ys[i]).toBeLessThanOrEqual(ys[i - 1] + 1e-9);
      expect(ys[i]).toBeGreaterThanOrEqual(EYE_HEIGHT_M - 1e-9);
    }
  });

  it('never rolls over: pitch stays between straight down and the eye pitch range', () => {
    for (let c = 0; c <= 1.0001; c += 0.02) {
      const p = divePose(top, eye, c);
      expect(p.pitch).toBeGreaterThanOrEqual(-Math.PI / 2 - 1e-9);
      expect(p.pitch).toBeLessThanOrEqual(Math.PI / 4);
    }
  });

  it('turns the short way round', () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
    expect(lerpAngle(0.2, -0.2, 0.5)).toBeCloseTo(0);
  });

  it('looks at a facade from the checkpoint without looking down at the road', () => {
    const pose = lookAtPose({ x: 0, z: 4.7 }, { x: 0, y: 2, z: 0 }, 62);
    expect(pose.yaw).toBeCloseTo(0);
    expect(pose.pitch).toBeGreaterThan(0);
    expect(pose.y).toBe(EYE_HEIGHT_M);
  });

  it('widens the eye fov on portrait screens', () => {
    expect(eyeFov(1.6, 62, 92)).toBe(62);
    expect(eyeFov(0.46, 62, 92)).toBeGreaterThan(80);
    expect(eyeFov(0.3, 62, 92)).toBe(92);
  });
});

describe('timeline', () => {
  it('shows the flat page at u = 0 and the finished street at u = 1', () => {
    expect(timeline(0)).toMatchObject({ page: 1, ground: 0, camera: 0, sky: 0 });
    expect(timeline(1)).toMatchObject({ page: 0, ground: 1, camera: 1, sky: 1 });
    expect(tileState(0, 0.1)).toEqual({ slide: 0, hinge: 0, rise: 0 });
    const end = tileState(1, 0.14);
    expect(end.slide).toBeCloseTo(1);
    expect(end.hinge).toBeCloseTo(1);
    expect(end.rise).toBeCloseTo(1);
  });

  it('overshoots the hinge slightly before it settles', () => {
    const peak = Math.max(...Array.from({ length: 101 }, (_, i) => tileState(i / 100, 0).hinge));
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThan(1.12);
  });
});

describe('edge auto-scroll', () => {
  const vh = 800;
  const zone = edgeZone(vh);

  it('is zero outside the zones and full speed at the edges', () => {
    expect(edgeSpeed(vh / 2, vh)).toBe(0);
    expect(edgeSpeed(zone + 1, vh)).toBe(0);
    expect(edgeSpeed(0, vh)).toBe(-1800);
    expect(edgeSpeed(vh, vh)).toBe(1800);
    expect(edgeSpeed(0, vh, { coarse: true })).toBe(-1400);
  });

  it('speeds up monotonically towards the edge', () => {
    let last = 0;
    for (let y = zone; y >= 0; y -= 4) {
      const s = Math.abs(edgeSpeed(y, vh));
      expect(s).toBeGreaterThanOrEqual(last);
      last = s;
    }
  });
});

describe('facadeFov', () => {
  const building: Building = {
    id: 0,
    blockId: 'b0',
    x0: -5.12,
    x1: 5.12,
    zFront: 0,
    depth: 6,
    facade: { w: 10.24, h: 2 },
    height: 5.4,
    row: 0,
  };
  it('widens the view until a wide facade fits across the screen', () => {
    const eye = { x: 0, z: 4.7 };
    const fov = facadeFov(building, eye, 1.6, 62, 92);
    const pose = { x: 0, y: EYE_HEIGHT_M, z: 4.7, yaw: 0, pitch: 0, fov };
    for (const x of [building.x0, building.x1]) {
      const p = projectToNdc(pose, 1.6, { x, y: EYE_HEIGHT_M, z: 0 });
      expect(Math.abs(p.x)).toBeLessThanOrEqual(1);
    }
  });
  it('keeps the base field of view for a narrow facade', () => {
    const narrow = { ...building, x0: -1, x1: 1, facade: { w: 2, h: 2 } };
    expect(facadeFov(narrow, { x: 0, z: 4.7 }, 1.6, 62, 92)).toBe(62);
  });
});

describe('lensSplit', () => {
  it('shows a gentle look-up as lens shift, keeping the camera level', () => {
    const { tilt, shift } = lensSplit(0.2, 60);
    expect(tilt).toBe(0);
    expect(shift).toBeCloseTo(Math.tan(0.2) / Math.tan(Math.PI / 6), 9);
  });

  it('hands over to plain tilt for steep views, continuously', () => {
    const down = lensSplit(-Math.PI / 2, 30);
    expect(down.tilt).toBe(-Math.PI / 2);
    expect(down.shift).toBeCloseTo(0, 12);
    for (const pitch of [LENS_SHIFT_FULL, 1.5 * LENS_SHIFT_FULL, 2 * LENS_SHIFT_FULL]) {
      const a = lensSplit(pitch - 1e-6, 60);
      const b = lensSplit(pitch + 1e-6, 60);
      expect(Math.abs(a.tilt - b.tilt)).toBeLessThan(1e-5);
      expect(Math.abs(a.shift - b.shift)).toBeLessThan(1e-5);
    }
  });
});
