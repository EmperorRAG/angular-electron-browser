/**
 * The hop against a stand-in for Electron's `session` and `net`: each identity is a session of its own, in memory,
 * that names itself as the identity says, and an answer is handed on as it came, a refusal included. The real
 * network is the end-to-end tests' (`e2e/specs/translation.spec.ts`, `pictures.spec.ts`).
 */
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_HOP, type HopIdentity, languageHop } from './hop-identity';
import type { HopAnswer } from './model-download';

const ELECTRON_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) oriel/0.0.0 Chrome/156.0.0.0 Electron/45.6.1 Safari/537.36';

/** A session that records what is set on it. */
function fakeSession(partition: string, options: unknown) {
  const recorded = {
    partition,
    options,
    userAgent: ELECTRON_UA,
    permissionRequest: null as
      | ((contents: unknown, permission: string, callback: (granted: boolean) => void) => void)
      | null,
    permissionCheck: null as (() => boolean) | null,
  };
  return Object.assign(recorded, {
    getUserAgent: () => recorded.userAgent,
    setUserAgent(userAgent: string) {
      recorded.userAgent = userAgent;
    },
    setPermissionRequestHandler(handler: NonNullable<typeof recorded.permissionRequest>) {
      recorded.permissionRequest = handler;
    },
    setPermissionCheckHandler(handler: () => boolean) {
      recorded.permissionCheck = handler;
    },
  });
}

type FakeSession = ReturnType<typeof fakeSession>;

/** One request as `net.request` was asked for it, and what it answers. */
interface FakeRequest {
  readonly options: { readonly url: string; readonly session: FakeSession } & Record<
    string,
    unknown
  >;
  readonly headers: Record<string, string>;
  /** The user agent of its session when it was sent. */
  userAgent: string | null;
}

const electron = vi.hoisted(() => ({
  sessions: [] as FakeSession[],
  /** How many times `session.fromPartition` was asked for a session, whether or not it made one. */
  asked: 0,
  requests: [] as FakeRequest[],
  /** What the server answers every request with. */
  answer: { status: 200, headers: {} as Record<string, string>, body: [] as Uint8Array[] },
}));

vi.mock('electron', () => ({
  session: {
    fromPartition: vi.fn((partition: string, options: unknown) => {
      electron.asked += 1;
      const known = electron.sessions.find((one) => one.partition === partition);
      if (known) {
        return known;
      }
      const made = fakeSession(partition, options);
      electron.sessions.push(made);
      return made;
    }),
  },
  net: {
    request: vi.fn((options: FakeRequest['options']) => {
      const request = new EventEmitter();
      const record: FakeRequest = { options, headers: {}, userAgent: null };
      electron.requests.push(record);
      return Object.assign(request, {
        setHeader(name: string, value: string) {
          record.headers[name] = value;
        },
        abort() {
          request.emit('abort');
        },
        end() {
          record.userAgent = options.session.getUserAgent();
          const { status, headers, body } = electron.answer;
          const response = Object.assign(new EventEmitter(), { statusCode: status, headers });
          queueMicrotask(() => {
            request.emit('response', response);
            setImmediate(() => {
              for (const chunk of body) {
                response.emit('data', chunk);
              }
              response.emit('end');
            });
          });
        },
      });
    }),
  },
}));

const { createNetHop } = await import('./net-hop');

const ask = (hop: ReturnType<typeof createNetHop>, url = 'https://files.example/a.bin') =>
  hop(url, { headers: { 'Accept-Encoding': 'identity' }, signal: new AbortController().signal });

async function bodyOf(answer: HopAnswer): Promise<number[]> {
  const bytes: number[] = [];
  for await (const chunk of answer.body) {
    bytes.push(...chunk);
  }
  return bytes;
}

beforeEach(() => {
  electron.sessions.length = 0;
  electron.asked = 0;
  electron.requests.length = 0;
  electron.answer = { status: 200, headers: {}, body: [] };
});

describe('createNetHop', () => {
  it('makes no session before the first request', () => {
    createNetHop(BROWSER_HOP);
    createNetHop(languageHop('0.0.0'));
    expect(electron.sessions).toEqual([]);
  });

  it('asks for a language file under Oriel’s own name, in a session of its own held in memory', async () => {
    const hop = createNetHop(languageHop('0.0.0'));
    await ask(hop);
    expect(electron.sessions.map((one) => one.partition)).toEqual(['oriel-language-download']);
    const [made] = electron.sessions;
    expect(made?.options).toEqual({ cache: false });
    expect(electron.requests[0]?.userAgent).toBe('Oriel/0.0.0');
    expect(electron.requests[0]?.userAgent).toMatch(/^Oriel\/\S+$/);
    expect(electron.requests[0]?.options.session).toBe(made);
  });

  it('asks for a model’s or a reader’s file as Chrome names itself, in another session', async () => {
    await ask(createNetHop(BROWSER_HOP));
    await ask(createNetHop(languageHop('0.0.0')));
    expect(electron.sessions.map((one) => one.partition)).toEqual([
      'oriel-ai-download',
      'oriel-language-download',
    ]);
    const [browser, language] = electron.requests;
    expect(browser?.userAgent).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
    );
    expect(language?.userAgent).toBe('Oriel/0.0.0');
    expect(browser?.options.session).not.toBe(language?.options.session);
    for (const made of electron.sessions) {
      expect(made.partition).not.toMatch(/^persist:/);
      expect(made.options).toEqual({ cache: false });
    }
  });

  it('makes each identity’s session once, however many requests it makes', async () => {
    const hop = createNetHop(languageHop('0.0.0'));
    await ask(hop);
    await ask(hop);
    await ask(hop);
    // Electron hands back the session it made for a partition, so the stand-in does too: count the asking.
    expect(electron.asked).toBe(1);
    expect(electron.sessions).toHaveLength(1);
    expect(electron.requests.map((one) => one.userAgent)).toEqual([
      'Oriel/0.0.0',
      'Oriel/0.0.0',
      'Oriel/0.0.0',
    ]);
  });

  it('grants the session nothing', async () => {
    await ask(createNetHop(languageHop('0.0.0')));
    const [made] = electron.sessions;
    expect(made?.permissionCheck?.()).toBe(false);
    const granted: boolean[] = [];
    made?.permissionRequest?.(null, 'media', (yes) => granted.push(yes));
    expect(granted).toEqual([false]);
  });

  it('follows nothing, sends no cookie, keeps nothing in a cache, and sends the download’s headers', async () => {
    await ask(createNetHop(languageHop('0.0.0')), 'https://files.example/ja-en.vocab');
    expect(electron.requests[0]?.options).toMatchObject({
      url: 'https://files.example/ja-en.vocab',
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      useSessionCookies: false,
      cache: 'no-store',
    });
    expect(electron.requests[0]?.headers).toEqual({ 'Accept-Encoding': 'identity' });
  });

  it('hands a refusal on as it came, after one request: the rules judge it', async () => {
    electron.answer = { status: 406, headers: { 'retry-after': '0' }, body: [] };
    const answer = await ask(createNetHop(languageHop('0.0.0')));
    expect(answer.status).toBe(406);
    expect(answer.header('retry-after')).toBe('0');
    expect(await bodyOf(answer)).toEqual([]);
    expect(electron.requests).toHaveLength(1);
  });

  it('hands a body on chunk by chunk', async () => {
    electron.answer = {
      status: 200,
      headers: { 'content-length': '3' },
      body: [new Uint8Array([1, 2]), new Uint8Array([3])],
    };
    const answer = await ask(createNetHop(BROWSER_HOP));
    expect(answer.header('content-length')).toBe('3');
    expect(await bodyOf(answer)).toEqual([1, 2, 3]);
  });

  it('refuses an identity whose session would be kept on the disk, and makes none', async () => {
    const kept: HopIdentity = {
      partition: 'persist:oriel-language-download',
      userAgent: () => 'Oriel/0.0.0',
    };
    await expect(ask(createNetHop(kept))).rejects.toThrow();
    expect(electron.sessions).toEqual([]);
    expect(electron.requests).toEqual([]);
  });
});
