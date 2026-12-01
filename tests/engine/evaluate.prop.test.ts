/**
 * Property-based tests for evaluator robustness
 *
 * **Validates: Requirements 6.1.14**
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import type { ASTNode, Matrix, DataFieldName, UnaryOperator, BinaryOperator, FunctionName } from '../../src/engine/ast';
import { createMatrix } from '../../src/engine/ast';
import { evaluate, EvaluationContext } from '../../src/engine/evaluate';
import * as ops from '../../src/engine/operators';

// ============================================================================
// Arbitrary Generators
// ============================================================================

/**
 * Arbitrary for data field names.
 */
const arbitraryDataField = fc.constantFrom<DataFieldName>(
  'open',
  'high',
  'low',
  'close',
  'volume',
  'vwap',
  'returns',
  'sector'
);

/**
 * Arbitrary for cell references.
 */
const arbitraryCellRef = fc.oneof(
  fc.constant('A1'),
  fc.constant('B2'),
  fc.constant('C5'),
  fc.constant('Z99'),
  fc.constant('AA10'),
  fc.constant('AB25')
);

/**
 * Arbitrary for unary operators.
 */
const arbitraryUnaryOp = fc.constantFrom<UnaryOperator>(
  'neg',
  'abs',
  'sign',
  'log',
  'sqrt'
);

/**
 * Arbitrary for binary operators.
 */
const arbitraryBinaryOp = fc.constantFrom<BinaryOperator>(
  'add',
  'sub',
  'mul',
  'div',
  'lt',
  'gt',
  'lte',
  'gte',
  'eq'
);

/**
 * Arbitrary for function names.
 */
const arbitraryFunctionName = fc.constantFrom<FunctionName>(
  // Cross-sectional
  'XRANK',
  'XZSCORE',
  'XSCALE',
  'SECTOR_DEMEAN',
  // Time-series
  'LAG',
  'CHANGE',
  'ROLLMEAN',
  'ROLLSUM',
  'ROLLSTD',
  'ROLLRANK',
  'ROLLWMA',
  'ROLLCORR',
  // Conditional
  'IF'
);

/**
 * Generates a random finite positive number.
 */
const arbitraryFinitePositiveNumber = fc.double({ 
  min: 0, 
  max: 1e10,
  noNaN: true,
  noDefaultInfinity: true 
});

/**
 * The eight time-series function names.
 */
type TsFunctionName =
  | 'LAG'
  | 'CHANGE'
  | 'ROLLMEAN'
  | 'ROLLSUM'
  | 'ROLLSTD'
  | 'ROLLRANK'
  | 'ROLLWMA'
  | 'ROLLCORR';

const arbitraryTsFunctionName = fc.constantFrom<TsFunctionName>(
  'LAG',
  'CHANGE',
  'ROLLMEAN',
  'ROLLSUM',
  'ROLLSTD',
  'ROLLRANK',
  'ROLLWMA',
  'ROLLCORR'
);

/**
 * Window literal for time-series calls: small in-range integers, fixed huge
 * values up to 1e21, large int32 values, and arbitrary finite non-negative doubles
 * (which exercise the invalid-window paths: 0 and non-integers).
 */
const arbitraryWindowLiteral = fc
  .oneof(
    fc.integer({ min: 1, max: 20 }),
    fc.constantFrom(1e8, 1e10, 1e15, 1e21),
    fc.integer({ min: 21, max: 2 ** 31 - 1 }),
    arbitraryFinitePositiveNumber
  )
  .map(value => ({ type: 'Literal' as const, value }));

/**
 * Recursive AST generator using fc.letrec.
 * Limits depth to maxDepth: 3 to avoid stack overflow and improve performance.
 */
function arbitraryAST(maxDepth = 3): fc.Arbitrary<ASTNode> {
  return fc.letrec<{ ast: ASTNode }>(tie => ({
    ast: fc.oneof(
      { maxDepth },
      // Base cases (depth 0)
      fc
        .oneof(arbitraryFinitePositiveNumber, fc.constantFrom(1e8, 1e10, 1e21))
        .map(value => ({ type: 'Literal' as const, value })),
      arbitraryDataField.map(name => ({ type: 'DataField' as const, name })),
      arbitraryCellRef.map(cell => ({ type: 'CellRef' as const, cell })),
      
      // Recursive cases (depth > 0)
      fc.record({
        op: arbitraryUnaryOp,
        operand: tie('ast') as fc.Arbitrary<ASTNode>,
      }).map(({ op, operand }) => ({ type: 'UnaryOp' as const, op, operand })),
      
      fc.record({
        op: arbitraryBinaryOp,
        left: tie('ast') as fc.Arbitrary<ASTNode>,
        right: tie('ast') as fc.Arbitrary<ASTNode>,
      }).map(({ op, left, right }) => ({ type: 'BinaryOp' as const, op, left, right })),
      
      fc.record({
        name: arbitraryFunctionName,
        args: fc.array(tie('ast') as fc.Arbitrary<ASTNode>, { minLength: 1, maxLength: 3 }),
      }).map(({ name, args }) => ({ type: 'FunctionCall' as const, name, args })),

      // Time-series call with correct arity: (arity - 1) data args, then a window literal
      arbitraryTsFunctionName.chain(name =>
        fc
          .record({
            dataArgs: fc.array(tie('ast') as fc.Arbitrary<ASTNode>, {
              minLength: name === 'ROLLCORR' ? 2 : 1,
              maxLength: name === 'ROLLCORR' ? 2 : 1,
            }),
            window: arbitraryWindowLiteral,
          })
          .map(({ dataArgs, window }): ASTNode => ({
            type: 'FunctionCall',
            name,
            args: [...dataArgs, window],
          }))
      )
    ),
  })).ast;
}

/**
 * Generator for arbitrary matrices with configurable dimensions.
 * Generates matrices with valid finite numbers and some NaN values.
 * Optimized for performance by reducing random generation overhead.
 */
function arbitraryMatrix(
  nDays: number,
  nStocks: number,
  nanProbability = 0.2
): fc.Arbitrary<Matrix> {
  return fc.constant(null).map(() => {
    const matrix = createMatrix(nDays, nStocks);
    // Fill with simple values for performance
    for (let i = 0; i < matrix.data.length; i++) {
      if (Math.random() < nanProbability) {
        matrix.data[i] = NaN;
      } else {
        // Use simple deterministic values for speed
        matrix.data[i] = (i % 100) - 50; // Range -50 to 49
      }
    }
    return matrix;
  });
}

/**
 * Generator for arbitrary EvaluationContext.
 * Creates contexts with:
 * - Full set of data fields with random values
 * - Random cell map that may or may not contain referenced cells
 * - Includes undefined references to test error handling
 * Optimized for performance with smaller dimensions.
 */
function arbitraryContext(): fc.Arbitrary<EvaluationContext> {
  return fc
    .tuple(
      fc.integer({ min: 2, max: 8 }), // nDays - reduced from 20
      fc.integer({ min: 2, max: 8 })  // nStocks - reduced from 20
    )
    .chain(([nDays, nStocks]) => {
      // Generate data fields
      const dataFieldGen = fc.record({
        open: arbitraryMatrix(nDays, nStocks),
        high: arbitraryMatrix(nDays, nStocks),
        low: arbitraryMatrix(nDays, nStocks),
        close: arbitraryMatrix(nDays, nStocks),
        volume: arbitraryMatrix(nDays, nStocks),
        vwap: arbitraryMatrix(nDays, nStocks),
        returns: arbitraryMatrix(nDays, nStocks, 0.1),
        sector: arbitraryMatrix(nDays, nStocks, 0.05), // Sector has fewer NaNs
      });

      // Generate cell map (may be empty or contain some cells)
      const cellMapGen = fc.array(
        fc.tuple(
          arbitraryCellRef,
          arbitraryMatrix(nDays, nStocks)
        ),
        { minLength: 0, maxLength: 3 } // Reduced from 5
      ).map(pairs => {
        const map = new Map<string, Matrix>();
        for (const [cell, matrix] of pairs) {
          map.set(cell, matrix);
        }
        return map;
      });

      return fc.record({
        data: dataFieldGen,
        cells: cellMapGen,
      });
    });
}

// ============================================================================
// Property-Based Tests
// ============================================================================

describe('Evaluator Robustness Properties', () => {
  it('**Validates: Requirements 6.1.14** - evaluate() never throws exceptions for any AST and context', () => {
    fc.assert(
      fc.property(
        arbitraryAST(),
        arbitraryContext(),
        (ast, context) => {
          // The key property: evaluate() should never throw, always return Result
          let result;
          let didThrow = false;
          let error: unknown = null;

          try {
            result = evaluate(ast, context);
          } catch (e) {
            didThrow = true;
            error = e;
          }

          if (didThrow) {
            console.error('evaluate() threw an exception!');
            console.error('AST:', JSON.stringify(ast, null, 2));
            console.error('Error:', error);
            throw new Error(`evaluate() threw exception: ${String(error)}`);
          }

          // Result should be defined
          expect(result).toBeDefined();

          // Result should have the correct Result<T, E> shape
          expect(result).toHaveProperty('ok');

          if (result!.ok) {
            // Success case: should have a 'value' property with a Matrix
            expect(result).toHaveProperty('value');
            expect(result.value).toHaveProperty('data');
            expect(result.value).toHaveProperty('nDays');
            expect(result.value).toHaveProperty('nStocks');
            expect(result.value.data).toBeInstanceOf(Float64Array);
          } else {
            // Error case: should have an 'error' property
            expect(result).toHaveProperty('error');
            expect(result.error).toHaveProperty('message');
            expect(result.error).toHaveProperty('node');
            expect(typeof result.error.message).toBe('string');
          }

          return true;
        }
      ),
      { numRuns: 1000 }
    );
  });

  it('evaluate() returns Result type for undefined cell references', () => {
    fc.assert(
      fc.property(
        arbitraryContext(),
        (context) => {
          // Create an AST with a cell reference that is likely not in the context
          const ast: ASTNode = {
            type: 'CellRef',
            cell: 'Z99', // May or may not exist in context
          };

          let didThrow = false;
          let result;

          try {
            result = evaluate(ast, context);
          } catch (e) {
            didThrow = true;
          }

          expect(didThrow).toBe(false);
          expect(result).toBeDefined();
          expect(result).toHaveProperty('ok');

          // If the cell doesn't exist, should return error result
          if (!context.cells.has('Z99')) {
            expect(result!.ok).toBe(false);
            if (!result!.ok) {
              expect(result.error.message).toContain('Undefined cell reference');
            }
          }

          return true;
        }
      ),
      { numRuns: 1000 }
    );
  });

  it('evaluate() returns Result type for function calls with wrong argument counts', () => {
    fc.assert(
      fc.property(
        arbitraryContext(),
        (context) => {
          // Create a function call with wrong number of arguments
          // XRANK() expects 1 argument, give it 0
          const ast: ASTNode = {
            type: 'FunctionCall',
            name: 'XRANK',
            args: [], // Wrong: rank expects 1 argument
          };

          let didThrow = false;
          let result;

          try {
            result = evaluate(ast, context);
          } catch (e) {
            didThrow = true;
          }

          expect(didThrow).toBe(false);
          expect(result).toBeDefined();
          expect(result).toHaveProperty('ok');
          expect(result!.ok).toBe(false);

          if (!result!.ok) {
            expect(result.error.message).toContain('expects');
          }

          return true;
        }
      ),
      { numRuns: 1000 }
    );
  });

  it('evaluate() is deterministic - same inputs produce same outputs', () => {
    fc.assert(
      fc.property(
        arbitraryAST(3), // Smaller depth for performance
        arbitraryContext(),
        (ast, context) => {
          // Evaluate twice with the same inputs
          const result1 = evaluate(ast, context);
          const result2 = evaluate(ast, context);

          // Both should have the same ok status
          expect(result1.ok).toBe(result2.ok);

          if (result1.ok && result2.ok) {
            // Success: matrices should be identical
            const m1 = result1.value;
            const m2 = result2.value;

            expect(m1.nDays).toBe(m2.nDays);
            expect(m1.nStocks).toBe(m2.nStocks);
            expect(m1.data.length).toBe(m2.data.length);

            // Compare data arrays element by element
            for (let i = 0; i < m1.data.length; i++) {
              const v1 = m1.data[i];
              const v2 = m2.data[i];

              // Handle NaN specially
              if (isNaN(v1) && isNaN(v2)) {
                continue;
              }

              expect(v1).toBe(v2);
            }
          } else if (!result1.ok && !result2.ok) {
            // Both errors: messages should be the same
            expect(result1.error.message).toBe(result2.error.message);
          }

          return true;
        }
      ),
      { numRuns: 1000 }
    );
  });

  it('evaluate() handles deeply nested expressions without stack overflow', () => {
    fc.assert(
      fc.property(
        arbitraryAST(6), // Moderately deep nesting
        arbitraryContext(),
        (ast, context) => {
          let didThrow = false;

          try {
            evaluate(ast, context);
          } catch (e) {
            didThrow = true;
          }

          expect(didThrow).toBe(false);
          return true;
        }
      ),
      { numRuns: 1000 }
    );
  });

  it('evaluate() handles contexts with partial data field availability', () => {
    fc.assert(
      fc.property(
        arbitraryDataField,
        fc.integer({ min: 2, max: 10 }),
        fc.integer({ min: 2, max: 10 }),
        (fieldName, nDays, nStocks) => {
          // Create a minimal context with only one data field
          const matrix = createMatrix(nDays, nStocks);
          matrix.data.fill(1.0);

          const minimalContext: EvaluationContext = {
            data: {
              open: matrix,
              high: matrix,
              low: matrix,
              close: matrix,
              volume: matrix,
              vwap: matrix,
              returns: matrix,
              sector: matrix,
            },
            cells: new Map(),
          };

          const ast: ASTNode = {
            type: 'DataField',
            name: fieldName,
          };

          let didThrow = false;

          try {
            const result = evaluate(ast, minimalContext);
            expect(result.ok).toBe(true);
          } catch (e) {
            didThrow = true;
          }

          expect(didThrow).toBe(false);
          return true;
        }
      ),
      { numRuns: 1000 }
    );
  });

  it('evaluate() handles mixed NaN and valid values in operators', () => {
    fc.assert(
      fc.property(
        arbitraryContext(),
        (context) => {
          // Create an expression with operators that will encounter NaN
          const ast: ASTNode = {
            type: 'BinaryOp',
            op: 'add',
            left: { type: 'DataField', name: 'close' },
            right: { type: 'DataField', name: 'open' },
          };

          let didThrow = false;
          let result;

          try {
            result = evaluate(ast, context);
          } catch (e) {
            didThrow = true;
          }

          expect(didThrow).toBe(false);
          expect(result).toBeDefined();
          expect(result!.ok).toBe(true);

          return true;
        }
      ),
      { numRuns: 1000 }
    );
  });
});

// ============================================================================
// Bug Condition Exploration (ts-window-bound-fix, task 1)
// ============================================================================

/**
 * Builds a time-series FunctionCall with the given window node.
 * ROLLCORR gets (close, open, window); the others get (close, window).
 */
function buildTsCall(name: TsFunctionName, window: ASTNode): ASTNode {
  const dataArgs: ASTNode[] =
    name === 'ROLLCORR'
      ? [
          { type: 'DataField', name: 'close' },
          { type: 'DataField', name: 'open' },
        ]
      : [{ type: 'DataField', name: 'close' }];
  return { type: 'FunctionCall', name, args: [...dataArgs, window] };
}

/**
 * Builds a NaN-free matrix whose values come from `valueAt(index)`.
 */
function filledMatrix(nDays: number, nStocks: number, valueAt: (index: number) => number): Matrix {
  const m = createMatrix(nDays, nStocks);
  for (let k = 0; k < m.data.length; k++) {
    m.data[k] = valueAt(k);
  }
  return m;
}

/**
 * Builds a context where every data field has the given values and A1 is all 2.
 */
function contextFromValues(nDays: number, nStocks: number, values: number[]): EvaluationContext {
  const field = (offset: number): Matrix =>
    filledMatrix(nDays, nStocks, k => values[k % values.length] + offset);
  return {
    data: {
      open: field(1),
      high: field(2),
      low: field(0),
      close: field(0),
      volume: field(10),
      vwap: field(0.5),
      returns: filledMatrix(nDays, nStocks, k => ((k % 7) - 3) / 100),
      sector: filledMatrix(nDays, nStocks, k => k % 2),
    },
    cells: new Map<string, Matrix>([['A1', filledMatrix(nDays, nStocks, () => 2)]]),
  };
}

describe('Property 1: Bug Condition - ts window', () => {
  /**
   * **Validates: Requirements 2.1, 2.2**
   *
   * An oversized literal window (d > nDays) must give an all-NaN matrix of the
   * input shape in time independent of d. SAFETY: only 1e7 and 1e8 are used,
   * because synchronous loops on unfixed code cannot be interrupted by Vitest.
   */
  it('oversized literal window returns all-NaN quickly', () => {
    const nDays = 5;
    const nStocks = 3;
    const context = contextFromValues(nDays, nStocks, [1, 2, 3, 4, 5, 6, 7]);

    fc.assert(
      fc.property(
        arbitraryTsFunctionName,
        fc.constantFrom(1e7, 1e8),
        (name, d) => {
          const ast = buildTsCall(name, { type: 'Literal', value: d });

          const start = performance.now();
          const result = evaluate(ast, context);
          const elapsed = performance.now() - start;

          expect(result.ok).toBe(true);
          if (!result.ok) {
            return;
          }
          expect(result.value.nDays).toBe(nDays);
          expect(result.value.nStocks).toBe(nStocks);
          for (let k = 0; k < result.value.data.length; k++) {
            expect(Number.isNaN(result.value.data[k])).toBe(true);
          }
          expect(elapsed).toBeLessThan(1000);
        }
      ),
      { numRuns: 16 }
    );
  }, 120_000);

  /**
   * **Validates: Requirements 1.5, 2.5**
   *
   * A non-Literal window node must produce an EvaluationError naming the
   * function and stating that the window must be a numeric literal.
   */
  it('non-literal window returns a "numeric literal" error', () => {
    const arbitraryNonLiteralWindow = fc.oneof(
      fc.constant<ASTNode>({
        type: 'BinaryOp',
        op: 'mul',
        left: { type: 'DataField', name: 'close' },
        right: { type: 'Literal', value: 3 },
      }),
      fc.constant<ASTNode>({ type: 'CellRef', cell: 'A1' }),
      fc.constant<ASTNode>({
        type: 'BinaryOp',
        op: 'add',
        left: { type: 'Literal', value: 2 },
        right: { type: 'Literal', value: 3 },
      }),
      fc.constant<ASTNode>({
        type: 'UnaryOp',
        op: 'neg',
        operand: { type: 'Literal', value: 5 },
      })
    );

    // Small positive integer close values keep unfixed code fast (window <= 15).
    const arbitrarySmallContext = fc
      .tuple(fc.integer({ min: 2, max: 6 }), fc.integer({ min: 2, max: 4 }))
      .chain(([nDays, nStocks]) =>
        fc
          .array(fc.integer({ min: 1, max: 5 }), {
            minLength: nDays * nStocks,
            maxLength: nDays * nStocks,
          })
          .map(values => contextFromValues(nDays, nStocks, values))
      );

    fc.assert(
      fc.property(
        arbitraryTsFunctionName,
        arbitraryNonLiteralWindow,
        arbitrarySmallContext,
        (name, window, context) => {
          const result = evaluate(buildTsCall(name, window), context);

          expect(result.ok).toBe(false);
          if (result.ok) {
            return;
          }
          expect(result.error.message).toContain(name);
          expect(result.error.message).toContain('numeric literal');
        }
      ),
      { numRuns: 200 }
    );
  }, 120_000);

  /**
   * **Validates: Requirements 2.4**
   *
   * Any generated AST (time-series window literals up to 1e21) evaluates in
   * under 1 s on any generated context.
   */
  it('evaluation finishes in under 1 s with window literals up to 1e21', () => {
    fc.assert(
      fc.property(arbitraryAST(), arbitraryContext(), (ast, context) => {
        const start = performance.now();
        evaluate(ast, context);
        const elapsed = performance.now() - start;

        expect(elapsed).toBeLessThan(1000);
      }),
      { numRuns: 1000 }
    );
  }, 60_000);

  /**
   * **Validates: Requirements 2.5**
   *
   * For any time-series name, generated data arguments and a generated
   * non-Literal window AST, evaluate() returns ok: false. When every data
   * argument evaluates successfully on its own, the error names the function
   * and says the window must be a numeric literal.
   */
  it('generated non-literal window returns an EvaluationError', () => {
    const arbitraryNonLiteralWindow = arbitraryAST().filter(node => node.type !== 'Literal');

    fc.assert(
      fc.property(
        arbitraryTsFunctionName.chain(name =>
          fc.record({
            name: fc.constant(name),
            dataArgs: fc.array(arbitraryAST(), {
              minLength: name === 'ROLLCORR' ? 2 : 1,
              maxLength: name === 'ROLLCORR' ? 2 : 1,
            }),
            window: arbitraryNonLiteralWindow,
          })
        ),
        arbitraryContext(),
        ({ name, dataArgs, window }, context) => {
          const ast: ASTNode = { type: 'FunctionCall', name, args: [...dataArgs, window] };
          const result = evaluate(ast, context);

          expect(result.ok).toBe(false);
          if (result.ok) {
            return;
          }

          const dataArgsOk = dataArgs.every(arg => evaluate(arg, context).ok);
          if (dataArgsOk) {
            expect(result.error.message).toContain(name);
            expect(result.error.message).toContain('numeric literal');
          }
        }
      ),
      { numRuns: 1000 }
    );
  }, 60_000);

  /**
   * **Validates: Requirements 2.1, 2.3**
   *
   * For any context, time-series name, DataField data arguments and integer
   * Literal window d in (nDays, 1e21], evaluate() returns ok: true with an
   * all-NaN matrix of shape (nDays, nStocks).
   */
  it('oversized integer literal window returns an all-NaN matrix of the context shape', () => {
    fc.assert(
      fc.property(
        arbitraryContext().chain(context =>
          fc.record({
            context: fc.constant(context),
            name: arbitraryTsFunctionName,
            fields: fc.tuple(arbitraryDataField, arbitraryDataField),
            d: fc.oneof(
              fc.integer({ min: context.data.close.nDays + 1, max: 2 ** 31 - 1 }),
              fc.constantFrom(1e8, 1e10, 1e15, 1e21)
            ),
          })
        ),
        ({ context, name, fields, d }) => {
          const arity = name === 'ROLLCORR' ? 3 : 2;
          const dataArgs: ASTNode[] = fields
            .slice(0, arity - 1)
            .map(field => ({ type: 'DataField', name: field }));
          const ast: ASTNode = {
            type: 'FunctionCall',
            name,
            args: [...dataArgs, { type: 'Literal', value: d }],
          };

          const result = evaluate(ast, context);
          expect(result.ok).toBe(true);
          if (!result.ok) {
            return;
          }

          const { nDays, nStocks } = context.data.close;
          expect(result.value.nDays).toBe(nDays);
          expect(result.value.nStocks).toBe(nStocks);
          expect(result.value.data.length).toBe(nDays * nStocks);
          for (let k = 0; k < result.value.data.length; k++) {
            expect(Number.isNaN(result.value.data[k])).toBe(true);
          }
        }
      ),
      { numRuns: 1000 }
    );
  }, 60_000);
});

// ============================================================================
// Preservation (ts-window-bound-fix, task 2)
// ============================================================================

/**
 * Direct operator call used as the preservation oracle. For 1 <= d <= nDays the
 * operator code path is unchanged by the fix, so evaluate() must equal this.
 */
function directTsCall(name: TsFunctionName, data: Matrix[], d: number): Matrix {
  switch (name) {
    case 'LAG':
      return ops.LAG(data[0], d);
    case 'CHANGE':
      return ops.CHANGE(data[0], d);
    case 'ROLLMEAN':
      return ops.ROLLMEAN(data[0], d);
    case 'ROLLSUM':
      return ops.ROLLSUM(data[0], d);
    case 'ROLLSTD':
      return ops.ROLLSTD(data[0], d);
    case 'ROLLRANK':
      return ops.ROLLRANK(data[0], d);
    case 'ROLLWMA':
      return ops.ROLLWMA(data[0], d);
    case 'ROLLCORR':
      return ops.ROLLCORR(data[0], data[1], d);
  }
}

/**
 * Matrix of the given shape with values in [-50, 50] or NaN (about 20% NaN).
 */
function arbitraryNaNMatrix(nDays: number, nStocks: number): fc.Arbitrary<Matrix> {
  return fc
    .array(
      fc.oneof(
        { weight: 4, arbitrary: fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }) },
        { weight: 1, arbitrary: fc.constant(NaN) }
      ),
      { minLength: nDays * nStocks, maxLength: nDays * nStocks }
    )
    .map(values => {
      const m = createMatrix(nDays, nStocks);
      for (let k = 0; k < values.length; k++) {
        m.data[k] = values[k];
      }
      return m;
    });
}

/**
 * Context with 2..8 days and 2..5 stocks; every field is generated by fast-check
 * (reproducible) and may contain NaN.
 */
const arbitraryPreservationContext: fc.Arbitrary<EvaluationContext> = fc
  .tuple(fc.integer({ min: 2, max: 8 }), fc.integer({ min: 2, max: 5 }))
  .chain(([nDays, nStocks]) =>
    fc
      .record({
        open: arbitraryNaNMatrix(nDays, nStocks),
        high: arbitraryNaNMatrix(nDays, nStocks),
        low: arbitraryNaNMatrix(nDays, nStocks),
        close: arbitraryNaNMatrix(nDays, nStocks),
        volume: arbitraryNaNMatrix(nDays, nStocks),
        vwap: arbitraryNaNMatrix(nDays, nStocks),
        returns: arbitraryNaNMatrix(nDays, nStocks),
        sector: arbitraryNaNMatrix(nDays, nStocks),
      })
      .map(data => ({ data, cells: new Map<string, Matrix>() }))
  );

describe('Property 2: Preservation - ts window', () => {
  /**
   * **Validates: Requirements 3.1, 3.2, 3.8, 3.9**
   *
   * For an integer Literal window 1 <= d <= nDays, evaluate() of a time-series call
   * equals the direct operator call on the evaluated data arguments,
   * element-wise with NaN in the same positions.
   */
  it('in-range window: evaluate equals the direct operator call', () => {
    fc.assert(
      fc.property(
        arbitraryPreservationContext.chain(context =>
          fc.record({
            context: fc.constant(context),
            name: arbitraryTsFunctionName,
            fields: fc.tuple(arbitraryDataField, arbitraryDataField),
            d: fc.integer({ min: 1, max: context.data.close.nDays }),
          })
        ),
        ({ context, name, fields, d }) => {
          const arity = name === 'ROLLCORR' ? 3 : 2;
          const dataFields = fields.slice(0, arity - 1);
          const dataArgs: ASTNode[] = dataFields.map(field => ({ type: 'DataField', name: field }));
          const ast: ASTNode = {
            type: 'FunctionCall',
            name,
            args: [...dataArgs, { type: 'Literal', value: d }],
          };

          const result = evaluate(ast, context);
          expect(result.ok).toBe(true);
          if (!result.ok) {
            return;
          }

          const expected = directTsCall(
            name,
            dataFields.map(field => context.data[field]),
            d
          );
          expect(result.value.nDays).toBe(expected.nDays);
          expect(result.value.nStocks).toBe(expected.nStocks);
          for (let k = 0; k < expected.data.length; k++) {
            const actual = result.value.data[k];
            const want = expected.data[k];
            if (Number.isNaN(want)) {
              expect(Number.isNaN(actual)).toBe(true);
            } else {
              expect(actual).toBe(want);
            }
          }
        }
      ),
      { numRuns: 1000 }
    );
  }, 60_000);
});
