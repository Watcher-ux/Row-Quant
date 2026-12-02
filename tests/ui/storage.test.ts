import { describe, it, expect } from 'vitest';
import {
  CRT_KEY,
  SHEET_KEY,
  loadCrtPref,
  loadSheet,
  parseSheet,
  saveCrtPref,
  saveSheet,
  serializeSheet,
} from '../../src/ui/storage';
import type { StorageLike } from '../../src/ui/storage';
import type { Sheet } from '../../src/ui/model';

class MemoryStorage implements StorageLike {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

class ThrowingStorage implements StorageLike {
  getItem(): string | null {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  }
  setItem(): void {
    throw new DOMException('Quota exceeded', 'QuotaExceededError');
  }
}

const sheet: Sheet = {
  A1: { formula: 'XRANK(CHANGE(close, 5))', note: 'momentum' },
  B12: { formula: '"buy losers"', note: '' },
};

describe('serializeSheet / parseSheet', () => {
  it('round-trips a sheet', () => {
    expect(parseSheet(serializeSheet(sheet))).toEqual({ ok: true, value: sheet });
  });

  it('writes a versioned payload', () => {
    expect(JSON.parse(serializeSheet(sheet))).toMatchObject({ version: 1 });
  });

  it.each([
    ['malformed JSON', '{not json'],
    ['non-object', '[]'],
    ['missing version', '{"cells":{}}'],
    ['wrong version', '{"version":2,"cells":{}}'],
    ['missing cells', '{"version":1}'],
    ['bad address', '{"version":1,"cells":{"AA1":{"formula":"close","note":""}}}'],
    ['row zero', '{"version":1,"cells":{"A0":{"formula":"close","note":""}}}'],
    ['non-string formula', '{"version":1,"cells":{"A1":{"formula":1,"note":""}}}'],
    ['missing note', '{"version":1,"cells":{"A1":{"formula":"close"}}}'],
    ['cell not an object', '{"version":1,"cells":{"A1":"close"}}'],
  ])('rejects %s', (_label, text) => {
    const r = parseSheet(text);
    expect(r.ok).toBe(false);
  });
});

describe('saveSheet / loadSheet', () => {
  it('saves under the sheet key and loads it back', () => {
    const store = new MemoryStorage();
    expect(saveSheet(sheet, store)).toEqual({ ok: true, value: undefined });
    expect(store.items.has(SHEET_KEY)).toBe(true);
    expect(loadSheet(store)).toEqual({ ok: true, value: sheet });
  });

  it('returns ok(null) when nothing is saved', () => {
    expect(loadSheet(new MemoryStorage())).toEqual({ ok: true, value: null });
  });

  it('returns an error for an invalid stored sheet', () => {
    const store = new MemoryStorage();
    store.setItem(SHEET_KEY, 'garbage');
    expect(loadSheet(store).ok).toBe(false);
  });

  it('reports the storage error message on write and read failure', () => {
    const store = new ThrowingStorage();
    const w = saveSheet(sheet, store);
    expect(w.ok).toBe(false);
    if (!w.ok) expect(w.error).toContain('Quota exceeded');
    const r = loadSheet(store);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('The operation is insecure.');
  });

  it('returns an error when no localStorage exists (Node)', () => {
    expect(saveSheet(sheet).ok).toBe(false);
    expect(loadSheet().ok).toBe(false);
  });
});

describe('saveCrtPref / loadCrtPref', () => {
  it('round-trips both values under the CRT key', () => {
    const store = new MemoryStorage();
    expect(loadCrtPref(store)).toEqual({ ok: true, value: null });
    saveCrtPref(true, store);
    expect(store.items.has(CRT_KEY)).toBe(true);
    expect(loadCrtPref(store)).toEqual({ ok: true, value: true });
    saveCrtPref(false, store);
    expect(loadCrtPref(store)).toEqual({ ok: true, value: false });
  });

  it('rejects an unrecognised stored value', () => {
    const store = new MemoryStorage();
    store.setItem(CRT_KEY, 'yes');
    expect(loadCrtPref(store).ok).toBe(false);
  });

  it('reports storage errors', () => {
    const store = new ThrowingStorage();
    const w = saveCrtPref(true, store);
    expect(w.ok).toBe(false);
    if (!w.ok) expect(w.error).toContain('Quota exceeded');
    expect(loadCrtPref(store).ok).toBe(false);
  });
});
