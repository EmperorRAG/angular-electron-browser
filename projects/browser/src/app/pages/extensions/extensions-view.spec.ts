import { EXTENSION_PERMISSIONS, EXTENSION_SWITCHES, type ExtensionStatus } from '@oriel/contract';
import {
  FORGET_SITES,
  INTRO,
  LOCKED,
  MAY,
  metaWords,
  ONLY_A_BUTTON,
  originWords,
  PERMISSION_WORDS,
  sitesWords,
  START_AGAIN,
  statusWords,
  SWITCH_LABELS,
  turnedWords,
  turnOnLabel,
} from './extensions-view';

describe('the words of the Extensions page', () => {
  it('leads the page with what extensions are', () => {
    expect(INTRO).toBe(
      'Extensions add to what Oriel does. Each runs apart from your pages and does only what you let it.',
    );
  });

  it('says why a window may change no extension', () => {
    expect(LOCKED).toEqual({
      private:
        'This is a private window. Extensions are changed in another window, and none of them sees this one.',
      controlled:
        'An extension controls this window. Only you can change extensions: press Stop, or use another window.',
    });
  });

  it('says what each permission lets an extension do', () => {
    expect(Object.keys(PERMISSION_WORDS).sort()).toEqual([...EXTENSION_PERMISSIONS].sort());
    expect(PERMISSION_WORDS).toEqual({
      automation:
        'Open tabs of its own, and see and control them and the tabs you hand it, asking first for each site',
      interface:
        'See and control Oriel’s own window, its menus and pages included, while its own switch is on',
      endpoint: 'Talk with programs on this computer that you let connect',
      storage: 'Keep data of its own on this computer, 1 MB at most',
    });
  });

  it('labels each of an extension’s own switches', () => {
    expect(Object.keys(SWITCH_LABELS).sort()).toEqual([...EXTENSION_SWITCHES].sort());
    expect(SWITCH_LABELS).toEqual({
      interface: 'Let it control Oriel’s own window',
      'every-site': 'Use every site without asking',
    });
  });

  it('has the page’s own words for what Appendix C leaves to it', () => {
    expect(MAY).toBe('It may:');
    expect(ONLY_A_BUTTON).toBe('It may only show a button.');
    expect(START_AGAIN).toBe('Start again');
    expect(FORGET_SITES).toBe('Forget them');
    expect(originWords('built-in')).toBe('Built into Oriel');
    expect(originWords('folder')).toBe('Loaded from a folder');
    expect(metaWords({ version: '1.0.0', author: 'Oriel' })).toBe('Version 1.0.0, by Oriel');
    expect(turnOnLabel('Claude')).toBe('Turn on Claude');
    expect(turnedWords('Claude', true)).toBe('Claude is on.');
    expect(turnedWords('Claude', false)).toBe('Claude is off.');
  });

  it.each<[ExtensionStatus, string, boolean]>([
    [{ kind: 'off' }, 'Off', false],
    [{ kind: 'idle' }, 'On. It starts when it is needed.', false],
    [{ kind: 'starting' }, 'Starting…', false],
    [{ kind: 'running' }, 'Running', false],
    [{ kind: 'waiting' }, 'It stopped. Oriel starts it again when it is needed.', false],
    [{ kind: 'stopped', deaths: 4 }, 'It stopped 4 times in 10 minutes.', true],
    [
      { kind: 'broken', why: 'message' },
      'Oriel stopped it: it sent a message no extension may send.',
      true,
    ],
    [{ kind: 'broken', why: 'flood' }, 'Oriel stopped it: it sent too many messages.', true],
    [
      { kind: 'broken', why: 'start' },
      'Oriel stopped it: it did not start within 30 seconds.',
      true,
    ],
    [{ kind: 'broken', why: 'script' }, 'Its script failed as it started.', true],
    [
      { kind: 'damaged' },
      'Its files have changed since Oriel copied them. Load it again, or remove it.',
      false,
    ],
  ])('words the status %j as "%s", with "Start again": %s', (status, text, again) => {
    expect(statusWords(status)).toEqual({ text, again });
  });

  it('counts the sites the person chose, and says nothing of none', () => {
    expect(sitesWords(0)).toBeNull();
    expect(sitesWords(1)).toBe('It may use 1 site you chose.');
    expect(sitesWords(3)).toBe('It may use 3 sites you chose.');
    expect(sitesWords(200)).toBe('It may use 200 sites you chose.');
  });
});
