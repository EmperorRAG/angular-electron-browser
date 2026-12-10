import { describe, expect, it } from 'vitest';
import type { ExtensionPermission } from '@oriel/contract';
import { loadQuestion, permissionWords, removeQuestion } from './load-questions';
import type { ExtensionManifest } from './manifest';

const AUTOMATION =
  'Open tabs of its own, and see and control them and the tabs you hand it, asking first for each site';
const INTERFACE =
  'See and control Oriel’s own window, its menus and pages included, while its own switch is on';
const ENDPOINT = 'Talk with programs on this computer that you let connect';
const STORAGE = 'Keep data of its own on this computer, 1 MB at most';

function manifest(permissions: readonly ExtensionPermission[]): ExtensionManifest {
  return {
    oriel: 1,
    id: 'notes',
    name: 'Notes',
    version: '1.2.0',
    author: 'Ann Example',
    description: 'Keeps notes.',
    permissions,
    background: 'main.js',
    files: ['main.js'],
    action: null,
    commands: [],
  };
}

describe('the question before an extension is loaded', () => {
  it('says that one with no permission may only show a button', () => {
    expect(loadQuestion(manifest([]), null)).toStrictEqual({
      message: 'Load the extension “Notes” 1.2.0?',
      detail:
        'It says it is by Ann Example. It may only show a button. Oriel keeps a copy of its files and leaves it ' +
        'off until you turn it on. Nobody but its author has checked its code.',
      yes: 'Load',
      no: 'Cancel',
    });
  });

  it('says what one permission lets it do', () => {
    expect(loadQuestion(manifest(['storage']), null)).toStrictEqual({
      message: 'Load the extension “Notes” 1.2.0?',
      detail:
        `It says it is by Ann Example. It may: ${STORAGE}. Oriel keeps a copy of its files and leaves it ` +
        'off until you turn it on. Nobody but its author has checked its code.',
      yes: 'Load',
      no: 'Cancel',
    });
  });

  it('names all four permissions in the contract’s order, joined by "; ", whatever the manifest’s order', () => {
    const question = loadQuestion(
      manifest(['storage', 'endpoint', 'interface', 'automation']),
      null,
    );
    expect(question.detail).toBe(
      `It says it is by Ann Example. It may: ${AUTOMATION}; ${INTERFACE}; ${ENDPOINT}; ${STORAGE}. ` +
        'Oriel keeps a copy of its files and leaves it off until you turn it on. Nobody but its author has ' +
        'checked its code.',
    );
  });

  it('asks to replace the version loaded before', () => {
    expect(loadQuestion(manifest(['automation']), '1.0.0')).toStrictEqual({
      message: 'Replace “Notes” 1.0.0 with 1.2.0?',
      detail:
        `It says it is by Ann Example. It may: ${AUTOMATION}. Oriel keeps a copy of its new files and turns ` +
        'it off until you turn it on again. Nobody but its author has checked its code.',
      yes: 'Replace',
      no: 'Cancel',
    });
  });

  it('offers no checkbox', () => {
    expect(loadQuestion(manifest([]), null)).not.toHaveProperty('checkbox');
    expect(loadQuestion(manifest([]), '1.0.0')).not.toHaveProperty('checkbox');
  });
});

describe('the question before a loaded extension is removed', () => {
  it('says that its files and its data go', () => {
    expect(removeQuestion('Notes')).toStrictEqual({
      message: 'Remove “Notes”?',
      detail: 'Its files and the data it kept are deleted.',
      yes: 'Remove',
      no: 'Cancel',
    });
  });
});

describe('the permissions in words', () => {
  it('says each as the Extensions page says it', () => {
    expect(permissionWords(['automation'])).toBe(AUTOMATION);
    expect(permissionWords(['interface'])).toBe(INTERFACE);
    expect(permissionWords(['endpoint'])).toBe(ENDPOINT);
    expect(permissionWords(['storage'])).toBe(STORAGE);
    expect(permissionWords([])).toBe('');
  });

  it('writes the typographic apostrophe, never a straight one', () => {
    expect(permissionWords(['interface'])).not.toContain("'");
  });
});
