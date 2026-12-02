import { describe, it, expect } from 'vitest';
import {
  SPOOKY_PREFIX,
  cellSummary,
  displayMode,
  errorText,
  formatAnnualReturn,
  formatMaxDrawdown,
  formatSharpe,
  formatTurnover,
  metricLines,
  statusText,
} from '../../src/ui/format.js';
import type { CellResult } from '../../src/engine/protocol.js';

const ok = (sharpe: number): CellResult => ({
  ok: true,
  sharpe,
  annualReturn: 0.1234,
  turnover: 0.35,
  maxDrawdown: 0.085,
  pnl: [],
});

describe('cellSummary', () => {
  it('formats Sharpe to 2 decimals', () => {
    expect(cellSummary(ok(1.234))).toBe('1.23');
    expect(cellSummary(ok(-0.005))).toBe('-0.01');
    expect(cellSummary(ok(0))).toBe('0.00');
  });
  it('shows non-finite Sharpe as toFixed does', () => {
    expect(cellSummary(ok(NaN))).toBe('NaN');
    expect(cellSummary(ok(Infinity))).toBe('Infinity');
    expect(cellSummary(ok(-Infinity))).toBe('-Infinity');
  });
  it('shows ERR for errors and blank for no result', () => {
    expect(cellSummary({ ok: false, error: 'boom' })).toBe('ERR');
    expect(cellSummary(undefined)).toBe('');
  });
});

describe('errorText', () => {
  it('prefixes the message unchanged', () => {
    expect(SPOOKY_PREFIX).toBe('👻 The spirits reject this formula: ');
    expect(errorText('Cell B1 is empty')).toBe('👻 The spirits reject this formula: Cell B1 is empty');
  });
});

describe('displayMode', () => {
  it('shows WAIT while a recalc is in flight', () => {
    expect(displayMode('READY', true)).toBe('WAIT');
    expect(displayMode('ENTRY', true)).toBe('WAIT');
    expect(displayMode('MENU', false)).toBe('MENU');
  });
});

describe('statusText', () => {
  it('shows cursor, mode, formula, note, message', () => {
    expect(
      statusText({ cursor: 'A1', formula: 'close', note: 'n', mode: 'READY', message: 'm', result: ok(1) }),
    ).toBe('A1 (READY) close | n | m');
  });
  it('omits empty segments and appends the spooky error', () => {
    expect(
      statusText({ cursor: 'B2', formula: '', note: '', mode: 'WAIT', message: '', result: { ok: false, error: 'x' } }),
    ).toBe(`B2 (WAIT) | ${SPOOKY_PREFIX}x`);
  });
});

describe('metric formatting', () => {
  it('formats each metric', () => {
    expect(formatSharpe(1.5)).toBe('1.50');
    expect(formatAnnualReturn(0.1234)).toBe('12.34%');
    expect(formatTurnover(0.35)).toBe('35.00%');
    expect(formatMaxDrawdown(0.085)).toBe('8.50%');
    expect(formatAnnualReturn(NaN)).toBe('NaN');
  });
  it('lists the four panel metrics in order', () => {
    const r = ok(2);
    if (!r.ok) throw new Error('fixture must be ok');
    expect(metricLines(r).map((m) => m.label)).toEqual(['Sharpe', 'Annual return', 'Turnover', 'Max drawdown']);
  });
});
