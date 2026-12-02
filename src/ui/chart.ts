/**
 * Pure SVG geometry for the PnL chart (Requirement 8.2, 8.5).
 *
 * `chartGeometry` turns a daily `pnl` array into SVG-space points for a
 * single `<polyline>` plus the y of the zero reference line. No React, no DOM.
 */

export interface ChartPoint {
  x: number;
  y: number;
}

export interface ChartGeometry {
  points: ChartPoint[];
  zeroY: number;
}

const EMPTY: ChartGeometry = { points: [], zeroY: 0 };

/**
 * Running sum of `pnl`. Non-finite entries contribute nothing (the curve stays
 * flat for that day), and a step that would overflow to ±Infinity is skipped,
 * so every value in the result is finite.
 */
function cumulative(pnl: readonly number[]): number[] {
  const out = new Array<number>(pnl.length);
  let sum = 0;
  for (let i = 0; i < pnl.length; i++) {
    const v = pnl[i];
    if (Number.isFinite(v)) {
      const next = sum + v;
      if (Number.isFinite(next)) sum = next;
    }
    out[i] = sum;
  }
  return out;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Compute chart geometry for a daily `pnl` series in a `width` x `height` box.
 *
 * - Cumulative series is downsampled to at most `floor(width)` buckets. Each
 *   bucket emits its min and its max (in index order) so single-day spikes
 *   survive; a one-element bucket emits one point. At most `2 * width` points.
 * - x is the day index scaled into [0, width], so x is non-decreasing.
 * - y is scaled by the series min/max into [0, height], inverted (larger
 *   values are higher on screen, i.e. smaller y).
 * - An all-equal series (including all-zero and single-element), or one whose
 *   range is too small to scale (`max / 2 - min / 2` underflows to 0), is a
 *   flat line at `zeroY`, which is then the vertical middle of the box.
 * - Otherwise `zeroY` is the y of value 0, clamped to the box when 0 is outside
 *   the series range.
 * - Empty `pnl`, or a non-positive / non-finite box, yields no points.
 */
export function chartGeometry(pnl: readonly number[], width: number, height: number): ChartGeometry {
  if (pnl.length === 0) return EMPTY;
  if (!(Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0)) return EMPTY;

  const series = cumulative(pnl);
  const n = series.length;

  let min = series[0];
  let max = series[0];
  for (let i = 1; i < n; i++) {
    const v = series[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }

  const xOf = (i: number): number => (n === 1 ? 0 : clamp((i / (n - 1)) * width, 0, width));

  const midY = height / 2;
  // Halve before subtracting so extreme finite ranges never overflow.
  const halfRange = max / 2 - min / 2;
  // A subnormal range can halve to 0 even when min !== max; treat it as flat
  // instead of dividing by zero.
  const flat = min === max || !(halfRange > 0);
  const yOf = (v: number): number => {
    if (flat) return midY;
    const t = (v / 2 - min / 2) / halfRange;
    return clamp(height - t * height, 0, height);
  };

  const zeroY = flat ? midY : yOf(clamp(0, min, max));

  // Fewer than one whole pixel: one bucket holding a single point keeps the
  // output within the 2 * width cap.
  const wholePixels = Math.floor(width);
  const buckets = Math.max(1, Math.min(n, wholePixels));
  const singlePointBuckets = wholePixels < 1;

  const points: ChartPoint[] = [];
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor((b * n) / buckets);
    const end = Math.floor(((b + 1) * n) / buckets);
    if (end <= start) continue;

    if (singlePointBuckets || end - start === 1) {
      const i = end - 1;
      points.push({ x: xOf(i), y: yOf(series[i]) });
      continue;
    }

    let iMin = start;
    let iMax = start;
    for (let i = start + 1; i < end; i++) {
      if (series[i] < series[iMin]) iMin = i;
      if (series[i] > series[iMax]) iMax = i;
    }
    if (iMin === iMax) {
      points.push({ x: xOf(iMin), y: yOf(series[iMin]) });
    } else {
      const [first, second] = iMin < iMax ? [iMin, iMax] : [iMax, iMin];
      points.push({ x: xOf(first), y: yOf(series[first]) });
      points.push({ x: xOf(second), y: yOf(series[second]) });
    }
  }

  return { points, zeroY };
}

/** Format points as an SVG `points` attribute string ("x1,y1 x2,y2 ..."). */
export function toPolylinePoints(points: readonly ChartPoint[]): string {
  return points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
}
