// What the rest of Oriel counts on in the bundles of tools/electron-build.mjs.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  builtInIndex,
  builtInsAfterBuild,
  builtInTargets,
  copyEngines,
  copyEnginesOrExit,
  copyExtensionHost,
  targets,
  writeBuiltIns,
  writeBuiltInsOrExit,
} from './electron-build.mjs';
import { ORT, ORT_FOLDER, readOrtFiles } from './ort-files.mjs';

const made = [];
afterEach(() => {
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

const temporary = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-engines-'));
  made.push(root);
  return root;
};

/** A copy of the installed package's manifest and ONNX Runtime's two files, in a folder of the spec's own. */
function copyOfOrt() {
  const ort = temporary();
  fs.copyFileSync(path.join(ORT_FOLDER, 'package.json'), path.join(ort, 'package.json'));
  for (const pin of ORT.files) {
    fs.mkdirSync(path.dirname(path.join(ort, pin.from)), { recursive: true });
    fs.copyFileSync(path.join(ORT_FOLDER, pin.from), path.join(ort, pin.from));
  }
  return ort;
}

/** Flips one bit in the middle of a file. */
function spoil(file) {
  const bytes = fs.readFileSync(file);
  bytes[bytes.length >> 1] ^= 1;
  fs.writeFileSync(file, bytes);
}

const [ORT_SCRIPT] = ORT.files;

describe('targets', () => {
  it('builds the page script without a source map, in development too', () => {
    // Main runs the file's text in a page: a line that names a source map would be part of it.
    expect(targets(true).pageScript.sourcemap).toBe(false);
    expect(targets(false).pageScript.sourcemap).toBe(false);
  });

  it('builds the engine’s page and the page script as one classic script each, for a browser', () => {
    for (const dev of [true, false]) {
      for (const name of ['enginePage', 'pageScript']) {
        expect(targets(dev)[name], name).toMatchObject({
          bundle: true,
          format: 'iife',
          platform: 'browser',
          target: 'chrome156',
          external: [],
        });
      }
    }
  });

  it('builds the reader’s page as one module for a browser, with ONNX Runtime’s file left out', () => {
    for (const dev of [true, false]) {
      expect(targets(dev).readerPage).toMatchObject({
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'chrome156',
        external: ['./ort.js'],
        tsconfig: 'electron/tsconfig.engines.json',
      });
    }
  });

  it('leaves the page’s import of ./ort.js as it is written, and bundles the page’s own modules', async () => {
    // The page loads ONNX Runtime's own file from beside it: the bundle must ask for that address, not hold it.
    const { entryPoints: _a, outfile: _b, ...options } = targets().readerPage;
    const result = await build({
      ...options,
      logLevel: 'silent',
      write: false,
      stdin: {
        contents:
          "import { READER_SIDE } from './reader-protocol';\n" +
          "const ort = await import('./ort.js');\n" +
          'export const side = READER_SIDE + Object.keys(ort).length;\n',
        resolveDir: 'electron/engines',
        sourcefile: 'electron/engines/probe.ts',
        loader: 'ts',
      },
    });
    const text = result.outputFiles.map((file) => file.text).join('');
    expect(text).toContain('import("./ort.js")');
    expect(text).not.toContain("from './reader-protocol'");
    expect(text).toMatch(/READER_SIDE = 2048/);
  });

  it('builds the engine view’s preload as the UI’s preload is built', () => {
    const { enginePreload, preload } = targets(true);
    const { entryPoints: _a, outfile: _b, ...engine } = enginePreload;
    const { entryPoints: _c, outfile: _d, ...ui } = preload;
    expect(engine).toEqual(ui);
  });

  it('writes the bundles under the names electron/main/paths.ts gives them', () => {
    const all = targets();
    expect(all.enginePreload.outfile).toBe('dist/electron/engine-preload.js');
    expect(all.pageScript.outfile).toBe('dist/electron/page-script.js');
    expect(all.enginePage.outfile).toBe('dist/engines/engine.js');
    expect(all.readerPage.outfile).toBe('dist/engines/reader.js');
  });
});

describe('the extension host’s targets', () => {
  it('builds the host’s page as one classic script, without a source map, in development too', () => {
    for (const dev of [true, false]) {
      expect(targets(dev).extensionHostPage).toMatchObject({
        bundle: true,
        format: 'iife',
        platform: 'browser',
        target: 'chrome156',
        external: [],
        entryPoints: ['electron/extension-host/host-page.ts'],
        outfile: 'dist/extension-host/host.js',
        tsconfig: 'electron/tsconfig.extension-host.json',
        sourcemap: false,
      });
    }
  });

  it('builds the runtime as one module, without a source map, in development too', () => {
    for (const dev of [true, false]) {
      expect(targets(dev).extensionRuntime).toMatchObject({
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'chrome156',
        external: [],
        entryPoints: ['electron/extension-host/runtime.ts'],
        outfile: 'dist/extension-host/runtime.js',
        tsconfig: 'electron/tsconfig.extension-runtime.json',
        sourcemap: false,
      });
    }
  });

  it('puts the host’s targets after the reader’s page and before the page script', () => {
    const names = Object.keys(targets());
    const at = (name) => names.indexOf(name);
    expect(at('extensionHostPage')).toBe(at('readerPage') + 1);
    expect(at('extensionRuntime')).toBe(at('extensionHostPage') + 1);
    expect(at('pageScript')).toBeGreaterThan(at('extensionRuntime'));
    for (const name of names.filter((n) => n.startsWith('builtIn:'))) {
      expect(at(name), name).toBeGreaterThan(at('extensionRuntime'));
      expect(at(name), name).toBeLessThan(at('pageScript'));
    }
  });

  it('builds a built-in for each folder that holds a manifest, as one module without a source map', () => {
    const source = temporary();
    fs.mkdirSync(path.join(source, 'beta'));
    fs.writeFileSync(path.join(source, 'beta', 'manifest.json'), '{}');
    fs.mkdirSync(path.join(source, 'alpha'));
    fs.writeFileSync(path.join(source, 'alpha', 'manifest.json'), '{}');
    fs.mkdirSync(path.join(source, 'protocol-only'));
    fs.writeFileSync(path.join(source, 'protocol-only', 'claude-protocol.ts'), 'export {};');
    fs.writeFileSync(path.join(source, 'manifest.json'), '{}');
    for (const dev of [true, false]) {
      const built = builtInTargets(dev, { source, out: 'dist/extensions' });
      expect(Object.keys(built)).toEqual(['builtIn:alpha', 'builtIn:beta']);
      expect(built['builtIn:alpha']).toMatchObject({
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'chrome156',
        external: [],
        entryPoints: [`${source}/alpha/background.ts`],
        outfile: 'dist/extensions/alpha/background.js',
        tsconfig: 'electron/tsconfig.extension-runtime.json',
        sourcemap: false,
      });
    }
  });

  it('gives no built-in when the source folder is missing', () => {
    expect(builtInTargets(false, { source: path.join(temporary(), 'none') })).toEqual({});
  });

  it('takes the repository’s built-ins into the targets', () => {
    const expected = fs
      .readdirSync('extensions', { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .filter((entry) => fs.existsSync(path.join('extensions', entry.name, 'manifest.json')))
      .map((entry) => `builtIn:${entry.name}`)
      .sort();
    expect(Object.keys(targets()).filter((name) => name.startsWith('builtIn:'))).toEqual(expected);
  });

  it('bundles a computed import in the runtime, and nothing from ./ext/', async () => {
    const { entryPoints, outfile: _b, ...options } = targets().extensionRuntime;
    const result = await build({
      ...options,
      entryPoints,
      logLevel: 'silent',
      write: false,
      metafile: true,
    });
    const text = result.outputFiles.map((file) => file.text).join('');
    // The import's argument is a name, never a literal or a template: esbuild would bundle what matches those.
    expect(text).toMatch(/\bimport\(address\)/);
    expect(text).not.toMatch(/\bimport\(\s*[`'"]/);
    expect(text).not.toMatch(/__glob|globImport/);
    const inputs = Object.keys(result.metafile.inputs);
    expect(inputs.length).toBeGreaterThan(1);
    expect(
      inputs.filter(
        (input) => input.includes('/ext/') || !input.startsWith('electron/extension-host/'),
      ),
    ).toEqual([]);
  });

  it('would bundle the folder if the import were a template: the reason the address is computed', async () => {
    const root = temporary();
    fs.mkdirSync(path.join(root, 'ext'));
    fs.writeFileSync(path.join(root, 'ext', 'stranger.js'), 'export const STRANGER_CODE = 1;\n');
    const { entryPoints: _a, outfile: _b, tsconfig: _c, ...options } = targets().extensionRuntime;
    const result = await build({
      ...options,
      logLevel: 'silent',
      write: false,
      stdin: {
        contents: 'const name = String(Math.random());\nawait import(`./ext/${name}`);\n',
        resolveDir: root,
        sourcefile: 'probe.js',
        loader: 'js',
      },
    });
    expect(result.outputFiles.map((file) => file.text).join('')).toContain('STRANGER_CODE');
  });
});

describe('copyExtensionHost', () => {
  it('copies host.html as it is', () => {
    const out = path.join(temporary(), 'extension-host');
    copyExtensionHost({ out });
    expect(fs.readdirSync(out)).toEqual(['host.html']);
    expect(fs.readFileSync(path.join(out, 'host.html'))).toEqual(
      fs.readFileSync('electron/extension-host/host.html'),
    );
  });
});

/** A built-in's manifest, as far as the build reads it. */
const manifest = (files) =>
  JSON.stringify({ id: 'x', files, background: files[0] ?? 'background.js' });

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

describe('builtInIndex', () => {
  it('lists each built-in’s files with their sizes and SHA-256, sorted, and skips Finder’s file', () => {
    const folder = temporary();
    for (const [id, files] of [
      ['zeta', { 'manifest.json': '{"z":1}', 'background.js': 'export {};\n' }],
      ['alpha', { 'manifest.json': '{}', 'b.js': 'b', 'a.js': 'aa' }],
    ]) {
      fs.mkdirSync(path.join(folder, id));
      for (const [name, text] of Object.entries(files)) {
        fs.writeFileSync(path.join(folder, id, name), text);
      }
      fs.writeFileSync(path.join(folder, id, '.DS_Store'), 'finder');
    }
    fs.writeFileSync(path.join(folder, '.DS_Store'), 'finder');
    fs.writeFileSync(path.join(folder, 'index.json'), '{}');
    const file = (name, text) => ({ name, size: Buffer.byteLength(text), sha256: sha256(text) });
    expect(builtInIndex(folder)).toEqual({
      oriel: 1,
      extensions: [
        {
          id: 'alpha',
          files: [file('a.js', 'aa'), file('b.js', 'b'), file('manifest.json', '{}')],
        },
        {
          id: 'zeta',
          files: [file('background.js', 'export {};\n'), file('manifest.json', '{"z":1}')],
        },
      ],
    });
  });
});

describe('writeBuiltIns', () => {
  /** A source folder with the given built-ins, and an output folder with their bundles built. */
  function lay(builtIns) {
    const source = temporary();
    const out = path.join(temporary(), 'extensions');
    for (const [id, files] of Object.entries(builtIns)) {
      fs.mkdirSync(path.join(source, id));
      fs.writeFileSync(path.join(source, id, 'manifest.json'), manifest(files));
      fs.mkdirSync(path.join(out, id), { recursive: true });
      for (const name of files) {
        fs.writeFileSync(path.join(out, id, name), `// ${id}/${name}\n`);
      }
    }
    return { source, out };
  }

  it('copies the manifests beside the bundles, and writes the index of what it holds', () => {
    const { source, out } = lay({ one: ['background.js'], two: ['background.js'] });
    fs.mkdirSync(path.join(source, 'protocol-only'));
    writeBuiltIns({ source, out });
    for (const id of ['one', 'two']) {
      expect(fs.readFileSync(path.join(out, id, 'manifest.json'))).toEqual(
        fs.readFileSync(path.join(source, id, 'manifest.json')),
      );
    }
    const index = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'));
    expect(index).toEqual(builtInIndex(out));
    expect(index.extensions.map((entry) => entry.id)).toEqual(['one', 'two']);
    expect(index.extensions[0].files.map((entry) => entry.name)).toEqual([
      'background.js',
      'manifest.json',
    ]);
    expect(
      fs
        .readdirSync(out)
        .filter((name) => name !== '.DS_Store')
        .sort(),
    ).toEqual(['index.json', 'one', 'two']);
  });

  it('removes the folder of a built-in whose source is gone', () => {
    const { source, out } = lay({ kept: ['background.js'] });
    fs.mkdirSync(path.join(out, 'gone'));
    fs.writeFileSync(path.join(out, 'gone', 'background.js'), 'old');
    writeBuiltIns({ source, out });
    expect(fs.existsSync(path.join(out, 'gone'))).toBe(false);
    const index = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'));
    expect(index.extensions.map((entry) => entry.id)).toEqual(['kept']);
  });

  it('removes every other entry at the top, files too, and keeps only the index and the built-ins', () => {
    const { source, out } = lay({ kept: ['background.js'] });
    fs.writeFileSync(path.join(out, 'notes.txt'), 'left by hand');
    fs.writeFileSync(path.join(out, 'index.json'), 'old');
    fs.writeFileSync(path.join(out, 'protocol-only'), 'a file where no built-in is');
    writeBuiltIns({ source, out });
    expect(
      fs
        .readdirSync(out)
        .filter((name) => name !== '.DS_Store')
        .sort(),
    ).toEqual(['index.json', 'kept']);
    expect(JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'))).toEqual(
      builtInIndex(out),
    );
  });

  it('writes an index of no extension when there is no built-in', () => {
    const { source, out } = lay({});
    writeBuiltIns({ source, out });
    expect(JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'))).toEqual({
      oriel: 1,
      extensions: [],
    });
  });

  it('throws when a built-in’s folder holds a file its manifest does not name', () => {
    const { source, out } = lay({ one: ['background.js'] });
    fs.writeFileSync(path.join(out, 'one', 'background.js.map'), '{}');
    expect(() => writeBuiltIns({ source, out })).toThrow(/one.*not named background\.js\.map/);
    expect(fs.existsSync(path.join(out, 'index.json'))).toBe(false);
  });

  it('throws when a built-in’s folder lacks a file its manifest names', () => {
    const { source, out } = lay({ one: ['background.js'] });
    fs.rmSync(path.join(out, 'one', 'background.js'));
    expect(() => writeBuiltIns({ source, out })).toThrow(/one.*missing background\.js/);
  });

  it('throws when a manifest is not JSON, or names no list of files', () => {
    const { source, out } = lay({ one: ['background.js'] });
    fs.writeFileSync(path.join(source, 'one', 'manifest.json'), '{');
    expect(() => writeBuiltIns({ source, out })).toThrow(
      /manifest of the built-in one is not JSON/,
    );
    fs.writeFileSync(path.join(source, 'one', 'manifest.json'), '{"files":"background.js"}');
    expect(() => writeBuiltIns({ source, out })).toThrow(/names no list of files/);
  });

  it('stops the build with 1, and says why, when it fails', () => {
    const { source, out } = lay({ one: ['background.js'] });
    fs.writeFileSync(path.join(out, 'one', 'extra.js'), '');
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const codes = [];
    writeBuiltInsOrExit({
      write: () => writeBuiltIns({ source, out }),
      exit: (code) => codes.push(code),
    });
    expect(codes).toEqual([1]);
    expect(said).toHaveBeenCalledWith(
      expect.stringMatching(/^electron-build: .*not named extra\.js/),
    );
  });
});

describe('builtInsAfterBuild', () => {
  const ok = { errors: [] };
  const broken = { errors: [{ text: 'no' }] };

  it('writes the built-ins once every built-in’s first build has ended, then after each good rebuild', () => {
    const writes = vi.fn();
    const after = builtInsAfterBuild(
      ['enginePage', 'builtIn:one', 'builtIn:two', 'pageScript'],
      writes,
    );
    after('builtIn:one', ok);
    after('enginePage', ok);
    expect(writes).not.toHaveBeenCalled();
    after('builtIn:two', ok);
    expect(writes).toHaveBeenCalledTimes(1);
    after('builtIn:one', ok);
    expect(writes).toHaveBeenCalledTimes(2);
    after('pageScript', ok);
    after('builtIn:two', broken);
    expect(writes).toHaveBeenCalledTimes(2);
  });

  it('writes nothing after a first round whose last built-in failed, and writes at its next good build', () => {
    const writes = vi.fn();
    const after = builtInsAfterBuild(['builtIn:one'], writes);
    after('builtIn:one', broken);
    expect(writes).not.toHaveBeenCalled();
    after('builtIn:one', ok);
    expect(writes).toHaveBeenCalledTimes(1);
  });
});

describe('copyEngines', () => {
  it('copies the views’ pages and files, and ONNX Runtime’s two as the package holds them', () => {
    const out = path.join(temporary(), 'engines');
    copyEngines({ out });
    expect(fs.readdirSync(out).sort()).toEqual([
      'bergamot-translator.js',
      'bergamot-translator.wasm',
      'engine.html',
      'ort.js',
      'ort.wasm',
      'reader.html',
    ]);
    expect(fs.readFileSync(path.join(out, 'reader.html'))).toEqual(
      fs.readFileSync('electron/engines/reader.html'),
    );
    for (const pin of ORT.files) {
      expect(fs.readFileSync(path.join(out, pin.as)), pin.as).toEqual(
        fs.readFileSync(path.join(ORT_FOLDER, pin.from)),
      );
    }
  });

  it('stops before it copies anything when one of ONNX Runtime’s files is not as pinned', () => {
    const ort = copyOfOrt();
    spoil(path.join(ort, ORT_SCRIPT.from));
    const out = path.join(temporary(), 'engines');
    expect(() => copyEngines({ ort, out })).toThrow(`It is not the file Oriel ships as ort.js`);
    expect(fs.existsSync(out)).toBe(false);
  });

  it('writes the bytes it checked, also when the package’s file changes after the check', () => {
    const ort = copyOfOrt();
    const out = path.join(temporary(), 'engines');
    copyEngines({
      ort,
      out,
      read: (folder) => {
        const checked = readOrtFiles(folder);
        spoil(path.join(folder, ORT_SCRIPT.from));
        return checked;
      },
    });
    expect(fs.readFileSync(path.join(out, ORT_SCRIPT.as))).toEqual(
      fs.readFileSync(path.join(ORT_FOLDER, ORT_SCRIPT.from)),
    );
  });
});

describe('copyEnginesOrExit', () => {
  /** An exit that, like the process's own, never returns to its caller. */
  const exitInto = (codes) => (code) => {
    codes.push(code);
    throw new Error('exited');
  };

  it('stops the build with 1, and says why, when ONNX Runtime’s files are not as pinned', () => {
    const ort = copyOfOrt();
    spoil(path.join(ort, ORT_SCRIPT.from));
    const out = path.join(temporary(), 'engines');
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const codes = [];
    expect(() =>
      copyEnginesOrExit({ copy: () => copyEngines({ ort, out }), exit: exitInto(codes) }),
    ).toThrow('exited');
    expect(codes).toEqual([1]);
    expect(said).toHaveBeenCalledWith(
      expect.stringMatching(/^electron-build: .*It is not the file Oriel ships as ort\.js/),
    );
    expect(fs.existsSync(out)).toBe(false);
  });

  it('lets the build go on when the files are copied', () => {
    const out = path.join(temporary(), 'engines');
    const codes = [];
    copyEnginesOrExit({ copy: () => copyEngines({ out }), exit: exitInto(codes) });
    expect(codes).toEqual([]);
    expect(fs.existsSync(path.join(out, 'ort.wasm'))).toBe(true);
  });
});

describe('the bridge', () => {
  /**
   * The MCP server built into a folder of the spec's own, in the place the build gives it (dist/bridge/), with a
   * copy of tools/oriel-mcp.mjs beside, in tools/.
   */
  async function builtBridge() {
    const root = temporary();
    const { outfile: _outfile, ...options } = targets().bridgeMcp;
    await build({
      ...options,
      logLevel: 'silent',
      outfile: path.join(root, 'dist', 'bridge', 'oriel-mcp.mjs'),
    });
    fs.mkdirSync(path.join(root, 'tools'));
    fs.copyFileSync('tools/oriel-mcp.mjs', path.join(root, 'tools', 'oriel-mcp.mjs'));
    return root;
  }

  it('builds the MCP server and the command line as one ES module each for Node, bundling everything', () => {
    for (const dev of [true, false]) {
      const { bridgeMcp, bridgeAgent } = targets(dev);
      for (const target of [bridgeMcp, bridgeAgent]) {
        expect(target).toMatchObject({
          bundle: true,
          format: 'esm',
          platform: 'node',
          target: 'node24',
          external: [],
          tsconfig: 'bridge/tsconfig.json',
        });
        expect(target.banner).toBeUndefined();
      }
      expect(bridgeMcp.entryPoints).toEqual(['bridge/mcp.ts']);
      expect(bridgeMcp.outfile).toBe('dist/bridge/oriel-mcp.mjs');
      expect(bridgeAgent.entryPoints).toEqual(['bridge/agent.ts']);
      expect(bridgeAgent.outfile).toBe('dist/bridge/oriel-agent.mjs');
    }
  });

  it('passes the self-check, built into a folder of its own, and started by tools/oriel-mcp.mjs', async () => {
    const { selfCheck } = await import('../bridge/self-check');
    const root = await builtBridge();
    expect(await selfCheck(path.join(root, 'dist', 'bridge', 'oriel-mcp.mjs'))).toEqual([]);
    expect(await selfCheck(path.join(root, 'tools', 'oriel-mcp.mjs'))).toEqual([]);
  }, 60_000);

  it('fails the self-check for a server that prints a stray line to stdout', async () => {
    const { selfCheck } = await import('../bridge/self-check');
    const root = await builtBridge();
    const noisy = path.join(root, 'dist', 'bridge', 'noisy.mjs');
    fs.writeFileSync(
      noisy,
      "process.stdout.write('starting the bridge\\n');\nawait import('./oriel-mcp.mjs');\n",
    );
    const failures = await selfCheck(noisy);
    expect(failures).toEqual([
      'the server wrote a line to stdout that is not JSON-RPC: "starting the bridge"',
    ]);
  }, 60_000);

  it('says "Run npm run build first" on stderr, and nothing on stdout, when the bundle is not there', async () => {
    const { spawnSync } = await import('node:child_process');
    const root = temporary();
    fs.mkdirSync(path.join(root, 'tools'));
    fs.copyFileSync('tools/oriel-mcp.mjs', path.join(root, 'tools', 'oriel-mcp.mjs'));
    // From another working folder: the bundle is found from the file's own place.
    const run = spawnSync(process.execPath, [path.join(root, 'tools', 'oriel-mcp.mjs')], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
      input: '',
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toBe('Run npm run build first: dist/bridge/oriel-mcp.mjs is not there.\n');
  });
});
