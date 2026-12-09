import { INVOKE_GUARDS, LICENCE_GROUPS, MAX_LICENCE_TEXT_LENGTH } from '@oriel/contract';
import { createMockBridge } from './mock-bridge';
import { MOCK_CREDITS_URL, MOCK_LICENCES, mockLicenceText } from './mock-licences';

describe('the mock bridge and the licences', () => {
  it('lists a part or more in every group, in the contract’s order, with the credits', async () => {
    const list = await createMockBridge().invoke('licences:list');

    expect(list).toBe(MOCK_LICENCES);
    expect(list.groups.map((group) => group.id)).toEqual([...LICENCE_GROUPS]);
    expect(list.groups.every((group) => group.entries.length > 0)).toBe(true);
    expect(list.credits).toBe(true);
    // As the main process lists them: every id one the page may ask for, and no id twice.
    const ids = list.groups.flatMap((group) => group.entries.map((entry) => entry.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => INVOKE_GUARDS['licences:text']({ id }))).toBe(true);
    // And named as the build names them: the group, then the part's place in it.
    expect(ids).toEqual(
      list.groups.flatMap((group) => group.entries.map((_, index) => `${group.id}-${index + 1}`)),
    );
  });

  it('answers each part with its text, and a part it does not list with null', async () => {
    const mock = createMockBridge();

    const text = await mock.invoke('licences:text', { id: 'ui-1' });
    expect(text).toBe(mockLicenceText('ui-1'));
    expect(text).toContain('@angular/core');
    expect(text?.length).toBeLessThanOrEqual(MAX_LICENCE_TEXT_LENGTH);
    // A package with several licence files has each under its name.
    expect(await mock.invoke('licences:text', { id: 'engine-3' })).toMatch(
      /^LICENSE\.APACHE2\n-+\n\n[\s\S]*\n\n\nLICENSE\.BSD\n-+\n\n[\s\S]*\n\n\nLICENSE\.MIT\n/,
    );
    expect(await mock.invoke('licences:text', { id: 'none-such' })).toBeNull();
  });

  it('opens the credits in a new tab right after the active one, as the main process does', async () => {
    const mock = createMockBridge({ urls: ['oriel://licences/', 'https://tides.example/'] });

    expect(await mock.invoke('licences:credits')).toBe(true);

    const { tabs, activeId } = mock.slice('tabs');
    expect(tabs.map((tab) => tab.url)).toEqual([
      'oriel://licences/',
      MOCK_CREDITS_URL,
      'https://tides.example/',
    ]);
    expect(tabs[1]).toMatchObject({ title: 'Credits', content: { kind: 'web' } });
    expect(activeId).toBe(tabs[1]?.id);
  });
});
