import path from 'node:path';

// main.js sits beside the UI build: dist/electron/main.js and dist/browser/. The packaged app keeps that shape.
/** Folder the window UI is served from at `oriel://chrome/`. */
export const UI_ROOT = path.join(__dirname, '..', 'browser');
export const PRELOAD_PATH = path.join(__dirname, 'preload.js');
/** The AI host: the utility process that runs the language model. */
export const AI_HOST_PATH = path.join(__dirname, 'ai-host.js');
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

/**
 * What the build wrote about the licences of everything Oriel ships (`tools/licences.mjs`): the list with every
 * text, and Chromium's own credits. It lies beside the UI build, and in the same place inside a package's
 * archive, where Electron's check of the archive covers it.
 */
export const LICENCES_FOLDER = path.join(__dirname, '..', 'licences');
/** The list in that folder: every part with its licence's text. */
export const LICENCES_LIST = path.join(LICENCES_FOLDER, 'licences.json');
/** Chromium's credits in that folder: one document, which a tab loads as it is. */
export const LICENCES_CREDITS = path.join(LICENCES_FOLDER, 'credits.html');

/** The archive a packaged Oriel runs from, as it ends the path of the app's root. */
const ARCHIVE = /\.asar$/;
/** The app's root, which main.js lies under in `electron/`: `dist/` in a checkout, the archive in a package. */
const APP_ROOT = path.dirname(__dirname);

/**
 * Whether this copy of Oriel is a packaged one. That is what shuts the doors the tests come in by (a catalogue
 * of their own, an engine that answers by rule, Chromium's debugging switches).
 *
 * `named` is Electron's own answer, `app.isPackaged`, and it goes by the program's file name alone: whatever is
 * called `electron` is unpackaged to it, and a file can be given another name. So code that runs from an archive
 * is packaged as well, whatever its program is called. A packaged Oriel runs from nowhere else (the fuse
 * `OnlyLoadAppFromAsar`, `tools/package.mjs`), and the AI host goes by the same sign (`electron/ai-host/main.ts`).
 */
export const isPackaged = (named: boolean, root: string = APP_ROOT): boolean =>
  named || ARCHIVE.test(root);
