// What the rest of Oriel counts on in the bundles of tools/electron-build.mjs.
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { targets } from './electron-build.mjs';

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
