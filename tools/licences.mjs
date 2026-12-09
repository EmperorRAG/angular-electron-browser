// The build's last step (`npm run build`): the list of everything Oriel is made of and ships with, each part with
// its licence's text, and a copy of Chromium's credits that a tab can show. The licences page shows them
// (oriel://licences); the main process reads the list as it would a stranger's file
// (electron/main/licences/licences.ts) and opens the credits in a tab of their own.
//
//   node tools/licences.mjs     writes dist/licences/licences.json, credits.html and credits.json
//
// The list has seven groups, in the contract's order (contract/licences.ts):
//
//   oriel        Oriel itself: LICENSE, with the name and the version of package.json.
//   platform     Electron: node_modules/electron/LICENSE, the npm package's own file. Chromium, Node.js and the
//                rest of what Electron is built from are in Chromium's credits, not in the list.
//   ui           Every package the window UI's build holds, as the Angular build lists them in
//                dist/browser/3rdpartylicenses.txt, with the version of each from its package.json.
//   design       The fonts that ship (design-system/tokens.json › type.fonts), each with its OFL file in
//                design-system/fonts, and Material Symbols, the icons.
//   engine       llama.cpp, node-llama-cpp and every package staged with it for this system
//                (tools/engine-packages.mjs), each with all of its own licence files. A package that is there
//                twice, nested in two places, is one part.
//   model        The models of the catalogue (electron/main/ai/catalogue.ts), which Oriel fetches when asked to.
//                tools/package.mjs adds the models that come with a package.
//   translation  What is in the package first, what Oriel fetches when asked to last. Bergamot, the translation
//                engine that Oriel keeps in vendor/bergamot/, then each part its binary is built from, by name, each
//                with its text from vendor/bergamot/licences/ (BERGAMOT below), then ONNX Runtime Web, which runs
//                the picture reader (ONNX_RUNTIME below). Then Bergamot's language files, and last the picture
//                readers of the catalogue (electron/main/translation/pictures/reader-catalogue.ts).
//
// A part whose text is not in its own files has it from tools/notices/, and NOTICES below pins each such part to
// the name and the version the notice was written for: an upgrade stops the build until someone has read the
// notice against the new version. Any other part without a licence text stops the build too. Code of others that
// Oriel keeps in its repository is pinned by its files: BERGAMOT pins Bergamot's two files by their size and
// SHA-256, and a file that is not the pinned one stops the build until someone has read its parts again. ONNX
// Runtime's texts are pinned to the files the build copies from its package: to the package's version, and to the
// SHA-256 of each file as ORT (tools/ort-files.mjs) pins it.
//
// Chromium's credits are Electron's dist/LICENSES.chromium.html, copied with three changes: `lang` on <html>, the
// two style sheets that load only in Chrome taken out, and one <style> that makes the document readable without
// them. Each thing changed must be there as expected, or the build stops: an Electron upgrade that changes the
// file is looked at, not passed on half changed. Electron's build for Windows ends the document's lines as
// Windows does, the others as Unix does: the copy has Unix's on every system, so the same document is looked
// for and written everywhere. Beside the copy goes its pin, credits.json: the copy's size and
// its SHA-256. The main process gives a tab the document only while it is the pinned one
// (electron/main/licences/credits.ts), and a package keeps the pin inside its archive and the document beside it
// (tools/package.mjs). Without Electron's binary (node_modules/electron/dist), as in CI's build job, the list is
// written without the credits and their pin, and the tool says so.
//
// Nothing is fetched: every text is on the disk. The same files give the same bytes: sorted, and no dates. The
// tool writes nothing at all when it fails, and exits 1 with `licences: …`.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ENGINE, ENGINE_BUILD, enginePackages } from './engine-packages.mjs';
import { ORT } from './ort-files.mjs';

/** Where the build's output goes, from the workspace. The main process looks there (electron/main/paths.ts). */
export const OUT = 'dist/licences';
export const LIST_FILE = 'licences.json';
export const CREDITS_FILE = 'credits.html';
/** What the credits must be for a tab to have them: `{ bytes, sha256 }` of the file beside it. */
export const CREDITS_PIN_FILE = 'credits.json';

/** The groups in the contract's order (LICENCE_GROUPS of contract/licences.ts: the spec holds them equal). */
export const GROUPS = ['oriel', 'platform', 'ui', 'design', 'engine', 'model', 'translation'];

/**
 * The most the main process reads (LICENCE_LIMITS of electron/main/licences/licences.ts, MAX_LICENCE_TEXT_LENGTH
 * of the contract and the size limit of electron/main/app/services.ts). The tool fails rather than write a list
 * the app would refuse.
 */
export const LIMITS = {
  entries: 1000,
  parts: 2000,
  name: 256,
  version: 128,
  licence: 256,
  text: 512 * 1024,
  bytes: 4 * 1024 * 1024,
};

/** A package's licence files, in the root of its folder: `LICENSE`, `license.md`, `LICENSE-MIT.txt`, `NOTICE`. */
export const LICENCE_FILE = /^(LICEN[CS]E|NOTICE|COPYING)([-_.][\w.-]*)?$/i;
/** Files an operating system drops into folders. They are nobody's licence. */
const OS_CLUTTER = new Set(['.DS_Store', 'Thumbs.db']);

/**
 * The parts whose licence text Oriel keeps itself, in tools/notices/, each pinned to what its notice was written
 * for. `pin` is one of:
 *
 * - `{ package, version }`: the package installed in node_modules must be that version. A package that brings
 *   licence files of its own needs no notice, and has none: the tool stops when it has both.
 * - `{ llamaCpp }`: the release of llama.cpp that node-llama-cpp builds (its llama/llama.cpp.info.json).
 * - `{ model, sha256 }`: the catalogue's model of that id, by the SHA-256 of its file.
 * - `{ reader, parts }`: the picture reader for that language (READER_CATALOGUE), by the id, the address and the
 *   SHA-256 of each of its files. The address names the repository and the commit the notice was written for, and
 *   the notice must name each address: another file, or the same one from elsewhere, is read again first.
 *
 * Every notice must be used: one for a part that is no longer there stops the build as well.
 */
export const NOTICES = [
  {
    group: 'design',
    name: 'Material Symbols',
    licence: 'Apache-2.0',
    file: 'material-symbols.txt',
    // The icons are drawn from this package's files (tools/icons.mjs).
    pin: { package: '@material-symbols/svg-400', version: '0.50.0' },
  },
  {
    group: 'engine',
    name: 'llama.cpp',
    licence: 'MIT',
    file: 'llama.cpp.txt',
    // The engine's native files are built from it, and bring no text.
    pin: { llamaCpp: 'v1.0.0' },
  },
  {
    group: 'engine',
    name: '@reflink/reflink',
    licence: 'MIT',
    file: 'reflink.txt',
    // It declares MIT, and brings no licence file.
    pin: { package: '@reflink/reflink', version: '0.1.19' },
  },
  {
    group: 'model',
    name: 'Gemma 4 E4B',
    licence: 'Apache-2.0',
    file: 'gemma.txt',
    pin: {
      model: 'gemma-4-e4b',
      sha256: '676c35070db6dbe52f93e9c864ee0fba4eddea94b9c875d9cb10daff453fbaee',
    },
  },
  {
    group: 'model',
    name: 'E4B Heretic',
    licence: 'Apache-2.0',
    // A copy of Gemma 4 E4B that igorls changed. The notice says what was changed and by whom, before the licence.
    file: 'gemma-heretic.txt',
    pin: {
      model: 'gemma-4-e4b-heretic',
      sha256: '53c0148162ad198784ddf49caa7b1f4497085429b86482143bf898daf4f80050',
    },
  },
  {
    group: 'model',
    name: 'Gemma 4 E2B',
    licence: 'Apache-2.0',
    file: 'gemma.txt',
    pin: {
      model: 'gemma-4-e2b',
      sha256: 'fa401b55b07ee70a54c6dae3903c783a6e65064312529ea57175cb5f8dec6634',
    },
  },
  {
    group: 'translation',
    name: 'Picture reader for Japanese',
    licence: 'Apache-2.0',
    // Three repositories on Hugging Face, each by the licence its card declares. The notice also names what
    // manga-ocr started from, by its configuration, and the licences those models' cards declare.
    file: 'picture-reader-ja.txt',
    pin: {
      reader: 'ja',
      parts: [
        {
          id: 'ja.detector',
          url: 'https://huggingface.co/ogkalu/comic-text-and-bubble-detector/resolve/16e8a622f91fabc6b5b65c96d32d1183f8843546/detector_int8.onnx',
          sha256: 'b5022ad46416b6fe4f88b0cc082cfd2ff5b1cfc624088c2f19879485493f5913',
        },
        {
          id: 'ja.encoder',
          url: 'https://huggingface.co/onnx-community/manga-ocr-base-ONNX/resolve/f9023406bb2f6b17df67bc4a327c56ecd20611f0/onnx/encoder_model_int8.onnx',
          sha256: 'ddd1af56963093795705fa38da6ce7e6567d1658e7c7359db7e13fcd37dbf279',
        },
        {
          id: 'ja.decoder',
          url: 'https://huggingface.co/onnx-community/manga-ocr-base-ONNX/resolve/f9023406bb2f6b17df67bc4a327c56ecd20611f0/onnx/decoder_model_int8.onnx',
          sha256: '2e7177d2b0a59f1c612b694ed70c13971bee765cc2b2bc7bc9376e4753652f27',
        },
        {
          id: 'ja.vocab',
          url: 'https://huggingface.co/kha-white/manga-ocr-base/resolve/aa6573bd10b0d446cbf622e29c3e084914df9741/vocab.txt',
          sha256: '344fbb6b8bf18c57839e924e2c9365434697e0227fac00b88bb4899b78aa594d',
        },
      ],
    },
  },
];

/** The picture readers Oriel fetches when asked to: `PICTURE_READERS`, read as the main process has them. */
export const READER_CATALOGUE = 'electron/main/translation/pictures/reader-catalogue.ts';

/**
 * ONNX Runtime Web, which runs the picture reader's models in the reader's page (electron/engines/reader-page.ts).
 * Oriel ships two of its package's files, which the build copies under the pins of ORT (tools/ort-files.mjs): its
 * script, which holds ONNX Runtime's JavaScript API and Emscripten's glue, and its WebAssembly binary.
 *
 * - `package`, `version`: what the texts were read for. ORT must copy from that package and version, and it must
 *   be the one installed.
 * - `files`: ORT's files, each by the SHA-256 it had when the texts were read. A new pin in ORT stops the build
 *   until someone has read the texts against the new files, and pinned them here as well.
 * - `notice`, `texts`: the package brings no licence file (and the build stops when it does), so its texts are in
 *   tools/notices/: the notice, which says what Oriel ships and where the texts come from, then ONNX Runtime's
 *   LICENSE and ThirdPartyNotices.txt as microsoft/onnxruntime has them at the release's tag, each under its name.
 */
export const ONNX_RUNTIME = {
  name: 'ONNX Runtime Web',
  package: 'onnxruntime-web',
  version: '1.31.1',
  licence: 'MIT',
  files: [
    { as: 'ort.js', sha256: '51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd' },
    { as: 'ort.wasm', sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d' },
  ],
  notice: 'onnxruntime.txt',
  texts: [
    { title: 'LICENSE', file: 'onnxruntime-license.txt' },
    { title: 'ThirdPartyNotices.txt', file: 'onnxruntime-third-party-notices.txt' },
  ],
};

/**
 * Bergamot, the translation engine (vendor/bergamot/README.md): Mozilla's script and binary, kept in the
 * repository as they were fetched, and the parts the binary is built from.
 *
 * - `files`: each of Mozilla's files by its size and SHA-256. This is the pin of a file kept in the repository,
 *   as `{ package, version }` is a package's: a new build of Bergamot stops the build until someone has read
 *   what it is built from again, put each part's text into `licences/` and pinned the new files here.
 * - `parts`: Bergamot itself first, then what is compiled into the binary and Emscripten's runtime in the
 *   script, each with its text in `licences/` as it was taken from the part's own repository (the README's
 *   table says from where). A part without its text stops the build, and so does a text without its part.
 * - `languageFiles`: what the engine translates with, one set for each pair of languages. They are not in the
 *   package: the main process fetches them from Mozilla when a person asks. Their notice is in tools/notices/,
 *   and the text of MPL 2.0 follows it in the list.
 *
 * The folder holds the pinned files, README.md and `licences/`, and nothing else.
 */
export const BERGAMOT = {
  folder: 'vendor/bergamot',
  readme: 'README.md',
  licences: 'licences',
  files: [
    {
      file: 'bergamot-translator.js',
      bytes: 100_187,
      sha256: 'faff1ef6285b0d26f01787776fd49299dfb756ecb9688aa990c250e66797b47d',
    },
    {
      file: 'bergamot-translator.wasm',
      bytes: 4_960_506,
      sha256: 'f38ef807636a7c994afedaab7ff8ffe0d590d21897f05139f747b80fd7bbe926',
    },
  ],
  parts: [
    { name: 'Bergamot', version: 'v0.6.0', licence: 'MPL-2.0', file: 'bergamot.txt' },
    { name: 'Abseil', version: '', licence: 'Apache-2.0', file: 'abseil.txt' },
    { name: 'CLI11', version: '', licence: 'BSD-3-Clause', file: 'cli11.txt' },
    { name: 'cnpy', version: '', licence: 'MIT', file: 'cnpy.txt' },
    {
      name: 'compiler-rt',
      version: '',
      licence: 'Apache-2.0 WITH LLVM-exception',
      file: 'compiler-rt.txt',
    },
    { name: 'Darts-clone', version: '', licence: 'BSD-3-Clause', file: 'darts-clone.txt' },
    { name: 'Eigen', version: '', licence: 'MPL-2.0', file: 'eigen.txt' },
    { name: 'Emscripten', version: '3.1.8', licence: 'MIT OR NCSA', file: 'emscripten.txt' },
    { name: 'fmt', version: '', licence: 'BSD-2-Clause', file: 'fmt.txt' },
    { name: 'half_float', version: '', licence: 'BSD-3-Clause', file: 'half-float.txt' },
    { name: 'intgemm', version: '', licence: 'MIT', file: 'intgemm.txt' },
    {
      name: 'libc++',
      version: '',
      licence: 'Apache-2.0 WITH LLVM-exception',
      file: 'libcxx.txt',
    },
    {
      name: 'libc++abi',
      version: '',
      licence: 'Apache-2.0 WITH LLVM-exception',
      file: 'libcxxabi.txt',
    },
    { name: 'Marian', version: '', licence: 'MIT', file: 'marian.txt' },
    { name: 'musl', version: '', licence: 'MIT', file: 'musl.txt' },
    { name: 'ONNX.js', version: '', licence: 'MIT', file: 'onnxjs.txt' },
    { name: 'Pathie', version: '', licence: 'BSD-2-Clause', file: 'pathie.txt' },
    { name: 'PHF', version: '', licence: 'MIT', file: 'phf.txt' },
    { name: 'Protocol Buffers', version: '', licence: 'BSD-3-Clause', file: 'protobuf-lite.txt' },
    { name: 'SentencePiece', version: '', licence: 'Apache-2.0', file: 'sentencepiece.txt' },
    { name: 'spdlog', version: '', licence: 'MIT', file: 'spdlog.txt' },
    { name: 'sse_mathfun', version: '', licence: 'Zlib', file: 'sse-mathfun.txt' },
    { name: 'yaml-cpp', version: '', licence: 'MIT', file: 'yaml-cpp.txt' },
  ],
  languageFiles: {
    name: 'Language files',
    licence: 'MPL-2.0',
    notice: 'bergamot-language-files.txt',
  },
};

/** What the Angular build writes between two packages in 3rdpartylicenses.txt, and how each package begins. */
const UI_SEPARATOR = `${'-'.repeat(80)}\n`;
const UI_BLOCK = /^Package: ([^\n]+)\nLicense: ([^\n]+)\n\n([\s\S]*)\n$/;

const list = (problems) => `\n- ${problems.join('\n- ')}`;

function fail(message) {
  throw new Error(message);
}

/** By name, then by version, as plain text compares: the same order on every system. */
const byName = (a, b) =>
  a.name < b.name
    ? -1
    : a.name > b.name
      ? 1
      : a.version < b.version
        ? -1
        : a.version > b.version
          ? 1
          : 0;

/**
 * A licence text as the page shows it: UTF-8 (a file that is not stops the build), without a byte order mark,
 * with plain line ends, without blank lines before it or white space after it. `''` for a file with no text.
 */
function asText(bytes, file) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail(`${file} is not UTF-8 text.`);
  }
  return text
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .trimEnd();
}

function readText(root, file) {
  const at = path.join(root, file);
  if (!fs.existsSync(at)) {
    fail(`${file} is not there.`);
  }
  return asText(fs.readFileSync(at), file);
}

function readJson(root, file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  } catch (error) {
    fail(`${file} cannot be read as JSON: ${error.message}`);
  }
}

/** What an installed package says of itself: its name, its version and its licence by name. */
function packageOf(root, folder) {
  const file = `${folder}/package.json`;
  const { name, version, license } = readJson(root, file);
  if (typeof name !== 'string' || typeof version !== 'string') {
    fail(`${file} names no package and version.`);
  }
  if (typeof license !== 'string' || license.trim() === '') {
    fail(`${file}: ${name} ${version} names no licence (its "license" is not a string).`);
  }
  return { name, version, licence: license };
}

/**
 * The text of the licence files in `folder` (its root, not below): one file's text as it is, several each under
 * its name. `''` when there is none, or none with text in it.
 */
export function licenceText(root, folder) {
  const names = fs
    .readdirSync(path.join(root, folder), { withFileTypes: true })
    .filter(
      (entry) => entry.isFile() && !OS_CLUTTER.has(entry.name) && LICENCE_FILE.test(entry.name),
    )
    .map((entry) => entry.name)
    .sort();
  const texts = names
    .map((name) => ({ name, text: readText(root, `${folder}/${name}`) }))
    .filter(({ text }) => text !== '');
  if (texts.length <= 1) {
    return texts[0]?.text ?? '';
  }
  return texts
    .map(({ name, text }) => `${name}\n${'-'.repeat(name.length)}\n\n${text}`)
    .join('\n\n\n');
}

/** Keeps track of which notices were used: each must be, once. */
function noticeBook(root, notices) {
  const used = new Set();
  return {
    /** The notice for a part of this group and name, or `undefined`. */
    find: (group, name) => notices.find((row) => row.group === group && row.name === name),
    /** The notice of the picture reader for this language, or `undefined`. */
    reader: (from) =>
      notices.find((row) => row.pin.reader !== undefined && row.pin.reader === from),
    /** Reads a notice's text and marks it used. */
    use(row) {
      if (used.has(row)) {
        fail(`tools/notices/${row.file} is given for ${row.name} twice.`);
      }
      used.add(row);
      const text = readText(root, `tools/notices/${row.file}`);
      if (!text) {
        fail(`tools/notices/${row.file} is empty.`);
      }
      return text;
    },
    unused: () => notices.filter((row) => !used.has(row)),
  };
}

/** The pinned version of a notice for a package must be the one installed. */
function checkPackagePin(row, found) {
  if (row.pin.package !== found.name || row.pin.version !== found.version) {
    fail(
      `tools/notices/${row.file} was written for ${row.pin.package} ${row.pin.version}, and ` +
        `${found.name} ${found.version} is installed. Read the notice against the new version, and pin it ` +
        'in NOTICES (tools/licences.mjs) once it is right for it.',
    );
  }
}

function orielPart(root) {
  const { productName, version, license } = readJson(root, 'package.json');
  if (
    typeof productName !== 'string' ||
    typeof version !== 'string' ||
    typeof license !== 'string'
  ) {
    fail('package.json has no productName, version and license.');
  }
  return [{ name: productName, version, licence: license, text: readText(root, 'LICENSE') }];
}

function platformParts(root) {
  const electron = packageOf(root, 'node_modules/electron');
  return [{ ...electron, name: 'Electron', text: readText(root, 'node_modules/electron/LICENSE') }];
}

/** The packages of the window UI's build, as the Angular build lists them, each with its version. */
function uiParts(root, notices) {
  const file = 'dist/browser/3rdpartylicenses.txt';
  if (!fs.existsSync(path.join(root, file))) {
    fail(`${file} is not there. Run \`ng build browser\` first: the production build writes it.`);
  }
  const content = asText(fs.readFileSync(path.join(root, file)), file);
  const blocks = `${content}\n`.split(UI_SEPARATOR).slice(1, -1);
  if (
    !`${content}\n`.startsWith(UI_SEPARATOR) ||
    !`${content}\n`.endsWith(UI_SEPARATOR) ||
    !blocks.length
  ) {
    fail(`${file} is not as the Angular build writes it: packages between lines of 80 dashes.`);
  }
  const seen = new Set();
  return blocks.map((block, index) => {
    const [, name, licenceJson, rawText] = UI_BLOCK.exec(block) ?? [];
    let licence;
    try {
      licence = JSON.parse(licenceJson ?? '');
    } catch {
      // Below.
    }
    if (!name || typeof licence !== 'string' || licence.trim() === '') {
      fail(
        `${file}: package ${index + 1} cannot be read (Package:, License: as a string, the text).`,
      );
    }
    if (seen.has(name)) {
      fail(`${file} lists ${name} twice: two versions, which the file does not tell apart.`);
    }
    seen.add(name);
    const found = packageOf(root, `node_modules/${name}`);
    if (found.name !== name) {
      fail(`node_modules/${name}/package.json names another package, ${found.name}.`);
    }
    const text = asText(Buffer.from(rawText), file);
    return {
      name,
      version: found.version,
      licence,
      text: text || noticeText(notices, 'ui', found),
    };
  });
}

/** A package's text from its notice, or a stop: the part has no licence text anywhere. */
function noticeText(notices, group, found) {
  const row = notices.find(group, found.name);
  if (!row) {
    fail(
      `${found.name} ${found.version} brings no licence text. Find its licence, and give it a notice in ` +
        'tools/notices/ and NOTICES (tools/licences.mjs) that says what is known of it.',
    );
  }
  checkPackagePin(row, found);
  return notices.use(row);
}

/** The fonts that ship, each with its OFL file, and the icons. */
function designParts(root, notices) {
  const tokens = readJson(root, 'design-system/tokens.json');
  const fonts = tokens?.type?.fonts;
  if (!Array.isArray(fonts) || !fonts.length) {
    fail('design-system/tokens.json names no fonts under type.fonts.');
  }
  const families = new Set();
  for (const font of fonts) {
    if (typeof font?.family !== 'string' || typeof font.file !== 'string') {
      fail('design-system/tokens.json › type.fonts has a font without a family and a file.');
    }
    if (!fs.existsSync(path.join(root, 'dist/browser', font.file))) {
      fail(
        `dist/browser/${font.file} is not there: ${font.family} does not ship as tokens.json says.`,
      );
    }
    families.add(font.family);
  }
  const parts = [...families].map((family) => {
    const file = `design-system/fonts/OFL-${family.replace(/\s+/g, '')}.txt`;
    const text = readText(root, file);
    if (!/SIL OPEN FONT LICENSE Version 1\.1/.test(text)) {
      fail(`${file} is not the SIL Open Font License, Version 1.1.`);
    }
    return { name: family, version: '', licence: 'OFL-1.1', text };
  });
  const icons = notices.find('design', 'Material Symbols');
  if (!icons) {
    fail('NOTICES has no notice for Material Symbols, the icons.');
  }
  const found = packageOf(root, `node_modules/${icons.pin.package}`);
  checkPackagePin(icons, found);
  if (found.licence !== icons.licence) {
    fail(`${found.name} is under ${found.licence}, and NOTICES says ${icons.licence}.`);
  }
  parts.push({
    name: icons.name,
    version: found.version,
    licence: icons.licence,
    text: notices.use(icons),
  });
  return parts.sort(byName);
}

/**
 * llama.cpp, node-llama-cpp and the packages it needs on this system, those in name order. One package installed
 * in two places is one part: both copies came from the registry under one hash, and must have one text.
 */
function engineParts(root, notices, engineBuild) {
  let packages;
  try {
    packages = enginePackages({ root, build: engineBuild });
  } catch (error) {
    fail(error.message);
  }
  const parts = new Map();
  for (const folder of packages) {
    const found = packageOf(root, folder);
    const own = licenceText(root, folder);
    if (own && notices.find('engine', found.name)) {
      fail(
        `${found.name} ${found.version} brings licence files of its own now. Remove its notice from ` +
          'tools/notices/ and NOTICES (tools/licences.mjs).',
      );
    }
    const key = `${found.name}@${found.version}`;
    const text =
      own || (parts.has(key) ? parts.get(key).text : noticeText(notices, 'engine', found));
    if (parts.has(key) && parts.get(key).text !== text) {
      fail(`${found.name} ${found.version} is installed twice, with two licence texts.`);
    }
    parts.set(key, { ...found, text });
  }
  const llama = notices.find('engine', 'llama.cpp');
  if (!llama) {
    fail('NOTICES has no notice for llama.cpp, which the engine is built from.');
  }
  const info = readJson(root, `${ENGINE}/llama/llama.cpp.info.json`);
  if (info?.llamaCppGithubRepo !== 'ggml-org/llama.cpp' || info.tag !== llama.pin.llamaCpp) {
    fail(
      `node-llama-cpp builds llama.cpp ${info?.tag} of ${info?.llamaCppGithubRepo}, and ` +
        `tools/notices/${llama.file} was written for ${llama.pin.llamaCpp}. Read it again from the new ` +
        'sources, and pin it in NOTICES (tools/licences.mjs).',
    );
  }
  const engine = parts.get(`node-llama-cpp@${readJson(root, `${ENGINE}/package.json`).version}`);
  if (!engine) {
    fail(`${ENGINE} is not among the packages the engine needs.`);
  }
  const rest = [...parts.values()].filter((part) => part !== engine).sort(byName);
  return [
    { name: llama.name, version: info.tag, licence: llama.licence, text: notices.use(llama) },
    engine,
    ...rest,
  ];
}

/** A list a module of the main process exports, read as the main process has it: `name` of `file`. */
async function listOf(root, file, name) {
  let bundled;
  try {
    bundled = await build({
      entryPoints: [path.join(root, file)],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'neutral',
      logLevel: 'silent',
    });
  } catch (error) {
    fail(`${file} cannot be read: ${error.message}`);
  }
  const code = Buffer.from(bundled.outputFiles[0].text).toString('base64');
  const list = (await import(`data:text/javascript;base64,${code}`))[name];
  if (!Array.isArray(list)) {
    fail(`${file} has no ${name}.`);
  }
  return list;
}

async function modelParts(root, notices) {
  const catalogue = await listOf(root, 'electron/main/ai/catalogue.ts', 'CATALOGUE');
  return catalogue.map((model) => {
    const row = notices.find('model', model.name);
    if (!row || row.pin.model !== model.id || row.pin.sha256 !== model.sha256) {
      fail(
        `the catalogue's ${model.name} (${model.id}, ${model.sha256}) has no notice pinned to its file. ` +
          'Read its licence, and give it a notice in tools/notices/ and NOTICES (tools/licences.mjs).',
      );
    }
    return { name: model.name, version: '', licence: row.licence, text: notices.use(row) };
  });
}

/** A file's size and the SHA-256 of its bytes, in hex. */
function filePin(root, file) {
  const bytes = fs.readFileSync(path.join(root, file));
  return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** The names in a folder, without what an operating system drops there, sorted; none when it is not there. */
function namesIn(root, folder) {
  const at = path.join(root, folder);
  return fs.existsSync(at)
    ? fs
        .readdirSync(at)
        .filter((name) => !OS_CLUTTER.has(name))
        .sort()
    : [];
}

/**
 * Bergamot, then the parts its binary is built from, by name (`parts`), and its language files (`languageFiles`),
 * which are not in the package. Stops when a file of the folder is not the pinned one, when the folder holds a
 * file that is not pinned, and when a part has no text or a text no part.
 */
function translationParts(root, bergamot) {
  const { folder, readme, licences, files, parts, languageFiles } = bergamot;
  const texts = `${folder}/${licences}`;
  const strangers = namesIn(root, folder).filter(
    (name) => name !== readme && name !== licences && !files.some((pin) => pin.file === name),
  );
  if (strangers.length) {
    fail(
      `${folder} holds files that BERGAMOT (tools/licences.mjs) does not pin: ${strangers.join(', ')}. ` +
        'Take them out, or pin them once what they are built from is listed.',
    );
  }
  for (const pin of files) {
    const file = `${folder}/${pin.file}`;
    if (!fs.existsSync(path.join(root, file))) {
      fail(`${file} is not there.`);
    }
    const found = filePin(root, file);
    if (found.bytes !== pin.bytes || found.sha256 !== pin.sha256) {
      fail(
        `${file} is not the pinned one: it has ${found.bytes} bytes and the SHA-256 ${found.sha256}, and ` +
          `BERGAMOT (tools/licences.mjs) pins ${pin.bytes} bytes and ${pin.sha256}. A new build of Bergamot ` +
          `is built from parts that must be read again: put each one's text into ${texts}/, and pin the new ` +
          `files in BERGAMOT once the list is right for them (${folder}/${readme}).`,
      );
    }
  }
  const orphans = namesIn(root, texts).filter((name) => !parts.some((part) => part.file === name));
  if (orphans.length) {
    fail(
      `${texts} holds texts of no part in BERGAMOT (tools/licences.mjs): ${orphans.join(', ')}.`,
    );
  }
  const [engine, ...rest] = parts.map(({ name, version, licence, file }) => {
    const at = `${texts}/${file}`;
    const text = fs.existsSync(path.join(root, at)) ? readText(root, at) : '';
    if (!text) {
      fail(`${name}, a part of Bergamot, has no licence text: ${at} is not there, or empty.`);
    }
    return { name, version, licence, text };
  });
  const notice = readText(root, `tools/notices/${languageFiles.notice}`);
  if (!notice) {
    fail(`tools/notices/${languageFiles.notice} is empty.`);
  }
  return {
    parts: [engine, ...rest.sort(byName)],
    languageFiles: {
      name: languageFiles.name,
      version: '',
      licence: languageFiles.licence,
      // The notice says what they are and where they come from; the licence's text follows, as Bergamot has it.
      text: `${notice}\n\n\n${engine.text}`,
    },
  };
}

/** A file's SHA-256 by the name it is copied as, one line each, sorted: how two lists of pins are compared. */
const pinLines = (files) =>
  (Array.isArray(files) ? files : [])
    .map((file) => `${file?.as} ${file?.sha256}`)
    .sort()
    .join('\n');

/**
 * ONNX Runtime Web, with its notice and the texts of its repository. Stops when ORT copies from another package
 * or version than the texts were read for, or pins another file; when the installed package is not that one; when
 * the package brings licence files of its own; and when a text is missing.
 */
function onnxRuntimeParts(root, onnx, ort) {
  const notice = `tools/notices/${onnx.notice}`;
  const read =
    "Read its texts again from microsoft/onnxruntime at the new release's tag, and pin them in ONNX_RUNTIME " +
    '(tools/licences.mjs) once they are right for it.';
  if (ort?.package !== onnx.package || ort.version !== onnx.version) {
    fail(
      `${notice} was written for ${onnx.package} ${onnx.version}, and ORT (tools/ort-files.mjs) copies the files ` +
        `of ${ort?.package} ${ort?.version}. ${read}`,
    );
  }
  if (pinLines(ort.files) !== pinLines(onnx.files)) {
    fail(
      `ORT (tools/ort-files.mjs) pins ${pinLines(ort.files).replaceAll('\n', ', ') || 'no files'}, and the ` +
        `texts of ${onnx.name} were read for ${pinLines(onnx.files).replaceAll('\n', ', ')}. ${read}`,
    );
  }
  const folder = `node_modules/${onnx.package}`;
  const found = packageOf(root, folder);
  if (found.name !== onnx.package || found.version !== onnx.version) {
    fail(
      `${notice} was written for ${onnx.package} ${onnx.version}, and ${found.name} ${found.version} is ` +
        `installed in ${folder}. ${read}`,
    );
  }
  if (found.licence !== onnx.licence) {
    fail(`${found.name} is under ${found.licence}, and ONNX_RUNTIME says ${onnx.licence}.`);
  }
  if (licenceText(root, folder)) {
    fail(
      `${found.name} ${found.version} brings licence files of its own now. List them, and take its texts out ` +
        'of tools/notices/ and ONNX_RUNTIME (tools/licences.mjs).',
    );
  }
  const own = (file) => {
    const text = readText(root, `tools/notices/${file}`);
    if (!text) {
      fail(`tools/notices/${file} is empty.`);
    }
    return text;
  };
  const texts = onnx.texts.map(
    ({ title, file }) => `${title}\n${'-'.repeat(title.length)}\n\n${own(file)}`,
  );
  return [
    {
      name: onnx.name,
      version: found.version,
      licence: onnx.licence,
      text: [own(onnx.notice), ...texts].join('\n\n\n'),
    },
  ];
}

/** A picture reader's files by their id, each with its address and SHA-256, one line each, sorted. */
const partLines = (parts) =>
  (Array.isArray(parts) ? parts : [])
    .map((part) => `${part?.id} ${part?.url} ${part?.sha256}`)
    .sort()
    .join('\n');

/**
 * The picture readers of the catalogue, each with its notice: one pinned to the reader's files, whose text names
 * the address of each.
 */
async function readerParts(root, notices) {
  const readers = await listOf(root, READER_CATALOGUE, 'PICTURE_READERS');
  return readers.map((reader) => {
    const row = notices.reader(reader?.from);
    if (!row || partLines(row.pin.parts) !== partLines(reader.parts)) {
      fail(
        `the picture reader for ${reader?.from} of ${READER_CATALOGUE} has no notice pinned to its files. Read ` +
          'the cards of their repositories, and give it a notice in tools/notices/ and NOTICES ' +
          '(tools/licences.mjs) that names each file by its address.',
      );
    }
    const text = notices.use(row);
    const unnamed = row.pin.parts.filter((part) => !text.includes(part.url));
    if (unnamed.length) {
      fail(
        `tools/notices/${row.file} does not name ${unnamed.map((part) => part.url).join(', ')}, which ` +
          'NOTICES (tools/licences.mjs) pins it to. Read it against those files.',
      );
    }
    return { name: row.name, version: '', licence: row.licence, text };
  });
}

/** Gives every part its id, `<group>-<n>` from 1, and holds the list to what the main process reads. */
export function finishList(groups) {
  const problems = [];
  let parts = 0;
  const finished = GROUPS.filter((id) => groups[id]?.length).map((id) => ({
    id,
    entries: groups[id].map(({ name, version, licence, text }, index) => {
      const entry = { id: `${id}-${index + 1}`, name, version, licence, text };
      for (const [field, least] of [
        ['name', 1],
        ['version', 0],
        ['licence', 1],
      ]) {
        const value = entry[field];
        if (
          typeof value !== 'string' ||
          value.length < least ||
          value.length > LIMITS[field] ||
          /[\u0000-\u001f\u007f-\u009f]/.test(value)
        ) {
          problems.push(
            `${name}: its ${field} is not one line of 1 to ${LIMITS[field]} characters`,
          );
        }
      }
      if (typeof text !== 'string' || text.length < 1 || text.length > LIMITS.text) {
        problems.push(`${name}: its text is not 1 to ${LIMITS.text} characters long`);
      }
      return entry;
    }),
  }));
  for (const group of finished) {
    parts += group.entries.length;
    if (group.entries.length > LIMITS.entries) {
      problems.push(`the group ${group.id} has more than ${LIMITS.entries} parts`);
    }
  }
  if (parts > LIMITS.parts) {
    problems.push(`the list has more than ${LIMITS.parts} parts`);
  }
  const json = `${JSON.stringify({ groups: finished }, null, 2)}\n`;
  if (Buffer.byteLength(json) > LIMITS.bytes) {
    problems.push(`the list is larger than ${LIMITS.bytes} bytes`);
  }
  if (problems.length) {
    fail(`the list is not one the app reads.${list(problems)}`);
  }
  return { groups: finished, parts, json };
}

// Chromium's credits, and what the copy changes in them.
const CREDITS_SOURCE = 'node_modules/electron/dist/LICENSES.chromium.html';
const HTML = '\n<html>\n';
const CHROME_SHEETS =
  '<link rel="stylesheet" href="chrome://resources/css/text_defaults.css">\n' +
  '<link rel="stylesheet" href="chrome://credits/credits.css">\n';
/** What the copy relies on being there, once: the title the tab shows, and the system's colours. */
const KEPT = [
  '<title>Credits</title>',
  '<meta name="color-scheme" content="light dark">',
  '<span class="page-title">Credits</span>',
];
const META = [
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width">',
  '<meta name="color-scheme" content="light dark">',
];
/** Each project's button that shows its licence in Chrome, and the one that shows them all: hidden in the copy. */
const PROJECT_LABEL = '<label class="show" tabindex="0">';
const ALL_LABEL = '<label class="show show-all" tabindex="0">';
const CHECKBOX = '<input type="checkbox" hidden>';
const PROJECT = '<div class="product">';
const LAYOUT_STYLE = 'style="clear:both; overflow:auto;"';
/** The elements the copy may hold: none that loads anything or runs anything. */
const ELEMENTS = new Set([
  'a',
  'body',
  'div',
  'head',
  'html',
  'input',
  'label',
  'meta',
  'pre',
  'span',
  'style',
  'title',
]);
/**
 * In place of Chrome's sheets: the buttons that do nothing without Chrome's script are hidden, every licence
 * shows, titles read as titles, and nothing is wider than the window, 320 pixels included. The colours are the
 * system's, by the document's own `color-scheme`.
 */
const STYLE = `<style>
  body { margin: 1rem; font: 1rem/1.5 system-ui, sans-serif; overflow-wrap: anywhere; }
  label.show { display: none; }
  .page-title { display: block; margin-block-end: 1rem; font-size: 2rem; font-weight: bold; }
  .open-sourced { margin-block-end: 2rem; }
  .product { margin-block: 2rem; }
  .product .title { display: block; font-size: 1.25rem; font-weight: bold; }
  .homepage { display: block; }
  pre { white-space: pre-wrap; font-size: 0.875rem; }
</style>
`;

const count = (text, part) => text.split(part).length - 1;

/**
 * The copy of Chromium's credits that Oriel shows, and how many projects they name. Fails when the document is
 * not exactly as expected, before or after the change. `source` is the document as Electron ships it, whose
 * lines end as its system ends them: the copy's end as Unix ends them.
 */
export function creditsCopy(source) {
  const html = source.replace(/\r\n?/g, '\n');
  const problems = [];
  const once = (part, what) => {
    const times = count(html, part);
    if (times !== 1) {
      problems.push(`${what} is there ${times} times, not once`);
    }
  };
  once(HTML, '<html> on a line of its own');
  once(CHROME_SHEETS, 'the two style sheets of chrome://, one after the other');
  KEPT.forEach((part) => once(part, part));
  const projects = count(html, PROJECT);
  const labels = count(html, '<label');
  if (
    count(html, ALL_LABEL) !== 1 ||
    count(html, PROJECT_LABEL) + 1 !== labels ||
    labels - 1 !== projects
  ) {
    problems.push(
      `the buttons are not one for each project and one for all of them (${labels} labels, ${projects} projects)`,
    );
  }
  if (count(html, '<input') !== count(html, CHECKBOX) || count(html, CHECKBOX) !== labels) {
    problems.push('the buttons do not each hold one hidden checkbox');
  }
  if (count(html, '<meta') !== META.length || !META.every((meta) => count(html, meta) === 1)) {
    problems.push(`the <meta> elements are not ${META.join(', ')}`);
  }
  if (count(html, 'style=') !== 1 || count(html, LAYOUT_STYLE) !== 1) {
    problems.push(`a style attribute other than ${LAYOUT_STYLE}`);
  }
  if (problems.length) {
    fail(`${CREDITS_SOURCE} is not the document tools/licences.mjs knows.${list(problems)}`);
  }
  const copy = html.replace(HTML, '\n<html lang="en">\n').replace(CHROME_SHEETS, STYLE);
  const elements = new Set(
    [...copy.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)/g)].map((match) => match[1].toLowerCase()),
  );
  const strangers = [...elements].filter((element) => !ELEMENTS.has(element)).sort();
  // A link to the web, or to nowhere: a few projects' "homepage" is a sentence, which the tab reads as a file
  // beside the credits, and a page may not open a file (electron/main/sessions/url-policy.ts).
  const schemes = [...copy.matchAll(/\shref="([a-zA-Z][a-zA-Z0-9+.-]*):/g)]
    .map((match) => match[1].toLowerCase())
    .filter((scheme) => scheme !== 'https' && scheme !== 'http');
  const found = [
    ...strangers.map((element) => `<${element}>`),
    ...new Set(schemes.map((scheme) => `a link to ${scheme}:`)),
    ...(copy.includes('chrome://') ? ['chrome://'] : []),
    ...(count(copy, '<style') !== 1 ? ['a <style> of its own'] : []),
  ];
  if (found.length) {
    fail(`the copy of ${CREDITS_SOURCE} would hold more than text and links: ${found.join(', ')}.`);
  }
  return { html: copy, projects };
}

/**
 * Everything the tool writes, collected from the workspace at `root`. `notices`, `engineBuild`, `bergamot`,
 * `onnxRuntime` and `ort` are for tests that use a workspace of their own.
 */
export async function collectLicences({
  root = '.',
  notices = NOTICES,
  engineBuild = ENGINE_BUILD,
  bergamot = BERGAMOT,
  onnxRuntime = ONNX_RUNTIME,
  ort = ORT,
} = {}) {
  const book = noticeBook(root, notices);
  const bergamotParts = translationParts(root, bergamot);
  const groups = {
    oriel: orielPart(root),
    platform: platformParts(root),
    ui: uiParts(root, book).sort(byName),
    design: designParts(root, book),
    engine: engineParts(root, book, engineBuild),
    model: await modelParts(root, book),
    // What is in the package first, what is fetched when asked for last.
    translation: [
      ...bergamotParts.parts,
      ...onnxRuntimeParts(root, onnxRuntime, ort),
      bergamotParts.languageFiles,
      ...(await readerParts(root, book)),
    ],
  };
  const unused = book.unused();
  if (unused.length) {
    fail(
      `NOTICES (tools/licences.mjs) has notices for parts that are not there: ` +
        `${unused.map((row) => row.name).join(', ')}. Take them out.`,
    );
  }
  const finished = finishList(groups);
  const binary = path.join(root, 'node_modules/electron/dist');
  let credits = null;
  if (fs.existsSync(binary)) {
    if (!fs.existsSync(path.join(root, CREDITS_SOURCE))) {
      fail(`${CREDITS_SOURCE} is not there, and Electron's binary is.`);
    }
    credits = creditsCopy(fs.readFileSync(path.join(root, CREDITS_SOURCE), 'utf8'));
  }
  return { ...finished, credits };
}

/**
 * The pin of a document: how many bytes it has, and their SHA-256 in hex. `readCreditsPin` of
 * electron/main/licences/credits.ts reads exactly this, and nothing with a field more.
 */
export function creditsPin(document) {
  return { bytes: document.length, sha256: createHash('sha256').update(document).digest('hex') };
}

/** A pin as its file holds it: one line. */
export const pinText = (pin) => `${JSON.stringify(pin)}\n`;

/** Writes what `collectLicences` gathered into `<root>/dist/licences/`, in place of what was there. */
export function writeLicences(root, { json, credits }) {
  const folder = path.join(root, OUT);
  // Tried again when the folder will not go: Finder may put a file of its own into a folder that is being emptied.
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, LIST_FILE), json);
  if (credits) {
    // The bytes that are written are the bytes that are pinned.
    const document = Buffer.from(credits.html, 'utf8');
    fs.writeFileSync(path.join(folder, CREDITS_FILE), document);
    fs.writeFileSync(path.join(folder, CREDITS_PIN_FILE), pinText(creditsPin(document)));
  }
}

/** The one line the tool ends with. */
export function summary({ groups, parts, credits }) {
  const listed = `Licences: ${parts} parts in ${groups.length} groups`;
  return credits
    ? `${listed}, and Chromium's credits (${credits.projects} projects).`
    : `${listed}, without Chromium's credits: Electron's binary is not installed (npx install-electron).`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = process.cwd();
  try {
    // Nothing is left of an earlier run when this one fails: the app then has no list rather than an old one.
    fs.rmSync(path.join(root, OUT), {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
    const result = await collectLicences({ root });
    writeLicences(root, result);
    console.log(summary(result));
  } catch (error) {
    console.error(`licences: ${error.message}`);
    process.exitCode = 1;
  }
}
