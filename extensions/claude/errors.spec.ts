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
        'The person stopped Claude in Oriel. Nothing more can be done until they press "Let Claude continue" in Oriel.',
      ],
      ['failed', 'gone', 'Tab 4 is closed.'],
      ['failed', 'crashed', 'The page in tab 4 crashed; navigate or reload it.'],
      ['failed', 'stale-ref', 'ref_9 belongs to a page that tab 4 has left; call read_page again.'],
      ['busy', 'busy', 'Oriel is busy with that view; try again in a moment.'],
      [
        'busy',
        'asking',
        'Oriel is asking the person a question in that window; wait for their answer, then call again.',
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
