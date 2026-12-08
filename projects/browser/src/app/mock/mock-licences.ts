import type { LicenceList } from '@oriel/contract';

/**
 * What the mock answers the licences page with: a few parts in every group, as the main process would list
 * them. The real list is written by the build from the packages that ship; none of it is copied here.
 */
export const MOCK_LICENCES: LicenceList = {
  groups: [
    { id: 'oriel', entries: [{ id: 'oriel', name: 'Oriel', version: '0.0.0', licence: 'MIT' }] },
    {
      id: 'platform',
      entries: [{ id: 'electron', name: 'Electron', version: '45.6.1', licence: 'MIT' }],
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
        { id: 'design-1', name: 'Roboto Flex', version: '', licence: 'OFL-1.1' },
        { id: 'design-2', name: 'Material Symbols', version: '', licence: 'Apache-2.0' },
      ],
    },
    {
      id: 'engine',
      entries: [
        { id: 'engine-1', name: 'node-llama-cpp', version: '3.22.4', licence: 'MIT' },
        { id: 'engine-2', name: 'llama.cpp', version: '', licence: 'MIT' },
      ],
    },
    {
      id: 'model',
      entries: [{ id: 'model-1', name: 'Gemma 4 E4B', version: '', licence: 'Apache-2.0' }],
    },
  ],
  credits: true,
};

/** A text that stands for a part's licence in the mock: enough lines to wrap and to scroll. */
export function mockLicenceText(id: string): string | null {
  const entry = MOCK_LICENCES.groups
    .flatMap((group) => group.entries)
    .find((each) => each.id === id);
  if (!entry) {
    return null;
  }
  return [
    `${entry.licence}`,
    '',
    `This stands for the licence text of ${entry.name} in the mock.`,
    '',
    'Permission is granted, free of charge, to any person obtaining a copy of this software and associated',
    'documentation files, to deal in the software without restriction, subject to the conditions that follow.',
    '',
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.',
  ].join('\n');
}

/** The address the mock gives the tab that shows Chromium's credits. The main process's is a file of its own. */
export const MOCK_CREDITS_URL = 'file:///oriel/licences/credits.html';
