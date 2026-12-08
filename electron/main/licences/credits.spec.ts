import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import {
  createCredits,
  type CreditsFiles,
  MAX_CREDITS_BYTES,
  MAX_PIN_BYTES,
  readCreditsPin,
} from './credits';

const root = mkdtempSync(path.join(os.tmpdir(), 'oriel-credits-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const DOCUMENT = Buffer.from(
  '<!doctype html>\n<html lang="en">\n<title>Credits</title>\n<span class="title">Node.js</span>\n',
  'utf8',
);
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const PIN = { bytes: DOCUMENT.length, sha256: sha(DOCUMENT) };
const SAID =
  "Oriel: Chromium's credits are not the document this Oriel came with. They are not offered.";

/** A folder of its own for each test, with the pin inside it and the document one folder further in. */
let folder: string;
let files: CreditsFiles;
let count = 0;
/** What went to the error stream. The spy is made for each test: the tests' setup puts every mock back after one. */
let said: MockInstance<typeof console.error>;
beforeEach(() => {
  said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  folder = path.join(root, `run-${++count}`);
  mkdirSync(path.join(folder, 'beside'), { recursive: true });
  files = {
    pin: path.join(folder, 'credits.json'),
    document: path.join(folder, 'beside', 'credits.html'),
  };
});

/** Writes the two files: the pin as the build writes it, unless a test gives another, and the document. */
function write(
  document: Uint8Array | null = DOCUMENT,
  pin: string | null = JSON.stringify(PIN),
): void {
  if (pin !== null) {
    writeFileSync(files.pin, pin);
  }
  if (document !== null) {
    writeFileSync(files.document, document);
  }
}

/** Whether the credits are refused: no address, and the one line on the error stream, which names no file. */
function expectRefused(): void {
  const credits = createCredits(files);
  expect(credits.url()).toBeNull();
  expect(said.mock.calls).toEqual([[SAID]]);
}

describe('readCreditsPin', () => {
  it('reads a pin as the build writes one', () => {
    expect(readCreditsPin({ ...PIN })).toEqual(PIN);
    expect(readCreditsPin({ sha256: PIN.sha256, bytes: 1 })).toEqual({ ...PIN, bytes: 1 });
    expect(readCreditsPin({ ...PIN, bytes: MAX_CREDITS_BYTES })).toEqual({
      ...PIN,
      bytes: MAX_CREDITS_BYTES,
    });
  });

  it('gives back its own two fields and nothing a pin was made with', () => {
    const made = Object.assign(Object.create({ extra: 1 }) as object, PIN);
    expect(Object.keys(readCreditsPin(made) ?? {})).toEqual(['bytes', 'sha256']);
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a text', JSON.stringify(PIN)],
    ['a list', [PIN.bytes, PIN.sha256]],
    ['no fields', {}],
    ['no size', { sha256: PIN.sha256 }],
    ['no hash', { bytes: PIN.bytes }],
    ['a field more', { ...PIN, path: '/etc/passwd' }],
    ['another field in the place of one', { bytes: PIN.bytes, hash: PIN.sha256 }],
    ['a size in a text', { ...PIN, bytes: String(PIN.bytes) }],
    ['a size of nothing', { ...PIN, bytes: 0 }],
    ['a size below nothing', { ...PIN, bytes: -1 }],
    ['a size that is no whole number', { ...PIN, bytes: 10.5 }],
    ['a size that is no number', { ...PIN, bytes: Number.NaN }],
    ['a size without end', { ...PIN, bytes: Number.POSITIVE_INFINITY }],
    ['a size above what a document may have', { ...PIN, bytes: MAX_CREDITS_BYTES + 1 }],
    ['a hash that is no text', { ...PIN, sha256: 7 }],
    ['a hash that is too short', { ...PIN, sha256: PIN.sha256.slice(1) }],
    ['a hash that is too long', { ...PIN, sha256: `${PIN.sha256}0` }],
    ['a hash in capitals', { ...PIN, sha256: PIN.sha256.toUpperCase() }],
    ['a hash with a letter that is no hex', { ...PIN, sha256: `g${PIN.sha256.slice(1)}` }],
    ['a hash with a line after it', { ...PIN, sha256: `${PIN.sha256}\n` }],
  ])('refuses %s', (_name, value) => {
    expect(readCreditsPin(value)).toBeNull();
  });

  it('refuses a size that it has only from what the pin was made with', () => {
    const made = Object.assign(Object.create({ bytes: PIN.bytes }) as object, {
      sha256: PIN.sha256,
      other: 1,
    });
    expect(readCreditsPin(made)).toBeNull();
  });
});

describe('createCredits', () => {
  it('gives the address of the document that is the pinned one', () => {
    write();
    const credits = createCredits(files);

    expect(credits.url()).toBe(pathToFileURL(files.document).href);
    expect(credits.url()).toMatch(/^file:\/\/\/.+\/beside\/credits\.html$/);
    expect(said).not.toHaveBeenCalled();
  });

  it('takes a pin with a line break after it, as the build writes it', () => {
    write(DOCUMENT, `${JSON.stringify(PIN)}\n`);

    expect(createCredits(files).url()).toBe(pathToFileURL(files.document).href);
  });

  it('has no credits, and says nothing, where there is no pin', () => {
    // A build made without Electron's binary writes neither file.
    expect(createCredits(files).url()).toBeNull();
    // A document alone is nobody's pinned one.
    write(DOCUMENT, null);
    expect(createCredits(files).url()).toBeNull();
    expect(said).not.toHaveBeenCalled();
  });

  it('refuses a document with one byte changed', () => {
    const changed = Buffer.from(DOCUMENT);
    changed[changed.length - 2] = 0x21;
    write(changed);
    expectRefused();
  });

  it('refuses a document that is longer than the pinned one, whatever it begins with', () => {
    write(Buffer.concat([DOCUMENT, Buffer.from('<script>alert(1)</script>')]));
    expectRefused();
  });

  it('refuses a document that is shorter than the pinned one', () => {
    write(DOCUMENT.subarray(0, DOCUMENT.length - 1));
    expectRefused();
  });

  it('refuses when the document is not there', () => {
    write(null);
    expectRefused();
  });

  it('refuses a folder in the place of the document', () => {
    write(null);
    mkdirSync(files.document);
    expectRefused();
  });

  it.skipIf(process.platform === 'win32')(
    'refuses a link in the place of the document, though it leads to the pinned bytes',
    () => {
      write(null);
      const elsewhere = path.join(folder, 'elsewhere.html');
      writeFileSync(elsewhere, DOCUMENT);
      symlinkSync(elsewhere, files.document);
      expectRefused();
    },
  );

  it.skipIf(process.platform === 'win32')('refuses a link in the place of the pin', () => {
    write(DOCUMENT, null);
    const elsewhere = path.join(folder, 'elsewhere.json');
    writeFileSync(elsewhere, JSON.stringify(PIN));
    symlinkSync(elsewhere, files.pin);
    expectRefused();
  });

  it.each([
    ['is no JSON', '{ "bytes": '],
    ['is empty', ''],
    ['has a field more', JSON.stringify({ ...PIN, document: '/etc/passwd' })],
    ['has a hash that is none', JSON.stringify({ ...PIN, sha256: 'yes' })],
    ['has the size of another document', JSON.stringify({ ...PIN, bytes: PIN.bytes + 1 })],
    ['has the hash of another document', JSON.stringify({ ...PIN, sha256: sha(Buffer.from('x')) })],
    [
      'is longer than a pin is',
      `${JSON.stringify(PIN)}${' '.repeat(MAX_PIN_BYTES - JSON.stringify(PIN).length + 1)}`,
    ],
  ])('refuses the pinned document when the pin %s', (_name, pin) => {
    write(DOCUMENT, pin);
    expectRefused();
  });

  it('takes a pin that is as long as a pin may be', () => {
    const pin = JSON.stringify(PIN);
    write(DOCUMENT, `${pin}${' '.repeat(MAX_PIN_BYTES - pin.length)}`);

    expect(createCredits(files).url()).toBe(pathToFileURL(files.document).href);
  });

  it('looks at the document anew each time, and says only once that it is not the pinned one', () => {
    write();
    const credits = createCredits(files);
    expect(credits.url()).not.toBeNull();

    // Changed after it was found good: the next question finds it out.
    truncateSync(files.document, DOCUMENT.length - 1);
    expect(credits.url()).toBeNull();
    expect(credits.url()).toBeNull();
    expect(said.mock.calls).toEqual([[SAID]]);

    // And put back: it is the pinned one again.
    writeFileSync(files.document, DOCUMENT);
    expect(credits.url()).toBe(pathToFileURL(files.document).href);
    expect(said).toHaveBeenCalledTimes(1);
  });

  it('never says where a file is', () => {
    write(Buffer.from('not the credits'));
    expectRefused();
    expect(JSON.stringify(said.mock.calls)).not.toContain(folder);
  });
});
