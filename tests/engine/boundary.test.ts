/**
 * Engine import boundary (Requirement 4.13).
 *
 * Every .ts file under src/engine/ must stay free of UI and React imports so
 * the engine remains pure and talks to the UI only through worker messages.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENGINE_DIR = join(REPO_ROOT, 'src', 'engine');
const UI_DIR = join(REPO_ROOT, 'src', 'ui');

interface Violation {
  file: string;
  specifier: string;
  reason: string;
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out.sort();
}

/** Removes comments while leaving string literals intact. */
function stripComments(source: string): string {
  return source.replace(
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match: string, str: string | undefined) => (str !== undefined ? match : ''),
  );
}

/** Collects module specifiers from static imports, re-exports, dynamic imports, and require. */
function extractSpecifiers(source: string): string[] {
  const code = stripComments(source);
  const patterns: RegExp[] = [
    /\b(?:import|export)\s[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g, // import x from 'm', export { x } from 'm'
    /\bimport\s*['"]([^'"]+)['"]/g, // import 'm'
    /\bimport\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g, // import('m')
    /\brequire\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g, // require('m')
  ];
  const found: string[] = [];
  for (const pattern of patterns) {
    for (const m of code.matchAll(pattern)) {
      found.push(m[1]);
    }
  }
  return found;
}

function isReact(specifier: string): boolean {
  return /^react(?:-dom)?(?:\/|$)/.test(specifier);
}

function isUi(fileAbs: string, specifier: string): boolean {
  const normalized = specifier.replace(/\\/g, '/');
  if (normalized.includes('/ui/') || /(?:^|\/)src\/ui$/.test(normalized) || normalized.startsWith('src/ui')) {
    return true;
  }
  if (normalized.startsWith('.')) {
    const target = resolve(dirname(fileAbs), normalized);
    return target === UI_DIR || target.startsWith(UI_DIR + sep);
  }
  return false;
}

function findViolations(fileAbs: string, source: string): Violation[] {
  const file = relative(REPO_ROOT, fileAbs).replace(/\\/g, '/');
  const violations: Violation[] = [];
  for (const specifier of extractSpecifiers(source)) {
    if (isUi(fileAbs, specifier)) {
      violations.push({ file, specifier, reason: 'imports from src/ui' });
    }
    if (isReact(specifier)) {
      violations.push({ file, specifier, reason: 'imports React' });
    }
  }
  return violations;
}

function format(violations: Violation[]): string[] {
  return violations.map((v) => `${v.file}: '${v.specifier}' (${v.reason})`);
}

describe('engine import boundary', () => {
  const files = listTsFiles(ENGINE_DIR);

  it('scans the engine source files', () => {
    const names = files.map((f) => relative(ENGINE_DIR, f).replace(/\\/g, '/'));
    expect(names).toEqual(expect.arrayContaining(['ast.ts', 'parser.ts', 'evaluate.ts', 'recalc.ts', 'worker.ts']));
  });

  it('no engine file imports from src/ui or React', () => {
    const violations = files.flatMap((f) => findViolations(f, readFileSync(f, 'utf8')));
    expect(format(violations)).toEqual([]);
  });

  it('the checker flags UI and React imports in synthetic sources', () => {
    const fake = join(ENGINE_DIR, 'fake.ts');
    const source = [
      "import { Grid } from '../ui/Grid';",
      "export { x } from '../ui';",
      "import React from 'react';",
      "import { createRoot } from 'react-dom/client';",
      "import type { Cell } from 'src/ui/types';",
      "const lazy = import('../ui/lazy');",
      "import './side-effect';",
      "import { parse } from './parser';",
      "// import { ignored } from '../ui/comment';",
      "const s = 'react';",
    ].join('\n');
    expect(format(findViolations(fake, source))).toEqual([
      "src/engine/fake.ts: '../ui/Grid' (imports from src/ui)",
      "src/engine/fake.ts: '../ui' (imports from src/ui)",
      "src/engine/fake.ts: 'react' (imports React)",
      "src/engine/fake.ts: 'react-dom/client' (imports React)",
      "src/engine/fake.ts: 'src/ui/types' (imports from src/ui)",
      "src/engine/fake.ts: '../ui/lazy' (imports from src/ui)",
    ]);
  });
});
