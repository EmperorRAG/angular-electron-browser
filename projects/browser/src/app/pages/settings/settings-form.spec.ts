import { DEFAULT_SETTINGS, type Settings, settingsProblems } from '@oriel/contract';
import { adopt, changesFor, followSaved, problemsOf, saveProblem } from './settings-form';

const settings = (changes: Partial<Settings> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  ...changes,
});

describe('problemsOf', () => {
  it('finds what the main process finds, in the same words', () => {
    const draft = settings({ homepage: 'tides', searchEngine: 'custom', customSearchUrl: 'x' });

    expect(problemsOf(draft)).toEqual(settingsProblems(draft));
    expect(problemsOf(draft).homepage).toBe('Use a full address that starts with https://');
  });

  it('tidies a value before it checks it, as the main process does', () => {
    // Spaces alone are no address to the main process: it trims them away and sees an empty field.
    expect(problemsOf(settings({ homepage: '   ' })).homepage).toBeUndefined();
    expect(
      problemsOf(settings({ searchEngine: 'custom', customSearchUrl: '   ' })).customSearchUrl,
    ).toBe('Enter the search address.');
  });
});

describe('followSaved', () => {
  it('starts as the saved settings', () => {
    const saved = settings({ homepage: 'https://start.example/' });

    expect(followSaved(saved, undefined, new Set())).toBe(saved);
  });

  it('takes a change the main process made', () => {
    const after = settings({ showBookmarksBar: false, homepage: 'https://elsewhere.example/' });

    expect(followSaved(after, settings(), new Set())).toBe(after);
  });

  it('keeps what is the person’s own, and follows in every other field', () => {
    const draft = settings({ homepage: 'tides' });
    const after = settings({ homepage: 'https://elsewhere.example/', restoreTabs: false });

    expect(followSaved(after, draft, new Set(['homepage'] as const))).toEqual(
      settings({ homepage: 'tides', restoreTabs: false }),
    );
  });

  it('keeps a switch the person turned back on while "off" was still on its way', () => {
    // Off was sent, the person turned the switch on again, and now the main process reports off.
    const draft = settings({ restoreTabs: true });
    const after = settings({ restoreTabs: false });

    expect(followSaved(after, draft, new Set(['restoreTabs'] as const)).restoreTabs).toBe(true);
  });
});

describe('changesFor', () => {
  it('sends nothing for a value that is saved already', () => {
    expect(changesFor('restoreTabs', settings(), settings())).toBeNull();
  });

  it('sends the one setting that changed', () => {
    const draft = settings({ restoreTabs: false, homepage: 'https://start.example/' });

    expect(changesFor('restoreTabs', draft, settings())).toEqual({ restoreTabs: false });
  });

  it('sends nothing for Custom until its address works', () => {
    const empty = settings({ searchEngine: 'custom' });
    const wrong = settings({ searchEngine: 'custom', customSearchUrl: 'https://find.example/' });

    expect(changesFor('searchEngine', empty, settings())).toBeNull();
    expect(changesFor('customSearchUrl', wrong, settings())).toBeNull();
  });

  it('sends Custom and its address together', () => {
    const draft = settings({
      searchEngine: 'custom',
      customSearchUrl: 'https://find.example/?q=%s',
    });
    const both = { searchEngine: 'custom', customSearchUrl: 'https://find.example/?q=%s' };

    expect(changesFor('searchEngine', draft, settings())).toEqual(both);
    expect(changesFor('customSearchUrl', draft, settings())).toEqual(both);
    expect(changesFor('customSearchUrl', draft, draft)).toBeNull();
  });

  it('does not send an address on its own while another search engine is chosen', () => {
    const draft = settings({ customSearchUrl: 'half typed' });

    expect(changesFor('customSearchUrl', draft, settings())).toBeNull();
    expect(changesFor('searchEngine', settings({ searchEngine: 'ecosia' }), settings())).toEqual({
      searchEngine: 'ecosia',
    });
  });
});

describe('adopt', () => {
  it('takes the value as the main process saved it', () => {
    const draft = settings({ homepage: ' https://start.example/ ' });
    const saved = settings({ homepage: 'https://start.example/' });

    expect(adopt(draft, { homepage: ' https://start.example/ ' }, saved)).toEqual(saved);
  });

  it('keeps a value the person changed while the save was on its way', () => {
    const draft = settings({ restoreTabs: true, homepage: 'tides' });
    const saved = settings({ restoreTabs: false });

    expect(adopt(draft, { restoreTabs: false }, saved)).toEqual(draft);
  });
});

describe('saveProblem', () => {
  it('gives the words of the main process without what Electron puts in front', () => {
    const refusal = new Error(
      "Error invoking remote method 'settings:set': Error: Settings were not saved. Enter the search address.",
    );

    expect(saveProblem(refusal)).toBe('Settings were not saved. Enter the search address.');
    expect(saveProblem(new Error('Settings were not saved. Enter the search address.'))).toBe(
      'Settings were not saved. Enter the search address.',
    );
  });

  it('still says what happened and what to do when there are no words', () => {
    expect(saveProblem(undefined)).toBe('Settings were not saved. Try again.');
  });
});
