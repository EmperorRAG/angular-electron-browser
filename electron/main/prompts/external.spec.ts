import { MAX_URL_LENGTH, type NoticeEvent, type Prompt } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import type { ExternalRequest, PromptQueue } from '../services';
import { createExternalOpener } from './external';
import { createPromptQueue } from './prompt-queue';

const SITE = 'https://radio.example';
const MAIL = 'mailto:crew@radio.example';

/** Lets every promise that is ready run to its end. */
const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const from = (tabId: string, url = MAIL): ExternalRequest => ({ tabId, origin: SITE, url });

/** An opener whose `open` only writes down what it was handed: no test ever starts an app. */
function setUp(open: (url: string) => Promise<void> = () => Promise.resolve()) {
  const prompts = createPromptQueue();
  const opened: string[] = [];
  const notices: NoticeEvent[] = [];
  const openExternal = createExternalOpener({
    prompts,
    open: (url) => {
      opened.push(url);
      return open(url);
    },
    notify: (notice) => notices.push(notice),
  });
  return {
    prompts,
    opened,
    notices,
    openExternal,
    /** The questions on show, without their ids. */
    asked: (): readonly Omit<Prompt, 'id'>[] =>
      prompts.get().prompts.map(({ id: _id, ...prompt }) => prompt),
    /** Answers the oldest question as the window UI would. */
    answer(allow: boolean): void {
      const first = prompts.get().prompts[0];
      expect(first, 'a prompt to answer').toBeDefined();
      prompts.answer(first?.id ?? '', 'external', { allow });
    },
  };
}

describe('the opener of other apps’ addresses', () => {
  it('asks the person, naming the scheme, the page and the whole address', async () => {
    const { openExternal, asked, opened } = setUp();
    openExternal(from('tab-1'));
    openExternal({ tabId: 'tab-2', origin: '', url: 'TEL:+3112345678' });
    await settled();
    expect(asked()).toEqual([
      { kind: 'external', tabId: 'tab-1', origin: SITE, scheme: 'mailto', url: MAIL },
      // The person typed this one: no page is named, and the scheme is told in lower case.
      { kind: 'external', tabId: 'tab-2', origin: '', scheme: 'tel', url: 'TEL:+3112345678' },
    ]);
    // Asking opens nothing.
    expect(opened).toEqual([]);
  });

  it('opens the address after a yes, exactly as the person was shown it', async () => {
    const { openExternal, answer, opened, asked, notices } = setUp();
    const url = 'mailto:crew@radio.example?subject=Hello%20there&body=a%0Ab';
    openExternal(from('tab-1', url));
    await settled();
    answer(true);
    await settled();
    expect(opened).toEqual([url]);
    expect(asked()).toEqual([]);
    expect(notices).toEqual([]);
  });

  it('opens nothing after a no, a cancelled question or a tab that went away', async () => {
    const { openExternal, answer, prompts, opened, asked, notices } = setUp();

    openExternal(from('tab-1'));
    await settled();
    answer(false);
    await settled();

    openExternal(from('tab-1'));
    await settled();
    prompts.cancel(prompts.get().prompts[0]?.id ?? '');
    await settled();

    openExternal(from('tab-1'));
    await settled();
    prompts.cancelForTab('tab-1');
    await settled();

    expect(opened).toEqual([]);
    expect(asked()).toEqual([]);
    // A refusal is no failure: nothing is said about it.
    expect(notices).toEqual([]);
  });

  it('takes nothing but a plain yes for a yes', async () => {
    for (const answer of [
      { allow: 'true' },
      { allow: 1 },
      { allow: {} },
      { allowed: true },
      {},
      'yes',
      true,
      undefined,
    ]) {
      const { openExternal, prompts, opened } = setUp();
      openExternal(from('tab-1'));
      await settled();
      // A window that sends anything it likes.
      prompts.answer(prompts.get().prompts[0]?.id ?? '', 'external', answer as never);
      await settled();
      expect(opened, JSON.stringify(answer)).toEqual([]);
    }
  });

  it('never remembers a yes: the same page and address are asked about again', async () => {
    const { openExternal, answer, opened, asked } = setUp();
    openExternal(from('tab-1'));
    await settled();
    answer(true);
    await settled();
    expect(opened).toEqual([MAIL]);

    openExternal(from('tab-1'));
    await settled();
    expect(asked()).toHaveLength(1);
    // Nothing more was opened on the strength of the first yes.
    expect(opened).toEqual([MAIL]);
  });

  it('asks one question per tab at a time, and drops what else the tab sends meanwhile', async () => {
    const { openExternal, answer, opened, asked } = setUp();
    openExternal(from('tab-1', 'mailto:first@radio.example'));
    openExternal(from('tab-1', 'mailto:second@radio.example'));
    openExternal(from('tab-1', 'tel:+3112345678'));
    // Another tab is another person's business.
    openExternal(from('tab-2', 'sms:+3112345678'));
    await settled();
    openExternal(from('tab-1', 'mailto:third@radio.example'));
    await settled();
    expect(asked().map((prompt) => 'url' in prompt && prompt.url)).toEqual([
      'mailto:first@radio.example',
      'sms:+3112345678',
    ]);

    // The yes is for the first address alone. What was dropped does not come back.
    answer(true);
    await settled();
    expect(opened).toEqual(['mailto:first@radio.example']);
    expect(asked().map((prompt) => prompt.tabId)).toEqual(['tab-2']);

    // With its question answered, the tab may ask again.
    openExternal(from('tab-1', 'mailto:fourth@radio.example'));
    await settled();
    expect(asked().map((prompt) => 'url' in prompt && prompt.url)).toEqual([
      'sms:+3112345678',
      'mailto:fourth@radio.example',
    ]);
  });

  it('lets a tab ask again after a no, a cancelled question and a failed opening', async () => {
    const { openExternal, answer, prompts, asked } = setUp(() => Promise.reject(new Error('no')));
    for (const end of [
      () => answer(false),
      () => prompts.cancelForTab('tab-1'),
      () => answer(true),
    ]) {
      openExternal(from('tab-1'));
      await settled();
      expect(asked()).toHaveLength(1);
      end();
      await settled();
      expect(asked()).toEqual([]);
    }
  });

  it('asks about nothing that does not belong to another app', async () => {
    const { openExternal, asked, opened } = setUp();
    const refused = [
      // These load in a tab, or nowhere: they are no other app's.
      'https://radio.example/',
      'http://radio.example/',
      'about:blank',
      'file:///etc/passwd',
      'data:text/html,<p>hi</p>',
      'blob:https://radio.example/1b9d6bcd',
      'oriel://settings/',
      // Ways into the browser's or the system's insides.
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'vbscript:msgbox(1)',
      'chrome://settings',
      'devtools://devtools/bundled/inspector.html',
      'view-source:https://radio.example/',
      'ms-msdt:/id PCWDiagnostic /skip force',
      'search-ms:query=secret',
      'ms-officecmd:{}',
      'shell:startup',
      'ws://radio.example/socket',
      // Not addresses at all.
      '',
      ' ',
      'crew@radio.example',
      'mailto',
      ':mailto:crew@radio.example',
      ' mailto:crew@radio.example',
      '\nmailto:crew@radio.example',
    ];
    for (const [index, url] of refused.entries()) {
      openExternal(from(`tab-${index}`, url));
    }
    await settled();
    expect(asked()).toEqual([]);
    expect(opened).toEqual([]);
  });

  it('asks about an address of any length a page may send, and about none that is longer', async () => {
    const { openExternal, asked } = setUp();
    const longest = `mailto:${'a'.repeat(MAX_URL_LENGTH - 'mailto:'.length)}`;
    openExternal(from('tab-1', `${longest}a`));
    await settled();
    expect(asked()).toEqual([]);

    openExternal(from('tab-1', longest));
    await settled();
    expect(asked()).toHaveLength(1);
  });

  it('says so when no app could open the address', async () => {
    const rejected = setUp(() =>
      Promise.reject(new Error('No application is set to open the URL')),
    );
    rejected.openExternal(from('tab-1'));
    await settled();
    rejected.answer(true);
    await settled();
    expect(rejected.opened).toEqual([MAIL]);
    expect(rejected.notices).toEqual([
      { message: 'No app opened the link. Check that an app for this kind of link is installed.' },
    ]);

    const thrown = setUp(() => {
      throw new Error('Invalid URL');
    });
    thrown.openExternal(from('tab-1'));
    await settled();
    thrown.answer(true);
    await settled();
    expect(thrown.notices).toHaveLength(1);
  });

  it('keeps going without anybody to tell', async () => {
    const prompts = createPromptQueue();
    const openExternal = createExternalOpener({
      prompts,
      open: () => Promise.reject(new Error('no')),
    });
    openExternal(from('tab-1'));
    await settled();
    prompts.answer(prompts.get().prompts[0]?.id ?? '', 'external', { allow: true });
    await settled();
    // Nothing was thrown and the tab can ask again.
    openExternal(from('tab-1'));
    await settled();
    expect(prompts.get().prompts).toHaveLength(1);
  });

  it('touches nothing of the system before a yes', async () => {
    // No `open` is given, so the opener would use Electron's `shell`, which the unit tests do not have: a
    // refusal that reached for it would throw.
    const prompts = createPromptQueue();
    const openExternal = createExternalOpener({ prompts });
    openExternal(from('tab-1'));
    await settled();
    prompts.answer(prompts.get().prompts[0]?.id ?? '', 'external', { allow: false });
    await settled();
    expect(prompts.get().prompts).toEqual([]);
  });

  it('survives a queue that fails, and lets the tab ask again', async () => {
    let fail = true;
    const real = createPromptQueue();
    const prompts: PromptQueue = {
      ...real,
      ask: (prompt) => {
        if (fail) {
          throw new Error('the queue is broken');
        }
        return real.ask(prompt);
      },
    };
    const opened: string[] = [];
    const openExternal = createExternalOpener({
      prompts,
      open: (url) => Promise.resolve(void opened.push(url)),
    });
    expect(() => openExternal(from('tab-1'))).not.toThrow();
    await settled();
    expect(opened).toEqual([]);

    fail = false;
    openExternal(from('tab-1'));
    await settled();
    expect(real.get().prompts).toHaveLength(1);
  });
});
