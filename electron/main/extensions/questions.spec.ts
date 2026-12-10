import { EXTENSION_PERMISSIONS } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import {
  allowAgainQuestion,
  enableQuestion,
  handOverQuestion,
  permissionWords,
  QUESTION_TITLE_MAX,
  questionTitle,
  PERMISSION_WORDS,
  programQuestion,
  siteQuestion,
  switchQuestion,
  vouchedQuestion,
} from './questions';

// Every text is written out in full here, so that a change of the words fails a test.
describe('the questions about extensions', () => {
  it('asks to turn one on, with the words of each permission it asks for', () => {
    expect(enableQuestion('Claude', ['endpoint', 'automation', 'interface'])).toEqual({
      message: 'Turn on “Claude”?',
      detail:
        'It may: Open tabs of its own, and see and control them and the tabs you hand it, asking first for ' +
        'each site; See and control Oriel’s own window, its menus and pages included, while its own switch ' +
        'is on; Talk with programs on this computer that you let connect. It never sees a private window.',
      yes: 'Turn on',
      no: 'Cancel',
    });
    expect(enableQuestion('Notes', ['endpoint'])).toEqual({
      message: 'Turn on “Notes”?',
      detail:
        'It may: Talk with programs on this computer that you let connect. It never sees a private window.',
      yes: 'Turn on',
      no: 'Cancel',
    });
  });

  it('says what one that asks for nothing may do', () => {
    expect(enableQuestion('Clock', [])).toEqual({
      message: 'Turn on “Clock”?',
      detail: 'It may only show a button. It never sees a private window.',
      yes: 'Turn on',
      no: 'Cancel',
    });
  });

  it('asks for the window switch', () => {
    expect(switchQuestion('Claude', 'interface')).toEqual({
      message: 'Let “Claude” control Oriel’s own window?',
      detail:
        'It sees every window that is not private as you see it, your history and bookmarks included, and ' +
        'presses and types in it. Pages show only for sites it may use. It can never change what extensions ' +
        'may do.',
      yes: 'Let it',
      no: 'Cancel',
    });
  });

  it('asks for every site', () => {
    expect(switchQuestion('Claude', 'every-site')).toEqual({
      message: 'Let “Claude” use every site without asking?',
      detail: 'It then sees and controls any page in its tabs, also where you are signed in.',
      yes: 'Let it',
      no: 'Cancel',
    });
  });

  it('asks for a site, by its host, with the port only when it is not the default', () => {
    expect(siteQuestion('Claude', 'https://example.com')).toEqual({
      message: 'Let Claude use example.com?',
      detail: 'It can then see this site’s pages in its tabs and press and type in them.',
      yes: 'Allow',
      no: 'Don’t allow',
      checkbox: 'Remember for this site',
    });
    expect(siteQuestion('Claude', 'http://localhost:4310').message).toBe(
      'Let Claude use localhost:4310?',
    );
    expect(siteQuestion('Claude', 'https://xn--bcher-kva.example').message).toBe(
      'Let Claude use xn--bcher-kva.example?',
    );
  });

  it('asks for a program', () => {
    expect(programQuestion('Claude', 'claude-code 2.1')).toEqual({
      message: 'Let a program use the Claude extension?',
      detail:
        'It calls itself “claude-code 2.1” (a program can give itself any name). If you allow it, it can use ' +
        'what Claude may use until it disconnects.',
      yes: 'Allow',
      no: 'Don’t allow',
      checkbox: 'Don’t ask again until Oriel quits',
    });
  });

  it('asks for a vouched press', () => {
    expect(vouchedQuestion('Claude', 'Clear browsing data', 'Clear')).toEqual({
      message: 'Claude controls this window. Clear browsing data?',
      detail: 'An extension may have pressed this. It happens only if you say so.',
      yes: 'Clear',
      no: 'Cancel',
    });
  });
});

describe('the permission words', () => {
  it('are Appendix C’s, one for each permission of the contract', () => {
    expect(PERMISSION_WORDS).toEqual({
      automation:
        'Open tabs of its own, and see and control them and the tabs you hand it, asking first for each site',
      interface:
        'See and control Oriel’s own window, its menus and pages included, while its own switch is on',
      endpoint: 'Talk with programs on this computer that you let connect',
      storage: 'Keep data of its own on this computer, 1 MB at most',
    });
    expect(Object.keys(PERMISSION_WORDS).sort()).toEqual([...EXTENSION_PERMISSIONS].sort());
  });

  it('are joined by "; " in the contract’s order, each once', () => {
    expect(permissionWords(['interface', 'automation'])).toBe(
      `${PERMISSION_WORDS.automation}; ${PERMISSION_WORDS.interface}`,
    );
    expect(permissionWords(['endpoint', 'endpoint'])).toBe(PERMISSION_WORDS.endpoint);
    expect(permissionWords([])).toBe('');
  });
});

describe('the questions of the window’s control', () => {
  it('asks to hand a tab over in its exact words, the second button the default', () => {
    expect(handOverQuestion('Claude', 'Tides of the week')).toEqual({
      message: 'Let Claude use this tab?',
      detail:
        'It can then see and control “Tides of the week” where it may use the site, until you take it back.',
      yes: 'Let it',
      no: 'Cancel',
    });
  });

  it('names a tab’s title without control or format characters, 80 characters at most', () => {
    expect(questionTitle('A\u0000B‏C‮D\nE\tF')).toBe('ABCDEF');
    const long = 'ゆ'.repeat(100);
    expect([...questionTitle(long)]).toHaveLength(QUESTION_TITLE_MAX);
    expect(QUESTION_TITLE_MAX).toBe(80);
    // Cut by characters, never inside one: an emoji stays whole.
    expect(questionTitle(`${'a'.repeat(79)}😀😀`)).toBe(`${'a'.repeat(79)}😀`);
    expect(handOverQuestion('Claude', `x‮${'y'.repeat(90)}`).detail).toContain(
      `“x${'y'.repeat(79)}”`,
    );
  });

  it('asks to let a stopped extension continue in its exact words', () => {
    expect(allowAgainQuestion('Claude')).toEqual({
      message: 'Let Claude continue?',
      detail: 'You stopped it. It can then control its tabs and windows again, as before.',
      yes: 'Let it',
      no: 'Cancel',
    });
  });
});
