import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { PICTURE_READERS } from './reader-catalogue';
import { readerCatalogue, readerCatalogueFrom } from './reader-source';

const root = mkdtempSync(path.join(os.tmpdir(), 'oriel-reader-source-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const ENDINGS: Readonly<Record<string, string>> = {
  detector: 'onnx',
  encoder: 'onnx',
  decoder: 'onnx',
  vocab: 'txt',
};

const READER = {
  from: 'ja',
  parts: ['detector', 'encoder', 'decoder', 'vocab'].map((kind) => ({
    kind,
    id: `ja.${kind}`,
    file: `ja.${kind}.${ENDINGS[kind] ?? 'x'}`,
    url: `http://127.0.0.1:4100/readers/good/ja.${kind}`,
    sizeBytes: 10,
    sha256: 'a'.repeat(64),
  })),
};

/** The tests' catalogue with the byte 0xff in the detector's address, where no UTF-8 text can have it. */
function notUtf8(): Uint8Array {
  const [detector, ...others] = READER.parts;
  const text = JSON.stringify([
    { ...READER, parts: [{ ...detector, url: `${detector?.url ?? ''}-@` }, ...others] },
  ]);
  const bytes = new TextEncoder().encode(text);
  bytes[text.indexOf('-@') + 1] = 0xff;
  return bytes;
}

function written(name: string, text: string | Uint8Array): string {
  const file = path.join(root, name);
  writeFileSync(file, text);
  return file;
}

describe('readerCatalogueFrom', () => {
  it('offers Oriel’s own readers when no catalogue is named', () => {
    expect(readerCatalogueFrom(undefined)).toEqual({ specs: PICTURE_READERS, test: false });
    expect(readerCatalogueFrom('')).toEqual({ specs: PICTURE_READERS, test: false });
  });

  it('reads the tests’ catalogue, whose addresses may be plain http to this computer', () => {
    const file = written('good.json', JSON.stringify([READER]));
    expect(readerCatalogueFrom(file)).toEqual({ specs: [READER], test: true });
    // At the most it may be.
    const padded = written('padded.json', JSON.stringify([READER]).padEnd(64 * 1024, ' '));
    expect(readerCatalogueFrom(padded)).toEqual({ specs: [READER], test: true });
  });

  it('offers no reader, never the real ones, for a catalogue that cannot be read', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cases = [
      path.join(root, 'missing.json'),
      written('not-json.json', '[{'),
      written('wrong.json', JSON.stringify([{ ...READER, from: 'JA' }])),
      written('large.json', JSON.stringify([READER]).padEnd(64 * 1024 + 1, ' ')),
      // Not UTF-8: a byte that begins no character, in an address that would be taken with a character
      // put in its place.
      written('not-utf8.json', notUtf8()),
      written('empty.json', ''),
      root,
    ];
    for (const file of cases) {
      expect(readerCatalogueFrom(file)).toEqual({ specs: [], test: true });
    }
    expect(errors).toHaveBeenCalledTimes(cases.length);
    expect(errors).toHaveBeenCalledWith(
      'Oriel: ORIEL_PICTURE_CATALOGUE names no catalogue that can be read. No picture reader is offered.',
    );
  });

  it.runIf(process.platform !== 'win32')(
    'reads a catalogue a link leads to, but waits for no pipe',
    () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const target = written('target.json', JSON.stringify([READER]));
      const link = path.join(root, 'link.json');
      symlinkSync(target, link);
      expect(readerCatalogueFrom(link)).toEqual({ specs: [READER], test: true });
      // A pipe nobody writes to: opening it to read would wait for ever.
      const pipe = path.join(root, 'pipe.json');
      execFileSync('mkfifo', [pipe]);
      expect(readerCatalogueFrom(pipe)).toEqual({ specs: [], test: true });
    },
  );
});

describe('readerCatalogue', () => {
  it('reads the variable in an unpackaged Oriel', () => {
    const file = written('env.json', JSON.stringify([READER]));
    vi.stubEnv('ORIEL_PICTURE_CATALOGUE', file);
    try {
      expect(readerCatalogue()).toEqual({ specs: [READER], test: true });
    } finally {
      vi.unstubAllEnvs();
    }
    vi.stubEnv('ORIEL_PICTURE_CATALOGUE', undefined);
    try {
      expect(readerCatalogue()).toEqual({ specs: PICTURE_READERS, test: false });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('ignores the variable in a packaged Oriel, and offers its own readers', () => {
    const file = written('packaged.json', JSON.stringify([READER]));
    vi.stubEnv('ORIEL_PICTURE_CATALOGUE', file);
    // Electron's answer, as a packaged app gives it (the stub has none of its own).
    const electron: { isPackaged?: boolean } = app;
    electron.isPackaged = true;
    try {
      expect(readerCatalogue()).toEqual({ specs: PICTURE_READERS, test: false });
    } finally {
      delete electron.isPackaged;
      vi.unstubAllEnvs();
    }
  });
});
