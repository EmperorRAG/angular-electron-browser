import path from 'node:path';

// main.js sits beside the UI build: dist/electron/main.js and dist/browser/. The packaged app keeps that shape.
/** Folder the window UI is served from at `oriel://chrome/`. */
export const UI_ROOT = path.join(__dirname, '..', 'browser');
export const PRELOAD_PATH = path.join(__dirname, 'preload.js');
/** The AI host: the utility process that runs the language model. */
export const AI_HOST_PATH = path.join(__dirname, 'ai-host.js');
/**
 * Folder the translation engine's view is served from at `oriel://engines/`, beside the UI build: its page,
 * engine.js, and Mozilla's script and binary (`tools/electron-build.mjs`, `copyEngines`). The picture reader's
 * view is served from it too, at `oriel://reader/`: its page, reader.js, and ONNX Runtime's script and binary.
 */
export const ENGINES_ROOT = path.join(__dirname, '..', 'engines');
/** The engine view's preload, which passes the port main hands it to the page. */
export const ENGINE_PRELOAD_PATH = path.join(__dirname, 'engine-preload.js');
/**
 * Folder an extension's host is served from at `oriel://ext-host/`, beside the UI build: Oriel's `host.html`,
 * `host.js` and `runtime.js` (`tools/electron-build.mjs`). The extension's own files are served from the bytes main
 * checked when the host started, never from here.
 */
export const EXTENSION_HOST_ROOT = path.join(__dirname, '..', 'extension-host');
/** The extensions built into Oriel, each in a folder of its own: `<id>/manifest.json` and its scripts. */
export const BUILT_IN_EXTENSIONS_ROOT = path.join(__dirname, '..', 'extensions');
/**
 * The build's index of the built-in extensions, with each file's pin (`dist/extensions/index.json`). A package
 * keeps it inside its archive, where Electron's check of the archive covers it; built-ins are never hashed at
 * first use.
 */
export const BUILT_IN_INDEX = path.join(BUILT_IN_EXTENSIONS_ROOT, 'index.json');
/** The script main runs in a web page's isolated world to translate it: main reads its text. */
export const PAGE_SCRIPT_PATH = path.join(__dirname, 'page-script.js');
/** Bergamot's binary. It is never served: main reads it, checks its pin and sends its bytes to the view. */
export const ENGINE_BINARY_PATH = path.join(ENGINES_ROOT, 'bergamot-translator.wasm');
/**
 * ONNX Runtime's binary, which the picture reader runs on (`tools/ort-files.mjs`). It is never served either:
 * main reads it, checks its pin and sends its bytes to the reader's view.
 */
export const READER_BINARY_PATH = path.join(ENGINES_ROOT, 'ort.wasm');
/**
 * The list of the models that came with this copy of Oriel. `tools/package.mjs --models` writes it into the
 * archive, beside main.js, where Electron's check of the archive covers it. A package without models has none.
 */
export const SHIPPED_MODELS_LIST = path.join(__dirname, 'ai-models.json');
/** Where a package puts the files of those models: beside the archive, in `<resources>/models`. */
export const shippedModelsFolder = (): string => path.join(process.resourcesPath, 'models');

/**
 * Oriel's icon files, for a run that shows one itself (`windows/app-icon.ts`). The build puts them beside
 * main.js, and a package keeps the one its system needs in the same place inside the archive.
 */
export const ICONS_FOLDER = path.join(__dirname, 'icons');

/** The archive a packaged Oriel runs from, as it ends the path of the app's root. */
const ARCHIVE = /\.asar$/;
/** The app's root, which main.js lies under in `electron/`: `dist/` in a checkout, the archive in a package. */
const APP_ROOT = path.dirname(__dirname);

/** What the build wrote about the licences of everything Oriel ships (`tools/licences.mjs`), file by file. */
export interface LicenceFiles {
  /** The list: every part with its licence's text. */
  readonly list: string;
  /** What Chromium's credits must be for a tab to have them: the document's size and its SHA-256. */
  readonly pin: string;
  /** Chromium's credits: one document, which a tab loads as it is. */
  readonly document: string;
}

/** The three files in one folder, under the names the build gives them. */
export const licenceFilesIn = (folder: string): LicenceFiles => ({
  list: path.join(folder, 'licences.json'),
  pin: path.join(folder, 'credits.json'),
  document: path.join(folder, 'credits.html'),
});

/**
 * Where those files are in the Oriel that runs from `root`. A checkout has all three in `dist/licences`, beside
 * the UI build. A package has the list and the pin in the same place inside its archive, where Electron's check
 * of the archive covers them, and the document beside the archive, in `<resources>/licences`: a tab loads no
 * file from inside an archive. Electron's check does not reach there, so the document is held to the pin before
 * a tab is given it (`licences/credits.ts`).
 */
export function licenceFiles(root: string = APP_ROOT): LicenceFiles {
  const inside = licenceFilesIn(path.join(root, 'licences'));
  return ARCHIVE.test(root)
    ? { ...inside, document: licenceFilesIn(path.join(path.dirname(root), 'licences')).document }
    : inside;
}

/**
 * The licence files this Oriel reads. An unpackaged one (development and the end-to-end tests) takes all three
 * from the folder `named` when there is one: the tests name theirs in `ORIEL_LICENCES_DIR`, to hand the app
 * credits that are not the pinned ones.
 *
 * A packaged Oriel reads its own, whatever is named: its list and its pin are the ones inside its archive, and
 * the pin is what the document beside the archive is held to. Whoever can set a variable for the app could
 * otherwise name a pin of their own, and with it any document as Oriel's.
 */
export const licenceFilesFor = (
  packaged: boolean,
  named: string | undefined,
  root: string = APP_ROOT,
): LicenceFiles => (!packaged && named ? licenceFilesIn(named) : licenceFiles(root));

/**
 * Whether this copy of Oriel is a packaged one. That is what shuts the doors the tests come in by (a catalogue
 * of their own, an engine that answers by rule, licence files of their own, Chromium's debugging switches).
 *
 * `named` is Electron's own answer, `app.isPackaged`, and it goes by the program's file name alone: whatever is
 * called `electron` is unpackaged to it, and a file can be given another name. So code that runs from an archive
 * is packaged as well, whatever its program is called. A packaged Oriel runs from nowhere else (the fuse
 * `OnlyLoadAppFromAsar`, `tools/package.mjs`), and the AI host goes by the same sign (`electron/ai-host/main.ts`).
 */
export const isPackaged = (named: boolean, root: string = APP_ROOT): boolean =>
  named || ARCHIVE.test(root);
