import type { AuthInfo, WebContents } from 'electron';
import type { Prompt } from '@oriel/contract';
import { describe, expect, it, vi } from 'vitest';
import type { PromptQueue, TabOwner } from '../services';
import { createPromptQueue } from './prompt-queue';
import { type LoginListener, watchSignIn } from './sign-in';

type LoginArguments = Parameters<LoginListener>;

const PAGE = 'https://intranet.example/reports';

/** Lets every promise that is ready run to its end. */
const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A page: the listener only ever hands it to `ownerOf`. */
const page = (): WebContents => ({}) as WebContents;

const server = (realm = 'Staff', more: Partial<AuthInfo> = {}): AuthInfo => ({
  isProxy: false,
  scheme: 'basic',
  host: 'intranet.example',
  port: 443,
  realm,
  ...more,
});

function setUp(queue: PromptQueue = createPromptQueue()) {
  const heard: LoginListener[] = [];
  const tabs = new Map<WebContents, TabOwner>();
  watchSignIn({
    prompts: queue,
    ownerOf: (contents) => tabs.get(contents),
    app: {
      on: (event, listener) => {
        expect(event).toBe('login');
        heard.push(listener);
      },
    },
  });
  return {
    prompts: queue,
    heard,
    /** Opens a tab on a page and returns the page. `goingTo`: the address the whole tab is on its way to. */
    tab(tabId = 'tab-1', url = PAGE, goingTo: string | null = null): WebContents {
      const contents = page();
      tabs.set(contents, { tabId, url, goingTo });
      return contents;
    },
    /** The tab now shows another address, or is closed when no address is given. */
    moved(contents: WebContents, url?: string): void {
      const tab = tabs.get(contents);
      if (tab && url) {
        tabs.set(contents, { ...tab, url });
      } else {
        tabs.delete(contents);
      }
    },
    /**
     * A challenge as Electron raises it. `answers` fills with the arguments of every call of its callback.
     * `details` changes what Electron says of the request: its address, and whether an answer was refused.
     */
    challenge(
      contents: WebContents | null,
      authInfo: AuthInfo = server(),
      details: Partial<LoginArguments[2]> = {},
    ) {
      const preventDefault = vi.fn();
      const answers: unknown[][] = [];
      heard[0]?.(
        { preventDefault } as unknown as LoginArguments[0],
        contents,
        {
          url: PAGE,
          pid: 1,
          isRequestForNavigation: true,
          firstAuthAttempt: true,
          ...details,
        } as LoginArguments[2],
        authInfo,
        (...given) => answers.push(given),
      );
      return { preventDefault, answers };
    },
    /** The questions on show, without their ids. */
    asked: (): readonly Omit<Prompt, 'id'>[] =>
      queue.get().prompts.map(({ id: _id, ...prompt }) => prompt),
    /** Answers the oldest question as the window UI would. */
    answer(username: string, password: string): void {
      const first = queue.get().prompts[0];
      expect(first, 'a prompt to answer').toBeDefined();
      queue.answer(first?.id ?? '', 'signIn', { username, password });
    },
  };
}

const staff = (tabId = 'tab-1', realm = 'Staff') => ({
  kind: 'signIn',
  tabId,
  host: 'intranet.example:443',
  realm,
  proxy: false,
  insecure: false,
  retry: false,
  username: '',
});

describe('sign-in challenges', () => {
  it('listens to Electron’s login event, once', () => {
    expect(setUp().heard).toHaveLength(1);
  });

  it('asks the person for a tab’s challenge and gives the server what they typed', async () => {
    const { tab, challenge, asked, answer } = setUp();
    const { preventDefault, answers } = challenge(tab());
    // Electron cancels a challenge nobody takes: it is taken before anything else happens.
    expect(preventDefault).toHaveBeenCalledTimes(1);
    await settled();
    expect(asked()).toEqual([staff()]);
    expect(answers).toEqual([]);

    answer('oriel', 'lighthouse');
    await settled();
    expect(answers).toEqual([['oriel', 'lighthouse']]);
    expect(asked()).toEqual([]);
  });

  it('gives exactly what was typed, an empty name or password included', async () => {
    const { tab, challenge, answer } = setUp();
    const { answers } = challenge(tab());
    await settled();
    answer('', ' pass word ');
    await settled();
    expect(answers).toEqual([['', ' pass word ']]);
  });

  it('cancels the challenge when the question is cancelled or its tab goes away', async () => {
    const { tab, challenge, prompts, asked } = setUp();
    const contents = tab();

    const cancelled = challenge(contents);
    await settled();
    prompts.cancel(prompts.get().prompts[0]?.id ?? '');
    await settled();
    // Called with nothing: Electron cancels the request and the page gets the server's refusal.
    expect(cancelled.answers).toEqual([[]]);

    const left = challenge(contents);
    await settled();
    prompts.cancelForTab('tab-1');
    await settled();
    expect(left.answers).toEqual([[]]);
    expect(asked()).toEqual([]);
  });

  it('leaves alone a challenge that does not come from a tab', async () => {
    const { tab, challenge, asked } = setUp();
    tab();
    // The window UI, a page we do not know, and a request no page made.
    for (const contents of [page(), null]) {
      const { preventDefault, answers } = challenge(contents);
      await settled();
      // Untouched, so Electron cancels it; and the callback is not ours to call.
      expect(preventDefault).not.toHaveBeenCalled();
      expect(answers).toEqual([]);
    }
    expect(asked()).toEqual([]);
  });

  it('names the host with its port, and says when a proxy is asking', async () => {
    const { tab, challenge, asked } = setUp();
    challenge(tab('tab-1'), server('', { isProxy: true, host: 'proxy.example', port: 3128 }));
    challenge(tab('tab-2'), server('Router', { host: '[::1]', port: 8080 }));
    challenge(tab('tab-3'), server('Fixture', { host: '127.0.0.1', port: 80, scheme: 'digest' }));
    await settled();
    expect(asked()).toEqual([
      { ...staff('tab-1', ''), host: 'proxy.example:3128', proxy: true },
      { ...staff('tab-2', 'Router'), host: '[::1]:8080' },
      { ...staff('tab-3', 'Fixture'), host: '127.0.0.1:80' },
    ]);
  });

  it('says when the answer would travel without encryption, except for a proxy', async () => {
    const { tab, challenge, asked } = setUp();
    const plain = { url: 'http://intranet.example/reports' };
    challenge(tab('tab-1'), server('Staff', { port: 80 }), plain);
    challenge(tab('tab-2'), server('Staff'), { url: 'wss://intranet.example/feed' });
    challenge(tab('tab-3'), server('Staff'), { url: 'ws://intranet.example/feed' });
    // Nothing says how a proxy is reached, so nothing is said about it.
    challenge(tab('tab-4'), server('Staff', { isProxy: true, host: 'proxy.example' }), plain);
    await settled();
    expect(asked().map((prompt) => 'insecure' in prompt && prompt.insecure)).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  it('asks for the page the whole tab is going to, whatever page it shows', async () => {
    const { tab, challenge, asked } = setUp();
    const staff2 = 'https://staff.example/rota';
    const going = challenge(
      tab('tab-1', 'https://elsewhere.example/', staff2),
      server('Rota', { host: 'staff.example' }),
      { url: staff2, isRequestForNavigation: true },
    );
    await settled();
    expect(going.preventDefault).toHaveBeenCalledTimes(1);
    expect(asked()).toEqual([{ ...staff('tab-1', 'Rota'), host: 'staff.example:443' }]);
    expect(going.answers).toEqual([]);
  });

  it('asks nothing for what comes from another server than the page, and cancels it', async () => {
    const { tab, challenge, asked } = setUp();
    const elsewhere = server('Your bank', { host: 'elsewhere.example' });
    const refused = [
      // An image, a script, a request the page makes.
      challenge(tab('tab-1'), elsewhere, {
        url: 'https://elsewhere.example/pixel.png',
        isRequestForNavigation: false,
      }),
      // A frame of the page that goes to the other server.
      challenge(tab('tab-2'), elsewhere, {
        url: 'https://elsewhere.example/frame',
        isRequestForNavigation: true,
      }),
      // The same frame while the tab itself is on its way somewhere else.
      challenge(tab('tab-3', PAGE, 'https://intranet.example/next'), elsewhere, {
        url: 'https://elsewhere.example/frame',
        isRequestForNavigation: true,
      }),
      // An address that cannot be read is on no server.
      challenge(tab('tab-4'), server('Staff'), { url: 'not an address' }),
    ];
    await settled();
    expect(asked()).toEqual([]);
    for (const { preventDefault, answers } of refused) {
      // Taken and cancelled: the request gets the server's refusal, as if the person had said no.
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(answers).toEqual([[]]);
    }
  });

  it('asks for a part of the page that comes from the page’s own server', async () => {
    const { tab, challenge, asked } = setUp();
    challenge(tab(), server('Charts'), {
      url: 'https://intranet.example/charts/tide.png',
      isRequestForNavigation: false,
    });
    await settled();
    expect(asked()).toEqual([staff('tab-1', 'Charts')]);
  });

  it('shows the server’s realm as plain text of a sensible length', async () => {
    const { tab, challenge, asked } = setUp();
    const realms = [
      // Line breaks and tabs.
      'Staff\r\n\tonly',
      // Text that turns the line around or draws nothing.
      'gro.knab‮​⁦ Bank',
      '\u0000\u001B[31mred\u0007',
      '  spaced   out  ',
      '  ',
      'Mañana 日本語 🙂',
      // Longer than any honest realm; the cut does not split a character.
      '🙂'.repeat(500),
    ];
    for (const [index, realm] of realms.entries()) {
      challenge(tab(`tab-${index}`), server(realm));
    }
    await settled();
    expect(asked().map((prompt) => 'realm' in prompt && prompt.realm)).toEqual([
      'Staff only',
      'gro.knab Bank',
      '[31mred',
      'spaced out',
      '',
      'Mañana 日本語 🙂',
      '🙂'.repeat(200),
    ]);
  });

  it('asks a tab one question at a time, in the order the challenges came', async () => {
    const { tab, challenge, asked, answer } = setUp();
    const contents = tab();
    const first = challenge(contents, server('Staff'));
    const second = challenge(contents, server('Archive'));
    const third = challenge(contents, server('Staff', { isProxy: true, host: 'proxy.example' }));
    // Another tab does not wait for this one.
    const other = challenge(tab('tab-2'), server('Staff'));
    await settled();
    expect(asked()).toEqual([staff(), staff('tab-2')]);
    // Each was taken at once, long before its question is shown.
    for (const each of [first, second, third, other]) {
      expect(each.preventDefault).toHaveBeenCalledTimes(1);
    }

    answer('one', '1');
    await settled();
    expect(first.answers).toEqual([['one', '1']]);
    expect(second.answers).toEqual([]);
    expect(asked()).toEqual([staff('tab-2'), staff('tab-1', 'Archive')]);

    answer('other', 'o');
    answer('two', '2');
    await settled();
    expect(other.answers).toEqual([['other', 'o']]);
    expect(second.answers).toEqual([['two', '2']]);
    expect(asked()).toEqual([{ ...staff(), host: 'proxy.example:443', proxy: true }]);

    answer('three', '3');
    await settled();
    expect(third.answers).toEqual([['three', '3']]);
    expect(asked()).toEqual([]);
  });

  it('asks once for the same challenge raised twice, and answers both', async () => {
    const { tab, challenge, asked, answer } = setUp();
    const contents = tab();
    // A page and the pictures in it are all refused by the same server at the same moment.
    const first = challenge(contents);
    const second = challenge(contents);
    await settled();
    const third = challenge(contents);
    // The same words from another server, or for another tab, are another question.
    const elsewhere = challenge(contents, server('Staff', { host: 'other.example' }));
    const other = challenge(tab('tab-2'));
    await settled();
    expect(asked()).toEqual([staff(), staff('tab-2')]);

    answer('oriel', 'lighthouse');
    await settled();
    for (const each of [first, second, third]) {
      expect(each.answers).toEqual([['oriel', 'lighthouse']]);
    }
    expect(elsewhere.answers).toEqual([]);
    expect(other.answers).toEqual([]);
    expect(asked()).toEqual([staff('tab-2'), { ...staff(), host: 'other.example:443' }]);
  });

  it('asks again when the server refuses what was typed, and says so, with the name that was tried', async () => {
    const { tab, challenge, asked, answer } = setUp();
    const contents = tab();
    const first = challenge(contents);
    await settled();
    answer('oriel', 'wrong');
    await settled();
    expect(first.answers).toEqual([['oriel', 'wrong']]);

    // Electron says that an answer to this challenge was refused. The password is kept nowhere.
    const second = challenge(contents, server(), { firstAuthAttempt: false });
    await settled();
    expect(asked()).toEqual([{ ...staff(), retry: true, username: 'oriel' }]);
    expect(JSON.stringify(asked())).not.toContain('wrong');
    expect(second.answers).toEqual([]);

    answer('keeper', 'wrong again');
    await settled();
    challenge(contents, server(), { firstAuthAttempt: false });
    await settled();
    expect(asked()).toEqual([{ ...staff(), retry: true, username: 'keeper' }]);
  });

  it('starts from no name when the question is new, was cancelled, or is another server’s', async () => {
    const { tab, challenge, asked, answer, prompts } = setUp();
    const contents = tab();
    challenge(contents);
    await settled();
    answer('oriel', 'wrong');
    await settled();

    // The same challenge, asked for the first time again: the name of an earlier visit is not offered.
    challenge(contents);
    await settled();
    expect(asked()).toEqual([staff()]);
    answer('oriel', 'wrong');
    await settled();

    // Another place on the server refuses: the name tried for "Staff" was not tried there.
    challenge(contents, server('Archive'), { firstAuthAttempt: false });
    await settled();
    expect(asked()).toEqual([{ ...staff('tab-1', 'Archive'), retry: true }]);
    prompts.cancel(prompts.get().prompts[0]?.id ?? '');
    await settled();

    // A cancelled question leaves nothing behind.
    challenge(contents, server(), { firstAuthAttempt: false });
    await settled();
    expect(asked()).toEqual([{ ...staff(), retry: true }]);

    // Another tab's page never sees the name.
    answer('oriel', 'wrong');
    await settled();
    challenge(tab('tab-2'), server(), { firstAuthAttempt: false });
    await settled();
    expect(asked()).toEqual([{ ...staff('tab-2'), retry: true }]);
  });

  it('drops a challenge that stood in line when its tab closed or went elsewhere', async () => {
    const gone = setUp();
    const contents = gone.tab();
    const first = gone.challenge(contents, server('Staff'));
    const waiting = gone.challenge(contents, server('Archive'));
    await settled();
    // The tab goes to another page: the tab controller cancels the question on show.
    gone.moved(contents, 'https://elsewhere.example/');
    gone.prompts.cancelForTab('tab-1');
    await settled();
    expect(first.answers).toEqual([[]]);
    expect(waiting.answers).toEqual([[]]);
    expect(gone.asked()).toEqual([]);

    const closed = setUp();
    const tab = closed.tab();
    closed.challenge(tab, server('Staff'));
    const queued = closed.challenge(tab, server('Archive'));
    await settled();
    closed.moved(tab);
    closed.answer('oriel', 'lighthouse');
    await settled();
    expect(queued.answers).toEqual([[]]);
    expect(closed.asked()).toEqual([]);

    // The line is free again for whatever the tab asks next, on the page it shows now.
    const next = gone.challenge(contents, server('Elsewhere'), {
      url: 'https://elsewhere.example/staff',
    });
    await settled();
    expect(gone.asked()).toEqual([staff('tab-1', 'Elsewhere')]);
    expect(next.answers).toEqual([]);
  });

  it('answers a challenge once, whatever the window sends', async () => {
    const { tab, challenge, prompts } = setUp();
    const { answers } = challenge(tab());
    await settled();
    const id = prompts.get().prompts[0]?.id ?? '';
    prompts.answer(id, 'signIn', { username: 'oriel', password: 'lighthouse' });
    prompts.answer(id, 'signIn', { username: 'mallory', password: 'x' });
    prompts.cancel(id);
    await settled();
    expect(answers).toEqual([['oriel', 'lighthouse']]);
  });

  it('lets nothing escape when the request is already gone', async () => {
    const { tab, heard, answer, asked } = setUp();
    const contents = tab();
    // Electron throws when the callback of a request that went away with its page is called.
    heard[0]?.(
      { preventDefault: vi.fn() } as unknown as LoginArguments[0],
      contents,
      { url: PAGE, pid: 1, isRequestForNavigation: true, firstAuthAttempt: true },
      server(),
      () => {
        throw new Error('One-time callback was called more than once');
      },
    );
    await settled();
    answer('oriel', 'lighthouse');
    await settled();
    expect(asked()).toEqual([]);
  });

  it('cancels a challenge whose details are not what Electron promises, and throws nothing', async () => {
    const { tab, heard, asked } = setUp();
    const contents = tab();
    for (const authInfo of [undefined, null]) {
      const answers: unknown[][] = [];
      expect(() =>
        heard[0]?.(
          { preventDefault: vi.fn() } as unknown as LoginArguments[0],
          contents,
          {} as LoginArguments[2],
          authInfo as unknown as AuthInfo,
          (...given) => void answers.push(given),
        ),
      ).not.toThrow();
      await settled();
      expect(answers, String(authInfo)).toEqual([[]]);
    }
    expect(asked()).toEqual([]);
  });

  it('cancels the challenge when the question cannot be asked', async () => {
    const real = createPromptQueue();
    const { tab, challenge } = setUp({
      ...real,
      ask: () => {
        throw new Error('the queue is broken');
      },
    });
    const contents = tab();
    const first = challenge(contents);
    await settled();
    expect(first.answers).toEqual([[]]);
    // And the tab's line is not left blocked behind it.
    const second = challenge(contents, server('Archive'));
    await settled();
    expect(second.answers).toEqual([[]]);
  });
});
