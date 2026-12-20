import { describe, expect, it } from 'vitest';
import {
  clampPan,
  MAX_ZOOM,
  mixZoom,
  NO_ZOOM,
  panBy,
  pinch,
  toScreen,
  zoomAt,
  type Rect,
} from './map-view';

// A 400 x 300 box with the map fitted to its full width, centred vertically.
const W = 400;
const H = 300;
const CONTENT: Rect = [0, 46, 400, 254];

describe('map zoom', () => {
  it('keeps the point under the cursor still', () => {
    const z = zoomAt(NO_ZOOM, 3, 120, 150, W, H, CONTENT);
    expect(z.z).toBe(3);
    const [x, y] = toScreen(z, 120, 150);
    expect(x).toBeCloseTo(120);
    expect(y).toBeCloseTo(150);
  });

  it('clamps the zoom between 1x and 12x', () => {
    expect(zoomAt(NO_ZOOM, 0.2, 200, 150, W, H, CONTENT)).toEqual(NO_ZOOM);
    expect(zoomAt(NO_ZOOM, 100, 200, 150, W, H, CONTENT).z).toBe(MAX_ZOOM);
  });

  it('centres the map while it is smaller than the box', () => {
    // At 1x the map is 208 px tall in a 300 px box: any vertical pan snaps back.
    expect(clampPan({ z: 1, x: 30, y: 40 }, W, H, CONTENT)).toEqual(NO_ZOOM);
  });

  it('never pans the map off the box once it covers it', () => {
    const z = zoomAt(NO_ZOOM, 4, 200, 150, W, H, CONTENT);
    const far = panBy(z, 5000, 5000, W, H, CONTENT);
    expect(toScreen(far, 0, 46)).toEqual([0, 0]);
    const other = panBy(z, -5000, -5000, W, H, CONTENT);
    const [x1, y1] = toScreen(other, 400, 254);
    expect(x1).toBeCloseTo(W);
    expect(y1).toBeCloseTo(H);
  });

  it('follows two fingers', () => {
    const from: Parameters<typeof pinch>[1] = [
      { x: 150, y: 150 },
      { x: 250, y: 150 },
    ];
    const spread = pinch(
      NO_ZOOM,
      from,
      [
        { x: 100, y: 150 },
        { x: 300, y: 150 },
      ],
      W,
      H,
      CONTENT,
    );
    expect(spread.z).toBeCloseTo(2);
    const [mx] = toScreen(spread, 200, 150);
    expect(mx).toBeCloseTo(200);
    const moved = pinch(
      spread,
      [
        { x: 100, y: 150 },
        { x: 300, y: 150 },
      ],
      [
        { x: 130, y: 150 },
        { x: 330, y: 150 },
      ],
      W,
      H,
      CONTENT,
    );
    expect(moved.z).toBeCloseTo(2);
    expect(moved.x - spread.x).toBeCloseTo(30);
  });

  it('animates the scale evenly', () => {
    expect(mixZoom({ z: 1, x: 0, y: 0 }, { z: 4, x: -100, y: 0 }, 0.5)).toEqual({
      z: 2,
      x: -50,
      y: 0,
    });
  });
});
