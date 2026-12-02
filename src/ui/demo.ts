/**
 * The Demo_Sheet shown on a first visit (Requirement 11).
 *
 * References run B1 -> C1 -> D1 -> F1; A1 and E1 read only data fields. Every formula
 * uses only Function_Reference names and numeric-literal windows. F1 uses
 * same-day `returns` without look-ahead, because `backtest` applies
 * `weights[t]` to `returns[t+1]`.
 */

import type { Sheet } from './model.js';

export const DEMO_SHEET: Readonly<Sheet> = Object.freeze({
  A1: { formula: 'XRANK(CHANGE(close, 5))', note: '5-day momentum, cross-sectional rank' },
  B1: { formula: 'XRANK(-CHANGE(close, 5))', note: '5-day reversal (negated momentum)' },
  C1: { formula: 'SECTOR_DEMEAN(B1, sector)', note: 'reversal, sector-neutralized' },
  D1: { formula: 'ROLLWMA(C1, 10)', note: '10-day weighted smoothing of C1' },
  E1: { formula: 'XRANK(-ROLLSTD(returns, 20))', note: 'low-volatility tilt' },
  F1: {
    formula: 'ROLLCORR(D1, returns, 20)',
    note: '20-day correlation of D1 with same-day returns',
  },
});
