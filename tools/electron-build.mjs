// Bundles the Electron side of the browser:
//   electron/main/main.ts          -> dist/electron/main.js      (main process, Node 24)
//   electron/preload/ui-preload.ts -> dist/electron/preload.js   (the window UI's preload)
//   electron/ai-host/main.ts       -> dist/electron/ai-host.js   (the utility process that runs the language model)
//
//   npm run build:electron                 production bundles
//   node tools/electron-build.mjs --dev    source maps and __ORIEL_DEV__ (tools/dev.mjs watches with these)
//
// The preload is ONE CommonJS file built for the "browser" platform on purpose: a sandboxed preload may require
// only `electron`, so an import from Node fails this build instead of failing when the window opens.
//
// The AI host leaves the engine's library (`node-llama-cpp`) out of its bundle: that library is an ES module
// with native files beside it, so the host loads it from node_modules when it runs.
//
// The icon files that a run shows itself go beside the bundles, in dist/electron/icons/: the main process
// finds them from where it runs (electron/main/windows/app-icon.ts says which run shows which).
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build, context } from 'esbuild';

const OUT = 'dist/electron';
/** Made by `npm run app-icon`, and committed. The .icns is not among them: only a package uses that one. */
const ICONS = ['oriel.png', 'oriel-mac.png', 'oriel.ico'];

export function copyIcons() {
  mkdirSync(`${OUT}/icons`, { recursive: true });
  for (const name of ICONS) {
    copyFileSync(`electron/icons/${name}`, `${OUT}/icons/${name}`);
  }
}

export function targets(dev = false) {
  const shared = {
    bundle: true,
    format: 'cjs',
    external: ['electron'],
    minify: false,
    legalComments: 'none',
    logLevel: 'info',
    sourcemap: dev ? 'linked' : false,
    define: { __ORIEL_DEV__: String(dev) },
  };
  return {
    main: {
      ...shared,
      entryPoints: ['electron/main/main.ts'],
      outfile: `${OUT}/main.js`,
      platform: 'node',
      target: 'node24',
      tsconfig: 'electron/tsconfig.json',
    },
    preload: {
      ...shared,
      entryPoints: ['electron/preload/ui-preload.ts'],
      outfile: `${OUT}/preload.js`,
      platform: 'browser',
      target: 'chrome156',
      tsconfig: 'electron/tsconfig.preload.json',
    },
    aiHost: {
      ...shared,
      entryPoints: ['electron/ai-host/main.ts'],
      outfile: `${OUT}/ai-host.js`,
      platform: 'node',
      target: 'node24',
      tsconfig: 'electron/tsconfig.ai-host.json',
      external: ['electron', 'node-llama-cpp'],
    },
  };
}

/** Rebuilds on every change. `onEnd(name, result)` runs after each build, the first one included. */
export async function watch(onEnd) {
  copyIcons();
  const contexts = await Promise.all(
    Object.entries(targets(true)).map(([name, options]) =>
      context({
        ...options,
        plugins: [{ name: 'notify', setup: (b) => b.onEnd((result) => onEnd(name, result)) }],
      }),
    ),
  );
  await Promise.all(contexts.map((c) => c.watch()));
  return () => Promise.all(contexts.map((c) => c.dispose()));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dev = process.argv.includes('--dev');
  if (!dev) {
    // A development build leaves source maps beside the bundles; a production build must not ship them.
    for (const { outfile } of Object.values(targets())) {
      rmSync(`${outfile}.map`, { force: true });
    }
  }
  copyIcons();
  await Promise.all(Object.values(targets(dev)).map((options) => build(options)));
}
