import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { LANGUAGE_PAIRS } from './language-catalogue';
import { catalogueFrom, languageCatalogue } from './language-source';

const root = mkdtempSync(path.join(os.tmpdir(), 'oriel-language-source-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const PAIR = {
  from: 'de',
  to: 'en',
  parts: ['model', 'lex', 'vocab'].map((kind) => ({
    kind,
    id: `de-en.${kind}`,
    url: `http://127.0.0.1:4100/packs/good/de-en.${kind}.zst`,
    sizeBytes: 10,
    sha256: 'a'.repeat(64),
    rawBytes: 20,
    rawSha256: 'b'.repeat(64),
  })),
};

function written(name: string, text: string): string {
  const file = path.join(root, name);
  writeFileSync(file, text);
  return file;
}

describe('catalogueFrom', () => {
  it('offers Oriel’s own pairs when no catalogue is named', () => {
    expect(catalogueFrom(undefined)).toEqual({ pairs: LANGUAGE_PAIRS, test: false });
    expect(catalogueFrom('')).toEqual({ pairs: LANGUAGE_PAIRS, test: false });
  });

  it('reads the tests’ catalogue, whose addresses may be plain http to this computer', () => {
    const file = written('good.json', JSON.stringify([PAIR]));
    expect(catalogueFrom(file)).toEqual({ pairs: [PAIR], test: true });
  });

  it('offers no pair, never the real ones, for a catalogue that cannot be read', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const file of [
      path.join(root, 'missing.json'),
      written('not-json.json', '[{'),
      written('wrong.json', JSON.stringify([{ ...PAIR, from: 'DE' }])),
      written('large.json', JSON.stringify([PAIR]) + ' '.repeat(64 * 1024)),
      root,
    ]) {
      expect(catalogueFrom(file)).toEqual({ pairs: [], test: true });
    }
    expect(errors).toHaveBeenCalledTimes(5);
  });
});

describe('languageCatalogue', () => {
  it('reads the variable in an unpackaged Oriel', () => {
    const file = written('env.json', JSON.stringify([PAIR]));
    vi.stubEnv('ORIEL_TRANSLATION_CATALOGUE', file);
    try {
      expect(languageCatalogue()).toEqual({ pairs: [PAIR], test: true });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(languageCatalogue()).toEqual({ pairs: LANGUAGE_PAIRS, test: false });
  });

  it('ignores the variable in a packaged Oriel, and offers its own pairs', () => {
    const file = written('packaged.json', JSON.stringify([PAIR]));
    vi.stubEnv('ORIEL_TRANSLATION_CATALOGUE', file);
    // Electron's answer, as a packaged app gives it (the stub has none of its own).
    const electron: { isPackaged?: boolean } = app;
    electron.isPackaged = true;
    try {
      expect(languageCatalogue()).toEqual({ pairs: LANGUAGE_PAIRS, test: false });
    } finally {
      delete electron.isPackaged;
      vi.unstubAllEnvs();
    }
  });
});
