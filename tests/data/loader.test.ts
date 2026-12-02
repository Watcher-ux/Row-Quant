/**
 * Unit tests for the dataset loader (src/data/loader.ts).
 * Requirements: 3.1–3.8 of the workbench-ui spec.
 */

import { describe, it, expect } from 'vitest';
import {
  buildMarketData,
  loadMarketData,
  MARKET_DATA_URL,
} from '../../src/data/loader.js';
import type { MarketData, LoadError } from '../../src/data/loader.js';
import type { Matrix } from '../../src/engine/ast.js';
import type { Result } from '../../src/engine/evaluate.js';

// ---------------------------------------------------------------------------
// Fixture: 4 days x 3 stocks. Entries are typed `unknown` so tests can inject defects.
// ---------------------------------------------------------------------------

interface Fixture {
  dates: unknown[];
  tickers: unknown[];
  sectors: unknown[];
  fields: Record<string, unknown[]>;
}

function makeFixture(): Fixture {
  return {
    dates: ['2020-01-02', '2020-01-03', '2020-01-06', '2020-01-07'],
    tickers: ['AAA', 'BBB', 'CCC'],
    sectors: ['Tech', 'Energy', 'Tech'],
    fields: {
      open: [
        [10, 20, null],
        [10.5, 1, 5],
        [null, 4, 6],
        [11, 9, 3],
      ],
      high: [
        [12, 22, 8],
        [13, 2, 7],
        [9, 7, 8],
        [14, 12, null],
      ],
      low: [
        [9, 18, 4],
        [10, 0, 4],
        [7, 4, 5],
        [11, 9, 2],
      ],
      close: [
        [10, 20, null],
        [11, 0, 5],
        [null, 5, 6],
        [12, 10, 3],
      ],
      volume: [
        [1000, 2000, 3000],
        [1100, null, 3100],
        [1200, 2200, 3200],
        [1300, 2300, 3300],
      ],
    },
  };
}

function expectOk(result: Result<MarketData, LoadError>): MarketData {
  if (!result.ok) throw new Error(`expected ok, got error: ${result.error.message}`);
  return result.value;
}

function expectErr(result: Result<MarketData, LoadError>): string {
  if (result.ok) throw new Error('expected an error result, got ok');
  return result.error.message;
}

function at(m: Matrix, t: number, i: number): number {
  return m.data[t * m.nStocks + i];
}

// ---------------------------------------------------------------------------
// Conversion (3.1, 3.2)
// ---------------------------------------------------------------------------

describe('buildMarketData: field conversion', () => {
  it('returns dates and tickers unchanged and raw fields with shape [dates][tickers]', () => {
    const md = expectOk(buildMarketData(makeFixture()));
    expect(md.dates).toEqual(['2020-01-02', '2020-01-03', '2020-01-06', '2020-01-07']);
    expect(md.tickers).toEqual(['AAA', 'BBB', 'CCC']);
    for (const name of ['open', 'high', 'low', 'close', 'volume', 'vwap', 'returns', 'sector'] as const) {
      const m = md.data[name];
      expect(m.nDays).toBe(4);
      expect(m.nStocks).toBe(3);
      expect(m.data).toBeInstanceOf(Float64Array);
      expect(m.data.length).toBe(12);
    }
  });

  it('places each numeric entry at index t * nStocks + i', () => {
    const fx = makeFixture();
    const md = expectOk(buildMarketData(fx));
    const close = fx.fields.close;
    for (let t = 0; t < 4; t++) {
      const row = close[t] as (number | null)[];
      for (let i = 0; i < 3; i++) {
        const v = row[i];
        if (v !== null) expect(md.data.close.data[t * 3 + i]).toBe(v);
      }
    }
    // Spot-check row-major layout explicitly.
    expect(md.data.close.data[1 * 3 + 0]).toBe(11);
    expect(md.data.close.data[3 * 3 + 2]).toBe(3);
    expect(md.data.volume.data[2 * 3 + 1]).toBe(2200);
  });

  it('stores null as NaN, never 0', () => {
    const md = expectOk(buildMarketData(makeFixture()));
    expect(at(md.data.close, 0, 2)).toBeNaN();
    expect(at(md.data.close, 2, 0)).toBeNaN();
    expect(at(md.data.open, 0, 2)).toBeNaN();
    expect(at(md.data.volume, 1, 1)).toBeNaN();
    expect(at(md.data.high, 3, 2)).toBeNaN();
  });

  it('keeps an explicit 0 as 0', () => {
    const md = expectOk(buildMarketData(makeFixture()));
    expect(at(md.data.close, 1, 1)).toBe(0);
    expect(at(md.data.low, 1, 1)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Derived fields (3.3, 3.4, 3.5)
// ---------------------------------------------------------------------------

describe('buildMarketData: vwap', () => {
  it('computes (high + low + close) / 3', () => {
    const md = expectOk(buildMarketData(makeFixture()));
    expect(at(md.data.vwap, 0, 0)).toBeCloseTo((12 + 9 + 10) / 3, 12);
    expect(at(md.data.vwap, 1, 1)).toBeCloseTo((2 + 0 + 0) / 3, 12);
    expect(at(md.data.vwap, 3, 1)).toBeCloseTo((12 + 9 + 10) / 3, 12);
  });

  it('is NaN when any of high, low, close is NaN', () => {
    const md = expectOk(buildMarketData(makeFixture()));
    expect(at(md.data.vwap, 0, 2)).toBeNaN(); // close null
    expect(at(md.data.vwap, 2, 0)).toBeNaN(); // close null
    expect(at(md.data.vwap, 3, 2)).toBeNaN(); // high null

    const fx = makeFixture();
    (fx.fields.low[1] as unknown[])[0] = null;
    const md2 = expectOk(buildMarketData(fx));
    expect(at(md2.data.vwap, 1, 0)).toBeNaN(); // low null
  });
});

describe('buildMarketData: returns', () => {
  it('sets every element of row 0 to NaN', () => {
    const md = expectOk(buildMarketData(makeFixture()));
    for (let i = 0; i < 3; i++) expect(at(md.data.returns, 0, i)).toBeNaN();
  });

  it('computes close[t] / close[t-1] - 1 for valid pairs', () => {
    const md = expectOk(buildMarketData(makeFixture()));
    expect(at(md.data.returns, 1, 0)).toBeCloseTo(11 / 10 - 1, 12);
    expect(at(md.data.returns, 1, 1)).toBeCloseTo(0 / 20 - 1, 12); // -1, current 0 is fine
    expect(at(md.data.returns, 2, 2)).toBeCloseTo(6 / 5 - 1, 12);
    expect(at(md.data.returns, 3, 1)).toBeCloseTo(10 / 5 - 1, 12);
    expect(at(md.data.returns, 3, 2)).toBeCloseTo(3 / 6 - 1, 12);
  });

  it('is NaN when the previous close is 0', () => {
    const md = expectOk(buildMarketData(makeFixture()));
    expect(at(md.data.returns, 2, 1)).toBeNaN();
  });

  it('is NaN when either close is NaN', () => {
    const md = expectOk(buildMarketData(makeFixture()));
    expect(at(md.data.returns, 1, 2)).toBeNaN(); // previous close null
    expect(at(md.data.returns, 2, 0)).toBeNaN(); // current close null
    expect(at(md.data.returns, 3, 0)).toBeNaN(); // previous close null
  });
});

// ---------------------------------------------------------------------------
// Sector codes (3.6)
// ---------------------------------------------------------------------------

describe('buildMarketData: sector codes', () => {
  it('assigns codes by ascending sector name for unsorted, repeated names', () => {
    const md = expectOk(buildMarketData(makeFixture()));
    expect(md.sectorNames).toEqual(['Energy', 'Tech']);
    for (let t = 0; t < 4; t++) {
      expect(at(md.data.sector, t, 0)).toBe(1);
      expect(at(md.data.sector, t, 1)).toBe(0);
      expect(at(md.data.sector, t, 2)).toBe(1);
    }
  });

  it('uses codes 0..k-1 with the same value for a stock on every day', () => {
    const fx = makeFixture();
    fx.sectors = ['Utilities', 'Financials', 'Health Care'];
    const md = expectOk(buildMarketData(fx));
    expect(md.sectorNames).toEqual(['Financials', 'Health Care', 'Utilities']);
    const expected = [2, 0, 1];
    for (let t = 0; t < 4; t++) {
      for (let i = 0; i < 3; i++) expect(at(md.data.sector, t, i)).toBe(expected[i]);
    }
  });
});

// ---------------------------------------------------------------------------
// Validation (3.7): each error names the offending key and, where relevant, the index
// ---------------------------------------------------------------------------

describe('buildMarketData: validation errors', () => {
  it('rejects a non-object value', () => {
    expect(expectErr(buildMarketData(null))).toMatch(/expected a JSON object/);
    expect(expectErr(buildMarketData([]))).toMatch(/expected a JSON object/);
  });

  it.each(['dates', 'tickers', 'sectors', 'fields'] as const)('rejects missing top-level key %s', (key) => {
    const fx: Record<string, unknown> = { ...makeFixture() };
    delete fx[key];
    const msg = expectErr(buildMarketData(fx));
    expect(msg).toContain('Missing required key');
    expect(msg).toContain(key);
  });

  it.each(['open', 'high', 'low', 'close', 'volume'] as const)('rejects missing field %s', (name) => {
    const fx = makeFixture();
    delete fx.fields[name];
    const msg = expectErr(buildMarketData(fx));
    expect(msg).toContain('Missing required key');
    expect(msg).toContain(`fields.${name}`);
  });

  it('rejects empty dates', () => {
    const fx = makeFixture();
    fx.dates = [];
    const msg = expectErr(buildMarketData(fx));
    expect(msg).toContain('dates');
    expect(msg).toContain('non-empty');
  });

  it('rejects empty tickers', () => {
    const fx = makeFixture();
    fx.tickers = [];
    const msg = expectErr(buildMarketData(fx));
    expect(msg).toContain('tickers');
    expect(msg).toContain('non-empty');
  });

  it('rejects a sectors length that differs from tickers', () => {
    const fx = makeFixture();
    fx.sectors = ['Tech', 'Energy'];
    const msg = expectErr(buildMarketData(fx));
    expect(msg).toContain('sectors');
    expect(msg).toContain('2');
    expect(msg).toContain('3');
  });

  it.each([
    ['dates', 2],
    ['tickers', 1],
    ['sectors', 0],
  ] as const)('rejects a non-string entry in %s at index %i', (key, index) => {
    const fx = makeFixture();
    fx[key][index] = 42;
    const msg = expectErr(buildMarketData(fx));
    expect(msg).toContain(`${key}[${index}]`);
    expect(msg).toContain('string');
  });

  it('rejects a field whose row count differs from dates', () => {
    const fx = makeFixture();
    fx.fields.high = fx.fields.high.slice(0, 3);
    const msg = expectErr(buildMarketData(fx));
    expect(msg).toContain('fields.high');
    expect(msg).toContain('4 rows');
    expect(msg).toContain('got 3');
  });

  it('rejects a field row whose length differs from tickers', () => {
    const fx = makeFixture();
    fx.fields.close[2] = [1, 2];
    const msg = expectErr(buildMarketData(fx));
    expect(msg).toContain('fields.close[2]');
    expect(msg).toContain('3 entries');
    expect(msg).toContain('got 2');
  });

  it.each([
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['string', '12.5'],
  ] as const)('rejects a non-finite entry (%s) with key and both indices', (_label, bad) => {
    const fx = makeFixture();
    (fx.fields.volume[3] as unknown[])[1] = bad;
    const msg = expectErr(buildMarketData(fx));
    expect(msg).toContain('fields.volume[3][1]');
    expect(msg).toContain('finite number or null');
  });
});

// ---------------------------------------------------------------------------
// loadMarketData with an injected fetch
// ---------------------------------------------------------------------------

describe('loadMarketData', () => {
  it('fetches MARKET_DATA_URL and returns MarketData on success', async () => {
    const requested: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      requested.push(String(input));
      return new Response(JSON.stringify(makeFixture()), { status: 200 });
    };
    const md = expectOk(await loadMarketData(fakeFetch));
    expect(requested).toEqual([MARKET_DATA_URL]);
    expect(MARKET_DATA_URL).toBe('/data/market.json');
    expect(md.tickers).toEqual(['AAA', 'BBB', 'CCC']);
    expect(at(md.data.close, 1, 0)).toBe(11);
    expect(at(md.data.close, 0, 2)).toBeNaN();
  });

  it('returns a LoadError carrying the reason when fetch rejects', async () => {
    const fakeFetch: typeof fetch = async () => {
      throw new TypeError('network down');
    };
    const msg = expectErr(await loadMarketData(fakeFetch));
    expect(msg).toContain(MARKET_DATA_URL);
    expect(msg).toContain('network down');
  });

  it('returns a LoadError naming the HTTP status on a non-OK response', async () => {
    const fakeFetch: typeof fetch = async () => new Response('not found', { status: 404 });
    const msg = expectErr(await loadMarketData(fakeFetch));
    expect(msg).toContain(MARKET_DATA_URL);
    expect(msg).toContain('404');
  });

  it('returns a LoadError carrying the parse error on invalid JSON', async () => {
    const fakeFetch: typeof fetch = async () => new Response('{"dates": [', { status: 200 });
    const msg = expectErr(await loadMarketData(fakeFetch));
    expect(msg).toContain('Failed to parse');
    expect(msg).toContain(MARKET_DATA_URL);
    expect(msg.length).toBeGreaterThan(`Failed to parse ${MARKET_DATA_URL}: `.length);
  });

  it('passes validation errors from buildMarketData through', async () => {
    const fx = makeFixture();
    fx.dates = [];
    const fakeFetch: typeof fetch = async () => new Response(JSON.stringify(fx), { status: 200 });
    const msg = expectErr(await loadMarketData(fakeFetch));
    expect(msg).toContain('dates');
  });
});
