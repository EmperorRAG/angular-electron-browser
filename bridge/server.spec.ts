import { describe, expect, it } from 'vitest';
import { SAY, done, failure, type Outcome } from './answers';
import type { Launcher } from './launch';
import type { Link, LinkAnswer } from './link';
import type { EndpointRead, LaunchRecord, ProfileChoice, Rendezvousing } from './rendezvous';
import { createBridge, createServer, listedOnly, type BridgeOptions } from './server';
import { TOOLS } from './tools';

const DOC = {
  v: 1 as const,
  pid: 4242,
  path: '/s/e.sock',
  token: 'T'.repeat(43),
  since: '2026-12-10T11:00:00.000Z',
  packaged: false,
  version: '0.0.0',
};

const RECORD: LaunchRecord = {
  v: 1,
  pid: 4242,
  profile: '/tmp/oriel-agent-1/profile-x',
  userData: '/tmp/oriel-agent-1/profile-x/data',
  since: DOC.since,
  fixtures: null,
};

function parts(
  answers: (tool: string, args: unknown) => LinkAnswer,
  over: { endpoint?: EndpointRead; launched?: boolean; leftMs?: () => number } = {},
) {
  const calls: { tool: string; args: unknown; link: number; ms: number | undefined }[] = [];
  const closed: number[] = [];
  let links = 0;
  const endpoint: EndpointRead = over.endpoint ?? { ok: true, doc: DOC, userData: '/p' };
  const rendezvous = {
    endpointOf: () => endpoint,
    readEndpoint: () => endpoint,
  } as unknown as Rendezvousing;
  const launcher: Launcher = {
    launch: async (_args, connected) =>
      done(`started\n${await connected(RECORD, over.leftMs ?? (() => 80_000))}`),
    quit: () => Promise.resolve(done('quit')),
  };
  return {
    calls,
    closed,
    rendezvous,
    launcher,
    link: (): Link => {
      links += 1;
      const n = links;
      return {
        call: (tool, args, _signal, ms) => {
          calls.push({ tool, args, link: n, ms });
          return Promise.resolve(answers(tool, args));
        },
        get up() {
          return n === 1;
        },
        close: () => closed.push(n),
      };
    },
  };
}

const options = (choice: ProfileChoice = { kind: 'launched' }): BridgeOptions => ({
  choice,
  session: 'mcp-12345678',
  personWaitMs: 50_000,
  client: () => ({ name: 'test', version: '1' }),
});

const text = (outcome: Outcome): string =>
  outcome.result.content
    .map((part) => (part.type === 'text' ? part.text : `[${part.mimeType}]`))
    .join('\n');

const signal = new AbortController().signal;

const said = (t: string): LinkAnswer => ({
  op: 'result',
  id: 1,
  content: [{ type: 'text', text: t }],
});
const WINDOWS = [
  'window 2: 1280×800 points.',
  "Claude may not control this window's own interface: the person has not turned that on.",
].join('\n');

describe('the bridge', () => {
  it('relays a call and maps its answer, and the bridge’s own failures', async () => {
    const p = parts((tool) =>
      tool === 'navigate'
        ? { op: 'result', id: 1, content: [{ type: 'image', mime: 'image/png', data: 'AAAA' }] }
        : tool === 'read_page'
          ? { op: 'error', id: 2, code: 'site-asked', message: 'Asked.' }
          : { op: 'failed', text: SAY.dead, reason: 'connect' },
    );
    const bridge = createBridge(options(), p);
    const context = bridge.context(signal);
    expect(await context.relay('navigate', {})).toEqual({
      result: { content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] },
      failed: null,
    });
    expect(await context.relay('read_page', {})).toMatchObject({
      failed: 'tool',
      result: { isError: true },
    });
    expect(await context.relay('oriel_windows', {})).toEqual(failure(SAY.dead, 'connect'));
  });

  it('says its status from the document, without a call', () => {
    const p = parts(() => {
      throw new Error('no call');
    });
    expect(text(createBridge(options(), p).context(signal).status())).toBe(
      [
        'Profile: launched (/p).',
        'Oriel: pid 4242, version 0.0.0, unpackaged, running since 2026-12-10T11:00:00.000Z.',
        'Connected: yes.',
        'Session: mcp-12345678.',
      ].join('\n'),
    );
    const none = parts(() => ({ op: 'failed', text: 'x', reason: 'connect' }), {
      endpoint: { ok: false, missing: true, text: SAY.noLaunch },
    });
    expect(createBridge(options(), none).context(signal).status()).toEqual(
      failure(SAY.noLaunch, 'connect'),
    );
  });

  it('opens the address after a launch, and sizes the window by the new tab', async () => {
    const p = parts((tool) => {
      if (tool === 'tabs_create_mcp') {
        return said('Opened tab 3.');
      }
      if (tool === 'oriel_windows') {
        return said(`${WINDOWS}\n  tab 3 (window 2, on show): "Hello" http://127.0.0.1:1/hello`);
      }
      return said('Resized window 1 to 900 x 700.');
    });
    const outcome = await createBridge(options(), p)
      .context(signal)
      .launch({ fixtures: false, url: 'http://127.0.0.1:1/hello', width: 900, height: 700 });
    expect(p.calls.map(({ tool, args, ms }) => [tool, args, ms])).toEqual([
      ['tabs_create_mcp', { url: 'http://127.0.0.1:1/hello' }, 80_000],
      ['oriel_windows', {}, 80_000],
      ['resize_window', { tabId: 3, width: 900, height: 700 }, 80_000],
    ]);
    expect(text(outcome)).toContain('Opened tab 3.');
    expect(text(outcome)).toContain('Resized window 1 to 900 x 700.');
    // The link of an Oriel launched before was let go first.
    expect(p.closed).toEqual([1]);
  });

  it('sizes the first window when no address was asked for', async () => {
    const p = parts((tool) =>
      tool === 'oriel_windows' ? said(WINDOWS) : said('Window 2 is now 900×700 points.'),
    );
    const outcome = await createBridge(options(), p)
      .context(signal)
      .launch({ fixtures: false, width: 900, height: 700 });
    expect(p.calls.map(({ tool, args }) => [tool, args])).toEqual([
      ['oriel_windows', {}],
      ['resize_window', { windowId: 2, width: 900, height: 700 }],
    ]);
    expect(text(outcome)).toContain('window 2: 1280×800 points.');
    expect(text(outcome)).toContain('Window 2 is now 900×700 points.');
  });

  it('says so when it finds no window to size', async () => {
    const p = parts(() => said('Oriel has no window Claude may see.'));
    const outcome = await createBridge(options(), p)
      .context(signal)
      .launch({ fixtures: false, width: 900, height: 700 });
    expect(p.calls.map(({ tool }) => tool)).toEqual(['oriel_windows']);
    expect(text(outcome)).toContain(SAY.noWindowToSize);
  });

  it('gives each call after a launch only what is left of the launch’s time, and stops at none', async () => {
    let left = 30_000;
    const p = parts(
      (tool) => {
        left = 0;
        return tool === 'tabs_create_mcp' ? said('Opened tab 1.') : said(WINDOWS);
      },
      { leftMs: () => left },
    );
    const outcome = await createBridge(options(), p)
      .context(signal)
      .launch({ fixtures: false, url: 'http://127.0.0.1:1/', width: 900, height: 700 });
    expect(p.calls.map(({ tool, ms }) => [tool, ms])).toEqual([['tabs_create_mcp', 30_000]]);
    expect(outcome.failed).toBeNull();
    expect(text(outcome)).toContain(SAY.launchOutOfTime);
  });

  it('says Oriel stays when the client cancels the calls after a launch', async () => {
    const p = parts(() => ({ op: 'failed', text: SAY.cancelled, reason: 'cancelled' }));
    const outcome = await createBridge(options(), p)
      .context(signal)
      .launch({ fixtures: false, url: 'http://127.0.0.1:1/' });
    expect(p.calls).toHaveLength(1);
    expect(text(outcome)).toContain(SAY.launchedThenCancelled);
  });

  it('reaches a launch apart when the bridge talks to another profile, and says so', async () => {
    const p = parts(() => ({
      op: 'result',
      id: 1,
      content: [{ type: 'text', text: 'tab 1 (window 1): "" about:blank' }],
    }));
    const outcome = await createBridge(options({ kind: 'default' }), p)
      .context(signal)
      .launch({ fixtures: false });
    expect(p.calls.map((call) => call.link)).toEqual([2]);
    expect(p.closed).toEqual([2]);
    expect(text(outcome)).toContain("The bridge's other calls go to default");
  });

  it('says the launch stands when the link cannot connect yet', async () => {
    const p = parts(() => ({ op: 'failed', text: SAY.refused.extension, reason: 'connect' }));
    const outcome = await createBridge(options(), p).context(signal).launch({ fixtures: false });
    expect(outcome.failed).toBeNull();
    expect(text(outcome)).toContain(
      `Oriel started, but the bridge could not connect to it yet: ${SAY.refused.extension}`,
    );
  });

  it('registers every tool, its schema strict', () => {
    const p = parts(() => ({ op: 'failed', text: 'x', reason: 'connect' }));
    const server = createServer(createBridge(options(), p), () => undefined);
    expect(server.toolInputSchemaJson('computer')).toMatchObject({
      type: 'object',
      additionalProperties: false,
    });
    expect(server.toolInputSchemaJson('oriel_quit')).toMatchObject({
      type: 'object',
      additionalProperties: false,
    });
    expect(server.toolInputSchemaJson('nope')).toBeUndefined();
  });
});

describe('the schema the SDK is given (T4 review, 3)', () => {
  it('lists each tool’s own JSON Schema and leaves the refusal to the tool’s run', async () => {
    for (const tool of TOOLS) {
      const given = listedOnly(tool.input)['~standard'];
      const own = tool.input['~standard'];
      expect(given.jsonSchema.input({ target: 'draft-2020-12' })).toEqual(
        own.jsonSchema.input({ target: 'draft-2020-12' }),
      );
      expect(await given.validate({ nope: 1 })).toEqual({ value: { nope: 1 } });
    }
  });
});
