/**
 * Property-based tests for sheet persistence (src/ui/storage.ts) using fast-check.
 */
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { loadSheet, parseSheet, saveSheet, serializeSheet } from '../../src/ui/storage.js';
import type { StorageLike } from '../../src/ui/storage.js';
import type { Sheet } from '../../src/ui/model.js';

/** Spec convention for property tests. */
const NUM_RUNS = 1000;

class MemoryStorage implements StorageLike {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

const COLUMNS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** A valid Cell_Address A1..Z99. */
const addressArb: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...COLUMNS), fc.integer({ min: 1, max: 99 }))
  .map(([col, row]) => `${col}${row}`);

/** Characters that stress JSON escaping. */
const trickyCharArb = fc.constantFrom('"', "'", '\\', '\n', '\r', '\t', '\u0000', '\u2028', '/', '{', '}');

/** One printable ASCII character. */
const asciiCharArb = fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 1 });

/** Text: empty, ASCII, full unicode (incl. astral and lone surrogates), or escape-heavy. */
const textArb: fc.Arbitrary<string> = fc.oneof(
  fc.constant(''),
  fc.string(),
  fc.string({ unit: 'grapheme' }),
  fc.string({ unit: 'binary' }),
  fc.string({ unit: fc.oneof(fc.constantFrom('\uD800', '\uDFFF', '\u00E9', '\u{1F47B}'), asciiCharArb) }),
  fc.string({ unit: fc.oneof(trickyCharArb, asciiCharArb) }),
);

const sheetArb: fc.Arbitrary<Sheet> = fc.dictionary(
  addressArb,
  fc.record({ formula: textArb, note: textArb }),
  { maxKeys: 30 },
);

describe('storage properties', () => {
  // Feature: workbench-ui, Property 17: Sheet serialization round-trips
  // **Validates: Requirements 7.6, 7.9**
  it('Property 17: parseSheet(serializeSheet(sheet)) returns the original sheet', () => {
    fc.assert(
      fc.property(sheetArb, (sheet) => {
        expect(parseSheet(serializeSheet(sheet))).toEqual({ ok: true, value: sheet });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: workbench-ui, Property 17: Sheet serialization round-trips (via storage)
  // **Validates: Requirements 7.6, 7.9**
  it('Property 17: saveSheet then loadSheet through a StorageLike returns the original sheet', () => {
    fc.assert(
      fc.property(sheetArb, (sheet) => {
        const store = new MemoryStorage();
        expect(saveSheet(sheet, store)).toEqual({ ok: true, value: undefined });
        expect(loadSheet(store)).toEqual({ ok: true, value: sheet });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
