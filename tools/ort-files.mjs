// ONNX Runtime Web, which the picture reader runs on (electron/engines/reader-page.ts): the two files of the
// package that Oriel ships, each pinned by its size and SHA-256.
//
// The package is a development dependency, installed exactly at ORT.version as package-lock.json pins it. Oriel
// ships none of it as a package: the build copies these two files, untouched, beside the reader's page in
// dist/engines/ (tools/electron-build.mjs, `copyEngines`), and stops when one of them is not as pinned here.
//
// - `ort.js` is the package's bundle for WebAssembly alone, its glue inside: the reader's page imports it as a
//   module. Its last line names a source map that is not shipped, so tools/package.mjs takes it as a vendor's
//   file, held to its pin, and not as a bundle of Oriel's own.
// - `ort.wasm` is its binary. It is never served: main reads it (READER_BINARY_PATH in electron/main/paths.ts),
//   checks it and sends its bytes to the reader's view.
//
// A new version of the package stops the build here until someone has pinned its files again and read its
// licence texts again (tools/licences.mjs).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ORT = {
  package: 'onnxruntime-web',
  version: '1.31.1',
  files: [
    {
      from: 'dist/ort.wasm.bundle.min.mjs',
      as: 'ort.js',
      bytes: 77_024,
      sha256: '51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd',
    },
    {
      from: 'dist/ort-wasm-simd-threaded.wasm',
      as: 'ort.wasm',
      bytes: 14_848_852,
      sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
    },
  ],
};

/** Where the installed package lies, from the workspace's root. */
export const ORT_FOLDER = `node_modules/${ORT.package}`;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Whether these bytes are the file `pin` names, byte for byte. */
export const isPinned = (pin, bytes) => bytes.length === pin.bytes && sha256(bytes) === pin.sha256;

/**
 * Reads the package's two files from `folder` and returns each with its pin: `[{ pin, bytes }]`. Throws, with
 * what is wrong in words, when the package is not ORT.version or a file is not the one its pin names.
 */
export function readOrtFiles(folder = ORT_FOLDER) {
  let version;
  try {
    ({ version } = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')));
  } catch (error) {
    throw new Error(
      `${folder}/package.json cannot be read: ${ORT.package} is not installed. Run \`npm ci\`. ` +
        `(${error instanceof Error ? error.message : String(error)})`,
    );
  }
  if (version !== ORT.version) {
    throw new Error(
      `${folder} is ${ORT.package} ${String(version)}, and ORT (tools/ort-files.mjs) pins ${ORT.version}. ` +
        'Pin the new version’s files there once its licence texts have been read again (tools/licences.mjs).',
    );
  }
  return ORT.files.map((pin) => {
    let bytes;
    try {
      bytes = fs.readFileSync(path.join(folder, pin.from));
    } catch (error) {
      throw new Error(
        `${folder}/${pin.from} cannot be read, and Oriel ships it as ${pin.as}. Run \`npm ci\`. ` +
          `(${error instanceof Error ? error.message : String(error)})`,
      );
    }
    if (!isPinned(pin, bytes)) {
      throw new Error(
        `${folder}/${pin.from} is ${bytes.length} bytes and ${sha256(bytes)}, and ORT (tools/ort-files.mjs) ` +
          `pins ${pin.bytes} bytes and ${pin.sha256}. It is not the file Oriel ships as ${pin.as}.`,
      );
    }
    return { pin, bytes };
  });
}
