import { describe, it, expect } from 'vitest';
import { parse } from '../../src/engine/parser';
import { evaluate, type EvaluationContext } from '../../src/engine/evaluate';
import { createMatrix, type ASTNode, type FunctionName, type Matrix } from '../../src/engine/ast';
import {
  FUNCTION_REFERENCE,
  DATA_FIELD_REFERENCE,
  OPERATOR_REFERENCE,
  MENU_COMMANDS,
} from '../../src/ui/functions';

const N_DAYS = 40;
const N_STOCKS = 4;

function filled(f: (t: number, i: number) => number): Matrix {
  const m = createMatrix(N_DAYS, N_STOCKS);
  for (let t = 0; t < N_DAYS; t++) {
    for (let i = 0; i < N_STOCKS; i++) {
      m.data[t * N_STOCKS + i] = f(t, i);
    }
  }
  return m;
}

const close = filled((t, i) => 100 + i * 10 + Math.sin(t + i) * 5);
const returns = filled((t, i) =>
  t === 0 ? NaN : close.data[t * N_STOCKS + i] / close.data[(t - 1) * N_STOCKS + i] - 1,
);

const context: EvaluationContext = {
  data: {
    open: filled((t, i) => 99 + i * 10 + Math.cos(t) * 5),
    high: filled((t, i) => 110 + i * 10),
    low: filled((t, i) => 90 + i * 10),
    close,
    volume: filled((t, i) => 1000 + ((t * 7 + i * 13) % 50)),
    vwap: filled((t, i) => 100 + i * 10),
    returns,
    sector: filled((_t, i) => i % 2),
  },
  cells: new Map(),
};

function evaluatesOk(source: string): void {
  const parsed = parse(source);
  if (!parsed.ok) throw new Error(`${source}: ${parsed.error.message}`);
  const result = evaluate(parsed.value, context);
  if (!result.ok) throw new Error(`${source}: ${result.error.message}`);
}

const ENGINE_FUNCTIONS: readonly FunctionName[] = [
  'XRANK', 'XZSCORE', 'XSCALE', 'SECTOR_DEMEAN',
  'LAG', 'CHANGE', 'ROLLMEAN', 'ROLLSUM', 'ROLLSTD', 'ROLLRANK', 'ROLLWMA', 'ROLLCORR',
  'IF',
];

const CALL_FORM_OPERATORS: readonly string[] = ['max', 'min'];

/** The name at the root of a parsed example: function name or max/min BinaryOp. */
function rootName(node: ASTNode): string | undefined {
  if (node.type === 'FunctionCall') return node.name;
  if (node.type === 'BinaryOp' && (node.op === 'max' || node.op === 'min')) return node.op;
  return undefined;
}

describe('FUNCTION_REFERENCE', () => {
  it('lists the 13 engine functions plus max and min exactly once', () => {
    const names = FUNCTION_REFERENCE.map((e) => e.name);
    expect([...names].sort()).toEqual([...ENGINE_FUNCTIONS, ...CALL_FORM_OPERATORS].sort());
  });

  it('max and min examples are max(close, open) and min(close, open)', () => {
    const byName = new Map(FUNCTION_REFERENCE.map((e) => [e.name, e.example]));
    expect(byName.get('max')).toBe('max(close, open)');
    expect(byName.get('min')).toBe('min(close, open)');
  });

  it.each(FUNCTION_REFERENCE.map((e) => [e.name, e] as const))(
    '%s example parses, calls the function, and evaluates',
    (name, entry) => {
      expect(entry.example).not.toContain('\n');
      expect(entry.description).not.toContain('\n');
      expect(entry.signature.startsWith(`${name}(`)).toBe(true);
      expect(entry.example).toContain(`${name}(`);
      const parsed = parse(entry.example);
      expect(parsed.ok && rootName(parsed.value)).toBe(name);
      evaluatesOk(entry.example);
    },
  );
});

describe('DATA_FIELD_REFERENCE and OPERATOR_REFERENCE', () => {
  it('every data field evaluates', () => {
    expect(DATA_FIELD_REFERENCE).toHaveLength(8);
    for (const f of DATA_FIELD_REFERENCE) evaluatesOk(f.name);
  });

  it('every operator example evaluates', () => {
    for (const op of OPERATOR_REFERENCE) evaluatesOk(op.example);
  });
});

describe('MENU_COMMANDS', () => {
  it('lists B C S L T ? in order', () => {
    expect(MENU_COMMANDS.map((c) => c.key).join(' ')).toBe('B C S L T ?');
  });
});
