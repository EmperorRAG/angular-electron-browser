import { describe, expect, it } from 'vitest';
import { failureOf, type FailureContext } from './errors';
import { failure } from './fake-oriel';

const tab: FailureContext = {
  op: 'pointer',
  where: { kind: 'tab', n: 4 },
  site: 'example.com',
  ref: 'ref_9',
};
const window: FailureContext = { ...tab, where: { kind: 'window', n: 2 } };

describe('failureOf', () => {
  it('passes each A.7 code in detail through, with its message', () => {
    const table: [string, string, string][] = [
      [
        'permission',
        'not-allowed',
        'Claude cannot use this page: it is not a web page, or it is a file on this computer.',
      ],
      ['permission', 'not-yours', 'Tab 4 is not one Claude opened or was handed.'],
      [
        'permission',
        'site-asked',
        'Claude may not use example.com in tab 4 yet. Oriel asked the person in that window; ask them to answer, then call again.',
      ],
      [
        'permission',
        'site-refused',
        'The person did not allow Claude to use example.com. Do not try it again unless they say so.',
      ],
      [
        'stopped',
        'stopped',
        'Claude was stopped in Oriel. Nothing more can be done until the person presses "Let Claude continue" in Oriel.',
      ],
      ['failed', 'gone', 'Tab 4 is closed.'],
      ['failed', 'crashed', 'The page in tab 4 crashed; navigate or reload it.'],
      ['failed', 'stale-ref', 'ref_9 belongs to a page that tab 4 has left; call read_page again.'],
      ['busy', 'busy', 'Oriel is busy with that view; try again in a moment.'],
      [
        'busy',
        'asking',
        "Oriel is asking the person a question in that window, or a menu, popup or dialog of Oriel's own is open there. If Claude opened it, close it (computer key Escape with that window's windowId) and call again; otherwise wait for the person's answer, then call again.",
      ],
      [
        'failed',
        'devtools',
        "The person's developer tools are open on tab 4; Claude can use it again once they close them.",
      ],
      ['failed', 'dialog', 'A dialog of the page is open in tab 4; ask the person to answer it.'],
      [
        'failed',
        'out-of-reach',
        "That is out of Claude's reach (a menu or box of the system's, another site's frame, a list box); for a list box use form_input.",
      ],
      ['timeout', 'timeout', 'Oriel did not finish that in time; try again.'],
      ['arguments', 'invalid', 'Oriel refused that.'],
    ];
    for (const [error, code, message] of table) {
      expect(failureOf(failure(error, code), tab), code).toEqual({ code, message });
    }
    expect(table.map(([, code]) => code).sort()).toEqual(
      [
        'not-allowed',
        'not-yours',
        'site-asked',
        'site-refused',
        'stopped',
        'gone',
        'crashed',
        'stale-ref',
        'busy',
        'asking',
        'devtools',
        'dialog',
        'out-of-reach',
        'timeout',
        'invalid',
      ].sort(),
    );
  });

  it('reads each code from detail as the runtime carries it, whatever the API error beside it', () => {
    for (const code of [
      'site-asked',
      'site-refused',
      'not-yours',
      'stale-ref',
      'dialog',
      'asking',
    ]) {
      const thrown = Object.freeze(
        Object.assign(new Error('permission'), { error: 'permission', detail: code }),
      );
      expect(failureOf(thrown, tab).code, code).toBe(code);
    }
  });

  it('says that Claude was stopped, never who pressed Stop', () => {
    for (const thrown of [failure('stopped', 'stopped'), failure('stopped')]) {
      const said = failureOf(thrown, tab);
      expect(said.code).toBe('stopped');
      expect(said.message.startsWith('Claude was stopped in Oriel.')).toBe(true);
      expect(said.message).not.toMatch(/The person stopped|they stopped|you stopped/i);
    }
  });

  it('words invalid from form_input as a reference Oriel cannot set, to be pressed instead', () => {
    const setValue: FailureContext = { ...window, op: 'setValue', ref: 'ref_17' };
    expect(failureOf(failure('arguments', 'invalid'), setValue)).toEqual({
      code: 'invalid',
      message:
        'ref_17 is not a field Oriel can set to that value (no such reference, no form field, or a list box without that option). If it is a control such as a switch, press it instead.',
    });
    expect(
      failureOf(failure('arguments', { code: 'invalid', message: 'not a field' }), {
        ...setValue,
        ref: null,
      }).message.startsWith('That reference is not a field Oriel can set'),
    ).toBe(true);
    expect(failureOf(failure('arguments'), setValue)).toEqual({
      code: 'arguments',
      message: 'Oriel refused the arguments.',
    });
  });

  it('words not-allowed from form_input as a file field, which Claude may not fill', () => {
    const setValue: FailureContext = { ...tab, op: 'setValue', ref: 'ref_21' };
    expect(failureOf(failure('permission', 'not-allowed'), setValue)).toEqual({
      code: 'not-allowed',
      message:
        'Claude may not set ref_21: it is a file field, and Claude may not choose a file to upload; or its page is not a web page, or is a file on this computer.',
    });
    expect(
      failureOf(failure('permission', 'not-allowed'), { ...setValue, ref: null }).message,
    ).toMatch(/^Claude may not set that reference: it is a file field/);
  });

  it('words not-allowed from keys as a chord refused', () => {
    expect(failureOf(failure('permission', 'not-allowed'), { ...tab, op: 'keys' })).toEqual({
      code: 'not-allowed',
      message:
        "That chord is a command of Oriel's, or copy, cut or paste, which Claude may not press in a tab. Use the page's own controls, or the window (windowId) if the person let Claude control it.",
    });
  });

  it('carries the words main gave beside invalid, cleaned and cut', () => {
    const said = failureOf(
      failure('arguments', { code: 'invalid', message: `no‮ such\noption ${'x'.repeat(300)}` }),
      tab,
    );
    expect(said.code).toBe('invalid');
    expect(said.message.startsWith('Oriel refused that: no such option x')).toBe(true);
    expect(said.message.length).toBe('Oriel refused that: '.length + 200);
  });

  it('maps an API error without a code by the target', () => {
    expect(failureOf(failure('permission'), window)).toEqual({
      code: 'not-allowed',
      message:
        "Claude may not control Oriel's own window: the person has not turned on \"Let it control Oriel's own window\" for Claude in Oriel's Extensions page.",
    });
    expect(failureOf(failure('permission'), tab)).toEqual({
      code: 'not-allowed',
      message: "The person has not given Claude that in Oriel's Extensions page.",
    });
    expect(failureOf(failure('stopped'), tab).code).toBe('stopped');
    expect(failureOf(failure('busy'), tab)).toEqual({
      code: 'busy',
      message: 'Oriel is busy with that view; try again in a moment.',
    });
    expect(failureOf(failure('timeout'), tab)).toEqual({
      code: 'timeout',
      message: 'Oriel did not finish that in time; try again.',
    });
    expect(failureOf(failure('arguments'), tab)).toEqual({
      code: 'arguments',
      message: 'Oriel refused the arguments.',
    });
    expect(failureOf(failure('unknown'), tab)).toEqual({
      code: 'unknown-tool',
      message: 'Oriel does not offer that in this version.',
    });
    expect(failureOf(failure('unknown'), { ...tab, op: 'requests' })).toEqual({
      code: 'unknown-tool',
      message: 'Oriel does not offer read_network_requests in this version.',
    });
  });

  it('answers anything else as invalid, That did not work in Oriel', () => {
    const failed = { code: 'invalid', message: 'That did not work in Oriel.' };
    expect(failureOf(failure('failed'), tab)).toEqual(failed);
    expect(failureOf(failure('quota'), tab)).toEqual(failed);
    expect(failureOf(failure('failed', 'no-such-code'), tab)).toEqual(failed);
    expect(failureOf(new Error('boom'), tab)).toEqual(failed);
    expect(failureOf(undefined, tab)).toEqual(failed);
  });

  it('reads the fields of an Error the runtime rejects with', () => {
    const thrown = Object.assign(new Error('permission'), { error: 'permission', detail: 'gone' });
    expect(failureOf(thrown, tab).code).toBe('gone');
  });

  it('words a command that asked the person, or was refused: neither ran (final review, F6)', () => {
    const command: FailureContext = { ...window, op: 'command' };
    expect(failureOf(failure('busy', 'asking'), command)).toEqual({
      code: 'asking',
      message:
        'Oriel asked the person whether to run that command in that window; it runs if they say yes. Do not call it again; look at the window to see what they chose.',
    });
    expect(failureOf(failure('permission', 'not-allowed'), command)).toEqual({
      code: 'not-allowed',
      message:
        'Oriel refused that command in that window: a question is open there already, or it would open something outside Oriel. It did not run.',
    });
  });

  it('words a window and an unknown site', () => {
    expect(failureOf(failure('failed', 'gone'), window).message).toBe('Window 2 is closed.');
    expect(failureOf(failure('permission', 'not-yours'), window)).toEqual({
      code: 'not-yours',
      message: 'Window 2 is not one Claude may see; call oriel_windows.',
    });
    expect(
      failureOf(failure('permission', 'site-asked'), { ...tab, site: null }).message,
    ).toContain('Claude may not use this site in tab 4 yet.');
  });
});
