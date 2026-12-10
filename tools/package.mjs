// Packages the production build as a desktop app for this platform and architecture, hardens it and starts it
// once: release/Oriel-<platform>-<arch>/ (Oriel.app on macOS, Oriel.exe on Windows, Oriel on Linux).
//
//   npm run build && node tools/package.mjs    build, package, check, then start the packaged app once
//   node tools/package.mjs --no-smoke          the same without the start (Linux without a display)
//   node tools/package.mjs --models <folder>   with language models that come with the app, ready without a
//                                              download (see "Models" below)
//
//   1. Stages dist/app/: the five Electron bundles, the window UI, the translation engine's view and the picture
//      reader's (dist/engines/: each view's page and Oriel's script for it, Mozilla's two files of Bergamot, held
//      to the pins of BERGAMOT in tools/licences.mjs, and ONNX Runtime's two, held to the pins of ORT in
//      tools/ort-files.mjs), the extension host (dist/extension-host/: its page, its script and the runtime its
//      page starts as a module worker), the built-in extensions with the build's index that pins each of their
//      files (dist/extensions/), and a generated package.json. main.js and the two preloads require only
//      `electron`; page-script.js is a text that main reads and runs in a page. The AI host loads one library,
//      `node-llama-cpp` (llama.cpp), so the packages that library needs to run are staged under node_modules,
//      as package-lock.json names them, with the native files of this system only. Each must be a folder of its
//      own in node_modules that came from the npm registry under a hash: a link, or a package from anywhere
//      else, stops the packaging. A list of the native files, each with its SHA-256, is written beside the host
//      (electron/ai-native.json), and the licences of llama.cpp go in as licences/llama.cpp.txt. The build's
//      list of licences (tools/licences.mjs) goes in as licences/licences.json: it must name the engine's
//      packages that are staged, and with --models it names the models that come with the package as well.
//      Beside it goes the pin of Chromium's credits (licences/credits.json): the size and the SHA-256 of the
//      build's copy of them.
//   2. Stops if a staged file contains zone.js or the mock bridge, is a source map, or is native code that is
//      not the engine's, if one of Oriel's own files links a source map, if a bundle or a file of the two
//      views is missing or their folder has one more, and if Mozilla's two files or ONNX Runtime's two are not
//      the ones BERGAMOT and ORT pin. ONNX Runtime's script names a source map on its last line, which is not
//      shipped: it is a vendor's file, held to its pin, not one of Oriel's own. The extension host's three files
//      and the built-ins are Oriel's own, held to every rule above: the host's folder holds its files and nothing
//      else, the index must be one the app reads and name exactly the built-ins whose sources are in extensions/
//      (none of the tests'), and each built-in's folder holds exactly the files the index names, as the bytes it
//      pins by size and SHA-256. Nothing of the bridge (dist/bridge/) is staged: it runs beside the browser, in
//      Node, from the repository.
//   3. Packages dist/app/ as an asar archive with @electron/packager, from the Electron zip that
//      `npx install-electron` cached. The engine's native files are kept beside the archive
//      (app.asar.unpacked): nothing native can be loaded from inside one. Checks that the archive holds the
//      staged files and nothing else, that only those native files lie outside it, and that nothing native
//      lies inside it. The views' files all stay inside it: the two binaries are WebAssembly, which main reads
//      and each view's sandbox runs, not native code. Chromium's credits go beside the archive, in
//      <resources>/licences: a tab loads no file from inside one.
//   4. Flips the Electron fuses (https://www.electronjs.org/docs/latest/tutorial/fuses), signs ad hoc on macOS,
//      reads the fuses and the signature back, and checks that the native files are still the listed ones and
//      the credits still the pinned document.
//   5. Starts the packaged app with ORIEL_SMOKE=1 on a throwaway profile, waits for the UI's first render and
//      for the AI host to load the engine's native files, hears what the app made of the models it was
//      given, how many parts its list of licences holds, and that a tab loaded Chromium's credits from beside
//      the archive. Then it hears that the translation engine started from the archive (its binary held to
//      its pin, its view's preload, page and scripts), and how large the page script was that main read there;
//      last, that the picture reader started from there too (ONNX Runtime's binary held to its pin, the
//      reader's view, page and both scripts, and ONNX Runtime's self-test); and last, that the built-in Claude
//      extension's host started from there (its files held to the index's pins, the host's view in its own
//      session, its page, its runtime and the extension's script, and the worker's `ready`). A start that failed
//      says at which step and how long each step took until then. The app gives up after 180 seconds, and this
//      script ends it after 210.
//
// Models. `--models <folder>` names a folder with the .gguf files and a `models.json` that lists them: for each,
// `id`, `name`, `publisher`, `licence`, `file`, `minMemoryBytes`, `format` (how its conversations are written:
// `gemma4`, `chatml` or `plain`) and `contextTokens`. An entry may also say `pick` (`chosen`: the model is the
// person's alone to choose in Settings, and Oriel never takes it by itself; `auto`, which is the same as saying
// nothing: Oriel may) and `note` (a sentence or two that Settings shows with the model: what a person should
// know of it before they choose it). Their sizes and SHA-256s are measured here and written into the archive
// (electron/ai-models.json); the files go beside it, in <resources>/models, with any LICENSE, NOTICE or COPYING
// file of the folder. A computer with room for one of them is offered it before any model it would have to
// fetch, and the app hashes the file before the engine reads it. Shipping a model is distributing it: its
// licence says what has to go with it.
//
// Electron checks the archive against a hash kept in the app, on macOS and Windows. What lies beside the
// archive is outside that check, which is why the host holds the native files to the list inside it before
// it loads one (electron/ai-host/native-check.ts), and the main process holds Chromium's credits to the pin
// inside it before a tab is given them (electron/main/licences/credits.ts). On Linux Electron checks neither.
//
// Nothing here signs with an identity, notarises or uploads: the result is for testing, not for release.
// Exits 1 on any failure.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {
  flipFuses,
  FuseState,
  FuseV1Options,
  FuseVersion,
  getCurrentFuseWire,
} from '@electron/fuses';
import { packager } from '@electron/packager';
import { ICO_PNG_SIZE, isPng, PNG_SIZE, readIco } from './app-icon.mjs';
import { ENGINE, ENGINE_BUILD, ENGINE_BUILDS, enginePackages } from './engine-packages.mjs';
import { BERGAMOT, creditsPin, finishList, licenceText, NOTICES, pinText } from './licences.mjs';
import { isPinned, ORT } from './ort-files.mjs';

const require = createRequire(import.meta.url);

/** Where the script was started: a folder named on the command line is found from here. */
const STARTED_IN = process.cwd();
// Every other path below is relative to the workspace root, wherever the script is started from.
process.chdir(path.resolve(import.meta.dirname, '..'));

const UI_BUILD = 'dist/browser';
const ELECTRON_BUILD = 'dist/electron';
/**
 * Beside main.js: the window UI's preload, the AI host, the engine view's preload (ENGINE_PRELOAD_PATH in
 * electron/main/paths.ts) and the page script, whose text main reads (PAGE_SCRIPT_PATH).
 */
const BUNDLES = ['main.js', 'preload.js', 'ai-host.js', 'engine-preload.js', 'page-script.js'];
/** The page script, as it lies in the archive: the smoke start says how large main found it. */
const PAGE_SCRIPT = 'electron/page-script.js';
/**
 * The translation engine's view and the picture reader's, which the app serves at oriel://engines/ and
 * oriel://reader/ from ENGINES_ROOT (electron/main/paths.ts), beside the UI build: exactly these eight files,
 * inside the archive, where Electron's check covers them. The engine's page and Oriel's script for it, then
 * Mozilla's script and binary; the reader's page and Oriel's script for it, then ONNX Runtime's script and
 * binary. Mozilla's two and ONNX Runtime's two are not Oriel's bundles: they ship as they lie in
 * vendor/bergamot/ and in the package onnxruntime-web, and the pins of BERGAMOT and ORT hold them to that byte
 * for byte. Neither binary is served: main reads each (ENGINE_BINARY_PATH, READER_BINARY_PATH) and sends its
 * bytes to its view.
 */
const ENGINES_BUILD = 'dist/engines';
const ENGINES_STAGED = 'engines';
const ENGINE_VIEW_FILES = [
  'engine.html',
  'engine.js',
  ...BERGAMOT.files.map((pin) => pin.file),
  'reader.html',
  'reader.js',
  ...ORT.files.map((pin) => pin.as),
];
/**
 * The views' files that are a vendor's, as staged: they ship untouched, held to their pins, and the rules for
 * Oriel's own bundles do not read them. ONNX Runtime's script ends by naming a source map that is not shipped.
 */
const VENDOR_FILES = new Set(ORT.files.map((pin) => `${ENGINES_STAGED}/${pin.as}`));
/**
 * The extension host, which the app serves at oriel://ext-host/ from EXTENSION_HOST_ROOT (electron/main/paths.ts),
 * beside the UI build: exactly these three files, inside the archive, where Electron's check covers them. Its
 * page, the one classic script of that page, and the runtime its page starts as a module worker, which builds
 * `oriel` and imports the extension's script. An extension's own files are never served from here: the app serves
 * them from the bytes it held to their pins when the host started.
 */
const EXTENSION_HOST_BUILD = 'dist/extension-host';
const EXTENSION_HOST_STAGED = 'extension-host';
const EXTENSION_HOST_FILES = ['host.html', 'host.js', 'runtime.js'];
/**
 * The extensions built into Oriel (BUILT_IN_EXTENSIONS_ROOT), each in a folder of its own with its manifest and
 * the scripts it names, and the build's index of them (BUILT_IN_INDEX), which pins every file of every built-in by
 * its size and SHA-256 (`writeBuiltIns` in tools/electron-build.mjs). All of it lies inside the archive: the app
 * holds each file to the index's pin before a host is given it, and never hashes a built-in at first use.
 */
const BUILT_INS_BUILD = 'dist/extensions';
const BUILT_INS_STAGED = 'extensions';
const BUILT_IN_INDEX = 'index.json';
/**
 * Where the built-ins' sources lie: a folder of it that holds a `manifest.json` is one. The index must name these
 * and no other, so that no extension of the tests (e2e/fixtures/extensions/) can ever ride into a package.
 */
const BUILT_INS_SOURCE = 'extensions';
/**
 * The index as the app reads it (`readBuiltInIndex` in electron/main/extensions/built-ins.ts, `readPinnedFiles`
 * in extensions-document.ts): its bytes, its extensions, each one's files (its manifest and 32 scripts at most),
 * the bytes of a manifest and of a script, and the bytes of an extension's scripts together, to which its
 * manifest's limit is added. An id and a file's name are the app's patterns too. These are copies, and nothing
 * but these words ties them to the app: a change to any of the three sources changes them here in the same
 * commit. `INDEX_BYTES` and `MAX_BUILT_INS` are built-ins.ts's; `files`, `manifestBytes`, `fileBytes` and
 * `totalBytes` are MANIFEST_LIMITS in electron/main/extensions/manifest.ts (`files` there is 32, the scripts,
 * and here 33, with the manifest); EXTENSION_FILE is its FILE_NAME; EXTENSION_ID is contract/extensions.ts's.
 */
const BUILT_IN_LIMITS = {
  indexBytes: 64 * 1024,
  extensions: 16,
  files: 33,
  manifestBytes: 64 * 1024,
  fileBytes: 1024 * 1024,
  totalBytes: 4 * 1024 * 1024,
};
const EXTENSION_ID = /^[a-z][a-z0-9-]{1,31}$/;
const EXTENSION_FILE = /^[a-z0-9][a-z0-9_-]{0,58}\.js$/;
const MANIFEST_FILE = 'manifest.json';
/**
 * The bridge: two programs for Node that an agent starts beside the browser (dist/bridge/). They are never
 * packaged: they need Node, and they run from the repository.
 */
const BRIDGE_STAGED = 'bridge/';
const BRIDGE_PROGRAMS = ['oriel-mcp.mjs', 'oriel-agent.mjs'];
const STAGE = 'dist/app';
const OUT = 'release';

/** The native files, which stay outside the archive. The host's check looks under ENGINE_BUILDS for them. */
const NATIVE_FILES = '**/node_modules/@node-llama-cpp/*/bins/**';
const isNative = (file) => /^node_modules\/@node-llama-cpp\/[^/]+\/bins\//.test(file);
/** The list of them inside the archive: electron/ai-host/native-check.ts reads it there. */
const NATIVE_LIST = 'electron/ai-native.json';
/**
 * The licences of what those native files are built from, llama.cpp and the code it compiles in, and where
 * the text goes in the app. Each staged package brings its own licence file; the native files bring none.
 */
const ENGINE_NOTICE = ['tools/notices/llama.cpp.txt', 'licences/llama.cpp.txt'];
/**
 * What the build wrote about the licences (tools/licences.mjs), and where it goes in the app. The list and the
 * pin of Chromium's credits go inside the archive, where electron/main/paths.ts looks for them and Electron's
 * check of the archive covers them.
 */
const LICENCES = {
  folder: 'dist/licences',
  staged: 'licences',
  list: 'licences.json',
  pin: 'credits.json',
};
/**
 * Chromium's credits themselves, and the folder they go to beside the archive (<resources>/licences): a tab
 * loads no file from inside an archive. The app gives a tab the file only while it is the pinned one
 * (electron/main/licences/credits.ts).
 */
const CREDITS = 'credits.html';
const CREDITS_FOLDER = 'licences';
/** The parts of the engine that are no package: the list names them, and nothing is staged for them. */
const ENGINE_NOT_PACKAGES = NOTICES.filter((row) => row.group === 'engine' && !row.pin.package).map(
  (row) => row.name,
);
/**
 * What is not staged of an installed package: source maps and type declarations, which nothing loads; lock
 * files and compiled objects, which @electron/packager leaves out by itself; and llama.cpp's own sources
 * (35 MB), which are there to build the engine from. A packaged Oriel never builds.
 */
const NOT_STAGED = new RegExp(
  [
    '\\.map$',
    '\\.d\\.[cm]?ts$',
    '/(package-lock\\.json|yarn\\.lock)$',
    '\\.o(bj)?$',
    '^node_modules/node-llama-cpp/llama/gitRelease\\.bundle$',
  ].join('|'),
);
/** How native code begins: ELF, Mach-O (either byte order and width, one system or several) and Windows' MZ. */
const NATIVE_MAGIC = /^(7f454c46|feedfac[ef]|c[ef]faedfe|cafebab[ef]|4d5a)/;
const NATIVE_NAME = /\.(node|dylib|so|dll|exe)$/;

/**
 * The one line of the library that is changed, on Linux only. Before the library loads a native file there, it
 * tests it in a child process (`testBindingBinary`). The child is this app started as Node, which the RunAsNode
 * fuse forbids, so in a packaged Oriel the test fails and the library finds no engine at all
 * (https://github.com/withcatai/node-llama-cpp/issues/698). The line skips that test in a utility process,
 * which is where Oriel runs the engine: a native file that cannot run there ends that process, and the
 * supervisor in the main process knows what to make of a host that dies.
 *
 * Both hashes are pinned. Another version of the library stops the packaging here until somebody has looked
 * at this function again, and at whether it still needs the line.
 */
const ENGINE_PATCH = {
  file: `${ENGINE}/dist/bindings/getLlama.js`,
  sha256: '125851f9a670422542359e3e4e255f4985f85725d86d98b85b1a825211ad5e02',
  after:
    'function getShouldTestBinaryBeforeLoading({ isPrebuiltBinary, platform, platformInfo, buildMetadata }) {\n',
  line: '    if (process.type === "utility")\n        return false;\n',
  patched: 'b1cf5398a35d6c64c407de00c091088d7aa47d476a6adf84f2f94284860cd694',
};

/** What a models folder says of its models, and the fields each entry has: no more, no fewer. */
const MODELS_MANIFEST = 'models.json';
const MODEL_FIELDS = [
  'id',
  'name',
  'publisher',
  'licence',
  'file',
  'minMemoryBytes',
  'format',
  'contextTokens',
];
/** What an entry may say besides, and need not: who may pick the model, and what a person should know of it. */
const MODEL_OPTIONAL_FIELDS = ['pick', 'note'];
/** The formats the engine can write a conversation in: CHAT_FORMATS of electron/main/ai/catalogue.ts. */
const CHAT_FORMATS = ['gemma4', 'chatml', 'plain'];
/** Who may make a model the computer's own: MODEL_PICKS of electron/main/ai/catalogue.ts. */
const MODEL_PICKS = ['auto', 'chosen'];
/** The longest note: MAX_NOTE_LENGTH of electron/main/ai/catalogue.ts. */
const MAX_NOTE_LENGTH = 400;
const MAX_MODELS = 16;
/** The list of the models inside the archive: the app reads it there (electron/main/paths.ts). */
const MODELS_LIST = 'electron/ai-models.json';
/** Where their files go, beside the archive: gigabytes do not belong in one. */
const MODELS_FOLDER = 'models';
/** A licence or a notice in the models folder goes with the models. */
const NOTICE_NAME = /^(LICEN[CS]E|NOTICE|COPYING)([-_.][\w.-]*)?$/i;

const PRODUCT_NAME = 'Oriel';
/**
 * Oriel's id to macOS, under the address of the repository's owner on GitHub. The profile folder goes by the
 * product's name, not by this id.
 */
const BUNDLE_ID = 'io.github.emperorrag.oriel';
// A placeholder: the owner replaces it before the first real release.
const COMPANY_NAME = 'Oriel';
/** Where Finder files a web browser; Safari declares the same category. */
const MAC_CATEGORY = 'public.app-category.productivity';
/**
 * Oriel's icon, as `npm run app-icon` made it. The packager puts the .icns into the bundle on macOS and the
 * .ico into the program's file on Windows. A program on Linux has no place for an icon: there the app gives
 * each window the picture, which it reads from the archive (electron/main/windows/app-icon.ts).
 */
const ICON = {
  mac: 'electron/icons/oriel.icns',
  windows: 'electron/icons/oriel.ico',
  linux: 'electron/icons/oriel.png',
};
/** The picture for the windows on Linux: where the build puts it, and where it lies in the archive. */
const WINDOW_ICON = 'electron/icons/oriel.png';
/**
 * On macOS the packager first looks beside the icon for one made with Apple's Icon Composer, and warns when
 * there is none. Oriel has none yet, so that one line is not passed on.
 */
const NO_COMPOSER_ICON = /^WARNING: Could not find icon "[^"]*" with extension "\.icon"/;

const MAC = process.platform === 'darwin';
const WINDOWS = process.platform === 'win32';
const LINUX = process.platform === 'linux';

/** Files an operating system drops into folders. They are not part of the build. */
const OS_CLUTTER = new Set(['.DS_Store', 'Thumbs.db']);
/**
 * Whether a folder's entry is such a file. Finder writes its `.DS_Store` into a folder while the folder is being
 * filled, the staging folder too: a file like that was not staged, so it is not listed as staged.
 * @electron/packager leaves these files out by itself, and should one get into a package after all, the checks
 * of the package find a file that was not staged.
 */
const isClutter = (entry) => OS_CLUTTER.has(entry.name);
/** The marker tools/bundle.mjs looks for: zoneless is enforced. */
const ZONE_JS = /__zone_symbol__|Zone\.__symbol__/;
/** Set by projects/browser/src/main.mock.ts: the UI built to run without Electron. */
const MOCK_BRIDGE = '__orielMock';
/** How the last line of a bundle starts when it was built with a source map. */
const SOURCE_MAP_LINK = /^\/[/*]# sourceMappingURL=/;

/** How a fuse reads in a binary, in the words of the summary. */
const FUSE_STATES = {
  [FuseState.ENABLE]: 'on',
  [FuseState.DISABLE]: 'off',
  [FuseState.REMOVED]: 'removed',
};

const SMOKE_OK = 'oriel:smoke:ok';
/** Followed by what the engine computes on: `oriel:smoke:ai-ok metal`. */
const SMOKE_AI_OK = /^oriel:smoke:ai-ok ([a-z0-9-]+)$/;
/**
 * How many models the app took from its list, then the one this computer is offered of them and where its file
 * stands: `oriel:smoke:models 1 stories-260k ready`. The count alone when the computer is offered none of them.
 */
const SMOKE_MODELS = /^oriel:smoke:models (\d+)(?: (\S+) ([a-z]+))?$/;
/**
 * The model the AI host's engine then read and holds in memory: `oriel:smoke:model-ok stories-260k`. The host is
 * a process of its own, and on a Mac it answers to the system for itself: that main found the file does not
 * say that the host can read it.
 */
const SMOKE_MODEL_OK = /^oriel:smoke:model-ok (\S+)$/;
/**
 * The icon the app shows itself, where the system has none for it, and how large the picture it read is:
 * `oriel:smoke:icon window 512x512`. A packaged Oriel says so on Linux alone.
 */
const SMOKE_ICON = /^oriel:smoke:icon (window|dock) (\d+)x(\d+)$/;
/** The app gives up by itself after 180 seconds (electron/main/main.ts). This catches one that hangs. */
const SMOKE_GUARD_MS = 210_000;
/** How many parts the list of licences inside the archive holds, as the app read it. */
const SMOKE_LICENCES = /^oriel:smoke:licences (\d+)$/;
/** The app found Chromium's credits beside the archive to be the pinned document, and a tab loaded them. */
const SMOKE_CREDITS_OK = 'oriel:smoke:credits-ok';
/**
 * The real translation engine started from the archive: main read its binary there and found it the pinned one,
 * a view opened with the engine's preload and loaded its page and both scripts from there, took `start` with the
 * binary and said `ready` (electron/main/translation/translation-smoke.ts). Otherwise the step that failed, in
 * Oriel's own words, and how long each step that ended took, in whole milliseconds:
 * `oriel:smoke:translation-failed timeout binary 12 view 640`.
 */
const SMOKE_TRANSLATION_OK = 'oriel:smoke:translation-ok';
const SMOKE_TRANSLATION_FAILED =
  /^oriel:smoke:translation-failed ([a-z]+)((?: (?:binary|view|ready) \d{1,9})*)$/;
/**
 * The page script's text as main read it from the archive, by its size in bytes, which must be the staged file's:
 * `oriel:smoke:page-script 23900`.
 */
const SMOKE_PAGE_SCRIPT = /^oriel:smoke:page-script (\d+)$/;
const SMOKE_PAGE_SCRIPT_FAILED = 'oriel:smoke:page-script-failed';
/**
 * On stderr, how long each step of the translation engine's start took, in whole milliseconds:
 * `oriel:smoke:translation-times binary 12 view 640 ready 310`. The summary names the view's time and the
 * answer's. A line of any other shape is ignored.
 */
const SMOKE_TRANSLATION_TIMES =
  /^oriel:smoke:translation-times binary (\d{1,9}) view (\d{1,9}) ready (\d{1,9})$/;
/**
 * The picture reader started from the archive, after the translation engine's view had ended: main read ONNX
 * Runtime's binary there and found it the pinned one, a view in the reader's own session loaded its page, its
 * script and ONNX Runtime's from there, took `start` with the binary, ran ONNX Runtime's self-test model and said
 * `ready`. Otherwise the step that failed and the times, in the translation engine's words:
 * `oriel:smoke:reader-failed refused binary 20 view 55 ready 90`. On stderr, its times as the engine's are
 * (`oriel:smoke:reader-times`), which the summary names.
 */
const SMOKE_READER_OK = 'oriel:smoke:reader-ok';
const SMOKE_READER_FAILED =
  /^oriel:smoke:reader-failed ([a-z]+)((?: (?:binary|view|ready) \d{1,9})*)$/;
const SMOKE_READER_TIMES =
  /^oriel:smoke:reader-times binary (\d{1,9}) view (\d{1,9}) ready (\d{1,9})$/;
/**
 * The built-in extension `claude`'s host started from the archive, after the picture reader's view had ended:
 * main read its files there and found them the ones the index pins, a host view in its own session served
 * host.html, host.js and runtime.js from extension-host/ and the extension's checked files, took `start`, and its
 * worker said `ready` once it had imported the extension's script; then the host was ended
 * (electron/main/extensions/extension-smoke.ts). Otherwise the step that failed and the times, in the translation
 * engine's manner: `oriel:smoke:extension-failed timeout files 3 view 640`. On stderr, its times
 * (`oriel:smoke:extension-times files 3 view 640 ready 310`), which the summary names.
 */
const SMOKE_EXTENSION_OK = 'oriel:smoke:extension-ok';
const SMOKE_EXTENSION_FAILED =
  /^oriel:smoke:extension-failed ([a-z]+)((?: (?:files|view|ready) \d{1,9})*)$/;
const SMOKE_EXTENSION_TIMES =
  /^oriel:smoke:extension-times files (\d{1,9}) view (\d{1,9}) ready (\d{1,9})$/;
/** What the app says of its smoke start on stderr: a failure prints these lines after stdout's. */
const SMOKE_NOTE = /^oriel:smoke:/;
/** The most of each stream that a failure prints: its end. */
const OUTPUT_TAIL = 2000;

function fail(message) {
  console.error(`package: ${message}`);
  process.exit(1);
}

const list = (problems) => `\n- ${problems.join('\n- ')}`;
const mib = (bytes) => `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Why a step that another package does went wrong: its message and the causes behind it. "fetch failed" alone
 * does not say that the download of Electron could not reach its server.
 */
function reason(error) {
  const messages = [];
  for (let at = error; at instanceof Error; at = at.cause) {
    messages.push(at.message || at.code || at.name);
  }
  return messages.join(': ') || String(error);
}

function readArguments(args) {
  const options = { smoke: true, models: null };
  for (let at = 0; at < args.length; at += 1) {
    const folder = args[at + 1];
    if (args[at] === '--no-smoke') {
      options.smoke = false;
    } else if (args[at] === '--models') {
      if (folder === undefined || folder.startsWith('--')) {
        fail('--models needs the folder that holds the models and their models.json.');
      }
      options.models = path.resolve(STARTED_IN, folder);
      at += 1;
    } else {
      fail(
        `unknown argument ${args[at]}. ` +
          'Usage: node tools/package.mjs [--no-smoke] [--models <folder>]',
      );
    }
  }
  return options;
}

/** Says so before any work is done, not once everything else has passed. */
function checkDisplay() {
  if (LINUX && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    fail(
      'the smoke start needs a display, and DISPLAY and WAYLAND_DISPLAY are both unset. ' +
        'Run under `xvfb-run -a`, or pass --no-smoke to skip the start.',
    );
  }
}

/** The production build must be there, and it must not be what `npm start` leaves behind. */
function checkBuild() {
  const needed = [
    `${UI_BUILD}/index.html`,
    ...BUNDLES.map((name) => `${ELECTRON_BUILD}/${name}`),
    ...ENGINE_VIEW_FILES.map((name) => `${ENGINES_BUILD}/${name}`),
    ...EXTENSION_HOST_FILES.map((name) => `${EXTENSION_HOST_BUILD}/${name}`),
    `${BUILT_INS_BUILD}/${BUILT_IN_INDEX}`,
    ...(LINUX ? [`dist/${WINDOW_ICON}`] : []),
  ];
  const missing = needed.filter((file) => !fs.existsSync(file));
  if (missing.length) {
    fail(`${missing.join(', ')} not found. Run \`npm run build\` first.`);
  }
  // The views' folder must hold their eight files and nothing else. A source map there is a development build's,
  // whose engine.js or reader.js names it; anything else is a file nobody can say what it is.
  const strangers = fs
    .readdirSync(ENGINES_BUILD, { withFileTypes: true })
    .filter(
      (entry) => !isClutter(entry) && !(entry.isFile() && ENGINE_VIEW_FILES.includes(entry.name)),
    )
    .map((entry) => entry.name);
  if (strangers.length) {
    fail(
      `${ENGINES_BUILD} holds ${strangers.join(', ')}, which is not the views' (${ENGINE_VIEW_FILES.join(', ')}). ` +
        `Delete ${ENGINES_BUILD} and run \`npm run build\`.`,
    );
  }
  // The host's folder likewise: its three files and nothing else. A source map there is a development build's.
  const hostStrangers = fs
    .readdirSync(EXTENSION_HOST_BUILD, { withFileTypes: true })
    .filter(
      (entry) =>
        !isClutter(entry) && !(entry.isFile() && EXTENSION_HOST_FILES.includes(entry.name)),
    )
    .map((entry) => entry.name);
  if (hostStrangers.length) {
    fail(
      `${EXTENSION_HOST_BUILD} holds ${hostStrangers.join(', ')}, which is not the extension host's ` +
        `(${EXTENSION_HOST_FILES.join(', ')}). Delete ${EXTENSION_HOST_BUILD} and run \`npm run build\`.`,
    );
  }
  checkBuiltInsBuild();
  if (!fs.existsSync(`${LICENCES.folder}/${LICENCES.list}`)) {
    fail(`${LICENCES.folder}/${LICENCES.list} not found. Run \`npm run build\` first.`);
  }
  // The build leaves them out when Electron's binary is not installed. A package without them would name
  // Chromium's licences nowhere.
  const credits = [CREDITS, LICENCES.pin].filter(
    (name) => !fs.existsSync(`${LICENCES.folder}/${name}`),
  );
  if (credits.length) {
    fail(
      `${credits.map((name) => `${LICENCES.folder}/${name}`).join(' and ')} not found: Chromium's credits ` +
        'and their pin. The build had no Electron binary to take them from. Run `npx install-electron`, ' +
        'then `npm run build`.',
    );
  }
  const maps = fs.readdirSync(ELECTRON_BUILD).filter((name) => name.endsWith('.map'));
  if (maps.length) {
    fail(
      `${ELECTRON_BUILD} holds source maps (${maps.join(', ')}): it is a development build, or one left ` +
        `them behind. Delete ${ELECTRON_BUILD} and run \`npm run build\`.`,
    );
  }
}

/**
 * The built-ins' index as the app reads it, from its bytes: `{ oriel: 1, extensions: [{ id, files: [{ name, size,
 * sha256 }] }] }` and nothing more, each count and length held to BUILT_IN_LIMITS, each id and file name the app's,
 * each once, and every extension with its manifest among its files. Returns the index, or the words that say what
 * is wrong with it. It is read as a stranger's file: the build wrote it, and anything may have changed it since.
 */
function readBuiltInIndex(bytes) {
  if (bytes.length > BUILT_IN_LIMITS.indexBytes) {
    return { problem: `it is larger than ${BUILT_IN_LIMITS.indexBytes} bytes` };
  }
  let index;
  try {
    index = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (error) {
    return { problem: `it is not JSON in UTF-8 (${reason(error)})` };
  }
  const isRecord = (value, keys) =>
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key));
  if (!isRecord(index, ['oriel', 'extensions']) || index.oriel !== 1) {
    return { problem: 'it is not `{ oriel: 1, extensions }`' };
  }
  const { extensions } = index;
  if (!Array.isArray(extensions) || extensions.length > BUILT_IN_LIMITS.extensions) {
    return { problem: `its extensions are not a list of ${BUILT_IN_LIMITS.extensions} at most` };
  }
  const ids = [];
  for (const [at, entry] of extensions.entries()) {
    const which = `extension ${at + 1}`;
    if (!isRecord(entry, ['id', 'files'])) {
      return { problem: `${which} is not \`{ id, files }\`` };
    }
    if (typeof entry.id !== 'string' || !EXTENSION_ID.test(entry.id) || ids.includes(entry.id)) {
      return { problem: `${which} has no id of its own that the app takes for an extension's` };
    }
    ids.push(entry.id);
    const { files } = entry;
    if (!Array.isArray(files) || files.length < 2 || files.length > BUILT_IN_LIMITS.files) {
      return {
        problem: `${entry.id}'s files are not a list of 2 to ${BUILT_IN_LIMITS.files}`,
      };
    }
    const names = [];
    let total = 0;
    for (const file of files) {
      const manifest = file?.name === MANIFEST_FILE;
      const most = manifest ? BUILT_IN_LIMITS.manifestBytes : BUILT_IN_LIMITS.fileBytes;
      if (
        !isRecord(file, ['name', 'size', 'sha256']) ||
        typeof file.name !== 'string' ||
        !(manifest || EXTENSION_FILE.test(file.name)) ||
        names.includes(file.name) ||
        !Number.isSafeInteger(file.size) ||
        file.size < 1 ||
        file.size > most ||
        typeof file.sha256 !== 'string' ||
        !/^[0-9a-f]{64}$/.test(file.sha256)
      ) {
        return {
          problem: `${entry.id} has a file that is not \`{ name, size, sha256 }\` as the app reads one`,
        };
      }
      names.push(file.name);
      total += file.size;
    }
    if (!names.includes(MANIFEST_FILE)) {
      return { problem: `${entry.id}'s files do not hold its ${MANIFEST_FILE}` };
    }
    if (total > BUILT_IN_LIMITS.totalBytes + BUILT_IN_LIMITS.manifestBytes) {
      return {
        problem: `${entry.id}'s files together are larger than ${BUILT_IN_LIMITS.totalBytes + BUILT_IN_LIMITS.manifestBytes} bytes`,
      };
    }
  }
  return { index };
}

/** The ids of the built-ins whose sources are in the repository: each folder of BUILT_INS_SOURCE with a manifest. */
function builtInSources() {
  return fs
    .readdirSync(BUILT_INS_SOURCE, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() && fs.existsSync(`${BUILT_INS_SOURCE}/${entry.name}/${MANIFEST_FILE}`),
    )
    .map((entry) => entry.name)
    .sort();
}

/**
 * The built-ins' folder must hold the index and one folder for each extension it names, each holding exactly the
 * files the index names for it, and nothing else. Their bytes are held to the index's pins once they are staged.
 */
function checkBuiltInsBuild() {
  const file = `${BUILT_INS_BUILD}/${BUILT_IN_INDEX}`;
  const { index, problem } = readBuiltInIndex(fs.readFileSync(file));
  if (problem) {
    fail(`${file} is not an index of built-in extensions: ${problem}. Run \`npm run build\`.`);
  }
  const problems = [];
  const ids = index.extensions.map((entry) => entry.id);
  for (const entry of fs.readdirSync(BUILT_INS_BUILD, { withFileTypes: true })) {
    const known =
      entry.name === BUILT_IN_INDEX || (entry.isDirectory() && ids.includes(entry.name));
    if (!isClutter(entry) && !known) {
      problems.push(`${BUILT_INS_BUILD}/${entry.name} is not named by the index`);
    }
  }
  for (const { id, files } of index.extensions) {
    const folder = `${BUILT_INS_BUILD}/${id}`;
    const named = files.map((pin) => pin.name);
    const found = fs.existsSync(folder)
      ? fs
          .readdirSync(folder, { withFileTypes: true })
          .filter((entry) => !isClutter(entry))
          .map((entry) => (entry.isFile() ? entry.name : `${entry.name}/`))
      : [];
    for (const name of named.filter((name) => !found.includes(name))) {
      problems.push(`${folder}/${name} is missing`);
    }
    for (const name of found.filter((name) => !named.includes(name))) {
      problems.push(`${folder}/${name} is not one of the files the index names for ${id}`);
    }
  }
  if (problems.length) {
    fail(
      `${BUILT_INS_BUILD} does not hold exactly the built-ins its index names.${list(problems)}\n` +
        `Delete ${BUILT_INS_BUILD} and run \`npm run build\`.`,
    );
  }
}

/**
 * Calls `visit(file, entry)` for everything under `dir` that is not a folder. Links are not followed: a
 * recursive `readdir` follows them, and would count each framework of a macOS app several times.
 */
function walk(dir, visit) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(file, visit);
    } else {
      visit(file, entry);
    }
  }
}

/**
 * Every file under `dir`: its path from `dir`, with forward slashes, and its bytes. `skip` says which entries
 * to leave out.
 */
function readFiles(dir, skip = () => false) {
  const files = new Map();
  walk(dir, (file, entry) => {
    if (skip(entry)) {
      return;
    }
    if (!entry.isFile()) {
      fail(`${file} is neither a file nor a folder. Only plain files are packaged.`);
    }
    files.set(path.relative(dir, file).split(path.sep).join('/'), fs.readFileSync(file));
  });
  return files;
}

function sizeOf(dir) {
  let bytes = 0;
  walk(dir, (file, entry) => {
    bytes += entry.isFile() ? fs.statSync(file).size : 0;
  });
  return bytes;
}

/** The SHA-256 of a file of any length, read a piece at a time. */
function hashOfFile(file) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(8 * 1024 * 1024);
  const handle = fs.openSync(file, 'r');
  try {
    for (;;) {
      const read = fs.readSync(handle, buffer, 0, buffer.length, null);
      if (read <= 0) {
        break;
      }
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(handle);
  }
  return hash.digest('hex');
}

/** What is wrong with one entry of a models folder's list, in words. Nothing when it is as it should be. */
function modelProblems(entry) {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return ['is not an object'];
  }
  const isText = (value, most = 200) =>
    typeof value === 'string' &&
    value.trim() !== '' &&
    value.length <= most &&
    !/[\u0000-\u001f\u007f]/.test(value);
  const isCount = (value, least, most = Number.MAX_SAFE_INTEGER) =>
    Number.isSafeInteger(value) && value >= least && value <= most;
  const rules = {
    id: [
      typeof entry.id === 'string' && /^[a-z0-9][a-z0-9.-]{0,63}$/.test(entry.id),
      'small letters, digits, dots and hyphens, 64 at most, not starting with a dot or a hyphen',
    ],
    name: [isText(entry.name), 'a line of text'],
    publisher: [isText(entry.publisher), 'a line of text'],
    licence: [isText(entry.licence), 'the name of a licence'],
    file: [
      typeof entry.file === 'string' &&
        entry.file.length <= 128 &&
        /^[\w-][\w.-]*\.gguf$/.test(entry.file),
      'the name of a .gguf file in the folder, without a path',
    ],
    minMemoryBytes: [isCount(entry.minMemoryBytes, 0), 'a whole number of bytes'],
    format: [CHAT_FORMATS.includes(entry.format), `one of ${CHAT_FORMATS.join(', ')}`],
    contextTokens: [isCount(entry.contextTokens, 1, 1 << 20), 'a whole number from 1 to 1048576'],
  };
  const optional = {
    pick: [MODEL_PICKS.includes(entry.pick), `one of ${MODEL_PICKS.join(', ')}`],
    note: [
      isText(entry.note, MAX_NOTE_LENGTH),
      `a sentence or two of text, ${MAX_NOTE_LENGTH} characters at most`,
    ],
  };
  const unknown = Object.keys(entry).filter(
    (key) => !MODEL_FIELDS.includes(key) && !MODEL_OPTIONAL_FIELDS.includes(key),
  );
  return [
    ...MODEL_FIELDS.filter((field) => !rules[field][0]).map(
      (field) => `\`${field}\` must be ${rules[field][1]}`,
    ),
    ...MODEL_OPTIONAL_FIELDS.filter(
      (field) => Object.hasOwn(entry, field) && !optional[field][0],
    ).map((field) => `\`${field}\`, when an entry has it, must be ${optional[field][1]}`),
    ...(unknown.length ? [`has fields the list does not know (${unknown.join(', ')})`] : []),
  ];
}

/**
 * The models a package is given: what `models.json` in `folder` says of each, with the size and the SHA-256 of
 * its file as measured here. The rules are those of `readShipped` in electron/main/ai/catalogue.ts, which the
 * packaged app reads the list by; the smoke start says how many it took, and that must be all of them.
 */
function readModels(folder) {
  const manifest = path.join(folder, MODELS_MANIFEST);
  if (!fs.existsSync(manifest)) {
    fail(`${folder} has no ${MODELS_MANIFEST}, the file that lists its models.`);
  }
  let entries;
  try {
    entries = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  } catch (error) {
    fail(`${manifest} cannot be read as JSON. ${reason(error)}`);
  }
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > MAX_MODELS) {
    fail(`${manifest} must be a list of 1 to ${MAX_MODELS} models.`);
  }
  const problems = entries.flatMap((entry, index) =>
    modelProblems(entry).map((problem) => `model ${index + 1} ${problem}`),
  );
  for (const field of ['id', 'file']) {
    const values = entries.map((entry) => entry?.[field]);
    if (new Set(values).size !== values.length) {
      problems.push(`two models have one \`${field}\``);
    }
  }
  if (problems.length) {
    fail(`${manifest} does not list models as Oriel reads them.${list(problems)}`);
  }
  const models = entries.map((entry) => {
    const file = path.join(folder, entry.file);
    const found = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!found?.isFile() || found.size < 1) {
      fail(`${file} is not a file with something in it. ${manifest} names it.`);
    }
    // In the order the app's own list has its fields, and nothing but them.
    return {
      id: entry.id,
      name: entry.name,
      publisher: entry.publisher,
      licence: entry.licence,
      file: entry.file,
      sizeBytes: found.size,
      sha256: hashOfFile(file),
      minMemoryBytes: entry.minMemoryBytes,
      format: entry.format,
      contextTokens: entry.contextTokens,
      // Only what an entry says: one that names nobody is a model Oriel may pick, as the app reads it.
      ...(entry.pick === 'chosen' ? { pick: entry.pick } : {}),
      ...(Object.hasOwn(entry, 'note') ? { note: entry.note } : {}),
    };
  });
  const notices = fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && NOTICE_NAME.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  // The models the list leaves to the person alone, as the list itself says it. The packaged app's start is
  // held to this, and not to what was written into the archive from it: so the writing is checked too.
  const chosen = entries.filter((entry) => entry.pick === 'chosen').map((entry) => entry.id);
  return { folder, models, notices, chosen };
}

/**
 * The packages the engine's library needs to run on this system (tools/engine-packages.mjs): the list the
 * licences were collected by is the list staged.
 */
function stagedEnginePackages() {
  try {
    return enginePackages();
  } catch (error) {
    fail(error.message);
  }
}

/** Copies one installed package, without the packages nested in it: each of those is staged for itself. */
function stagePackage(at) {
  walk(at, (file, entry) => {
    const name = file.split(path.sep).join('/');
    const inside = name.slice(at.length + 1).split('/');
    if (inside.includes('node_modules') || OS_CLUTTER.has(entry.name) || NOT_STAGED.test(name)) {
      return;
    }
    if (!entry.isFile()) {
      fail(`${file} is neither a file nor a folder. Only plain files are packaged.`);
    }
    fs.mkdirSync(path.dirname(`${STAGE}/${name}`), { recursive: true });
    fs.copyFileSync(file, `${STAGE}/${name}`);
  });
}

/** Changes the staged library's one line on Linux, and holds the file to its pinned hash everywhere. */
function patchEngine() {
  const file = `${STAGE}/${ENGINE_PATCH.file}`;
  const text = fs.readFileSync(file, 'utf8');
  const { version } = JSON.parse(fs.readFileSync(`${ENGINE}/package.json`, 'utf8'));
  if (sha256(text) !== ENGINE_PATCH.sha256 || !text.includes(ENGINE_PATCH.after)) {
    fail(
      `${ENGINE_PATCH.file} of node-llama-cpp ${version} is not the file tools/package.mjs knows. ` +
        'Read ENGINE_PATCH there, look at getShouldTestBinaryBeforeLoading in the new file, and pin its hash ' +
        'once the line it adds on Linux is right for it, or no longer needed. Renew ' +
        `${ENGINE_NOTICE[0]} from the new sources as well.`,
    );
  }
  if (!LINUX) {
    return false;
  }
  const patched = text.replace(ENGINE_PATCH.after, `${ENGINE_PATCH.after}${ENGINE_PATCH.line}`);
  if (sha256(patched) !== ENGINE_PATCH.patched) {
    fail(
      `${ENGINE_PATCH.file} did not take the line of ENGINE_PATCH as tools/package.mjs expects.`,
    );
  }
  fs.writeFileSync(file, patched);
  return true;
}

/**
 * Writes the list the AI host holds the native files to: every staged file that will lie beside the archive,
 * by its path from the app's root, with its SHA-256.
 */
function listNativeFiles() {
  const files = {};
  walk(`${STAGE}/${ENGINE_BUILDS}`, (file, entry) => {
    const name = path.relative(STAGE, file).split(path.sep).join('/');
    if (isNative(name) && !isClutter(entry)) {
      files[name] = sha256(fs.readFileSync(file));
    }
  });
  if (!Object.keys(files).length) {
    fail(`${ENGINE_BUILDS}/${ENGINE_BUILD} holds no native file under bins/.`);
  }
  fs.writeFileSync(`${STAGE}/${NATIVE_LIST}`, `${JSON.stringify({ files }, null, 2)}\n`);
}

/**
 * Builds dist/app/ in the shape electron/main/paths.ts expects: electron/main.js finds the UI at ../browser, the
 * translation engine's view and the picture reader's at ../engines, the extension host at ../extension-host, the
 * built-in extensions and their index at ../extensions, and the preloads, the AI host, the page
 * script and the list of the models that come with the app (`shipped`, when there are any) beside itself; the
 * host finds its library in node_modules. Returns the staged files, the engine's packages and whether the
 * library was patched.
 */
function stage(manifest, shipped) {
  // Tried again when the folder will not go: Finder may put a file of its own into a folder that is being emptied.
  fs.rmSync(STAGE, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  fs.mkdirSync(`${STAGE}/electron`, { recursive: true });
  for (const name of BUNDLES) {
    fs.copyFileSync(`${ELECTRON_BUILD}/${name}`, `${STAGE}/electron/${name}`);
  }
  fs.mkdirSync(`${STAGE}/${ENGINES_STAGED}`);
  for (const name of ENGINE_VIEW_FILES) {
    fs.copyFileSync(`${ENGINES_BUILD}/${name}`, `${STAGE}/${ENGINES_STAGED}/${name}`);
  }
  fs.mkdirSync(`${STAGE}/${EXTENSION_HOST_STAGED}`);
  for (const name of EXTENSION_HOST_FILES) {
    fs.copyFileSync(`${EXTENSION_HOST_BUILD}/${name}`, `${STAGE}/${EXTENSION_HOST_STAGED}/${name}`);
  }
  // The index and each built-in's folder as the build wrote them, which checkBuild found to be exactly what the
  // index names; their bytes are held to its pins in bundleProblems.
  fs.cpSync(BUILT_INS_BUILD, `${STAGE}/${BUILT_INS_STAGED}`, {
    recursive: true,
    filter: (source) => !OS_CLUTTER.has(path.basename(source)),
  });
  fs.cpSync(UI_BUILD, `${STAGE}/browser`, {
    recursive: true,
    filter: (source) => !OS_CLUTTER.has(path.basename(source)),
  });
  if (LINUX) {
    fs.mkdirSync(path.dirname(`${STAGE}/${WINDOW_ICON}`), { recursive: true });
    fs.copyFileSync(`dist/${WINDOW_ICON}`, `${STAGE}/${WINDOW_ICON}`);
  }
  const packages = stagedEnginePackages();
  packages.forEach(stagePackage);
  const patched = patchEngine();
  listNativeFiles();
  fs.mkdirSync(path.dirname(`${STAGE}/${ENGINE_NOTICE[1]}`), { recursive: true });
  fs.copyFileSync(ENGINE_NOTICE[0], `${STAGE}/${ENGINE_NOTICE[1]}`);
  const licences = stageLicences(packages, shipped);
  if (shipped) {
    fs.writeFileSync(`${STAGE}/${MODELS_LIST}`, `${JSON.stringify(shipped.models, null, 2)}\n`);
  }
  // No dependencies and no scripts. Written the way @electron/packager rewrites it, so that the packaged copy
  // is this file, byte for byte.
  const appManifest = {
    name: 'oriel',
    productName: PRODUCT_NAME,
    version: manifest.version,
    description: manifest.description,
    main: 'electron/main.js',
  };
  fs.writeFileSync(`${STAGE}/package.json`, `${JSON.stringify(appManifest, null, 2)}\n`);
  return { files: readFiles(STAGE, isClutter), packages, patched, licences };
}

/**
 * Puts the build's list of licences and the pin of Chromium's credits into the app. The list's engine must be
 * the packages staged, by name and version: a list written before node_modules changed names others than ship.
 * With models that come with the package, the list's last group names them too, each with the text of the
 * folder's licence files. The pin must be that of the build's document as it lies there now: a document changed
 * since the build is not the one the build looked at. Returns how many parts the staged list holds, and the pin.
 */
function stageLicences(packages, shipped) {
  const file = `${LICENCES.folder}/${LICENCES.list}`;
  let written;
  try {
    written = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`${file} cannot be read. Run \`npm run build\`. ${reason(error)}`);
  }
  const groups = Object.fromEntries(
    (written?.groups ?? []).map((group) => [group.id, group.entries]),
  );
  const listed = new Set(
    (groups.engine ?? [])
      .filter((entry) => !ENGINE_NOT_PACKAGES.includes(entry.name))
      .map((entry) => `${entry.name} ${entry.version}`),
  );
  const staged = new Set(
    packages.map((at) => {
      const { name, version } = JSON.parse(fs.readFileSync(`${at}/package.json`, 'utf8'));
      return `${name} ${version}`;
    }),
  );
  const unlisted = [...staged].filter((each) => !listed.has(each)).sort();
  const notStaged = [...listed].filter((each) => !staged.has(each)).sort();
  if (unlisted.length || notStaged.length) {
    fail(
      `${file} does not name the engine's packages that are staged. Run \`npm run build\` again.` +
        list([
          ...unlisted.map((each) => `${each} is staged and not in the list`),
          ...notStaged.map((each) => `${each} is in the list and not staged`),
        ]),
    );
  }
  if (shipped) {
    let text;
    try {
      text = licenceText(shipped.folder, '.');
    } catch (error) {
      fail(error.message);
    }
    if (!text) {
      fail(
        `${shipped.folder} has no LICENSE, NOTICE or COPYING file. A model that comes with Oriel goes with ` +
          'the text of its licence.',
      );
    }
    // A model of the catalogue that also came with the package is listed once, as Settings lists it once: with
    // the text that came with its file.
    const here = new Set(shipped.models.map((model) => model.name));
    groups.model = [
      ...(groups.model ?? []).filter((entry) => !here.has(entry.name)),
      ...shipped.models.map((model) => ({
        name: model.name,
        version: '',
        licence: model.licence,
        text,
      })),
    ];
  }
  let finished;
  try {
    finished = finishList(groups);
  } catch (error) {
    fail(error.message);
  }
  const credits = creditsPin(fs.readFileSync(`${LICENCES.folder}/${CREDITS}`));
  if (fs.readFileSync(`${LICENCES.folder}/${LICENCES.pin}`, 'utf8') !== pinText(credits)) {
    fail(
      `${LICENCES.folder}/${LICENCES.pin} is not the pin of ${LICENCES.folder}/${CREDITS}: one of them was ` +
        'changed since the build. Run `npm run build` again.',
    );
  }
  fs.mkdirSync(`${STAGE}/${LICENCES.staged}`, { recursive: true });
  fs.writeFileSync(`${STAGE}/${LICENCES.staged}/${LICENCES.list}`, finished.json);
  fs.writeFileSync(`${STAGE}/${LICENCES.staged}/${LICENCES.pin}`, pinText(credits));
  return { parts: finished.parts, credits };
}

/** Whether these bytes are native code, by how they begin or by the file's name. */
const looksNative = (file, bytes) =>
  NATIVE_NAME.test(file) || NATIVE_MAGIC.test(bytes.subarray(0, 4).toString('hex'));

function checkStaged(staged) {
  const problems = [];
  for (const [file, bytes] of staged) {
    const text = bytes.toString('latin1');
    const lastLine = text.slice(text.trimEnd().lastIndexOf('\n') + 1);
    const own = !file.startsWith('node_modules/') && !VENDOR_FILES.has(file);
    if (ZONE_JS.test(text)) {
      problems.push(`${file} contains zone.js: zoneless is enforced`);
    }
    if (text.includes(MOCK_BRIDGE)) {
      problems.push(
        `${file} contains the mock bridge (${MOCK_BRIDGE}), which stands in for Electron`,
      );
    }
    // The library's files name maps that are not staged, and so does ONNX Runtime's script, which is held to its
    // pin below. Oriel's own must not name one at all.
    if (file.endsWith('.map')) {
      problems.push(`${file} is a source map: run \`npm run build\` for a production build`);
    } else if (own && SOURCE_MAP_LINK.test(lastLine)) {
      problems.push(`${file} links a source map: run \`npm run build\` for a production build`);
    }
    // Native code runs outside every sandbox. The engine's is listed and checked; there must be no other.
    if (!isNative(file) && looksNative(file, bytes)) {
      problems.push(`${file} is native code that is not the engine's`);
    }
  }
  problems.push(...bundleProblems(staged));
  if (problems.length) {
    fail(`the files staged in ${STAGE} must not ship.${list(problems)}`);
  }
}

/**
 * What is wrong with the bundles, the two views, the extension host and the built-ins as staged, in words. Every
 * bundle must be beside main.js, and the views' eight files in their folder with nothing else. Mozilla's script and
 * binary must be as BERGAMOT pins them, and ONNX Runtime's as ORT pins them: the build's list of licences was
 * written for those bytes, and neither script is a bundle of Oriel's that a build may change. The rest is in
 * `extensionProblems`.
 */
function bundleProblems(staged) {
  const problems = [];
  const engines = `${ENGINES_STAGED}/`;
  const expected = [
    ...BUNDLES.map((name) => `electron/${name}`),
    ...ENGINE_VIEW_FILES.map((name) => `${engines}${name}`),
  ];
  for (const file of expected) {
    if (!staged.has(file)) {
      problems.push(`${file} is not staged`);
    }
  }
  for (const file of staged.keys()) {
    if (file.startsWith(engines) && !expected.includes(file)) {
      problems.push(`${file} is staged with the views and is not one of their files`);
    }
  }
  for (const pin of BERGAMOT.files) {
    const bytes = staged.get(`${engines}${pin.file}`);
    if (bytes && (bytes.length !== pin.bytes || sha256(bytes) !== pin.sha256)) {
      problems.push(
        `${engines}${pin.file} is not ${BERGAMOT.folder}/${pin.file} as BERGAMOT (tools/licences.mjs) pins it`,
      );
    }
  }
  for (const pin of ORT.files) {
    const bytes = staged.get(`${engines}${pin.as}`);
    if (bytes && !isPinned(pin, bytes)) {
      problems.push(
        `${engines}${pin.as} is not ${ORT.package} ${ORT.version}'s ${pin.from} as ORT ` +
          '(tools/ort-files.mjs) pins it',
      );
    }
  }
  return [...problems, ...extensionProblems(staged)];
}

/**
 * What is wrong with the extension host and the built-ins as staged, in words. The host's three files must be in
 * their folder with nothing else. The staged index must be one the app reads, name exactly the built-ins whose
 * sources are in the repository, and every file it names must be staged, as the bytes it pins by size and SHA-256,
 * with nothing else beside them. All of it is Oriel's own, held to every rule of checkStaged, and none of it a
 * vendor's. Nothing of the bridge may be staged at all.
 */
function extensionProblems(staged) {
  const problems = [];
  const host = `${EXTENSION_HOST_STAGED}/`;
  const builtIns = `${BUILT_INS_STAGED}/`;
  for (const name of EXTENSION_HOST_FILES) {
    if (!staged.has(`${host}${name}`)) {
      problems.push(`${host}${name} is not staged`);
    }
  }
  const indexFile = `${builtIns}${BUILT_IN_INDEX}`;
  const indexBytes = staged.get(indexFile);
  const { index, problem } = indexBytes
    ? readBuiltInIndex(indexBytes)
    : { problem: 'it is not staged' };
  const expected = new Set([indexFile]);
  if (problem) {
    problems.push(`${indexFile} is not an index of built-in extensions: ${problem}`);
  } else {
    const ids = index.extensions.map((entry) => entry.id).sort();
    const sources = builtInSources();
    if (ids.join() !== sources.join()) {
      problems.push(
        `${indexFile} names the built-ins ${ids.join(', ') || 'none'}, and the repository's ` +
          `${BUILT_INS_SOURCE}/ holds the sources of ${sources.join(', ') || 'none'}: a package carries ` +
          "Oriel's own built-ins, and no other extension",
      );
    }
    for (const { id, files } of index.extensions) {
      for (const pin of files) {
        const file = `${builtIns}${id}/${pin.name}`;
        const bytes = staged.get(file);
        expected.add(file);
        if (!bytes) {
          problems.push(`${file} is not staged`);
        } else if (bytes.length !== pin.size || sha256(bytes) !== pin.sha256) {
          problems.push(
            `${file} is not the file ${indexFile} pins (${pin.size} bytes, SHA-256 ${pin.sha256})`,
          );
        }
      }
    }
  }
  for (const file of staged.keys()) {
    if (file.startsWith(host) && !EXTENSION_HOST_FILES.includes(file.slice(host.length))) {
      problems.push(`${file} is staged with the extension host and is not one of its files`);
    }
    if (file.startsWith(builtIns) && !problem && !expected.has(file)) {
      problems.push(
        `${file} is staged with the built-in extensions and the index names no such file`,
      );
    }
    if ((file.startsWith(host) || file.startsWith(builtIns)) && VENDOR_FILES.has(file)) {
      problems.push(`${file} is taken for a vendor's file, and it is Oriel's own`);
    }
    if (file.startsWith(BRIDGE_STAGED) || BRIDGE_PROGRAMS.includes(path.posix.basename(file))) {
      problems.push(
        `${file} is the bridge's: it runs beside the browser, from the repository, and never ships`,
      );
    }
  }
  return problems;
}

/** Returns the folder the app was written to: release/Oriel-<platform>-<arch>. */
async function pack(manifest, electronVersion) {
  const warn = console.warn;
  console.warn = (...args) => {
    if (!NO_COMPOSER_ICON.test(String(args[0]))) {
      warn(...args);
    }
  };
  const [folder] = await packager({
    dir: STAGE,
    out: OUT,
    overwrite: true,
    name: PRODUCT_NAME,
    appVersion: manifest.version,
    platform: process.platform,
    arch: process.arch,
    electronVersion,
    asar: { unpack: NATIVE_FILES },
    // Nothing is pruned: what was staged is what ships. The staged manifest names no dependency, so pruning
    // would take the engine's packages out again.
    prune: false,
    // The same cache and checksums as `npx install-electron` (node_modules/electron/install.js): the zip it
    // downloaded is found again and checked against the hashes pinned in the electron package, offline.
    download: {
      cacheRoot: process.env.electron_config_cache,
      checksums: require('electron/checksums.json'),
    },
    appBundleId: BUNDLE_ID,
    appCategoryType: MAC_CATEGORY,
    ...(MAC ? { icon: ICON.mac } : WINDOWS ? { icon: ICON.windows } : {}),
    // On Windows, without a company name, the packager looks for an `author` in every package.json from
    // dist/app up to the root of the disk, and fails when it finds none.
    win32metadata: { CompanyName: COMPANY_NAME },
  })
    .catch((error) => fail(`@electron/packager could not package ${STAGE}. ${reason(error)}`))
    .finally(() => {
      console.warn = warn;
    });
  if (!folder) {
    fail(`@electron/packager built nothing for ${process.platform} ${process.arch}.`);
  }
  return folder;
}

/** Where @electron/packager puts things inside `folder`. */
function layout(folder) {
  if (MAC) {
    const app = path.join(folder, `${PRODUCT_NAME}.app`);
    const resources = path.join(app, 'Contents', 'Resources');
    return {
      app,
      binary: path.join(app, 'Contents', 'MacOS', PRODUCT_NAME),
      resources,
      archive: path.join(resources, 'app.asar'),
      plist: path.join(app, 'Contents', 'Info.plist'),
    };
  }
  const resources = path.join(folder, 'resources');
  return {
    app: folder,
    binary: path.join(folder, WINDOWS ? `${PRODUCT_NAME}.exe` : PRODUCT_NAME),
    resources,
    archive: path.join(resources, 'app.asar'),
  };
}

/**
 * Reads an asar archive without the tool that wrote it: the SHA-256 of its header, which is what Electron's
 * integrity validation starts from, and the bytes of every file. The format is two Chromium pickles, then the
 * files end to end:
 *
 *   uint32 4 · uint32 header size · uint32 payload size · uint32 JSON length · JSON · padding · files
 *
 * The JSON is a tree of folders (`files`). A file's entry gives its `size` and its `offset` from the end of the
 * header. A file kept outside the archive has no offset and is returned as `OUTSIDE`; a link is returned as
 * `null`.
 */
const OUTSIDE = Symbol('kept outside the archive');

function readArchive(archive) {
  const data = fs.readFileSync(archive);
  const [four, headerSize, , jsonLength] = [0, 4, 8, 12].map((at) =>
    data.length < 16 ? 0 : data.readUInt32LE(at),
  );
  if (four !== 4 || 16 + jsonLength > 8 + headerSize || 8 + headerSize > data.length) {
    fail(`${archive} is not an asar archive.`);
  }
  const header = data.subarray(16, 16 + jsonLength);
  const files = new Map();
  const collect = (folder, prefix) => {
    for (const [name, entry] of Object.entries(folder.files)) {
      if (entry.files) {
        collect(entry, `${prefix}${name}/`);
      } else if (typeof entry.offset === 'string') {
        const start = 8 + headerSize + Number(entry.offset);
        files.set(prefix + name, data.subarray(start, start + entry.size));
      } else {
        files.set(prefix + name, entry.unpacked === true ? OUTSIDE : null);
      }
    }
  };
  collect(JSON.parse(header.toString('utf8')), '');
  return { bytes: data.length, headerHash: sha256(header), files };
}

/**
 * The archive must hold the staged files, byte for byte, and nothing else. The engine's native files are the
 * ones kept outside it, and nothing native lies inside it.
 */
function checkArchive(archive, staged, name) {
  const problems = [];
  for (const [file, bytes] of staged) {
    const held = archive.files.get(file);
    if (!archive.files.has(file)) {
      problems.push(`${file} is missing`);
    } else if (isNative(file) !== (held === OUTSIDE)) {
      problems.push(
        isNative(file)
          ? `${file} is native and lies inside the archive, where it cannot be loaded from`
          : `${file} lies outside the archive, where Electron does not check it`,
      );
    } else if (held !== OUTSIDE && !held?.equals(bytes)) {
      problems.push(`${file} is not the staged file`);
    }
  }
  for (const [file, held] of archive.files) {
    if (!staged.has(file)) {
      problems.push(`${file} was not staged`);
    }
    if (held === null) {
      problems.push(`${file} is a link`);
    }
  }
  if (problems.length) {
    fail(`${name} does not hold exactly the files of ${STAGE}.${list(problems)}`);
  }
}

/**
 * What lies beside the archive must be the engine's native files as they were staged, which is what the list
 * inside the archive was made from, and nothing else. Run again after signing: a signature written into one of
 * them would make it another file than the listed one, and the host would refuse to load it.
 */
function checkOutside(target, staged) {
  const folder = `${target.archive}.unpacked`;
  const outside = fs.existsSync(folder) ? readFiles(folder) : new Map();
  const problems = [];
  for (const [file, bytes] of staged) {
    if (isNative(file) && !outside.get(file)?.equals(bytes)) {
      problems.push(`${file} is ${outside.has(file) ? 'not the staged file' : 'missing'}`);
    }
  }
  for (const file of outside.keys()) {
    if (!isNative(file) || !staged.has(file)) {
      problems.push(`${file} was not staged as a native file`);
    }
  }
  if (problems.length) {
    fail(`${folder} does not hold exactly the engine's native files.${list(problems)}`);
  }
  return outside.size;
}

/**
 * Puts the models' files, and the notices that go with them, where the app looks for them: <resources>/models.
 * Before the app is signed, so that on macOS the signature seals them like every other resource.
 */
function copyModels(target, shipped) {
  const folder = path.join(target.resources, MODELS_FOLDER);
  fs.mkdirSync(folder);
  for (const name of [...shipped.models.map((model) => model.file), ...shipped.notices]) {
    // A copy that shares the original's blocks where the disk can: these are gigabytes.
    fs.copyFileSync(
      path.join(shipped.folder, name),
      path.join(folder, name),
      fs.constants.COPYFILE_FICLONE,
    );
  }
}

/**
 * The models folder of the packaged app must hold the listed files, each of the size and the hash that the list
 * inside the archive says, the notices, and nothing else. Run after signing, as the last word on what ships.
 */
function checkModels(target, shipped) {
  const folder = path.join(target.resources, MODELS_FOLDER);
  const problems = [];
  for (const model of shipped.models) {
    const file = path.join(folder, model.file);
    const found = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!found?.isFile() || found.size !== model.sizeBytes || hashOfFile(file) !== model.sha256) {
      problems.push(`${model.file} is not the file that was listed`);
    }
  }
  const expected = new Set([...shipped.models.map((model) => model.file), ...shipped.notices]);
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isFile() || !expected.has(entry.name)) {
      problems.push(`${entry.name} was not put there`);
    }
  }
  if (problems.length) {
    fail(`${folder} does not hold exactly the models of ${shipped.folder}.${list(problems)}`);
  }
}

/**
 * Puts Chromium's credits where the app looks for them: <resources>/licences. Before the app is signed, so that
 * on macOS the signature seals them like every other resource.
 */
function copyCredits(target) {
  const folder = path.join(target.resources, CREDITS_FOLDER);
  fs.mkdirSync(folder);
  fs.copyFileSync(`${LICENCES.folder}/${CREDITS}`, path.join(folder, CREDITS));
}

/**
 * The licences folder of the packaged app must hold Chromium's credits, of the size and the hash that the pin
 * inside the archive says, and nothing else. Run after signing, as the last word on what ships: the app gives a
 * tab no other document.
 */
function checkCredits(target, pin) {
  const folder = path.join(target.resources, CREDITS_FOLDER);
  const file = path.join(folder, CREDITS);
  const problems = [];
  const found = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!found?.isFile() || found.size !== pin.bytes || hashOfFile(file) !== pin.sha256) {
    problems.push(`${CREDITS} is not the document that is pinned inside the archive`);
  }
  const entries = fs.existsSync(folder) ? fs.readdirSync(folder, { withFileTypes: true }) : [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.name !== CREDITS) {
      problems.push(`${entry.name} was not put there`);
    }
  }
  if (problems.length) {
    fail(`${folder} does not hold exactly Chromium's credits.${list(problems)}`);
  }
}

/**
 * Oriel's icon must be in the package where the system looks for one, as `npm run app-icon` made it: on macOS
 * the file the bundle names as its icon; on Windows inside the program's file; on Linux inside the archive,
 * where the app reads the picture it gives its windows. Returns what it found, in the words of the summary.
 */
function checkIcon(target, staged) {
  if (MAC) {
    const args = ['-extract', 'CFBundleIconFile', 'raw', '-o', '-', target.plist];
    const plutil = spawnSync('/usr/bin/plutil', args, { encoding: 'utf8' });
    const name = plutil.status === 0 ? plutil.stdout.trim() : '';
    const file = path.join(target.resources, name);
    if (!name || path.basename(name) !== name || !fs.existsSync(file)) {
      fail(`${target.plist} names no icon file that lies in ${target.resources}.`);
    }
    if (!fs.readFileSync(file).equals(fs.readFileSync(ICON.mac))) {
      fail(`${file} is not ${ICON.mac}: the package has another icon than Oriel's.`);
    }
    return `${ICON.mac}, the bundle's ${name}`;
  }
  if (WINDOWS) {
    // The program's file keeps each picture of the .ico file as a resource of its own. The largest one is a
    // PNG file, which is kept byte for byte: the program has Oriel's icon if it holds those bytes.
    const largest = readIco(fs.readFileSync(ICON.windows)).find(
      ({ width, data }) => width === ICO_PNG_SIZE && isPng(data),
    );
    if (!largest) {
      fail(
        `${ICON.windows} holds no PNG picture of ${ICO_PNG_SIZE} pixels. Run \`npm run app-icon\`.`,
      );
    }
    if (!fs.readFileSync(target.binary).includes(largest.data)) {
      fail(`${target.binary} does not hold the pictures of ${ICON.windows}: it has another icon.`);
    }
    return `${ICON.windows}, inside ${path.basename(target.binary)}`;
  }
  if (!staged.has(WINDOW_ICON)) {
    fail(`${WINDOW_ICON} was not staged: the app would have no icon to give its windows.`);
  }
  if (!staged.get(WINDOW_ICON).equals(fs.readFileSync(ICON.linux))) {
    fail(
      `dist/${WINDOW_ICON} is not ${ICON.linux}: the build is older than the icon. ` +
        'Run \`npm run build\` again.',
    );
  }
  return `${ICON.linux}, inside the archive for the windows`;
}

/**
 * Whether the packager recorded the hash of the archive's header where Electron looks for it: in Info.plist on
 * macOS, in a resource of the executable on Windows. With the integrity fuse on, Electron compares the archive
 * with that record at start-up, and an app without a matching record does not start.
 */
function integrityIsRecorded(target, headerHash) {
  if (MAC) {
    const args = ['-extract', 'ElectronAsarIntegrity', 'json', '-o', '-', target.plist];
    const plutil = spawnSync('/usr/bin/plutil', args, { encoding: 'utf8' });
    const record = plutil.status === 0 ? JSON.parse(plutil.stdout)['Resources/app.asar'] : null;
    return record?.algorithm === 'SHA256' && record.hash === headerHash;
  }
  const record = [{ file: 'resources\\app.asar', alg: 'SHA256', value: headerHash }];
  return fs.readFileSync(target.binary).includes(JSON.stringify(record));
}

/**
 * Every fuse of Electron 45, in wire order, with the state the packaged app must have and, where the state is
 * not the hardened one, the reason. `integrity` is whether Electron can validate the archive on this platform.
 */
function fusePlan(integrity) {
  return [
    [FuseV1Options.RunAsNode, false],
    // Stays off for now. It needs a real signing identity: the key lives in the operating system's key store,
    // and with an ad hoc signature a change of signature can lock people out of their cookies. It is also one
    // way: turning it off again makes the cookie store unreadable.
    [FuseV1Options.EnableCookieEncryption, false, 'needs a real signing identity'],
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable, false],
    [FuseV1Options.EnableNodeCliInspectArguments, false],
    integrity
      ? [FuseV1Options.EnableEmbeddedAsarIntegrityValidation, true]
      : [
          FuseV1Options.EnableEmbeddedAsarIntegrityValidation,
          false,
          'Electron validates the archive on macOS and Windows only',
        ],
    [FuseV1Options.OnlyLoadAppFromAsar, true],
    // Electron's defaults, stated because every fuse must be: Oriel ships no V8 snapshot of its own for the
    // main process, and WebAssembly keeps its trap-based bounds checks, the fast kind.
    [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot, false],
    [FuseV1Options.GrantFileProtocolExtraPrivileges, false],
    [FuseV1Options.WasmTrapHandlers, true],
  ];
}

async function flip(binary, plan) {
  await flipFuses(binary, {
    version: FuseVersion.V1,
    // A fuse that a later Electron adds must be decided here before the app can be packaged again.
    strictlyRequireAllFuses: true,
    // Flipping changes the binary, and macOS on Apple silicon runs no binary whose signature is broken.
    resetAdHocDarwinSignature: MAC,
    ...Object.fromEntries(plan),
  }).catch((error) =>
    fail(`@electron/fuses could not flip the fuses of ${binary}. ${reason(error)}`),
  );
}

/** Reads the fuses back from the packaged binary. Returns one `{ name, on, note }` per fuse. */
async function readFuses(binary, plan) {
  const wire = await getCurrentFuseWire(binary).catch((error) =>
    fail(`@electron/fuses could not read the fuses of ${binary}. ${reason(error)}`),
  );
  const found = (fuse) => FUSE_STATES[wire[fuse]] ?? 'missing';
  const problems = plan
    .filter(([fuse, on]) => wire[fuse] !== (on ? FuseState.ENABLE : FuseState.DISABLE))
    .map(([fuse, on]) => `${FuseV1Options[fuse]} is ${found(fuse)}, not ${on ? 'on' : 'off'}`);
  const count = Object.keys(wire).length - 1; // every key but `version`
  if (count !== plan.length) {
    problems.push(`the binary has ${count} fuses, the plan has ${plan.length}`);
  }
  if (problems.length) {
    fail(`the fuses of ${binary} are not the ones asked for.${list(problems)}`);
  }
  return plan.map(([fuse, on, note]) => ({ name: FuseV1Options[fuse], on, note }));
}

function checkSignature(app) {
  const args = ['--verify', '--deep', '--strict', app];
  const codesign = spawnSync('/usr/bin/codesign', args, { encoding: 'utf8' });
  if (codesign.status !== 0) {
    fail(`codesign does not accept ${app}.\n${codesign.stderr || codesign.error?.message}`);
  }
}

/**
 * Starts the packaged app the way a person would, on a profile of its own. With ORIEL_SMOKE=1 the app prints
 * `oriel:smoke:ok` once the window UI has rendered for the first time, then starts the AI host, prints
 * `oriel:smoke:ai-ok` and what the engine computes on once the engine's native files are loaded, says with
 * `oriel:smoke:models` what it made of the models that came with it (`shipped`, or none), has the engine load
 * the one this computer is offered and says `oriel:smoke:model-ok` for it, and quits. On Linux it also says with
 * `oriel:smoke:icon` that it read the picture it gives its windows. After all that it starts the translation
 * engine once from the archive (`oriel:smoke:translation-ok`) and reads the page script there
 * (`oriel:smoke:page-script <bytes>`, which must be `pageScriptBytes`, the staged file's size), then the
 * picture reader (`oriel:smoke:reader-ok`), and last the built-in Claude extension's host
 * (`oriel:smoke:extension-ok`). On stderr it says how long each start took, and why a view did not open when it
 * did not.
 */
function smokeStart(binary, shipped, licences, pageScriptBytes) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-package-'));
  const started = Date.now();
  const run = spawnSync(path.resolve(binary), [], {
    encoding: 'utf8',
    timeout: SMOKE_GUARD_MS,
    killSignal: 'SIGKILL',
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...process.env,
      ORIEL_SMOKE: '1',
      ORIEL_USER_DATA_DIR: path.join(profile, 'data'),
      ORIEL_DOWNLOADS_DIR: path.join(profile, 'downloads'),
      // A folder that holds no licences, named as the tests name theirs to an unpackaged Oriel. A packaged one
      // must not look there: its list and the pin of the credits are the ones inside its archive, and it says
      // below how many parts it read and that the credits loaded.
      ORIEL_LICENCES_DIR: path.join(profile, 'no-licences'),
    },
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  removeProfile(profile);

  const stdout = run.stdout ?? '';
  const lines = stdout.split(/\r?\n/);
  const stderr = (run.stderr ?? '').split(/\r?\n/);
  const engine = lines.map((line) => SMOKE_AI_OK.exec(line)?.[1]).find(Boolean);
  const models = lines.map((line) => SMOKE_MODELS.exec(line)).find(Boolean);
  const loaded = lines.map((line) => SMOKE_MODEL_OK.exec(line)?.[1]).find(Boolean);
  const icon = lines.map((line) => SMOKE_ICON.exec(line)).find(Boolean) ?? null;
  const parts = lines.map((line) => SMOKE_LICENCES.exec(line)?.[1]).find(Boolean);
  const saidAll = run.status === 0 && lines.includes(SMOKE_OK) && engine && models && parts;
  const problem = saidAll
    ? (iconProblem(icon) ??
      modelsProblem(models, loaded, shipped) ??
      licencesProblem(Number(parts), licences, lines) ??
      translationProblem(lines, pageScriptBytes) ??
      startProblem(lines, READER_START) ??
      startProblem(lines, EXTENSION_START))
    : smokeFailure(run, seconds);
  if (!problem) {
    const model = models[2] ? `, the model ${models[2]} ${models[3]} and loaded by the host` : '';
    const windows = icon ? ", the windows' icon read from the archive" : '';
    const took = (pattern) => {
      const times = stderr.map((line) => pattern.exec(line)).find(Boolean);
      return times ? ` (view ${times[2]} ms, ready ${times[3]} ms)` : '';
    };
    return (
      `${SMOKE_OK}${windows}, the engine on ${engine}${model}, ${parts} licences and Chromium's ` +
      `credits loaded in a tab from beside the archive, the translation engine started` +
      `${took(SMOKE_TRANSLATION_TIMES)} and the page script read (${pageScriptBytes} bytes) from inside ` +
      `it, the picture reader started${took(SMOKE_READER_TIMES)} with ONNX Runtime's self-test, and the ` +
      `Claude extension's host started${took(SMOKE_EXTENSION_TIMES)} from inside it, after ${seconds} s`
    );
  }
  // What the app said on stdout, then what it said of its smoke start on stderr, then the rest of stderr.
  const output = [
    stdout,
    stderr.filter((line) => SMOKE_NOTE.test(line)).join('\n'),
    stderr.filter((line) => !SMOKE_NOTE.test(line)).join('\n'),
  ]
    .map((stream) => stream.trim().slice(-OUTPUT_TAIL))
    .filter(Boolean);
  fail(
    `the packaged app did not pass its smoke start: ${problem}.` +
      (output.length ? `\n${output.join('\n')}` : ' It printed nothing.'),
  );
}

/**
 * What is wrong with what the app said of its icon, or nothing. On Linux it must have read the picture for its
 * windows, whole. On macOS and Windows the system shows the icon the package carries, and the app must not put
 * one of its own in its place.
 */
function iconProblem(icon) {
  const [, where, width, height] = icon ?? [];
  if (!LINUX) {
    return icon
      ? `it gave its ${where} an icon of its own, where the package's icon belongs ` +
          '(electron/main/windows/app-icon.ts)'
      : null;
  }
  const whole = `${PNG_SIZE}x${PNG_SIZE}`;
  if (where !== 'window' || `${width}x${height}` !== whole) {
    return (
      `it read no picture of ${whole} for its windows from the archive (${WINDOW_ICON}): ` +
      (icon ? `oriel:smoke:icon ${where} ${width}x${height}` : 'no oriel:smoke:icon')
    );
  }
  return null;
}

/**
 * What is wrong with what the app said of its models, or nothing. It must have taken every model of the list,
 * and when this computer has the memory for one of them that Oriel may pick by itself, that one must be the
 * model in use, with its file hashed and found to be the listed one, and the AI host's engine must have read it
 * (`loaded`: the model it said so of).
 */
function modelsProblem([, count, id, state], loaded, shipped) {
  const given = shipped?.models ?? [];
  if (Number(count) !== given.length) {
    return (
      `it took ${count} of the ${given.length} models it was given. The rules it reads the list by are ` +
      'in electron/main/ai/catalogue.ts (readShipped)'
    );
  }
  // The first with room that Oriel may pick by itself, as pickModel has it: a model that is the person's alone
  // to choose is listed, and is nobody's until they choose it. The app counts the same memory.
  const chosen = shipped?.chosen ?? [];
  const offered = given.find(
    (model) => !chosen.includes(model.id) && os.totalmem() >= model.minMemoryBytes,
  );
  if (offered && (id !== offered.id || state !== 'ready')) {
    return id === offered.id
      ? `the file of ${id} is ${state}, not ready`
      : `this computer should be offered ${offered.id}, and was offered ${id ?? 'none of the models'}`;
  }
  if (!offered && id) {
    return (
      "none of the models is this computer's unasked (too little memory for it, or the person's alone to " +
      `choose), and the app took ${id}`
    );
  }
  if (offered && loaded !== offered.id) {
    return (
      `the file of ${offered.id} is the listed one, and the AI host's engine did not load it ` +
      `(no oriel:smoke:model-ok ${offered.id}). The host reads it from beside the archive, in models/`
    );
  }
  return null;
}

/** The app's helper processes may hold the profile for a moment after it has quit. */
function removeProfile(profile) {
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    // Not a reason to fail: the profile is a throwaway in the temp folder.
    console.warn(`package: could not remove ${profile}. ${reason(error)}`);
  }
}

/**
 * What is wrong with what the app said of the licences, or nothing. It must have read as many parts as were staged,
 * and found Chromium's credits beside the archive to be the pinned document and loaded them in a tab of its own.
 */
function licencesProblem(parts, staged, lines) {
  if (parts !== staged) {
    return `the app read ${parts} licences, and ${staged} were staged`;
  }
  if (!lines.includes(SMOKE_CREDITS_OK)) {
    return `the app did not load Chromium's credits in a tab (no ${SMOKE_CREDITS_OK})`;
  }
  return null;
}

/**
 * What each step of the translation engine's start means when the app says it failed
 * (`EngineSmokeFailure` in electron/main/translation/translation-smoke.ts).
 */
const TRANSLATION_STEPS = {
  binary:
    "main could not read the engine's binary from the archive, or it is not the pinned one " +
    '(electron/main/translation/engine-pin.ts)',
  view:
    `the engine's view did not open: its page did not load from ${ENGINES_STAGED}/ in the archive ` +
    '(the error is on stderr: oriel:smoke:translation view <errno> <code>)',
  slow: "the engine's view had not opened within 30 seconds",
  start: "the engine view's port took no message",
  refused:
    'the engine view answered its start with something other than `ready`: Bergamot did not start',
  gone: "the engine view's process ended before it answered",
  timeout:
    "the engine view did not answer within the protocol's limit for a start: its preload or one of its " +
    'scripts did not run',
};

/**
 * What each step of the picture reader's start means when the app says it failed (the same steps as the
 * engine's). Its limit is the reader protocol's for a start, READER_START_MS in electron/engines/reader-protocol.ts.
 */
const READER_STEPS = {
  binary:
    "main could not read ONNX Runtime's binary from the archive, or it is not the pinned one " +
    '(electron/main/translation/pictures/reader-pin.ts)',
  view:
    `the reader's view did not open: its page did not load from ${ENGINES_STAGED}/ in the archive ` +
    '(the error is on stderr: oriel:smoke:reader view <errno> <code>)',
  slow: "the reader's view had not opened within 60 seconds",
  start: "the reader view's port took no message",
  refused:
    'the reader view answered its start with something other than `ready`: ONNX Runtime did not start, ' +
    'or its self-test model did not run',
  gone: "the reader view's process ended before it answered",
  timeout:
    "the reader view did not answer within its protocol's limit for a start, 60 seconds: its preload, one " +
    "of its scripts or ONNX Runtime's self-test did not finish",
};

/**
 * What each step of the Claude extension host's start means when the app says it failed (`ExtensionSmokeFailure`
 * in electron/main/extensions/extension-smoke.ts). Each word is Oriel's own, never what the host said. One limit
 * lies over the whole start, HOST_LIMITS.startMs in electron/extension-host/ext-protocol.ts, 30 seconds.
 */
const EXTENSION_STEPS = {
  files:
    `the built-in claude is not in ${BUILT_INS_STAGED}/${BUILT_IN_INDEX} in the archive, or main could not ` +
    'read its files there within the limit, or they are not the ones the index pins ' +
    '(electron/main/extensions/built-ins.ts)',
  view:
    `the extension host's view did not open: its page did not load from ${EXTENSION_HOST_STAGED}/ in the ` +
    'archive (the error is on stderr: oriel:smoke:extension view <errno> <code>)',
  slow: "the extension host's view had not opened within 30 seconds",
  start: "the extension host view's port took no message",
  refused:
    'the extension host answered its start with something other than `ready`: its runtime did not start ' +
    "in a worker, or the extension's script did not load or threw",
  gone: "the extension host view's process ended before it answered",
  timeout:
    "the extension host did not answer within the protocol's limit for a start, 30 seconds: its preload, its " +
    "page, its runtime or the extension's script did not run",
};

/** The translation engine's start, the picture reader's and the extension host's, as `startProblem` reads them. */
const TRANSLATION_START = {
  what: 'the translation engine',
  ok: SMOKE_TRANSLATION_OK,
  failed: SMOKE_TRANSLATION_FAILED,
  steps: TRANSLATION_STEPS,
};
const READER_START = {
  what: 'the picture reader',
  ok: SMOKE_READER_OK,
  failed: SMOKE_READER_FAILED,
  steps: READER_STEPS,
};
const EXTENSION_START = {
  what: "the Claude extension's host",
  ok: SMOKE_EXTENSION_OK,
  failed: SMOKE_EXTENSION_FAILED,
  steps: EXTENSION_STEPS,
};

/** The times a failure's line gives, in words: `binary 12 ms, view 640 ms`. */
function stepTimes(steps) {
  const said = [...steps.matchAll(/ ([a-z]+) (\d+)/g)].map(([, name, ms]) => `${name} ${ms} ms`);
  return said.length ? `the steps that ended took ${said.join(', ')}` : 'no step ended';
}

/**
 * What is wrong with what the app said of one view's start, or nothing. It must have said that the view started;
 * a failure's line names the step it stopped at and how long each step before took.
 */
function startProblem(lines, start) {
  if (lines.includes(start.ok)) {
    return null;
  }
  const failed = lines.map((line) => start.failed.exec(line)).find(Boolean);
  if (!failed) {
    return `the app said nothing of ${start.what} (no ${start.ok})`;
  }
  const [line, step, steps] = failed;
  const meaning = Object.hasOwn(start.steps, step)
    ? start.steps[step]
    : 'a step this script does not know';
  return `${start.what} did not start (${line}): ${meaning}; ${stepTimes(steps)}`;
}

/**
 * What is wrong with what the app said of translation, or nothing. The real translation engine must have
 * started from the archive, and main must have read the page script there whole: as many bytes as were staged.
 */
function translationProblem(lines, pageScriptBytes) {
  const started = startProblem(lines, TRANSLATION_START);
  if (started) {
    return started;
  }
  const read = lines.map((line) => SMOKE_PAGE_SCRIPT.exec(line)?.[1]).find(Boolean);
  if (read === undefined) {
    return lines.includes(SMOKE_PAGE_SCRIPT_FAILED)
      ? `main could not read the page script from the archive (${SMOKE_PAGE_SCRIPT_FAILED})`
      : 'the app said nothing of the page script (no oriel:smoke:page-script <bytes>)';
  }
  if (Number(read) !== pageScriptBytes) {
    return `the app read ${read} bytes of the page script from the archive, and ${pageScriptBytes} were staged`;
  }
  return null;
}

function smokeFailure(run, seconds) {
  if (run.error?.code === 'ETIMEDOUT') {
    return `no answer within ${SMOKE_GUARD_MS / 1000} seconds`;
  }
  if (run.error) {
    return run.error.message;
  }
  if (run.signal) {
    return `killed by ${run.signal}`;
  }
  return (
    `exit code ${run.status} after ${seconds} s, without ${SMOKE_OK}, oriel:smoke:ai-ok, ` +
    'oriel:smoke:models and oriel:smoke:licences'
  );
}

function printSummary(result) {
  const { manifest, electronVersion, target, archive, outside, shipped, fuses, smoke } = result;
  const { icon, licences } = result;
  const row = (label, value) => console.log(`  ${label.padEnd(13)}${value}`);
  const widest = Math.max(...fuses.map((fuse) => fuse.name.length));
  console.log(
    `\n${PRODUCT_NAME} ${manifest.version} for ${process.platform} ${process.arch}, Electron ${electronVersion}`,
  );
  row('App', target.app);
  row(
    'Size',
    `${mib(sizeOf(target.app))}; app.asar ${mib(archive.bytes)}, ${archive.files.size - outside} files; ` +
      `${outside} native files beside it`,
  );
  (shipped?.models ?? [{}]).forEach((model, index) => {
    row(index ? '' : 'Models', model.id ? `${model.name}, ${mib(model.sizeBytes)}` : 'none');
  });
  row('Icon', icon);
  row(
    'Licences',
    `${licences.parts} parts in the archive; Chromium's credits beside it, ${mib(licences.credits.bytes)}`,
  );
  row('Signature', MAC ? 'ad hoc, accepted by codesign --verify --deep --strict' : 'none');
  fuses.forEach(({ name, on, note }, index) => {
    const state = `${name.padEnd(widest)}  ${on ? 'on' : 'off'}`;
    row(index ? '' : 'Fuses', note ? `${state}  (${note})` : state);
  });
  row('Smoke start', smoke);
}

const options = readArguments(process.argv.slice(2));
if (!MAC && !WINDOWS && !LINUX) {
  fail(`Oriel is packaged on macOS, Windows and Linux, not on ${process.platform}.`);
}
if (options.smoke) {
  checkDisplay();
}
checkBuild();
const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const electronVersion = require('electron/package.json').version;

const shipped = options.models ? readModels(options.models) : null;

const { files: staged, packages, patched, licences } = stage(manifest, shipped);
checkStaged(staged);
const own = [...staged.keys()].filter((file) => !file.startsWith('node_modules/')).length;
console.log(
  `Staged ${staged.size} files in ${STAGE}: ${own} of Oriel's own and ${staged.size - own} of the ` +
    `${packages.length} packages the engine needs` +
    `${patched ? ', one of them patched' : ''}, and the list of ${licences.parts} licences. ` +
    "No zone.js, no mock bridge, no source maps of Oriel's, Bergamot's two files and ONNX " +
    "Runtime's two as they are pinned, the extension host's three files, the built-in extensions as " +
    'their index pins them, and nothing of the bridge.',
);

const target = layout(await pack(manifest, electronVersion));
const archive = readArchive(target.archive);
checkArchive(archive, staged, target.archive);
checkOutside(target, staged);
const icon = checkIcon(target, staged);
// Electron validates the archive on macOS and Windows only; there, the packager must have recorded its hash.
const integrity = !LINUX;
if (integrity && !integrityIsRecorded(target, archive.headerHash)) {
  fail(
    `@electron/packager recorded no integrity hash that matches ${target.archive}. ` +
      'With the integrity fuse on, the app would not start; without it, the archive is not validated.',
  );
}
copyCredits(target);
if (shipped) {
  copyModels(target, shipped);
}
console.log(
  `Packaged ${target.archive}: the staged files and nothing else, the engine's native files beside it, ` +
    `Chromium's credits in ${CREDITS_FOLDER}/` +
    `${shipped ? `, ${shipped.models.length} of the models in ${MODELS_FOLDER}/` : ''}.`,
);

const plan = fusePlan(integrity);
await flip(target.binary, plan);
const fuses = await readFuses(target.binary, plan);
if (MAC) {
  checkSignature(target.app);
}
// Signing must have left the native files, the credits and the models as they are listed inside the archive.
const outside = checkOutside(target, staged);
checkCredits(target, licences.credits);
if (shipped) {
  checkModels(target, shipped);
}
console.log(`Flipped and read back ${fuses.length} fuses${MAC ? ', signed ad hoc' : ''}.`);

const smoke = options.smoke
  ? smokeStart(target.binary, shipped, licences.parts, staged.get(PAGE_SCRIPT).length)
  : 'skipped (--no-smoke)';
printSummary({
  manifest,
  electronVersion,
  target,
  archive,
  outside,
  shipped,
  fuses,
  smoke,
  icon,
  licences,
});
