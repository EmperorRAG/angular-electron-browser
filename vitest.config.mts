// Unit tests of everything that runs in Node: the contract, the main process, the AI host and the build's own
// gates in `tools/` (`npm run test:node`). Angular's specs run through `ng test`, which has its own Vitest setup
// and ignores this file.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  define: { __ORIEL_DEV__: 'false' },
  resolve: {
    alias: {
      '@oriel/contract': at('./contract/index.ts'),
      // Specs test pure modules and pass plain objects where Electron's would go.
      electron: at('./electron/testing/electron.stub.ts'),
    },
  },
  test: {
    name: 'node',
    environment: 'node',
    include: [
      'contract/**/*.spec.ts',
      'electron/**/*.spec.ts',
      'extensions/**/*.spec.ts',
      'bridge/**/*.spec.ts',
      'tools/**/*.spec.mjs',
    ],
    restoreMocks: true,
  },
});
