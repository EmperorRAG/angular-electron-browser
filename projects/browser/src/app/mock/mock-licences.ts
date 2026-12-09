import type { LicenceList } from '@oriel/contract';

/**
 * What the mock answers the licences page with: a few parts in every group, as the main process would list
 * them. The real list is written by the build from the packages that ship; none of it is copied here.
 *
 * Every state of the page can be reached from outside the mock, as the state tables and the unit tests reach
 * the others: the list, its texts and the credits are as below, and a test that wants the list refused, empty
 * or without the credits, or a text refused or missing, makes the request answer so (`fail` in
 * tools/a11y-states/settings.mjs, `refuse` in the page's spec).
 */
export const MOCK_LICENCES: LicenceList = {
  groups: [
    { id: 'oriel', entries: [{ id: 'oriel-1', name: 'Oriel', version: '0.0.0', licence: 'MIT' }] },
    {
      id: 'platform',
      entries: [{ id: 'platform-1', name: 'Electron', version: '45.6.1', licence: 'MIT' }],
    },
    {
      id: 'ui',
      entries: [
        { id: 'ui-1', name: '@angular/core', version: '22.3.2', licence: 'MIT' },
        { id: 'ui-2', name: 'rxjs', version: '7.8.2', licence: 'Apache-2.0' },
      ],
    },
    {
      id: 'design',
      entries: [
        { id: 'design-1', name: 'Google Sans Code', version: '', licence: 'OFL-1.1' },
        { id: 'design-2', name: 'Material Symbols', version: '0.50.0', licence: 'Apache-2.0' },
      ],
    },
    {
      id: 'engine',
      entries: [
        { id: 'engine-1', name: 'llama.cpp', version: 'v1.0.0', licence: 'MIT' },
        { id: 'engine-2', name: 'node-llama-cpp', version: '3.22.4', licence: 'MIT' },
        // A package with three licence files, as one text: each file under its name.
        {
          id: 'engine-3',
          name: 'rc',
          version: '1.2.8',
          licence: '(BSD-2-Clause OR MIT OR Apache-2.0)',
        },
      ],
    },
    {
      id: 'model',
      entries: [{ id: 'model-1', name: 'Gemma 4 E4B', version: '', licence: 'Apache-2.0' }],
    },
    {
      id: 'translation',
      entries: [
        { id: 'translation-1', name: 'Bergamot', version: 'v0.6.0', licence: 'MPL-2.0' },
        { id: 'translation-2', name: 'Marian', version: '', licence: 'MIT' },
        { id: 'translation-3', name: 'Language files', version: '', licence: 'MPL-2.0' },
      ],
    },
  ],
  credits: true,
};

/**
 * A text that stands for a part's licence in the mock: lines as a licence file has them, one longer than any
 * window is wide and one address with no place to break, so the page has to wrap them. `null` for a part the
 * list does not have, as the main process answers.
 */
export function mockLicenceText(id: string): string | null {
  const entry = MOCK_LICENCES.groups
    .flatMap((group) => group.entries)
    .find((each) => each.id === id);
  if (!entry) {
    return null;
  }
  const body = [
    `${entry.licence}`,
    '',
    `This stands for the licence text of ${entry.name} in the mock.`,
    '',
    'Permission is granted, free of charge, to any person obtaining a copy of this software and associated documentation files, to deal in the software without restriction, subject to the conditions that follow.',
    '',
    '    https://licences.example/a-long-address-with-nowhere-to-break-it-in-a-narrow-window/LICENSE-2.0.txt',
    '',
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.',
  ].join('\n');
  return entry.id === 'engine-3'
    ? ['LICENSE.APACHE2', 'LICENSE.BSD', 'LICENSE.MIT']
        .map((file) => `${file}\n${'-'.repeat(file.length)}\n\n${body}`)
        .join('\n\n\n')
    : body;
}

/** The address the mock gives the tab that shows Chromium's credits. The main process's is a file of its own. */
export const MOCK_CREDITS_URL = 'file:///oriel/licences/credits.html';
