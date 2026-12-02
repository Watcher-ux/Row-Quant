import { describe, it, expect } from 'vitest';
import {
  parseAddress,
  formatAddress,
  isValidAddress,
  moveCursor,
  scrollViewport,
  isVisible,
  isEmptyFormula,
  nonEmptyCells,
  initialSheet,
  DEFAULT_VIEWPORT,
  DEMO_SHEET_MESSAGE,
  SAVED_SHEET_MESSAGE,
  type Sheet,
  type Viewport,
} from '../../src/ui/model';
import { DEMO_SHEET } from '../../src/ui/demo';

describe('parseAddress / formatAddress', () => {
  it('parses A1 and Z99 to the corner positions', () => {
    expect(parseAddress('A1')).toEqual({ col: 0, row: 0 });
    expect(parseAddress('Z99')).toEqual({ col: 25, row: 98 });
    expect(parseAddress('B12')).toEqual({ col: 1, row: 11 });
  });

  it.each(['a1', 'A01', 'AA1', 'A100', 'A0', '', 'A', '1', ' A1', 'A1 '])(
    'rejects %j',
    (s) => {
      expect(parseAddress(s)).toBeNull();
      expect(isValidAddress(s)).toBe(false);
    },
  );

  it('round-trips every address in A1..Z99', () => {
    for (let col = 0; col < 26; col++) {
      for (let row = 0; row < 99; row++) {
        const addr = formatAddress({ col, row });
        expect(parseAddress(addr)).toEqual({ col, row });
      }
    }
  });

  it('formatAddress throws outside the sheet', () => {
    expect(() => formatAddress({ col: 26, row: 0 })).toThrow(RangeError);
    expect(() => formatAddress({ col: 0, row: 99 })).toThrow(RangeError);
    expect(() => formatAddress({ col: -1, row: 0 })).toThrow(RangeError);
  });
});

describe('moveCursor', () => {
  it('moves one cell in each direction', () => {
    expect(moveCursor('B2', 'up')).toBe('B1');
    expect(moveCursor('B2', 'down')).toBe('B3');
    expect(moveCursor('B2', 'left')).toBe('A2');
    expect(moveCursor('B2', 'right')).toBe('C2');
  });

  it('clamps at A1', () => {
    expect(moveCursor('A1', 'up')).toBe('A1');
    expect(moveCursor('A1', 'left')).toBe('A1');
  });

  it('clamps at Z99', () => {
    expect(moveCursor('Z99', 'down')).toBe('Z99');
    expect(moveCursor('Z99', 'right')).toBe('Z99');
  });

  it('throws on an invalid address', () => {
    expect(() => moveCursor('a1', 'up')).toThrow(RangeError);
  });
});

describe('scrollViewport', () => {
  const vp: Viewport = { col0: 5, row0: 10, cols: 8, rows: 20 }; // F..M, rows 11..30

  it('does not scroll when the cursor is already visible', () => {
    expect(scrollViewport(vp, 'F11')).toEqual(vp);
    expect(scrollViewport(vp, 'M30')).toEqual(vp);
  });

  it('scrolls minimally past the left edge', () => {
    expect(scrollViewport(vp, 'E11')).toEqual({ ...vp, col0: 4 });
  });

  it('scrolls minimally past the right edge', () => {
    expect(scrollViewport(vp, 'N11')).toEqual({ ...vp, col0: 6 });
  });

  it('scrolls minimally past the top edge', () => {
    expect(scrollViewport(vp, 'F10')).toEqual({ ...vp, row0: 9 });
  });

  it('scrolls minimally past the bottom edge', () => {
    expect(scrollViewport(vp, 'F31')).toEqual({ ...vp, row0: 11 });
  });

  it('jumps to sheet corners and stays inside the sheet', () => {
    expect(scrollViewport(vp, 'A1')).toEqual({ ...vp, col0: 0, row0: 0 });
    expect(scrollViewport(vp, 'Z99')).toEqual({ ...vp, col0: 18, row0: 79 });
  });

  it('clamps an out-of-bounds starting viewport into the sheet', () => {
    const off: Viewport = { col0: 30, row0: 120, cols: 8, rows: 20 };
    const out = scrollViewport(off, 'Z99');
    expect(out).toEqual({ col0: 18, row0: 79, cols: 8, rows: 20 });
  });

  it('keeps every cursor visible from the default viewport', () => {
    for (const addr of ['A1', 'H20', 'I21', 'Z1', 'A99', 'M50', 'Z99']) {
      const out = scrollViewport(DEFAULT_VIEWPORT, addr);
      expect(isVisible(out, addr)).toBe(true);
      expect(out.col0 + out.cols).toBeLessThanOrEqual(26);
      expect(out.row0 + out.rows).toBeLessThanOrEqual(99);
      expect(out.cols).toBe(DEFAULT_VIEWPORT.cols);
      expect(out.rows).toBe(DEFAULT_VIEWPORT.rows);
    }
  });

  it('default viewport shows A..H and rows 1..20', () => {
    expect(DEFAULT_VIEWPORT).toEqual({ col0: 0, row0: 0, cols: 8, rows: 20 });
  });
});

describe('isEmptyFormula', () => {
  it('treats empty and whitespace-only formulas as empty', () => {
    expect(isEmptyFormula('')).toBe(true);
    expect(isEmptyFormula('   ')).toBe(true);
    expect(isEmptyFormula('\t\n ')).toBe(true);
    expect(isEmptyFormula('close')).toBe(false);
    expect(isEmptyFormula(' 1 ')).toBe(false);
  });
});

describe('nonEmptyCells', () => {
  it('skips blank formulas, drops notes, keeps formulas verbatim, sorts column-major', () => {
    const sheet: Sheet = {
      B1: { formula: 'A1 * 2', note: 'double' },
      A2: { formula: ' close ', note: '' },
      C3: { formula: '   ', note: 'blank formula with a note' },
      A10: { formula: 'volume', note: 'x' },
      D4: { formula: '', note: '' },
      A1: { formula: 'close', note: 'n' },
    };
    expect(nonEmptyCells(sheet)).toEqual([
      { cell: 'A1', formula: 'close' },
      { cell: 'A2', formula: ' close ' },
      { cell: 'A10', formula: 'volume' },
      { cell: 'B1', formula: 'A1 * 2' },
    ]);
  });

  it('returns [] for an empty sheet', () => {
    expect(nonEmptyCells({})).toEqual([]);
  });
});

describe('initialSheet', () => {
  it('without a saved sheet returns a copy of the demo sheet', () => {
    const { sheet, message } = initialSheet(null);
    expect(message).toBe(DEMO_SHEET_MESSAGE);
    expect(sheet).toEqual(DEMO_SHEET);
    expect(sheet).not.toBe(DEMO_SHEET);
    for (const addr of Object.keys(DEMO_SHEET)) {
      expect(sheet[addr]).not.toBe(DEMO_SHEET[addr]);
    }
    sheet.A1.formula = 'changed';
    expect(DEMO_SHEET.A1.formula).not.toBe('changed');
  });

  it('two calls do not share objects', () => {
    const a = initialSheet(null).sheet;
    const b = initialSheet(null).sheet;
    expect(a).not.toBe(b);
    expect(a.A1).not.toBe(b.A1);
  });

  it('with a saved sheet returns it and the saved message', () => {
    const saved: Sheet = { C7: { formula: 'XRANK(close)', note: 'mine' } };
    const { sheet, message } = initialSheet(saved);
    expect(sheet).toBe(saved);
    expect(message).toBe(SAVED_SHEET_MESSAGE);
  });

  it('an empty saved sheet is used as-is, not replaced by the demo', () => {
    const { sheet, message } = initialSheet({});
    expect(sheet).toEqual({});
    expect(message).toBe(SAVED_SHEET_MESSAGE);
  });
});
