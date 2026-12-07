import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const HOST = __dirname;

const sources = readdirSync(HOST)
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'))
  .sort();

/** What a file imports, as written: `from '…'`, `import('…')` and `require('…')`. */
function importsOf(name: string): string[] {
  const text = readFileSync(path.join(HOST, name), 'utf8');
  return [...text.matchAll(/(?:from\s+|import\(|require\()'([^']+)'/g)].map(
    (match) => match[1] ?? '',
  );
}

describe('the AI host’s boundaries', () => {
  // The rules of the host (limits, the line, what a page may send) run without Electron, so that every one of
  // them is tested. Only the entry binds Electron's parts.
  it('keeps every file but the entry free of Electron', () => {
    for (const name of sources.filter((each) => each !== 'main.ts')) {
      expect(
        importsOf(name).filter((module) => module === 'electron' || module.startsWith('electron/')),
        name,
      ).toEqual([]);
    }
  });

  // The host is its own bundle in its own process. What it shares with main is `protocol.ts`, which main
  // imports from here: the host imports nothing of main's, of the contract's or of the window UI's.
  it('imports only its own files, Node and Electron', () => {
    for (const name of sources) {
      const outside = importsOf(name).filter(
        (module) =>
          !/^\.\/[\w-]+$/.test(module) && !module.startsWith('node:') && module !== 'electron',
      );
      expect(outside, name).toEqual([]);
    }
  });

  it('holds one class, in the file that meets Electron’s hook', () => {
    const withClass = sources.filter((name) =>
      /^\s*(?:export\s+)?(?:return\s+)?(?:abstract\s+)?class\s/m.test(
        readFileSync(path.join(HOST, name), 'utf8'),
      ),
    );
    expect(withClass).toEqual(['page-model.ts']);
  });

  it('has no constructor of its own', () => {
    for (const name of sources) {
      expect(/^\s*constructor\s*\(/m.test(readFileSync(path.join(HOST, name), 'utf8')), name).toBe(
        false,
      );
    }
  });
});
