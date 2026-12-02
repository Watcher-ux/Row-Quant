/**
 * Dataset loader for the bundled market data (public/data/market.json).
 *
 * `buildMarketData` is pure: it validates the parsed JSON at the trust boundary
 * and converts it into the row-major engine matrices required by
 * `EvaluationContext.data`. `loadMarketData` is the thin fetch wrapper.
 */
import { createMatrix } from '../engine/ast.js';
import type { Matrix } from '../engine/ast.js';
import type { EvaluationContext, Result } from '../engine/evaluate.js';

export interface MarketData {
  dates: string[];
  tickers: string[];
  /** Distinct sector names, ascending lexicographic; index = sector code. */
  sectorNames: string[];
  data: EvaluationContext['data'];
}

export interface LoadError {
  message: string;
}

/** URL the bundled dataset is served from. */
export const MARKET_DATA_URL = '/data/market.json';

const RAW_FIELDS = ['open', 'high', 'low', 'close', 'volume'] as const;
type RawFieldName = (typeof RAW_FIELDS)[number];

function fail(message: string): { ok: false; error: LoadError } {
  return { ok: false, error: { message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return String(value);
  return typeof value;
}

/** Validates a non-empty (or possibly empty) array of strings under `key`. */
function readStringArray(
  obj: Record<string, unknown>,
  key: string,
  allowEmpty: boolean
): Result<string[], LoadError> {
  if (!(key in obj)) return fail(`Missing required key: ${key}`);
  const value = obj[key];
  if (!Array.isArray(value)) return fail(`${key}: expected an array, got ${describe(value)}`);
  if (!allowEmpty && value.length === 0) return fail(`${key}: must be a non-empty array`);
  const out: string[] = new Array<string>(value.length);
  for (let k = 0; k < value.length; k++) {
    const entry: unknown = value[k];
    if (typeof entry !== 'string') {
      return fail(`${key}[${k}]: expected a string, got ${describe(entry)}`);
    }
    out[k] = entry;
  }
  return { ok: true, value: out };
}

/** Validates one raw field and converts it to a Matrix (null -> NaN). */
function readField(
  fields: Record<string, unknown>,
  name: RawFieldName,
  nDays: number,
  nStocks: number
): Result<Matrix, LoadError> {
  const key = `fields.${name}`;
  if (!(name in fields)) return fail(`Missing required key: ${key}`);
  const rows = fields[name];
  if (!Array.isArray(rows)) return fail(`${key}: expected an array of rows, got ${describe(rows)}`);
  if (rows.length !== nDays) {
    return fail(`${key}: expected ${nDays} rows (one per date), got ${rows.length}`);
  }
  const m = createMatrix(nDays, nStocks);
  const out = m.data;
  for (let t = 0; t < nDays; t++) {
    const row: unknown = rows[t];
    if (!Array.isArray(row)) return fail(`${key}[${t}]: expected an array, got ${describe(row)}`);
    if (row.length !== nStocks) {
      return fail(`${key}[${t}]: expected ${nStocks} entries (one per ticker), got ${row.length}`);
    }
    const base = t * nStocks;
    for (let i = 0; i < nStocks; i++) {
      const v: unknown = row[i];
      if (v === null) {
        out[base + i] = NaN;
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        out[base + i] = v;
      } else {
        return fail(`${key}[${t}][${i}]: expected a finite number or null, got ${describe(v)}`);
      }
    }
  }
  return { ok: true, value: m };
}

function computeVwap(high: Matrix, low: Matrix, close: Matrix): Matrix {
  const m = createMatrix(close.nDays, close.nStocks);
  const h = high.data;
  const l = low.data;
  const c = close.data;
  const out = m.data;
  for (let k = 0; k < out.length; k++) {
    out[k] = (h[k] + l[k] + c[k]) / 3; // NaN in any input propagates
  }
  return m;
}

function computeReturns(close: Matrix): Matrix {
  const { nDays, nStocks } = close;
  const m = createMatrix(nDays, nStocks); // row 0 stays NaN
  const c = close.data;
  const out = m.data;
  for (let t = 1; t < nDays; t++) {
    const base = t * nStocks;
    const prevBase = base - nStocks;
    for (let i = 0; i < nStocks; i++) {
      const prev = c[prevBase + i];
      const cur = c[base + i];
      out[base + i] = prev === 0 || Number.isNaN(prev) || Number.isNaN(cur) ? NaN : cur / prev - 1;
    }
  }
  return m;
}

function computeSectorCodes(
  sectors: string[],
  nDays: number
): { sectorNames: string[]; sector: Matrix } {
  // Default sort compares UTF-16 code units: deterministic, locale-independent.
  const sectorNames = Array.from(new Set(sectors)).sort();
  const codeOf = new Map<string, number>();
  sectorNames.forEach((name, code) => codeOf.set(name, code));
  const nStocks = sectors.length;
  const codes = sectors.map((s) => codeOf.get(s) ?? NaN);
  const sector = createMatrix(nDays, nStocks);
  const out = sector.data;
  for (let t = 0; t < nDays; t++) {
    const base = t * nStocks;
    for (let i = 0; i < nStocks; i++) out[base + i] = codes[i];
  }
  return { sectorNames, sector };
}

/**
 * Validates a parsed Dataset_File value and converts it to MarketData.
 * Pure. Every error message names the offending key and, where relevant, the index.
 */
export function buildMarketData(json: unknown): Result<MarketData, LoadError> {
  if (!isRecord(json)) return fail(`Dataset: expected a JSON object, got ${describe(json)}`);

  const dates = readStringArray(json, 'dates', false);
  if (!dates.ok) return dates;
  const tickers = readStringArray(json, 'tickers', false);
  if (!tickers.ok) return tickers;
  const sectors = readStringArray(json, 'sectors', true);
  if (!sectors.ok) return sectors;
  if (sectors.value.length !== tickers.value.length) {
    return fail(
      `sectors: length ${sectors.value.length} does not match tickers length ${tickers.value.length}`
    );
  }

  if (!('fields' in json)) return fail('Missing required key: fields');
  const fields = json.fields;
  if (!isRecord(fields)) return fail(`fields: expected an object, got ${describe(fields)}`);

  const nDays = dates.value.length;
  const nStocks = tickers.value.length;

  const open = readField(fields, 'open', nDays, nStocks);
  if (!open.ok) return open;
  const high = readField(fields, 'high', nDays, nStocks);
  if (!high.ok) return high;
  const low = readField(fields, 'low', nDays, nStocks);
  if (!low.ok) return low;
  const close = readField(fields, 'close', nDays, nStocks);
  if (!close.ok) return close;
  const volume = readField(fields, 'volume', nDays, nStocks);
  if (!volume.ok) return volume;

  const { sectorNames, sector } = computeSectorCodes(sectors.value, nDays);

  return {
    ok: true,
    value: {
      dates: dates.value,
      tickers: tickers.value,
      sectorNames,
      data: {
        open: open.value,
        high: high.value,
        low: low.value,
        close: close.value,
        volume: volume.value,
        vwap: computeVwap(high.value, low.value, close.value),
        returns: computeReturns(close.value),
        sector,
      },
    },
  };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Fetches the bundled dataset, parses it, and validates it with `buildMarketData`.
 * Fetch, HTTP, and JSON failures are returned as a LoadError carrying the reason.
 */
export async function loadMarketData(
  fetchFn: typeof fetch
): Promise<Result<MarketData, LoadError>> {
  let response: Response;
  try {
    response = await fetchFn(MARKET_DATA_URL);
  } catch (err: unknown) {
    return fail(`Failed to fetch ${MARKET_DATA_URL}: ${errorMessage(err)}`);
  }
  if (!response.ok) {
    return fail(`Failed to fetch ${MARKET_DATA_URL}: HTTP ${response.status}`);
  }
  let json: unknown;
  try {
    const text = await response.text();
    json = JSON.parse(text);
  } catch (err: unknown) {
    return fail(`Failed to parse ${MARKET_DATA_URL}: ${errorMessage(err)}`);
  }
  return buildMarketData(json);
}
