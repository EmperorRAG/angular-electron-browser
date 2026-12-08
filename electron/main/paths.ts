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
