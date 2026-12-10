// What the rest of Oriel counts on in the bundles of tools/electron-build.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyEngines, copyEnginesOrExit, targets } from './electron-build.mjs';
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
