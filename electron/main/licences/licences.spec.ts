import { MAX_LICENCE_TEXT_LENGTH } from '@oriel/contract';
import { describe, expect, it, vi } from 'vitest';
import { createLicences, LICENCE_LIMITS } from './licences';

const MIT = 'MIT License\n\nPermission is hereby granted, free of charge, …';

/** A file as `tools/licences.mjs` writes one: two groups of the six, in the contract's order. */
function goodFile() {
  return {
    groups: [
      {
        id: 'oriel',
        entries: [{ id: 'oriel-1', name: 'Oriel', version: '0.0.0', licence: 'MIT', text: MIT }],
      },
      {
        id: 'design',
        entries: [
          {
            id: 'design-1',
            name: 'Google Sans Flex',
            version: '',
            licence: 'OFL-1.1',
            text: 'SIL OPEN FONT LICENSE Version 1.1',
          },
          {
            id: 'design-2',
            name: 'Material Symbols',
            version: '0.50.0',
            licence: 'Apache-2.0',
            text: 'Apache License\nVersion 2.0, January 2004',
          },
        ],
      },
    ],
  };
}

const CREDITS = 'file:///Applications/Oriel.app/Contents/Resources/app.asar/licences/credits.html';

function licences(file: unknown, credits: string | null = CREDITS) {
  const read = vi.fn(() => file);
  return { read, licences: createLicences({ read, creditsUrl: () => credits }) };
}

/** Whether a file is refused whole: no list, no text, and one line on stderr that says nothing of the file. */
function expectRefused(file: unknown): void {
  const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { licences: list } = licences(file);

  expect(list.list()).toEqual({ groups: [], credits: true });
  expect(list.text('oriel-1')).toBeNull();
  expect(list.list().groups).toEqual([]);
  expect(said).toHaveBeenCalledTimes(1);
  expect(said.mock.calls[0]).toEqual([
    'Oriel: the list of licences is not as the build writes it. The page shows none.',
  ]);
  said.mockRestore();
}

/** The good file with one change made to it. */
function changed(change: (file: ReturnType<typeof goodFile>) => void): unknown {
  const file = goodFile();
  change(file);
  return file;
}

describe('the list of licences', () => {
  it('lists the parts by group, without their texts', () => {
    const { licences: list } = licences(goodFile());

    expect(list.list()).toEqual({
      groups: [
        {
          id: 'oriel',
          entries: [{ id: 'oriel-1', name: 'Oriel', version: '0.0.0', licence: 'MIT' }],
        },
        {
          id: 'design',
          entries: [
            { id: 'design-1', name: 'Google Sans Flex', version: '', licence: 'OFL-1.1' },
            { id: 'design-2', name: 'Material Symbols', version: '0.50.0', licence: 'Apache-2.0' },
          ],
        },
      ],
      credits: true,
    });
  });

  it('gives the text of a part by its id, and null for an id the list does not have', () => {
    const { licences: list } = licences(goodFile());

    expect(list.text('oriel-1')).toBe(MIT);
    expect(list.text('design-2')).toBe('Apache License\nVersion 2.0, January 2004');
    expect(list.text('design-3')).toBeNull();
    expect(list.text('toString')).toBeNull();
  });

  it('reads the file the first time something of it is wanted, and only then', () => {
    const { read, licences: list } = licences(goodFile());
    expect(read).not.toHaveBeenCalled();

    list.text('oriel-1');
    list.list();
    list.list();
    list.text('design-1');

    expect(read).toHaveBeenCalledTimes(1);
  });

  it('says whether the credits are there to be opened, and keeps their address to itself', () => {
    expect(licences(goodFile(), null).licences.list().credits).toBe(false);
    expect(licences(goodFile()).licences.creditsUrl()).toBe(CREDITS);
    expect(JSON.stringify(licences(goodFile()).licences.list())).not.toContain('file:');
  });

  it('has no list where there is no file, and says nothing of that', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { licences: list } = licences(undefined, null);

    expect(list.list()).toEqual({ groups: [], credits: false });
    expect(list.text('oriel-1')).toBeNull();
    expect(said).not.toHaveBeenCalled();
  });

  it('takes the longest text and the most parts the limits allow', () => {
    const many = Array.from({ length: LICENCE_LIMITS.entries }, (_, at) => ({
      id: `engine-${at + 1}`,
      name: 'n'.repeat(LICENCE_LIMITS.name),
      version: 'v'.repeat(LICENCE_LIMITS.version),
      licence: 'l'.repeat(LICENCE_LIMITS.licence),
      text: at === 0 ? 't'.repeat(MAX_LICENCE_TEXT_LENGTH) : 'text',
    }));
    const file = { groups: [{ id: 'engine', entries: many }] };

    const { licences: list } = licences(file);

    expect(list.list().groups[0]?.entries).toHaveLength(LICENCE_LIMITS.entries);
    expect(list.text('engine-1')).toHaveLength(MAX_LICENCE_TEXT_LENGTH);
  });

  describe('refuses the whole file', () => {
    it('when it is no object, or has more than its groups', () => {
      expectRefused(null);
      expectRefused('{"groups":[]}');
      expectRefused([goodFile()]);
      expectRefused({});
      expectRefused({ ...goodFile(), credits: true });
      expectRefused({ groups: 'oriel' });
    });

    it('when a group is unknown, twice there, out of order or empty', () => {
      expectRefused(changed((file) => Object.assign(file.groups[0]!, { id: 'extras' })));
      expectRefused(changed((file) => file.groups.push(file.groups[1]!)));
      expectRefused(changed((file) => file.groups.reverse()));
      expectRefused(changed((file) => Object.assign(file.groups[1]!, { entries: [] })));
      expectRefused(changed((file) => Object.assign(file.groups[1]!, { title: 'Fonts' })));
      expectRefused(changed((file) => Object.assign(file.groups[1]!, { entries: {} })));
    });

    it('when a part has a field too many or too few', () => {
      expectRefused(changed((file) => Object.assign(file.groups[0]!.entries[0]!, { url: 'x' })));
      expectRefused(
        changed((file) => {
          const { text: _text, ...rest } = file.groups[0]!.entries[0]!;
          file.groups[0]!.entries[0] = rest as (typeof file.groups)[0]['entries'][0];
        }),
      );
      expectRefused(changed((file) => (file.groups[0]!.entries[0] = null!)));
    });

    it('when a value is not a string', () => {
      for (const field of ['id', 'name', 'version', 'licence', 'text'] as const) {
        expectRefused(
          changed((file) => Object.assign(file.groups[0]!.entries[0]!, { [field]: 1 })),
        );
      }
    });

    it('when an id is not one the contract lets through, or names two parts', () => {
      expectRefused(changed((file) => Object.assign(file.groups[0]!.entries[0]!, { id: '' })));
      expectRefused(
        changed((file) => Object.assign(file.groups[0]!.entries[0]!, { id: 'x'.repeat(65) })),
      );
      expectRefused(
        changed((file) => Object.assign(file.groups[1]!.entries[1]!, { id: 'design-1' })),
      );
      expectRefused(
        changed((file) => Object.assign(file.groups[1]!.entries[0]!, { id: 'oriel-1' })),
      );
    });

    it('when a name or a licence is empty, or a line of text holds a control character', () => {
      expectRefused(changed((file) => Object.assign(file.groups[0]!.entries[0]!, { name: '' })));
      expectRefused(changed((file) => Object.assign(file.groups[0]!.entries[0]!, { licence: '' })));
      expectRefused(
        changed((file) => Object.assign(file.groups[0]!.entries[0]!, { name: 'Oriel\nFake' })),
      );
      expectRefused(
        changed((file) => Object.assign(file.groups[0]!.entries[0]!, { version: '1.0\u0085' })),
      );
      expectRefused(changed((file) => Object.assign(file.groups[0]!.entries[0]!, { text: '' })));
    });

    it('when a value is longer than the limits allow', () => {
      const longer = {
        name: 'n'.repeat(LICENCE_LIMITS.name + 1),
        version: 'v'.repeat(LICENCE_LIMITS.version + 1),
        licence: 'l'.repeat(LICENCE_LIMITS.licence + 1),
        text: 't'.repeat(MAX_LICENCE_TEXT_LENGTH + 1),
      };
      for (const [field, value] of Object.entries(longer)) {
        expectRefused(
          changed((file) => Object.assign(file.groups[0]!.entries[0]!, { [field]: value })),
        );
      }
    });

    it('when a group or the list has more parts than the limits allow', () => {
      const parts = (group: string, count: number) =>
        Array.from({ length: count }, (_, at) => ({
          id: `${group}-${at + 1}`,
          name: 'n',
          version: '',
          licence: 'MIT',
          text: 't',
        }));
      expectRefused({
        groups: [{ id: 'engine', entries: parts('engine', LICENCE_LIMITS.entries + 1) }],
      });
      expectRefused({
        groups: [
          { id: 'ui', entries: parts('ui', LICENCE_LIMITS.entries) },
          { id: 'engine', entries: parts('engine', LICENCE_LIMITS.entries) },
          { id: 'model', entries: parts('model', 1) },
        ],
      });
    });
  });

  it('says that a file was refused once, however often it is asked', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { licences: list } = licences({ groups: [{ id: 'oriel', entries: [], secret: 'x' }] });

    list.list();
    list.text('oriel-1');
    list.list();

    expect(said).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(said.mock.calls)).not.toContain('secret');
  });
});
