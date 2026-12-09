import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const HOST = __dirname;
/** The engine's library: llama.cpp for Node. */
const LIBRARY = 'node-llama-cpp';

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

  // The host is its own bundle in its own process. What it shares with main are `protocol.ts` and
  // `turn-markers.ts`, which main imports from here: the host imports nothing of main's, of the contract's or
  // of the window UI's.
  it('imports only its own files, Node, Electron and the engine’s library', () => {
    for (const name of sources) {
      const outside = importsOf(name).filter(
        (module) =>
          !/^\.\/[\w-]+$/.test(module) &&
          !module.startsWith('node:') &&
          module !== 'electron' &&
          module !== LIBRARY,
      );
      expect(outside, name).toEqual([]);
    }
  });

  // And main takes those two files of the host's and no other: the messages between the two, and the markers
  // that a model's turns are written with. Both import nothing, so nothing of the host comes into main's bundle
  // with them.
  it('gives the main process its messages and its turn markers, and nothing else', () => {
    const shared = ['protocol', 'turn-markers'];
    const main = path.join(HOST, '..', 'main');
    const taken = new Set<string>();
    for (const entry of readdirSync(main, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) {
        continue;
      }
      const text = readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
      for (const match of text.matchAll(
        /(?:from\s+|import\(|require\()'([^']*\/ai-host\/[^']*)'/g,
      )) {
        taken.add(path.basename(match[1] ?? ''));
      }
    }
    expect([...taken].sort()).toEqual(shared);
    for (const name of shared) {
      expect(importsOf(`${name}.ts`), name).toEqual([]);
    }
  });

  // The library is native code that reads what pages send. One file knows how it is used, and that file takes
  // its types only: the entry loads it, when the engine starts, after its native files have been checked.
  it('meets the engine’s library in one file, and loads it only from the entry', () => {
    expect(sources.filter((name) => importsOf(name).includes(LIBRARY))).toEqual([
      'engine-llama.ts',
      'main.ts',
    ]);
    const engine = readFileSync(path.join(HOST, 'engine-llama.ts'), 'utf8');
    expect(engine.match(/^import (?!type )[^;]*'node-llama-cpp';/gm)).toBeNull();
    expect(engine.match(/(?<!typeof )import\('node-llama-cpp'\)/g)).toBeNull();
    const entry = readFileSync(path.join(HOST, 'main.ts'), 'utf8');
    expect(entry.match(/from 'node-llama-cpp'/g)).toBeNull();
    expect(entry.match(/import\('node-llama-cpp'\)/g)).toHaveLength(1);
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
