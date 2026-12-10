import { describe, expect, it } from 'vitest';
import { SAY, done, failure, outcomeOf, resultOf } from './answers';

/** An imperative that tells the client what to do next. */
const NEXT =
  /\b(call|Call|start|Start|run|Run|ask|Ask|restart|Restart|Remove|close|Send|Check|Mend|set)\b/;

/** Every text of the bridge's own, each filled in. */
function everyText(): readonly [string, string][] {
  const out: [string, string][] = [];
  const walk = (prefix: string, value: unknown): void => {
    if (typeof value === 'string') {
      out.push([prefix, value]);
    } else if (typeof value === 'function') {
      const filled: unknown = (value as (...args: unknown[]) => unknown)('/profile', 'a log line');
      out.push([prefix, String(filled)]);
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        walk(prefix === '' ? key : `${prefix}.${key}`, inner);
      }
    }
  };
  walk('', SAY);
  return out;
}

describe('resultOf', () => {
  it('keeps the parts in order, an image with its mimeType', () => {
    expect(
      resultOf({
        op: 'result',
        id: 1,
        content: [
          { type: 'text', text: 'one' },
          { type: 'image', mime: 'image/png', data: 'iVBO' },
          { type: 'text', text: 'two' },
          { type: 'image', mime: 'image/jpeg', data: '/9j/' },
        ],
      }),
    ).toEqual({
      content: [
        { type: 'text', text: 'one' },
        { type: 'image', data: 'iVBO', mimeType: 'image/png' },
        { type: 'text', text: 'two' },
        { type: 'image', data: '/9j/', mimeType: 'image/jpeg' },
      ],
    });
  });

  it('turns an error into an isError result, its message with its code', () => {
    const error = {
      op: 'error',
      id: 3,
      code: 'site-asked',
      message: 'Oriel asked the person; call again.',
    } as const;
    expect(resultOf(error)).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'Oriel asked the person; call again. (site-asked)' }],
    });
    expect(outcomeOf(error).failed).toBe('tool');
    expect(
      outcomeOf({ op: 'result', id: 1, content: [{ type: 'text', text: 'x' }] }).failed,
    ).toBeNull();
  });

  it('makes the bridge’s own failures isError results, a connection’s apart', () => {
    expect(failure('x')).toEqual({
      result: { isError: true, content: [{ type: 'text', text: 'x' }] },
      failed: 'tool',
    });
    expect(failure('x', 'connect').failed).toBe('connect');
    expect(done('y')).toEqual({ result: { content: [{ type: 'text', text: 'y' }] }, failed: null });
  });
});

describe('the bridge’s own texts', () => {
  it('each says what to do next', () => {
    const informational = new Set(['cancelled', 'gone', 'nothingToQuit']);
    const texts = everyText();
    expect(texts.length).toBeGreaterThan(40);
    for (const [name, text] of texts) {
      if (!informational.has(name)) {
        expect(text, name).toMatch(NEXT);
      }
    }
  });

  it('keeps the brief’s words, and names the profile where one is in question', () => {
    expect(SAY.noLaunch).toBe(
      'No Oriel was launched by the bridge. Call oriel_launch first, or set ORIEL_PROFILE to default (your own Oriel) or to a profile folder.',
    );
    expect(SAY.notListening('/p')).toBe(
      'Oriel is not running with the Claude extension listening in /p. Start Oriel and turn on Claude in its Extensions page, or call oriel_launch.',
    );
    expect(SAY.othersMayRead('/p')).toMatch(
      /^Oriel's endpoint\.json in \/p may be read by others, or is not yours, so the bridge does not use it\./,
    );
    expect(SAY.socketNotYours).toMatch(
      /^The socket Oriel names is not in a folder of yours, so the bridge does not use it\./,
    );
    expect(SAY.dead).toBe(
      'Oriel is not running (its last run did not quit cleanly). Start it again.',
    );
    expect(SAY.impostor('/p')).toBe(
      "Something that is not Oriel answered at Oriel's socket, so the bridge stopped. Check endpoint.json in /p.",
    );
    expect(SAY.asking).toBe(
      'Oriel is asking the person whether this program may connect; ask them to answer in Oriel, then call again.',
    );
    expect(SAY.refused.token).toBe(
      "Oriel refused the bridge's proof; restart Oriel, then call again.",
    );
    expect(SAY.refused.paused).toBe(
      'The person said no to this program less than 30 seconds ago; ask them before you call again.',
    );
    expect(SAY.refused.version).toBe(
      'This bridge and this Oriel do not speak the same version; run npm run build again.',
    );
    expect(SAY.ended['host-ended']).toBe(
      'The Claude extension stopped in Oriel; call again to start it.',
    );
    expect(SAY.ended.quitting).toMatch(/^Oriel quit\./);
    expect(SAY.lost).toMatch(/^The connection to Oriel was lost\./);
    expect(SAY.oversized).toMatch(/^Oriel sent a message too large for the bridge\./);
    expect(SAY.argumentsTooLarge).toMatch(/^That call's arguments are too large for Oriel\./);
    expect(SAY.timedOut(60)).toMatch(/^Oriel did not answer within 60 seconds\./);
    expect(SAY.unreadAnswer).toMatch(/^Oriel's answer was not one the bridge reads\./);
    expect(SAY.noBuild).toBe('Run npm run build first.');
    expect(SAY.running(12)).toBe(
      'An Oriel launched by the bridge is running (pid 12); call oriel_quit first.',
    );
    expect(SAY.didNotStart('/p', 'why')).toMatch(
      /^Oriel did not start; the last lines of \/p\/oriel\.log say why:\nwhy\n/,
    );
    expect(SAY.gone).toBe('The Oriel the bridge launched is no longer running.');
  });
});
