import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { chartGeometry, type ChartGeometry } from '../../src/ui/chart';

/**
 * Reference running sum matching the documented semantics of `chartGeometry`:
 * non-finite entries contribute nothing and a step that would overflow is skipped.
 */
function referenceCumulative(pnl: readonly number[]): number[] {
  const out: number[] = [];
  let sum = 0;
  for (const v of pnl) {
    if (Number.isFinite(v)) {
      const next = sum + v;
      if (Number.isFinite(next)) sum = next;
    }
    out.push(sum);
  }
  return out;
}

const pnlValue: fc.Arbitrary<number> = fc.oneof(
  { weight: 6, arbitrary: fc.double({ min: -0.1, max: 0.1, noNaN: true }) },
  { weight: 2, arbitrary: fc.constant(0) },
  { weight: 2, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
  { weight: 1, arbitrary: fc.constantFrom(1e308, -1e308, Number.MAX_VALUE, -Number.MAX_VALUE) },
  { weight: 1, arbitrary: fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY) },
);

const pnlArray: fc.Arbitrary<number[]> = fc.oneof(
  fc.array(pnlValue, { minLength: 0, maxLength: 50 }),
  fc.array(pnlValue, { minLength: 0, maxLength: 3000 }),
);

const dimension: fc.Arbitrary<number> = fc.oneof(
  fc.double({ min: 1, max: 2000, noNaN: true }),
  fc.double({ min: Number.MIN_VALUE, max: 1, noNaN: true }),
  fc.integer({ min: 1, max: 4000 }),
  fc.double({ min: 1, max: 1e300, noNaN: true }),
);

function assertWellFormed(g: ChartGeometry, width: number, height: number): void {
  expect(Number.isFinite(g.zeroY)).toBe(true);
  expect(g.zeroY).toBeGreaterThanOrEqual(0);
  expect(g.zeroY).toBeLessThanOrEqual(height);
  // Documented cap: at most floor(width) buckets of <= 2 points, or one point
  // when the box is narrower than one whole pixel.
  expect(g.points.length).toBeLessThanOrEqual(Math.max(1, 2 * Math.floor(width)));
  let prevX = -Infinity;
  for (const p of g.points) {
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x).toBeLessThanOrEqual(width);
    expect(p.y).toBeGreaterThanOrEqual(0);
    expect(p.y).toBeLessThanOrEqual(height);
    expect(p.x).toBeGreaterThanOrEqual(prevX);
    prevX = p.x;
  }
}

describe('chartGeometry properties', () => {
  // Feature: workbench-ui, Property 21: Chart geometry is bounded and well-formed
  // **Validates: Requirements 8.2, 8.5**
  it('Property 21: points are finite, inside the box, x non-decreasing, capped, and extremes survive', () => {
    fc.assert(
      fc.property(pnlArray, dimension, dimension, (pnl, width, height) => {
        const g = chartGeometry(pnl, width, height);
        assertWellFormed(g, width, height);

        if (pnl.length === 0) {
          expect(g.points).toHaveLength(0);
          return;
        }
        expect(g.points.length).toBeGreaterThan(0);

        const series = referenceCumulative(pnl);
        const min = Math.min(...series);
        const max = Math.max(...series);
        const ys = g.points.map((p) => p.y);

        // Flat by the documented definition: all-equal, or a range so small
        // that halving it underflows to 0 (a float precision artefact).
        if (min === max || !(max / 2 - min / 2 > 0)) {
          for (const y of ys) expect(y).toBe(height / 2);
          expect(g.zeroY).toBe(height / 2);
          return;
        }

        // Min/max downsampling keeps the global extremes whenever there is at
        // least one whole pixel (one bucket per pixel, each emitting its min and max).
        if (Math.floor(width) >= 1) {
          const tol = height * 1e-9;
          expect(Math.min(...ys)).toBeLessThanOrEqual(tol);
          expect(Math.max(...ys)).toBeGreaterThanOrEqual(height - tol);
        }
      }),
      // Pinned counterexample: a range that only exists at subnormal scale.
      { numRuns: 1000, examples: [[[0, 5e-324], 10, 10]] },
    );
  });

  // Feature: workbench-ui, Property 21: Chart geometry is bounded and well-formed (constant series)
  // **Validates: Requirements 8.2, 8.5**
  it('Property 21: an all-equal cumulative series is a flat line at zeroY = height / 2', () => {
    const flatValue = fc.constantFrom(0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY);
    fc.assert(
      fc.property(fc.array(flatValue, { minLength: 1, maxLength: 3000 }), dimension, dimension, (pnl, width, height) => {
        const g = chartGeometry(pnl, width, height);
        assertWellFormed(g, width, height);
        expect(g.points.length).toBeGreaterThan(0);
        expect(g.zeroY).toBe(height / 2);
        for (const p of g.points) expect(p.y).toBe(height / 2);
      }),
      { numRuns: 1000 },
    );
  });
});
