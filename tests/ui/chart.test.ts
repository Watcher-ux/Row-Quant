import { describe, it, expect } from 'vitest';
import { chartGeometry, toPolylinePoints } from '../../src/ui/chart.js';
import type { ChartGeometry } from '../../src/ui/chart.js';

const W = 100;
const H = 50;

function expectInBox(g: ChartGeometry, width: number, height: number): void {
  for (const p of g.points) {
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x).toBeLessThanOrEqual(width);
    expect(p.y).toBeGreaterThanOrEqual(0);
    expect(p.y).toBeLessThanOrEqual(height);
  }
  for (let i = 1; i < g.points.length; i++) {
    expect(g.points[i].x).toBeGreaterThanOrEqual(g.points[i - 1].x);
  }
}

describe('chartGeometry: degenerate input', () => {
  it('returns no points for empty pnl', () => {
    expect(chartGeometry([], W, H)).toEqual({ points: [], zeroY: 0 });
  });

  it.each([0, -10, NaN, Infinity, -Infinity])('returns no points for width %s', (w) => {
    expect(chartGeometry([1, 2, 3], w, H).points).toEqual([]);
  });

  it.each([0, -10, NaN, Infinity, -Infinity])('returns no points for height %s', (h) => {
    expect(chartGeometry([1, 2, 3], W, h).points).toEqual([]);
  });

  it('maps a single element to one point at x=0, y=height/2', () => {
    const g = chartGeometry([5], W, H);
    expect(g.points).toEqual([{ x: 0, y: H / 2 }]);
    expect(g.zeroY).toBe(H / 2);
  });
});

describe('chartGeometry: flat series', () => {
  it('maps all-zero pnl to a flat line at zeroY = height/2', () => {
    const g = chartGeometry(new Array<number>(20).fill(0), W, H);
    expect(g.zeroY).toBe(H / 2);
    expect(g.points.length).toBeGreaterThan(0);
    for (const p of g.points) expect(p.y).toBe(g.zeroY);
    expectInBox(g, W, H);
  });

  it('maps an all-equal cumulative series to a flat line at height/2', () => {
    // pnl [3, 0, 0, 0] has cumulative [3, 3, 3, 3].
    const g = chartGeometry([3, 0, 0, 0], W, H);
    expect(g.zeroY).toBe(H / 2);
    for (const p of g.points) expect(p.y).toBe(H / 2);
  });
});

describe('chartGeometry: scaling', () => {
  it('plots a rising series with y decreasing left to right (inverted y)', () => {
    // cumulative 1..5, no downsampling since n < width.
    const g = chartGeometry([1, 1, 1, 1, 1], W, H);
    expect(g.points.map((p) => p.x)).toEqual([0, 25, 50, 75, 100]);
    expect(g.points.map((p) => p.y)).toEqual([50, 37.5, 25, 12.5, 0]);
    expectInBox(g, W, H);
  });

  it('places zeroY inside the box when 0 is within the series range', () => {
    // cumulative [1, -2]: min -2, max 1, zero is 2/3 of the way up.
    const g = chartGeometry([1, -3], W, 90);
    expect(g.zeroY).toBeCloseTo(30, 10);
    expect(g.points).toEqual([
      { x: 0, y: 0 },
      { x: W, y: 90 },
    ]);
  });

  it('clamps zeroY to the bottom when the series is entirely positive', () => {
    expect(chartGeometry([1, 1, 1], W, H).zeroY).toBe(H);
  });

  it('clamps zeroY to the top when the series is entirely negative', () => {
    expect(chartGeometry([-1, -1, -1], W, H).zeroY).toBe(0);
  });
});

describe('chartGeometry: downsampling', () => {
  it('keeps a one-day spike and caps points at 2*width for a 2512-day series', () => {
    const n = 2512;
    const width = 300;
    const pnl = new Array<number>(n).fill(0);
    const spike = 1234;
    pnl[spike] = 100;
    pnl[spike + 1] = -100; // cumulative is 100 on exactly one day
    const g = chartGeometry(pnl, width, H);

    expect(g.points.length).toBeLessThanOrEqual(2 * width);
    expect(g.points.length).toBeGreaterThan(0);
    expectInBox(g, width, H);

    // The max (100) maps to y = 0 and must survive at the spike's x.
    const spikeX = (spike / (n - 1)) * width;
    const top = g.points.filter((p) => p.y === 0);
    expect(top).toHaveLength(1);
    expect(top[0].x).toBeCloseTo(spikeX, 10);
    // Everything else is at the min (0), i.e. the bottom, which is also zeroY.
    expect(g.zeroY).toBe(H);
    for (const p of g.points) if (p !== top[0]) expect(p.y).toBe(H);
  });
});

describe('chartGeometry: non-finite pnl', () => {
  it('treats NaN and ±Infinity entries as zero-change days', () => {
    // cumulative [1, 1, 1, 1, 2]
    const g = chartGeometry([1, NaN, Infinity, -Infinity, 1], W, H);
    expect(g.points).toHaveLength(5);
    expect(g.points.slice(0, 4).map((p) => p.y)).toEqual([H, H, H, H]);
    expect(g.points[4].y).toBe(0);
    expectInBox(g, W, H);
  });

  it('gives a flat line when every entry is non-finite', () => {
    const g = chartGeometry([NaN, NaN, Infinity], W, H);
    expect(g.zeroY).toBe(H / 2);
    for (const p of g.points) expect(p.y).toBe(H / 2);
  });
});

describe('chartGeometry: bounds', () => {
  it('keeps x non-decreasing within [0, width] for a mixed series', () => {
    const pnl = Array.from({ length: 500 }, (_, i) => Math.sin(i / 7) * (i % 3 === 0 ? -1 : 1));
    const g = chartGeometry(pnl, 123, 45);
    expect(g.points.length).toBeLessThanOrEqual(2 * 123);
    expectInBox(g, 123, 45);
  });
});

describe('toPolylinePoints', () => {
  it('formats points as "x,y" pairs with 2 decimals, space-separated', () => {
    expect(
      toPolylinePoints([
        { x: 0, y: 50 },
        { x: 1.5, y: 2.25 },
        { x: 100, y: 0 },
      ]),
    ).toBe('0.00,50.00 1.50,2.25 100.00,0.00');
  });

  it('returns an empty string for no points', () => {
    expect(toPolylinePoints([])).toBe('');
  });
});
