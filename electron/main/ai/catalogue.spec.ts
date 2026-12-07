import { describe, expect, it } from 'vitest';
import { CATALOGUE, type CatalogueModel, describeModel, pickModel } from './catalogue';

const GIB = 1024 ** 3;

function model(id: string, minMemoryBytes: number): CatalogueModel {
  return {
    id,
    name: id,
    publisher: 'Fieldwork',
    licence: 'Apache License 2.0',
    file: `${id}.gguf`,
    sizeBytes: 1024,
    sha256: 'a'.repeat(64),
    url: `https://models.example/${id}.gguf`,
    minMemoryBytes,
    format: 'gemma4',
    contextTokens: 2048,
  };
}

describe('the catalogue', () => {
  it('pins every model to one file that cannot change under its address', () => {
    for (const entry of CATALOGUE) {
      expect(entry.sha256, entry.id).toMatch(/^[0-9a-f]{64}$/);
      expect(Number.isSafeInteger(entry.sizeBytes) && entry.sizeBytes > 0, entry.id).toBe(true);
      // One commit of one repository, over https, and the address ends in the file's own name.
      const url = new URL(entry.url);
      expect(url.protocol, entry.id).toBe('https:');
      expect(url.host, entry.id).toBe('huggingface.co');
      expect(url.pathname, entry.id).toMatch(
        /^\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\/[\w.-]+$/,
      );
      expect(url.pathname.endsWith(`/${entry.file}`), entry.id).toBe(true);
      expect(url.search + url.hash + url.username + url.password, entry.id).toBe('');
      // The name on the disk is a plain file name: it can name nothing outside the folder it is put in.
      expect(entry.file, entry.id).toMatch(/^[\w-][\w.-]*\.gguf$/);
      expect(entry.contextTokens, entry.id).toBeGreaterThan(0);
    }
  });

  it('gives every model its own id and its own file', () => {
    expect(new Set(CATALOGUE.map((entry) => entry.id)).size).toBe(CATALOGUE.length);
    expect(new Set(CATALOGUE.map((entry) => entry.file)).size).toBe(CATALOGUE.length);
    expect(new Set(CATALOGUE.map((entry) => entry.sha256)).size).toBe(CATALOGUE.length);
  });

  it('lists the models largest first, each needing more memory than its file is long', () => {
    const needs = CATALOGUE.map((entry) => entry.minMemoryBytes);
    expect(needs).toEqual([...needs].sort((a, b) => b - a));
    for (const entry of CATALOGUE) {
      expect(entry.minMemoryBytes, entry.id).toBeGreaterThan(entry.sizeBytes);
    }
  });
});

describe('pickModel', () => {
  const large = model('large', 13 * GIB);
  const small = model('small', 7 * GIB);
  const list = [large, small];

  it('offers the largest model the computer has room for', () => {
    expect(pickModel(48 * GIB, list)).toBe(large);
    expect(pickModel(13 * GIB, list)).toBe(large);
    expect(pickModel(13 * GIB - 1, list)).toBe(small);
    expect(pickModel(7 * GIB, list)).toBe(small);
  });

  it('offers nothing to a computer with too little memory, or with none that can be counted', () => {
    expect(pickModel(7 * GIB - 1, list)).toBeNull();
    expect(pickModel(0, list)).toBeNull();
    expect(pickModel(Number.NaN, list)).toBeNull();
    expect(pickModel(Number.POSITIVE_INFINITY, list)).toBeNull();
    expect(pickModel(48 * GIB, [])).toBeNull();
  });

  it('offers the models Oriel is built with to the computers they are meant for', () => {
    // What the system reports for a computer sold with 16 GB, with 8 GB, and with 4 GB.
    expect(pickModel(16 * GIB)?.id).toBe('gemma-4-e4b');
    expect(pickModel(13.9 * GIB)?.id).toBe('gemma-4-e4b');
    expect(pickModel(8 * GIB)?.id).toBe('gemma-4-e2b');
    expect(pickModel(7.2 * GIB)?.id).toBe('gemma-4-e2b');
    expect(pickModel(4 * GIB)).toBeNull();
  });
});

describe('describeModel', () => {
  it('says where a model is fetched from by its host, and nothing more of its address', () => {
    expect(describeModel(model('large', GIB), false)).toEqual({
      id: 'large',
      name: 'large',
      publisher: 'Fieldwork',
      licence: 'Apache License 2.0',
      sizeBytes: 1024,
      source: 'models.example',
    });
  });

  it('names no source for a model that came with Oriel', () => {
    expect(describeModel(model('large', GIB), true).source).toBeNull();
  });
});
