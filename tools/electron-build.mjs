// Bundles the Electron side of the browser:
//   electron/main/main.ts               -> dist/electron/main.js            (main process, Node 24)
//   electron/preload/ui-preload.ts      -> dist/electron/preload.js         (the window UI's preload)
//   electron/ai-host/main.ts            -> dist/electron/ai-host.js         (the utility process that runs the language model)
//   electron/preload/engine-preload.ts  -> dist/electron/engine-preload.js  (the translation engine view's preload)
//   electron/engines/engine-page.ts     -> dist/engines/engine.js           (the engine view's page, oriel://engines/)
//   electron/engines/reader-page.ts     -> dist/engines/reader.js           (the picture reader's page, oriel://reader/)
//   electron/page-script/page-script.ts -> dist/electron/page-script.js     (what main runs in a web page to translate it)
//   electron/extension-host/host-page.ts -> dist/extension-host/host.js     (the extension host's page, oriel://ext-host/)
//   electron/extension-host/runtime.ts  -> dist/extension-host/runtime.js   (an extension's module worker: builds `oriel`)
//   extensions/<id>/background.ts       -> dist/extensions/<id>/background.js (a built-in extension, one bundle each)
//
//   npm run build:electron                 production bundles
//   node tools/electron-build.mjs --dev    source maps and __ORIEL_DEV__ (tools/dev.mjs watches with these)
//
// A preload is ONE CommonJS file built for the "browser" platform on purpose: a sandboxed preload may require
// only `electron`, so an import from Node fails this build instead of failing when the window opens.
//
// The AI host leaves the engine's library (`node-llama-cpp`) out of its bundle: that library is an ES module
// with native files beside it, so the host loads it from node_modules when it runs.
//
// The engine's page and the page script are each ONE classic script for a browser, imports none: the page is
// loaded by engine.html after Mozilla's script, and main runs the page script's text in a page's isolated world.
// So the page script has no source map in a development build either: a line that names one would be part of
// the text main runs.
//
// The reader's page is ONE module instead: reader.html loads it as one, and it imports ONNX Runtime's own file
// (`./ort.js`, copied beside it, never bundled), which reads `import.meta.url` and so runs only as a module.
//
// The icon files that a run shows itself go beside the bundles, in dist/electron/icons/: the main process
// finds them from where it runs (electron/main/windows/app-icon.ts says which run shows which). The engine
// view's page and Bergamot's two files (vendor/bergamot/, never edited) go beside engine.js, in dist/engines/.
// The reader's page and ONNX Runtime's two files (tools/ort-files.mjs, never edited) go there too, beside
// reader.js: the build stops when one of those two is not the file its pin names.
//
// The extension host's page is ONE classic script, and the runtime ONE module that its page starts as a module
// worker: it imports the extension's background module from an address it computes (`./ext/<background>`), so
// nothing of an extension is bundled into it. host.html goes beside them, in dist/extension-host/. A built-in
// extension is ONE module of its own, beside a copy of its manifest, in dist/extensions/<id>/, and
// dist/extensions/index.json pins every file of every built-in by its size and SHA-256 (`builtInIndex`). None of
// these has a source map, in development either: a map beside them would be a file the index does not pin.
//
// The bridge is two ES modules for Node, beside the browser and never inside a package (tools/package.mjs leaves
// dist/bridge/ out): bridge/mcp.ts -> dist/bridge/oriel-mcp.mjs (`bridgeMcp`, the MCP server over stdio that
// tools/oriel-mcp.mjs starts) and bridge/agent.ts -> dist/bridge/oriel-agent.mjs (`bridgeAgent`, the same tools
// from the command line). Each bundles the MCP SDK and zod, so it runs without node_modules beside it.
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build, context } from 'esbuild';
import { ORT_FOLDER, readOrtFiles } from './ort-files.mjs';

const OUT = 'dist/electron';
/** Made by `npm run app-icon`, and committed. The .icns is not among them: only a package uses that one. */
const ICONS = ['oriel.png', 'oriel-mac.png', 'oriel.ico'];
/** The folder `oriel://engines/` is served from (`ENGINES_ROOT` in electron/main/paths.ts). */
const ENGINES_OUT = 'dist/engines';
/**
 * What the engine view loads besides engine.js, copied as it is: the page, and Mozilla's script and binary. And
 * the reader view's page, which loads reader.js: ONNX Runtime's two files are copied from its package, checked.
 */
const ENGINE_FILES = [
  'electron/engines/engine.html',
  'vendor/bergamot/bergamot-translator.js',
  'vendor/bergamot/bergamot-translator.wasm',
  'electron/engines/reader.html',
];
/** The folder `oriel://ext-host/` is served from (`EXTENSION_HOST_ROOT` in electron/main/paths.ts). */
const EXTENSION_HOST_OUT = 'dist/extension-host';
/** The built-in extensions, each in a folder of its own (`BUILT_IN_EXTENSIONS_ROOT`), and their index. */
const BUILT_INS_OUT = 'dist/extensions';
/** Their sources: a folder that holds a `manifest.json` is a built-in. */
const BUILT_INS_SOURCE = 'extensions';
/** What a folder of the output holds that is no file of its own. */
const FINDER_FILE = '.DS_Store';

export function copyIcons() {
  mkdirSync(`${OUT}/icons`, { recursive: true });
  for (const name of ICONS) {
    copyFileSync(`electron/icons/${name}`, `${OUT}/icons/${name}`);
  }
}

/**
 * Copies the views' files into `out`. ONNX Runtime's two are read from the package in `ort` and held to their
 * pins first (`read`): it throws, saying what is wrong, before anything is copied, and writes the bytes it
 * checked, whatever the package's files hold by then.
 */
export function copyEngines({ ort = ORT_FOLDER, out = ENGINES_OUT, read = readOrtFiles } = {}) {
  const checked = read(ort);
  mkdirSync(out, { recursive: true });
  for (const file of ENGINE_FILES) {
    copyFileSync(file, `${out}/${file.slice(file.lastIndexOf('/') + 1)}`);
  }
  for (const { pin, bytes } of checked) {
    writeFileSync(`${out}/${pin.as}`, bytes);
  }
}

/**
 * The build's copy of the views' files, which stops the build when it fails: it says why and calls `exit(1)`, so
 * nothing is bundled beside files that are not the pinned ones.
 */
export function copyEnginesOrExit({
  copy = copyEngines,
  exit = (code) => process.exit(code),
} = {}) {
  try {
    copy();
  } catch (error) {
    console.error(`electron-build: ${error instanceof Error ? error.message : String(error)}`);
    exit(1);
  }
}

/** Copies the extension host's page into `out`. */
export function copyExtensionHost({ out = EXTENSION_HOST_OUT } = {}) {
  mkdirSync(out, { recursive: true });
  copyFileSync('electron/extension-host/host.html', `${out}/host.html`);
}

/** The ids of the built-ins in `source`: each folder that holds a `manifest.json`, sorted. */
function builtInIds(source) {
  if (!existsSync(source)) {
    return [];
  }
  return readdirSync(source, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(`${source}/${entry.name}/manifest.json`))
    .map((entry) => entry.name)
    .sort();
}

/** One target for each built-in of `source`: its background module, as one bundle. */
export function builtInTargets(
  dev = false,
  { source = BUILT_INS_SOURCE, out = BUILT_INS_OUT } = {},
) {
  return Object.fromEntries(
    builtInIds(source).map((id) => [
      `builtIn:${id}`,
      {
        bundle: true,
        format: 'esm',
        external: [],
        minify: false,
        legalComments: 'none',
        logLevel: 'info',
        platform: 'browser',
        target: 'chrome156',
        tsconfig: 'electron/tsconfig.extension-runtime.json',
        define: { __ORIEL_DEV__: String(dev) },
        entryPoints: [`${source}/${id}/background.ts`],
        outfile: `${out}/${id}/background.js`,
        sourcemap: false,
      },
    ]),
  );
}

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The index of the built-ins in `folder`: for each sub-folder, the name, size and SHA-256 of each of its files,
 * sorted by name, and the extensions sorted by id. P1's `readBuiltIns` reads this shape.
 */
export function builtInIndex(folder) {
  const extensions = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.name !== FINDER_FILE && entry.isDirectory())
    .map((entry) => entry.name)
    .sort(byName)
    .map((id) => ({
      id,
      files: readdirSync(`${folder}/${id}`, { withFileTypes: true })
        .filter((entry) => entry.name !== FINDER_FILE && entry.isFile())
        .map((entry) => entry.name)
        .sort(byName)
        .map((name) => {
          const bytes = readFileSync(`${folder}/${id}/${name}`);
          return {
            name,
            size: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
          };
        }),
    }));
  return { oriel: 1, extensions };
}

/** The names of the files of `folder`, sorted, without Finder's. */
function filesOf(folder) {
  return readdirSync(folder)
    .filter((name) => name !== FINDER_FILE)
    .sort(byName);
}

/**
 * Run after the built-ins' bundles are built: copies each built-in's manifest beside its bundle, checks that its
 * folder holds exactly the manifest and the files the manifest names, removes the folder of a built-in whose
 * source is gone, and writes the index. It throws, saying what is wrong, on any mismatch.
 */
export function writeBuiltIns({ source = BUILT_INS_SOURCE, out = BUILT_INS_OUT } = {}) {
  const ids = builtInIds(source);
  mkdirSync(out, { recursive: true });
  // Only the index and the built-ins' folders stay: a folder whose source is gone, and any other file left by
  // hand or by an older build, would be a file that the index does not pin.
  for (const name of filesOf(out)) {
    const kept =
      name === 'index.json' || (ids.includes(name) && statSync(`${out}/${name}`).isDirectory());
    if (!kept) {
      rmSync(`${out}/${name}`, { recursive: true, force: true, maxRetries: 5 });
    }
  }
  for (const id of ids) {
    mkdirSync(`${out}/${id}`, { recursive: true });
    copyFileSync(`${source}/${id}/manifest.json`, `${out}/${id}/manifest.json`);
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(`${out}/${id}/manifest.json`, 'utf8'));
    } catch (error) {
      throw new Error(`The manifest of the built-in ${id} is not JSON: ${String(error)}`);
    }
    const named = manifest?.files;
    if (!Array.isArray(named) || !named.every((name) => typeof name === 'string')) {
      throw new Error(`The manifest of the built-in ${id} names no list of files.`);
    }
    const wanted = [...new Set(['manifest.json', ...named])].sort(byName);
    const found = filesOf(`${out}/${id}`);
    const missing = wanted.filter((name) => !found.includes(name));
    const extra = found.filter((name) => !wanted.includes(name));
    if (missing.length > 0 || extra.length > 0) {
      throw new Error(
        `The built-in ${id} does not hold exactly its manifest's files:` +
          (missing.length > 0 ? ` missing ${missing.join(', ')}.` : '') +
          (extra.length > 0 ? ` not named ${extra.join(', ')}.` : ''),
      );
    }
  }
  writeFileSync(`${out}/index.json`, `${JSON.stringify(builtInIndex(out), null, 2)}\n`);
}

/** The build's writing of the built-ins, which stops the build when it fails, as `copyEnginesOrExit` does. */
export function writeBuiltInsOrExit({
  write = writeBuiltIns,
  exit = (code) => process.exit(code),
} = {}) {
  try {
    write();
  } catch (error) {
    console.error(`electron-build: ${error instanceof Error ? error.message : String(error)}`);
    exit(1);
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
  /** One classic script for a page: no module system, nothing left out of the bundle. */
  const script = {
    ...shared,
    format: 'iife',
    external: [],
    platform: 'browser',
    target: 'chrome156',
    tsconfig: 'electron/tsconfig.engines.json',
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
    enginePreload: {
      ...shared,
      entryPoints: ['electron/preload/engine-preload.ts'],
      outfile: `${OUT}/engine-preload.js`,
      platform: 'browser',
      target: 'chrome156',
      tsconfig: 'electron/tsconfig.preload.json',
    },
    enginePage: {
      ...script,
      entryPoints: ['electron/engines/engine-page.ts'],
      outfile: `${ENGINES_OUT}/engine.js`,
    },
    /** One module for a page: it imports ONNX Runtime's file from beside it, and bundles everything else. */
    readerPage: {
      ...script,
      format: 'esm',
      external: ['./ort.js'],
      entryPoints: ['electron/engines/reader-page.ts'],
      outfile: `${ENGINES_OUT}/reader.js`,
    },
    /** The extension host's page: one classic script, without a source map, in development too. */
    extensionHostPage: {
      ...script,
      entryPoints: ['electron/extension-host/host-page.ts'],
      outfile: `${EXTENSION_HOST_OUT}/host.js`,
      tsconfig: 'electron/tsconfig.extension-host.json',
      sourcemap: false,
    },
    /** An extension's worker: one module, which imports the extension's background from a computed address. */
    extensionRuntime: {
      ...script,
      format: 'esm',
      entryPoints: ['electron/extension-host/runtime.ts'],
      outfile: `${EXTENSION_HOST_OUT}/runtime.js`,
      tsconfig: 'electron/tsconfig.extension-runtime.json',
      sourcemap: false,
    },
    ...builtInTargets(dev),
    pageScript: {
      ...script,
      entryPoints: ['electron/page-script/page-script.ts'],
      outfile: `${OUT}/page-script.js`,
      // Main runs this file's text: no line of it may name a source map, in development either.
      sourcemap: false,
    },
    bridgeMcp: {
      ...shared,
      format: 'esm',
      platform: 'node',
      target: 'node24',
      external: [],
      tsconfig: 'bridge/tsconfig.json',
      entryPoints: ['bridge/mcp.ts'],
      outfile: 'dist/bridge/oriel-mcp.mjs',
    },
    bridgeAgent: {
      ...shared,
      format: 'esm',
      platform: 'node',
      target: 'node24',
      external: [],
      tsconfig: 'bridge/tsconfig.json',
      entryPoints: ['bridge/agent.ts'],
      outfile: 'dist/bridge/oriel-agent.mjs',
    },
  };
}

/**
 * In a watch, what writes the built-ins after a build of target `name` ends. The first builds of all targets run
 * together, so the built-ins are written once every built-in's first build has ended (before that, another's
 * bundle may not be written yet), and then after each good rebuild of one.
 */
export function builtInsAfterBuild(
  names,
  write = () => writeBuiltInsOrExit({ exit: () => undefined }),
) {
  const waiting = new Set(names.filter((name) => name.startsWith('builtIn:')));
  return (name, result) => {
    if (!name.startsWith('builtIn:')) {
      return;
    }
    waiting.delete(name);
    if (waiting.size === 0 && result.errors.length === 0) {
      write();
    }
  };
}

/** Rebuilds on every change. `onEnd(name, result)` runs after each build, the first one included. */
export async function watch(onEnd) {
  copyExtensionHost();
  copyIcons();
  copyEngines();
  const all = targets(true);
  const afterBuild = builtInsAfterBuild(Object.keys(all));
  const contexts = await Promise.all(
    Object.entries(all).map(([name, options]) =>
      context({
        ...options,
        plugins: [
          {
            name: 'notify',
            setup: (b) =>
              b.onEnd((result) => {
                afterBuild(name, result);
                onEnd(name, result);
              }),
          },
        ],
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
  copyExtensionHost();
  copyEnginesOrExit();
  await Promise.all(Object.values(targets(dev)).map((options) => build(options)));
  writeBuiltInsOrExit();
}
