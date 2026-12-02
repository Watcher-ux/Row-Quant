/**
 * Property-based tests for the dataset loader (src/data/loader.ts) using fast-check.
 *
 * `datasetFileArb` generates valid Dataset_File values; later loader properties
 * (derived fields, sector codes, located rejection) reuse it.
 */
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { buildMarketData } from '../../src/data/loader.js';
import type { Matrix } from '../../src/engine/ast.js';

/** Spec convention for property tests. */
const NUM_RUNS = 1000;

const RAW_FIELDS = ['open', 'high', 'low', 'close', 'volume'] as const;
type RawFieldName = (typeof RAW_FIELDS)[number];

/** A raw entry in a Dataset_File field: a finite number or null (missing). */
type RawEntry = number | null;

/** Plain-JSON shape of public/data/market.json, as produced by the generator. */
interface DatasetFile {
  dates: string[];
  tickers: string[];
  sectors: string[];
  fields: Record<RawFieldName, RawEntry[][]>;
}

interface DatasetArbOptions {
  maxDays?: number;
  maxStocks?: number;
}

/** Small pool so generated sectors repeat and arrive in arbitrary order. */
const SECTOR_POOL = ['Tech', 'Energy', 'Health', 'Financials', 'Utilities', 'Materials'];

/** Entry generator: finite doubles, with explicit weight on null and zero. */
const rawEntryArb: fc.Arbitrary<RawEntry> = fc.oneof(
  { weight: 6, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
  { weight: 2, arbitrary: fc.constant(null) },
  { weight: 1, arbitrary: fc.constant(0) }
);

function fieldArb(nDays: number, nStocks: number): fc.Arbitrary<RawEntry[][]> {
  return fc.array(fc.array(rawEntryArb, { minLength: nStocks, maxLength: nStocks }), {
    minLength: nDays,
    maxLength: nDays,
  });
}

/** Generates a valid Dataset_File with 1..maxDays dates and 1..maxStocks tickers. */
function datasetFileArb(options: DatasetArbOptions = {}): fc.Arbitrary<DatasetFile> {
  const maxDays = options.maxDays ?? 8;
  const maxStocks = options.maxStocks ?? 6;
  return fc
    .tuple(fc.integer({ min: 1, max: maxDays }), fc.integer({ min: 1, max: maxStocks }))
    .chain(([nDays, nStocks]) =>
      fc.record({
        dates: fc.constant(
          Array.from({ length: nDays }, (_, t) => `2020-01-${String(t + 1).padStart(2, '0')}`)
        ),
        tickers: fc.constant(Array.from({ length: nStocks }, (_, i) => `T${i}`)),
        sectors: fc.array(fc.constantFrom(...SECTOR_POOL), {
          minLength: nStocks,
          maxLength: nStocks,
        }),
        fields: fc.record({
          open: fieldArb(nDays, nStocks),
          high: fieldArb(nDays, nStocks),
          low: fieldArb(nDays, nStocks),
          close: fieldArb(nDays, nStocks),
          volume: fieldArb(nDays, nStocks),
        }),
      })
    );
}

/** Returns true when `m` holds `rows` at the row-major layout with null -> NaN. */
function matchesLayout(m: Matrix, rows: RawEntry[][], nDays: number, nStocks: number): boolean {
  if (m.nDays !== nDays || m.nStocks !== nStocks || m.data.length !== nDays * nStocks) {
    return false;
  }
  for (let t = 0; t < nDays; t++) {
    for (let i = 0; i < nStocks; i++) {
      const raw = rows[t][i];
      const stored = m.data[t * nStocks + i];
      if (raw === null ? !Number.isNaN(stored) : !Object.is(stored, raw)) return false;
    }
  }
  return true;
}

/** Raw entry as the loader stores it: `null` -> NaN, numbers unchanged. */
function toValue(raw: RawEntry): number {
  return raw === null ? NaN : raw;
}

/** Checks vwap against (high + low + close) / 3 over the raw file, element by element. */
function vwapMatches(file: DatasetFile, vwap: Matrix): boolean {
  const nDays = file.dates.length;
  const nStocks = file.tickers.length;
  if (vwap.nDays !== nDays || vwap.nStocks !== nStocks) return false;
  for (let t = 0; t < nDays; t++) {
    for (let i = 0; i < nStocks; i++) {
      const h = toValue(file.fields.high[t][i]);
      const l = toValue(file.fields.low[t][i]);
      const c = toValue(file.fields.close[t][i]);
      const actual = vwap.data[t * nStocks + i];
      const anyMissing = Number.isNaN(h) || Number.isNaN(l) || Number.isNaN(c);
      if (anyMissing) {
        if (!Number.isNaN(actual)) return false;
      } else if (!Object.is(actual, (h + l + c) / 3)) {
        // Same expression as the spec, so exact (Object.is) equality.
        return false;
      }
    }
  }
  return true;
}

/** Checks returns: row 0 NaN; else close[t]/close[t-1] - 1, NaN on zero/NaN closes. */
function returnsMatch(file: DatasetFile, returns: Matrix): boolean {
  const nDays = file.dates.length;
  const nStocks = file.tickers.length;
  if (returns.nDays !== nDays || returns.nStocks !== nStocks) return false;
  for (let i = 0; i < nStocks; i++) {
    if (!Number.isNaN(returns.data[i])) return false;
  }
  for (let t = 1; t < nDays; t++) {
    for (let i = 0; i < nStocks; i++) {
      const prev = toValue(file.fields.close[t - 1][i]);
      const cur = toValue(file.fields.close[t][i]);
      const actual = returns.data[t * nStocks + i];
      if (prev === 0 || Number.isNaN(prev) || Number.isNaN(cur)) {
        if (!Number.isNaN(actual)) return false;
      } else if (!Object.is(actual, cur / prev - 1)) {
        // Same expression as the spec, so exact (Object.is) equality.
        return false;
      }
    }
  }
  return true;
}

const TOP_LEVEL_KEYS = ['dates', 'tickers', 'sectors', 'fields'] as const;
const STRING_ARRAY_KEYS = ['dates', 'tickers', 'sectors'] as const;
type StringArrayKey = (typeof STRING_ARRAY_KEYS)[number];

/** Exactly one defect from the Requirement 3.7 list. */
type Corruption =
  | { kind: 'dropTopKey'; key: (typeof TOP_LEVEL_KEYS)[number] }
  | { kind: 'dropFieldKey'; field: RawFieldName }
  | { kind: 'emptyArray'; key: 'dates' | 'tickers' }
  | { kind: 'sectorsLength'; newLength: number }
  | { kind: 'nonStringEntry'; key: StringArrayKey; k: number; value: unknown }
  | { kind: 'rowCount'; field: RawFieldName; newCount: number }
  | { kind: 'rowLength'; field: RawFieldName; r: number; newLength: number }
  | { kind: 'badEntry'; field: RawFieldName; t: number; i: number; value: unknown };

/** Values that are neither a finite number nor null. */
const nonFiniteEntryArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom<unknown>(NaN, Infinity, -Infinity, true, false, undefined, [], {}),
  fc.string()
);

/** Values that are not strings. */
const nonStringArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom<unknown>(null, undefined, true, NaN, [], {}),
  fc.double(),
  fc.integer()
);

/** An integer in [0, max] other than `excluded`. */
function intOtherThan(max: number, excluded: number): fc.Arbitrary<number> {
  return fc.integer({ min: 0, max }).filter((n) => n !== excluded);
}

function corruptionArb(file: DatasetFile): fc.Arbitrary<Corruption> {
  const nDays = file.dates.length;
  const nStocks = file.tickers.length;
  const fieldArbName = fc.constantFrom(...RAW_FIELDS);
  return fc.oneof(
    fc.constantFrom(...TOP_LEVEL_KEYS).map((key): Corruption => ({ kind: 'dropTopKey', key })),
    fieldArbName.map((field): Corruption => ({ kind: 'dropFieldKey', field })),
    fc
      .constantFrom<'dates' | 'tickers'>('dates', 'tickers')
      .map((key): Corruption => ({ kind: 'emptyArray', key })),
    intOtherThan(nStocks + 3, nStocks).map(
      (newLength): Corruption => ({ kind: 'sectorsLength', newLength })
    ),
    fc
      .constantFrom(...STRING_ARRAY_KEYS)
      .chain((key) =>
        fc
          .tuple(
            fc.integer({ min: 0, max: (key === 'dates' ? nDays : nStocks) - 1 }),
            nonStringArb
          )
          .map(([k, value]): Corruption => ({ kind: 'nonStringEntry', key, k, value }))
      ),
    fc
      .tuple(fieldArbName, intOtherThan(nDays + 3, nDays))
      .map(([field, newCount]): Corruption => ({ kind: 'rowCount', field, newCount })),
    fc
      .tuple(
        fieldArbName,
        fc.integer({ min: 0, max: nDays - 1 }),
        intOtherThan(nStocks + 3, nStocks)
      )
      .map(([field, r, newLength]): Corruption => ({ kind: 'rowLength', field, r, newLength })),
    fc
      .tuple(
        fieldArbName,
        fc.integer({ min: 0, max: nDays - 1 }),
        fc.integer({ min: 0, max: nStocks - 1 }),
        nonFiniteEntryArb
      )
      .map(([field, t, i, value]): Corruption => ({ kind: 'badEntry', field, t, i, value }))
  );
}

/** Resizes `arr` to `length`, padding with copies of `pad`. */
function resize<T>(arr: T[], length: number, pad: () => T): T[] {
  const out = arr.slice(0, length);
  while (out.length < length) out.push(pad());
  return out;
}

/**
 * Applies `c` to a deep copy of `file` and returns the corrupted value together
 * with the location prefix the loader's error message must contain.
 */
function applyCorruption(file: DatasetFile, c: Corruption): { value: unknown; located: string } {
  const top: Record<string, unknown> = {
    dates: [...file.dates],
    tickers: [...file.tickers],
    sectors: [...file.sectors],
  };
  const fields: Record<string, unknown[][]> = {};
  for (const name of RAW_FIELDS) fields[name] = file.fields[name].map((row) => [...row]);
  top.fields = fields;
  const nStocks = file.tickers.length;

  switch (c.kind) {
    case 'dropTopKey':
      delete top[c.key];
      return { value: top, located: `Missing required key: ${c.key}` };
    case 'dropFieldKey':
      delete fields[c.field];
      return { value: top, located: `Missing required key: fields.${c.field}` };
    case 'emptyArray':
      top[c.key] = [];
      return { value: top, located: `${c.key}: must be a non-empty array` };
    case 'sectorsLength':
      top.sectors = resize(file.sectors, c.newLength, () => SECTOR_POOL[0]);
      return {
        value: top,
        located: `sectors: length ${c.newLength} does not match tickers length ${nStocks}`,
      };
    case 'nonStringEntry': {
      const arr: unknown[] = [...file[c.key]];
      arr[c.k] = c.value;
      top[c.key] = arr;
      return { value: top, located: `${c.key}[${c.k}]: expected a string` };
    }
    case 'rowCount':
      fields[c.field] = resize(fields[c.field], c.newCount, () =>
        Array.from({ length: nStocks }, () => 1)
      );
      return {
        value: top,
        located: `fields.${c.field}: expected ${file.dates.length} rows (one per date), got ${c.newCount}`,
      };
    case 'rowLength':
      fields[c.field][c.r] = resize(fields[c.field][c.r], c.newLength, () => 1);
      return {
        value: top,
        located: `fields.${c.field}[${c.r}]: expected ${nStocks} entries (one per ticker), got ${c.newLength}`,
      };
    case 'badEntry':
      fields[c.field][c.t][c.i] = c.value;
      return {
        value: top,
        located: `fields.${c.field}[${c.t}][${c.i}]: expected a finite number or null`,
      };
  }
}

describe('loader property tests', () => {
  // Feature: workbench-ui, Property 1: Field conversion layout
  // **Validates: Requirements 3.1, 3.2**
  it('Property 1: raw fields keep shape, place values at t * nStocks + i, and map null to NaN', () => {
    fc.assert(
      fc.property(datasetFileArb(), (file) => {
        const result = buildMarketData(file);
        expect(result.ok).toBe(true);
        if (!result.ok) return false;
        const nDays = file.dates.length;
        const nStocks = file.tickers.length;
        return RAW_FIELDS.every((name) =>
          matchesLayout(result.value.data[name], file.fields[name], nDays, nStocks)
        );
      }),
      { numRuns: NUM_RUNS }
    );
  });

  // Feature: workbench-ui, Property 2: Derived fields
  // **Validates: Requirements 3.3, 3.4, 3.5**
  it('Property 2: vwap is (high + low + close) / 3 and returns is close[t]/close[t-1] - 1 with NaN edges', () => {
    fc.assert(
      fc.property(datasetFileArb(), (file) => {
        const result = buildMarketData(file);
        expect(result.ok).toBe(true);
        if (!result.ok) return false;
        return (
          vwapMatches(file, result.value.data.vwap) &&
          returnsMatch(file, result.value.data.returns)
        );
      }),
      { numRuns: NUM_RUNS }
    );
  });

  // Feature: workbench-ui, Property 3: Sector codes
  // **Validates: Requirements 3.6**
  it('Property 3: sector codes index the sorted distinct sector names and repeat on every day', () => {
    fc.assert(
      fc.property(datasetFileArb(), (file) => {
        const result = buildMarketData(file);
        expect(result.ok).toBe(true);
        if (!result.ok) return false;
        const { sectorNames } = result.value;
        const sector = result.value.data.sector;
        const nDays = file.dates.length;
        const nStocks = file.tickers.length;

        // sectorNames is the ascending distinct set of the file's sectors.
        const expectedNames = [...new Set(file.sectors)].sort();
        expect(sectorNames).toEqual(expectedNames);

        expect(sector.nDays).toBe(nDays);
        expect(sector.nStocks).toBe(nStocks);
        const k = sectorNames.length;
        for (let i = 0; i < nStocks; i++) {
          const code0 = sector.data[i];
          // Codes are integers in 0..k-1 and name the stock's sector.
          expect(Number.isInteger(code0)).toBe(true);
          expect(code0).toBeGreaterThanOrEqual(0);
          expect(code0).toBeLessThan(k);
          expect(sectorNames[code0]).toBe(file.sectors[i]);
          // Same code on every day.
          for (let t = 1; t < nDays; t++) {
            expect(sector.data[t * nStocks + i]).toBe(code0);
          }
        }
        return true;
      }),
      { numRuns: NUM_RUNS }
    );
  });

  // Feature: workbench-ui, Property 4: Invalid datasets are rejected with a located message
  // **Validates: Requirements 3.7**
  it('Property 4: a valid dataset with one injected defect is rejected with a message naming the key and index', () => {
    const arb = datasetFileArb().chain((file) =>
      corruptionArb(file).map((corruption) => ({ file, corruption }))
    );
    fc.assert(
      fc.property(arb, ({ file, corruption }) => {
        const { value, located } = applyCorruption(file, corruption);
        const result = buildMarketData(value);
        expect(result.ok).toBe(false);
        if (result.ok) return false;
        expect(result.error.message).toContain(located);
        return true;
      }),
      { numRuns: NUM_RUNS }
    );
  });
});
