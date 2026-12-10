import { EXTENSION_LOAD_REFUSALS, STORAGE_PERMISSION_WORDS } from '@oriel/contract';
import * as words from './folder-words';

describe('the words of extensions loaded from a folder', () => {
  it('say every refusal of the contract, and none besides', () => {
    expect(Object.keys(words.LOAD_REFUSED).sort()).toEqual([...EXTENSION_LOAD_REFUSALS].sort());
    for (const reason of EXTENSION_LOAD_REFUSALS) {
      expect(words.LOAD_REFUSED[reason].length).toBeGreaterThan(0);
    }
  });

  it('say each refusal exactly', () => {
    expect(words.LOAD_REFUSED).toEqual({
      busy: 'Another extension is being loaded.',
      'no-manifest': 'That folder holds no manifest.json.',
      manifest: 'Its manifest.json is not one Oriel reads.',
      files: 'A file its manifest names is missing, a link, or not a file.',
      'too-large': 'Its files are larger than Oriel takes (1 MB each, 4 MB together).',
      'built-in': 'An extension built into Oriel has that id.',
      full: '16 extensions are loaded. Remove one first.',
      disk: 'Oriel could not copy its files.',
    });
  });

  it('name the buttons exactly', () => {
    expect(words.LOAD_BUTTON).toBe('Load from folder…');
    expect(words.REMOVE_BUTTON).toBe('Remove');
  });

  it('say what became of a load and of a removal exactly', () => {
    expect(words.LOAD_FAILED).toBe('The extension was not loaded. Try again.');
    expect(words.loadedNews('Page notes')).toBe('Loaded Page notes. It is off.');
    expect(words.replacedNews('Page notes')).toBe('Replaced Page notes. It is off.');
    expect(words.removedNews('Page notes')).toBe('Removed Page notes.');
    expect(words.removeFailed('Page notes')).toBe('Page notes was not removed. Try again.');
  });

  it('say where an extension came from, what damaged means and what no permission means, exactly', () => {
    expect(words.ORIGIN_WORDS).toEqual({
      'built-in': 'Built into Oriel',
      folder: 'Loaded from a folder',
    });
    expect(words.DAMAGED_WORDS).toBe(
      'Its files have changed since Oriel copied them. Load it again, or remove it.',
    );
    expect(words.NO_PERMISSION_WORDS).toBe('It may only show a button.');
  });

  it('take the words of storage from the contract', () => {
    expect(words.STORAGE_PERMISSION_WORDS).toBe(STORAGE_PERMISSION_WORDS);
  });
});
