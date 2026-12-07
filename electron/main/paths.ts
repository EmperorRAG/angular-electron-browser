import path from 'node:path';

// main.js sits beside the UI build: dist/electron/main.js and dist/browser/. The packaged app keeps that shape.
/** Folder the window UI is served from at `oriel://chrome/`. */
export const UI_ROOT = path.join(__dirname, '..', 'browser');
export const PRELOAD_PATH = path.join(__dirname, 'preload.js');
