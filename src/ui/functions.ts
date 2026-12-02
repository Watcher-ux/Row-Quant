/**
 * Function_Reference and command list for the `/?` help view and the `/` menu.
 *
 * Pure data, no React. The engine is referenced by type only, so a function
 * added to or renamed in `FunctionName` is a compile error here.
 *
 * Every example parses with the engine parser and evaluates against the
 * bundled data fields; time-series windows are numeric literals.
 */

import type { BinaryOperator, DataFieldName, FunctionName } from '../engine/ast.js';

/** Binary operators written in function-call form; they parse to BinaryOp max/min. */
export type CallFormOperator = Extract<BinaryOperator, 'max' | 'min'>;

export interface FunctionEntry {
  readonly name: FunctionName | CallFormOperator;
  readonly signature: string;
  readonly description: string;
  readonly example: string;
}

type EntryBody = Omit<FunctionEntry, 'name'>;

/** One entry per engine function, keyed by name so the set is checked by the compiler. */
const FUNCTIONS: Readonly<Record<FunctionName, EntryBody>> = {
  XRANK: {
    signature: 'XRANK(x)',
    description: 'Percentile rank across stocks each day, in [0, 1]; ties share the average rank',
    example: 'XRANK(CHANGE(close, 5))',
  },
  XZSCORE: {
    signature: 'XZSCORE(x)',
    description: 'Cross-sectional z-score each day: (x - mean) / std; an all-equal day gives 0',
    example: 'XZSCORE(volume)',
  },
  XSCALE: {
    signature: 'XSCALE(x)',
    description: 'Scale each day so the absolute values across stocks sum to 1',
    example: 'XSCALE(-returns)',
  },
  SECTOR_DEMEAN: {
    signature: 'SECTOR_DEMEAN(x, sector)',
    description: 'Subtract the sector mean from each stock each day',
    example: 'SECTOR_DEMEAN(returns, sector)',
  },
  LAG: {
    signature: 'LAG(x, d)',
    description: 'Value d days ago; the first d days are blank',
    example: 'LAG(close, 1)',
  },
  CHANGE: {
    signature: 'CHANGE(x, d)',
    description: 'Difference from d days ago: x[t] - x[t-d]',
    example: 'CHANGE(close, 5)',
  },
  ROLLMEAN: {
    signature: 'ROLLMEAN(x, d)',
    description: 'Mean over the last d days',
    example: 'ROLLMEAN(returns, 20)',
  },
  ROLLSUM: {
    signature: 'ROLLSUM(x, d)',
    description: 'Sum over the last d days',
    example: 'ROLLSUM(returns, 5)',
  },
  ROLLSTD: {
    signature: 'ROLLSTD(x, d)',
    description: 'Population standard deviation over the last d days',
    example: 'ROLLSTD(returns, 20)',
  },
  ROLLRANK: {
    signature: 'ROLLRANK(x, d)',
    description: "Rank of today's value within the last d days, in [0, 1]",
    example: 'ROLLRANK(volume, 10)',
  },
  ROLLWMA: {
    signature: 'ROLLWMA(x, d)',
    description: 'Weighted mean over the last d days, newest day weighted heaviest',
    example: 'ROLLWMA(close, 10)',
  },
  ROLLCORR: {
    signature: 'ROLLCORR(x, y, d)',
    description: 'Pearson correlation of x and y over the last d days, in [-1, 1]',
    example: 'ROLLCORR(close, volume, 20)',
  },
  IF: {
    signature: 'IF(cond, a, b)',
    description: 'a where cond is nonzero, else b',
    example: 'IF(returns > 0, -returns, 0)',
  },
};

const CALL_FORM_OPERATORS: Readonly<Record<CallFormOperator, EntryBody>> = {
  max: {
    signature: 'max(x, y)',
    description: 'Element-wise larger of x and y',
    example: 'max(close, open)',
  },
  min: {
    signature: 'min(x, y)',
    description: 'Element-wise smaller of x and y',
    example: 'min(close, open)',
  },
};

/** The 13 engine functions plus max and min, in display order. */
export const FUNCTION_REFERENCE: readonly FunctionEntry[] = [
  ...(Object.keys(FUNCTIONS) as FunctionName[]).map((name) => ({ name, ...FUNCTIONS[name] })),
  ...(Object.keys(CALL_FORM_OPERATORS) as CallFormOperator[]).map((name) => ({
    name,
    ...CALL_FORM_OPERATORS[name],
  })),
];

export interface DataFieldEntry {
  readonly name: DataFieldName;
  readonly description: string;
}

const DATA_FIELDS: Readonly<Record<DataFieldName, string>> = {
  open: 'Daily open price',
  high: 'Daily high price',
  low: 'Daily low price',
  close: 'Daily close price',
  volume: 'Daily share volume',
  vwap: 'Typical price (high + low + close) / 3, an approximation of VWAP',
  returns: 'Close-to-close return: close[t] / close[t-1] - 1',
  sector: 'Sector group label, for SECTOR_DEMEAN',
};

/** Every data field a formula can name. */
export const DATA_FIELD_REFERENCE: readonly DataFieldEntry[] = (
  Object.keys(DATA_FIELDS) as DataFieldName[]
).map((name) => ({ name, description: DATA_FIELDS[name] }));

export interface OperatorEntry {
  readonly syntax: string;
  readonly description: string;
  readonly example: string;
}

/** Element-wise operators the parser accepts (`max`/`min` are listed with the functions). */
export const OPERATOR_REFERENCE: readonly OperatorEntry[] = [
  { syntax: 'x + y   x - y', description: 'Add, subtract', example: 'close - open' },
  { syntax: 'x * y   x / y', description: 'Multiply, divide (divide by 0 is blank)', example: 'volume / ROLLMEAN(volume, 20)' },
  { syntax: '-x', description: 'Negate', example: '-returns' },
  { syntax: 'abs x', description: 'Absolute value', example: 'abs returns' },
  { syntax: 'sign x', description: 'Sign: -1, 0 or 1', example: 'sign CHANGE(close, 1)' },
  { syntax: 'log x', description: 'Natural log', example: 'log volume' },
  { syntax: 'sqrt x', description: 'Square root', example: 'sqrt volume' },
  { syntax: 'x < y   x > y   x <= y   x >= y   x == y', description: 'Compare: 1 if true, else 0', example: 'close > LAG(close, 1)' },
];

/** Keys accepted in the `/` command menu. */
export type MenuKey = 'B' | 'C' | 'S' | 'L' | 'T' | '?';

export interface MenuCommand {
  readonly key: MenuKey;
  readonly label: string;
  readonly description: string;
}

export const MENU_COMMANDS: readonly MenuCommand[] = [
  { key: 'B', label: 'Blank', description: 'Clear the formula and note of the cursor cell' },
  { key: 'C', label: 'Clear', description: 'Clear the whole sheet (asks Y/N)' },
  { key: 'S', label: 'Save', description: 'Save the sheet to this browser' },
  { key: 'L', label: 'Load', description: 'Load the saved sheet' },
  { key: 'T', label: 'CRT', description: 'Toggle the CRT effect' },
  { key: '?', label: 'Help', description: 'Show the function reference' },
];
