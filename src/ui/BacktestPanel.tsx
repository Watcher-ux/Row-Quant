/**
 * Backtest_Panel: the selected cell's backtest (Requirement 8).
 *
 * Thin presentational component. Metric text comes from `metricLines` and the
 * error text from `errorText` in `format.ts`; chart geometry comes from
 * `chartGeometry` / `toPolylinePoints` in `chart.ts`. The chart is a plain
 * inline SVG (one `<polyline>` plus a zero reference `<line>`), no chart library.
 *
 * - `ok: true`  -> metrics, PnL_Chart, and first/last date captions (8.1, 8.2).
 * - `ok: false` -> `SPOOKY_PREFIX` + engine error (8.3).
 * - no result   -> an empty-state line; no metrics and no chart (8.4), or the
 *                  Loading_Message while `loading` is true (8.6, 8.7).
 *
 * CSS classes are the `.rq-backtest*` set documented in `workbench.css`.
 */

import type { CellResult } from '../engine/protocol.js';
import { chartGeometry, toPolylinePoints } from './chart.js';
import { errorText, metricLines } from './format.js';

export interface BacktestPanelProps {
  /** Cursor cell's result, or undefined for an empty / not yet computed cell. */
  result: CellResult | undefined;
  /** Cursor Cell_Address, e.g. "A1". */
  address: string;
  /**
   * Trading dates from the worker's `LoadComplete`, or undefined before the
   * dataset has loaded. `pnl[k]` is realized on `dates[k + 1]`.
   */
  dates: readonly string[] | undefined;
  /**
   * True until the first matching Recalc_Response or a load error (8.6, 8.7).
   * While true and `result` is undefined, the Loading_Message replaces the
   * empty-cell line.
   */
  loading: boolean;
}

/** Loading_Message (8.6), with U+00D7 and U+2026. */
export const LOADING_MESSAGE = 'Loading 10 years \u00d7 100 stocks\u2026';

/** SVG user-space size; the element is stretched to the panel by CSS. */
const CHART_WIDTH = 600;
const CHART_HEIGHT = 120;

type OkResult = Extract<CellResult, { ok: true }>;

/** First and last date of the PnL series, or undefined when `dates` cannot cover it. */
function pnlDateRange(
  pnlLength: number,
  dates: readonly string[] | undefined,
): { first: string; last: string } | undefined {
  if (dates === undefined || pnlLength === 0 || dates.length < pnlLength + 1) return undefined;
  return { first: dates[1], last: dates[pnlLength] };
}

/** Final cumulative PnL, summing finite entries only (matches the chart's running sum). */
function finalCumulative(pnl: readonly number[]): number {
  let sum = 0;
  for (const v of pnl) {
    if (Number.isFinite(v)) {
      const next = sum + v;
      if (Number.isFinite(next)) sum = next;
    }
  }
  return sum;
}

function chartLabel(result: OkResult, range: { first: string; last: string } | undefined): string {
  const total = `${(finalCumulative(result.pnl) * 100).toFixed(2)}%`;
  const days = `${result.pnl.length} days`;
  const span = range === undefined ? days : `${days}, ${range.first} to ${range.last}`;
  return `Cumulative PnL chart: final ${total} over ${span}`;
}

function OkBody({ result, dates }: { result: OkResult; dates: readonly string[] | undefined }) {
  const geometry = chartGeometry(result.pnl, CHART_WIDTH, CHART_HEIGHT);
  const range = pnlDateRange(result.pnl.length, dates);

  return (
    <>
      <dl className="rq-backtest__metrics">
        {metricLines(result).map((m) => (
          <div className="rq-backtest__metric" key={m.label}>
            <dt className="rq-backtest__label">{m.label}</dt>
            <dd
              className={
                'rq-backtest__value' + (m.value.startsWith('-') ? ' rq-backtest__value--neg' : '')
              }
            >
              {m.value}
            </dd>
          </div>
        ))}
      </dl>
      <svg
        className="rq-backtest__chart"
        role="img"
        aria-label={chartLabel(result, range)}
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
      >
        <line
          className="rq-backtest__zero"
          x1={0}
          y1={geometry.zeroY}
          x2={CHART_WIDTH}
          y2={geometry.zeroY}
        />
        <polyline className="rq-backtest__line" points={toPolylinePoints(geometry.points)} />
      </svg>
      {range !== undefined && (
        <div className="rq-backtest__axis">
          <span>{range.first}</span>
          <span>{range.last}</span>
        </div>
      )}
    </>
  );
}

export function BacktestPanel({ result, address, dates, loading }: BacktestPanelProps) {
  const modifier =
    result === undefined ? ' rq-backtest--empty' : result.ok ? '' : ' rq-backtest--err';

  return (
    <section className={'rq-backtest' + modifier} aria-label={`${address} backtest`}>
      <h2 className="rq-backtest__title">{address} BACKTEST</h2>
      {result === undefined ? (
        loading ? (
          <p className="rq-backtest__empty rq-backtest__empty--loading" role="status">
            {LOADING_MESSAGE}
          </p>
        ) : (
          <p className="rq-backtest__empty">No backtest: cell is empty or not yet calculated.</p>
        )
      ) : result.ok ? (
        <OkBody result={result} dates={dates} />
      ) : (
        <p className="rq-backtest__error">{errorText(result.error)}</p>
      )}
    </section>
  );
}
