import { describe, expect, it } from 'vitest';

import { createPageSource } from './page-source';

describe('createPageSource', () => {
  it('reads the file the first time it is asked, and only then', async () => {
    const files: string[] = [];
    const source = createPageSource({
      file: '/app/page-script.js',
      read: (file) => {
        files.push(file);
        return Promise.resolve('(function () {})();\n');
      },
    });
    expect(files).toEqual([]);
    expect(await source()).toBe('(function () {})();\n');
    expect(await source()).toBe('(function () {})();\n');
    expect(files).toEqual(['/app/page-script.js']);
  });

  it('answers null for a file it cannot read, and does not try again', async () => {
    let reads = 0;
    const source = createPageSource({
      file: '/app/page-script.js',
      read: () => {
        reads += 1;
        return Promise.reject(new Error('ENOENT'));
      },
    });
    expect(await source()).toBeNull();
    expect(await source()).toBeNull();
    expect(reads).toBe(1);
  });

  it('answers null when reading throws at once', async () => {
    const source = createPageSource({
      file: '/app/page-script.js',
      read: () => {
        throw new Error('EACCES');
      },
    });
    expect(await source()).toBeNull();
  });
});
