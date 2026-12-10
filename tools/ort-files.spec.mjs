// The pins of ONNX Runtime's two files (tools/ort-files.mjs): the installed package must be the pinned one, and
// a package of another version, a changed byte or a missing file must be refused. Copies go to a temporary folder.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isPinned, ORT, ORT_FOLDER, readOrtFiles } from './ort-files.mjs';

const made = [];
afterEach(() => {
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

/** A copy of the installed package's manifest and its two files, which `change` may then spoil. */
function copyOfPackage(change = () => undefined) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-ort-'));
  made.push(root);
  fs.copyFileSync(path.join(ORT_FOLDER, 'package.json'), path.join(root, 'package.json'));
  for (const pin of ORT.files) {
    const to = path.join(root, pin.from);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(ORT_FOLDER, pin.from), to, fs.constants.COPYFILE_FICLONE);
  }
  change(root);
  return root;
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

describe('ORT', () => {
  it('names the package’s script and binary under the names the reader’s view and main use', () => {
    expect(ORT.package).toBe('onnxruntime-web');
    expect(ORT.files.map((pin) => pin.as)).toEqual(['ort.js', 'ort.wasm']);
    for (const pin of ORT.files) {
      expect(pin.sha256, pin.as).toMatch(/^[0-9a-f]{64}$/);
      expect(Number.isSafeInteger(pin.bytes) && pin.bytes > 0, pin.as).toBe(true);
    }
  });

  it('pins the package that is installed, at the version package.json depends on', () => {
    const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    expect(manifest.devDependencies?.[ORT.package]).toBe(ORT.version);
    expect(manifest.dependencies?.[ORT.package]).toBeUndefined();
    const files = readOrtFiles();
    expect(files.map(({ pin }) => pin)).toEqual(ORT.files);
    for (const { pin, bytes } of files) {
      expect(bytes.length, pin.as).toBe(pin.bytes);
      expect(sha256(bytes), pin.as).toBe(pin.sha256);
    }
  });

  it('holds bytes to a pin by their size and their hash', () => {
    const pin = { from: 'x', as: 'x', bytes: 3, sha256: sha256(Buffer.from('abc')) };
    expect(isPinned(pin, Buffer.from('abc'))).toBe(true);
    expect(isPinned(pin, Buffer.from('abd'))).toBe(false);
    expect(isPinned(pin, Buffer.from('abcd'))).toBe(false);
    expect(isPinned({ ...pin, bytes: 4 }, Buffer.from('abc'))).toBe(false);
  });

  it('reads a copy that is the pinned package', () => {
    const files = readOrtFiles(copyOfPackage());
    expect(files.map(({ pin }) => pin.as)).toEqual(['ort.js', 'ort.wasm']);
  });

  it('refuses a package of another version, even with the pinned files', () => {
    const root = copyOfPackage((at) => {
      const file = path.join(at, 'package.json');
      const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
      fs.writeFileSync(file, JSON.stringify({ ...manifest, version: '1.31.2' }));
    });
    expect(() => readOrtFiles(root)).toThrow(/onnxruntime-web 1\.31\.2, and ORT .* pins 1\.31\.1/);
  });

  it('refuses a file with one byte changed, and one cut short', () => {
    for (const pin of ORT.files) {
      const flipped = copyOfPackage((at) => {
        const file = path.join(at, pin.from);
        const bytes = fs.readFileSync(file);
        bytes[bytes.length >> 1] ^= 1;
        fs.writeFileSync(file, bytes);
      });
      expect(() => readOrtFiles(flipped), pin.as).toThrow(
        `It is not the file Oriel ships as ${pin.as}`,
      );
      const cut = copyOfPackage((at) => {
        const file = path.join(at, pin.from);
        fs.writeFileSync(file, fs.readFileSync(file).subarray(1));
      });
      expect(() => readOrtFiles(cut), pin.as).toThrow(`is ${pin.bytes - 1} bytes`);
    }
  });

  it('refuses a package without one of the files, and a folder without the package', () => {
    const [script] = ORT.files;
    const root = copyOfPackage((at) => fs.rmSync(path.join(at, script.from)));
    expect(() => readOrtFiles(root)).toThrow(`${script.from} cannot be read`);
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-ort-'));
    made.push(empty);
    expect(() => readOrtFiles(empty)).toThrow('onnxruntime-web is not installed');
  });
});
