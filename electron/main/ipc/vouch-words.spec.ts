import {
  COMMAND_IDS,
  type InvokeArg,
  type InvokeChannel,
  INVOKE_CHANNELS,
  INVOKE_GUARDS,
  REACH,
  reachOf,
  reachOfCommand,
} from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import {
  COMMAND_WORDS,
  commandWords,
  FALLBACK_WORDS,
  VOUCH_WORDS,
  type VouchWords,
  vouchWords,
} from './vouch-words';

/**
 * For each request whose class hangs on its argument, arguments that make it vouched or leaving. A request the
 * contract classes by its argument and this list leaves out fails the test below.
 */
const WIDENING: { readonly [K in InvokeChannel]?: readonly InvokeArg<K>[] } = {
  'prompt:permission': [{ id: 'p1', allow: true, remember: false }],
  'prompt:external': [{ id: 'p1', allow: true }],
  'permissions:set': [
    { origin: 'https://meet.example', permission: 'camera', setting: 'allow' },
    { origin: 'https://meet.example', permission: 'camera', setting: 'ask' },
  ],
  'settings:set': [
    { homepage: 'https://tides.example/' },
    { searchEngine: 'custom' },
    { customSearchUrl: 'https://tides.example/?q=%s' },
    { aiModel: 'gemma-4-e4b' },
    { blockThirdPartyCookies: false },
    { onDeviceAi: true },
    { translationCheck: true },
  ],
};

/**
 * The requests the contract classes by their argument between `free` and `person-only` alone, which never ask and
 * so need no words: a `file:` address, which only the person opens in a window an extension controls. Each
 * sample is one that refuses.
 */
const NEVER_ASKING: { readonly [K in InvokeChannel]?: readonly InvokeArg<K>[] } = {
  'tab:new': [{ url: 'file:///etc/hosts' }],
  'nav:go': [{ id: 'tab-1', url: 'file:///etc/hosts', typed: true }],
};

/** `vouched` or `leaves`: the classes that ask. */
const asks = (reach: string): boolean => reach === 'vouched' || reach === 'leaves';

/** Every request that can ask, with an argument that makes it ask. */
function askingRequests(): (readonly [InvokeChannel, unknown])[] {
  const found: (readonly [InvokeChannel, unknown])[] = [];
  for (const channel of INVOKE_CHANNELS) {
    const entry = REACH[channel];
    if (typeof entry === 'function') {
      const samples = (WIDENING[channel] ?? []) as readonly unknown[];
      for (const arg of samples) {
        const reach = (reachOf as (channel: InvokeChannel, arg: unknown) => string)(channel, arg);
        if (asks(reach)) {
          found.push([channel, arg]);
        }
      }
    } else if (asks(entry)) {
      found.push([channel, undefined]);
    }
  }
  return found;
}

/** Words fit for the question: no placeholder, no control character, no straight apostrophe, not empty. */
function expectFit(words: VouchWords, where: string): void {
  for (const text of [words.what, words.action]) {
    expect(text.trim(), where).not.toBe('');
    expect(text, where).toBe(text.trim());
    expect(text, where).not.toMatch(/[{}]/);
    // eslint-disable-next-line no-control-regex
    expect(text, where).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    expect(text, where).not.toContain("'");
    expect(text, where).not.toMatch(/[?.!]$/);
    // Sentence case: the first letter is a capital.
    expect(text[0], where).toBe(text[0]?.toUpperCase());
  }
}

describe('vouchWords', () => {
  it('has a sample for every request the contract classes by its argument', () => {
    for (const channel of INVOKE_CHANNELS) {
      if (typeof REACH[channel] === 'function' && Object.hasOwn(NEVER_ASKING, channel)) {
        // Classed by its argument, yet never asking: it is never among the widening ones.
        expect(Object.hasOwn(WIDENING, channel), channel).toBe(false);
        const refusing = (NEVER_ASKING[channel] ?? []) as readonly unknown[];
        expect(refusing.length, channel).toBeGreaterThan(0);
        for (const arg of refusing) {
          expect((INVOKE_GUARDS[channel] as (value: unknown) => boolean)(arg), channel).toBe(true);
          const reach = (reachOf as (channel: InvokeChannel, arg: unknown) => string)(channel, arg);
          expect(reach, `${channel} ${JSON.stringify(arg)}`).toBe('person-only');
        }
      } else if (typeof REACH[channel] === 'function') {
        const samples = (WIDENING[channel] ?? []) as readonly unknown[];
        expect(samples.length, channel).toBeGreaterThan(0);
        for (const arg of samples) {
          expect((INVOKE_GUARDS[channel] as (value: unknown) => boolean)(arg), channel).toBe(true);
          const reach = (reachOf as (channel: InvokeChannel, arg: unknown) => string)(channel, arg);
          expect(asks(reach), `${channel} ${JSON.stringify(arg)}`).toBe(true);
        }
      }
    }
  });

  it('has words of its own for every request that can ask', () => {
    const requests = askingRequests();
    // The contract's table as it stands: at least the twenty of A.2.
    expect(requests.length).toBeGreaterThanOrEqual(20);
    for (const [channel, arg] of requests) {
      const words = (vouchWords as (channel: InvokeChannel, arg: unknown) => VouchWords)(
        channel,
        arg,
      );
      expect(words, channel).not.toEqual(FALLBACK_WORDS);
      expectFit(words, channel);
    }
  });

  it('has words for the pictures’ press that would fetch files, which its handler vouches', () => {
    expect(vouchWords('pictures:translate', { id: 'tab-1', from: 'ja' })).toEqual({
      what: 'Download files to translate pictures',
      action: 'Download',
    });
  });

  it('keeps every word of its tables fit for the question', () => {
    for (const [key, words] of Object.entries({ ...VOUCH_WORDS, ...COMMAND_WORDS })) {
      expectFit(words as VouchWords, key);
    }
    expectFit(FALLBACK_WORDS, 'fallback');
  });

  it('puts nothing of the argument in the words', () => {
    const marker = 'marker-7a1c-from-the-caller';
    const words = vouchWords('permissions:set', {
      origin: `https://${marker}.example`,
      permission: 'camera',
      setting: 'allow',
    });
    expect(JSON.stringify(words)).not.toContain(marker);
  });

  it('answers the fallback for a request that never asks', () => {
    expect(vouchWords('tab:new', { url: 'https://example.com/', background: true })).toEqual(
      FALLBACK_WORDS,
    );
  });
});

describe('commandWords', () => {
  it('has words of its own for every command that can ask', () => {
    const asking = COMMAND_IDS.filter((id) => asks(reachOfCommand(id)));
    expect(asking).toEqual(
      expect.arrayContaining([
        'app.quit',
        'page.print',
        'view.devtools',
        'view.fullscreen',
        'window.close',
      ]),
    );
    for (const id of asking) {
      expect(commandWords(id), id).not.toEqual(FALLBACK_WORDS);
      expectFit(commandWords(id), id);
    }
  });

  it('says what quitting is', () => {
    expect(commandWords('app.quit')).toEqual({ what: 'Quit Oriel', action: 'Quit' });
  });
});
