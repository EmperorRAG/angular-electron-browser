import type { ElectronApplication } from '@playwright/test';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { PROOF } from '../../electron/main/endpoint/endpoint-protocol';
import { expect, invoke, test, uiOf } from '../support/app';
import {
  admitted,
  answerQuestions,
  callTool,
  checkServer,
  claudeItem,
  hasRendezvous,
  hello,
  launchPerson,
  launchSeeded,
  open,
  questionsAsked,
  randomToken,
  rendezvousOf,
  sendHello,
  turnOnClaude,
} from '../support/endpoint';

/**
 * The endpoint (plan B4, A.8), the first way into Oriel from another program, in the real app: it lets in only a
 * program that proves it holds the token and that the person allowed, and refuses everything else as the plan
 * says. Each test starts its own Oriel on a fresh profile; a seeded one (the Claude extension on, asking nobody)
 * where the person's question is not what is tried.
 */

/** The question main puts for a program (Appendix C, as `programQuestion` writes it). */
const PROGRAM_QUESTION = 'Let a program use the Claude extension?';
const programDetail = (name: string): string =>
  `It calls itself “${name}” (a program can give itself any name). If you allow it, it can use what Claude may use until it disconnects.`;
const ALLOW = 'Allow';
const DONT_ALLOW = 'Don’t allow';
const DONT_ASK = 'Don’t ask again until Oriel quits';

/** The questions about programs put so far: the turning on of Claude is asked in a box too. */
async function programQuestions(app: ElectronApplication) {
  return (await questionsAsked(app)).filter((each) => each.message === PROGRAM_QUESTION);
}

/** No program is connected, as the Claude extension tells its toolbar popup. */
async function noProgramShown(app: ElectronApplication): Promise<void> {
  const view = (await claudeItem(await uiOf(app))).action?.view ?? null;
  expect(view?.badge ?? null, 'the extension heard of no client').toBeNull();
  expect(
    (view?.lines ?? []).filter((line) => line.text.includes('is connected')),
    'the extension shows no program',
  ).toEqual([]);
}

test('the rendezvous names the running Oriel, and the token never crosses the socket', async ({
  profile,
}) => {
  const app = await launchSeeded(profile);
  try {
    await uiOf(app);
    const { doc } = await rendezvousOf(profile);
    const pid = await app.evaluate(() => process.pid);
    expect(doc).toMatchObject({ v: 1, pid, packaged: false });
    expect(doc.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    if (process.platform === 'win32') {
      expect(doc.path).toMatch(/^\\\\\.\\pipe\\oriel-[0-9a-f]{32}$/);
    } else {
      expect(path.basename(doc.path)).toBe('e.sock');
      expect(path.basename(path.dirname(doc.path))).toMatch(
        /^oriel-endpoint-(\d+-)?[A-Za-z0-9]{6}$/,
      );
      if (process.platform === 'darwin') {
        expect(Buffer.byteLength(doc.path)).toBeLessThanOrEqual(103);
      }
    }

    // A whole client's talk: greeting, proof, a call and its answer. No line Oriel sends holds the token.
    const connection = await admitted(doc);
    const answer = await callTool(connection, 1, 'tabs_context_mcp', {});
    expect(answer).toMatchObject({ op: 'result', id: 1 });
    expect(connection.lines().length).toBeGreaterThanOrEqual(3);
    expect(connection.lines().filter((line) => line.raw.includes(doc.token))).toEqual([]);
    connection.end();
  } finally {
    await app.close();
  }
});

test('endpoint.json, the socket and its folder are the user’s alone', async ({ profile }) => {
  test.skip(process.platform === 'win32', 'Windows has no file modes');
  const app = await launchSeeded(profile);
  try {
    const { doc, mode, uid } = await rendezvousOf(profile);
    const user = process.getuid?.() ?? -1;
    expect(mode, 'endpoint.json is 0600').toBe(0o600);
    expect(uid, 'endpoint.json is the user’s').toBe(user);
    const folder = await lstat(path.dirname(doc.path));
    expect(folder.isDirectory() && !folder.isSymbolicLink()).toBe(true);
    expect(folder.mode & 0o777, 'the socket’s folder is 0700').toBe(0o700);
    expect(folder.uid).toBe(user);
    const socket = await lstat(doc.path);
    expect(socket.isSocket()).toBe(true);
    expect(socket.mode & 0o777, 'the socket is 0600').toBe(0o600);
    expect(socket.uid).toBe(user);
  } finally {
    await app.close();
  }
});

test('a wrong proof is refused, and nobody hears of it', async ({ profile }) => {
  const app = await launchSeeded(profile);
  try {
    await answerQuestions(app, { press: ALLOW });
    const { doc } = await rendezvousOf(profile);

    // A proof made with another token.
    const stranger = await open(doc.path);
    const other = await hello(stranger, doc, { token: randomToken() });
    expect(other.answer).toEqual({ t: 'refused', reason: 'token' });
    await stranger.closed;

    // The right token, but the client's label swapped for the server's: a proof of Oriel's played back.
    const mirror = await open(doc.path);
    const swapped = await hello(mirror, doc, { label: PROOF.server });
    expect(swapped.answer).toEqual({ t: 'refused', reason: 'token' });
    await mirror.closed;

    expect(await questionsAsked(app)).toEqual([]);
    await noProgramShown(app);

    // The same hello with the right proof is let in, and the extension does hear of that one.
    const client = await admitted(doc);
    await expect
      .poll(async () => (await claudeItem(await uiOf(app))).action?.view.badge ?? null)
      .toBe('1');
    client.end();
  } finally {
    await app.close();
  }
});

test('a client checks Oriel by its proof', async ({ profile }) => {
  const app = await launchSeeded(profile);
  try {
    const { doc } = await rendezvousOf(profile);
    const connection = await open(doc.path);
    const { sent, answer } = await hello(connection, doc);
    expect(answer).toMatchObject({ t: 'ok', client: expect.any(String) });
    expect(checkServer(answer, doc.token, sent), 'the proof is Oriel’s').toBe(true);
    expect(checkServer(answer, randomToken(), sent), 'another token proves nothing').toBe(false);
    connection.end();
  } finally {
    await app.close();
  }
});

test('other hellos are refused, or end the connection without ok', async ({ profile }) => {
  test.setTimeout(60_000);
  const app = await launchSeeded(profile);
  try {
    const { doc } = await rendezvousOf(profile);
    const noOk = (lines: readonly { raw: string; value: unknown }[]): boolean =>
      !lines.some((line) => (line.value as { t?: unknown } | undefined)?.t === 'ok');

    const later = await open(doc.path);
    expect((await hello(later, doc, { v: 2 })).answer).toEqual({
      t: 'refused',
      reason: 'version',
    });
    await later.closed;

    const nobody = await open(doc.path);
    expect((await hello(nobody, doc, { extension: 'nobody' })).answer).toEqual({
      t: 'refused',
      reason: 'extension',
    });
    await nobody.closed;

    // A well-formed hello with the right proof, made as long as the limit by spaces after its JSON, is let in;
    // one byte more and the same hello ends the connection without ok.
    const atLimit = await open(doc.path);
    expect((await hello(atLimit, doc, { padTo: 4_096, session: 'at-limit' })).answer).toMatchObject(
      {
        t: 'ok',
      },
    );
    atLimit.end();
    await atLimit.closed;
    const long = await open(doc.path);
    await sendHello(long, doc, { padTo: 4_097, session: 'too-long' });
    await long.closed;
    expect(noOk(long.lines())).toBe(true);

    const garbled = await open(doc.path);
    expect(await garbled.next()).toMatchObject({ t: 'welcome' });
    garbled.sendRaw('this is not JSON\n');
    await garbled.closed;
    expect(noOk(garbled.lines())).toBe(true);

    // Silent: the connection ends once 10 seconds have passed without a hello, and not long before.
    const silent = await open(doc.path);
    const since = Date.now();
    await silent.closed;
    const waited = Date.now() - since;
    expect(waited).toBeGreaterThanOrEqual(9_000);
    expect(waited).toBeLessThan(14_000);
    expect(silent.lines().map((line) => (line.value as { t?: unknown }).t)).toEqual(['welcome']);
  } finally {
    await app.close();
  }
});

test('the person lets a program in', async ({ profile }) => {
  const app = await launchPerson(profile);
  try {
    const ui = await uiOf(app);
    await answerQuestions(app, { press: ALLOW });
    await turnOnClaude(app, ui);
    const { doc } = await rendezvousOf(profile);

    // Where the person is asked, a client that cannot prove it holds the token is refused before anyone is.
    const stranger = await open(doc.path);
    expect((await hello(stranger, doc, { token: randomToken() })).answer).toEqual({
      t: 'refused',
      reason: 'token',
    });
    await stranger.closed;
    expect(await programQuestions(app), 'a wrong proof puts no question').toEqual([]);
    await noProgramShown(app);

    const connection = await admitted(doc);
    expect(await programQuestions(app)).toEqual([
      {
        type: 'question',
        message: PROGRAM_QUESTION,
        detail: programDetail('Claude Code'),
        buttons: [ALLOW, DONT_ALLOW],
        defaultId: 1,
        cancelId: 1,
        checkboxLabel: DONT_ASK,
        parent: true,
        aborted: false,
      },
    ]);

    const answer = await callTool(connection, 1, 'tabs_context_mcp', {});
    expect(answer).toMatchObject({
      op: 'result',
      id: 1,
      content: [{ type: 'text', text: expect.any(String) }],
    });
    connection.end();
  } finally {
    await app.close();
  }
});

test('after the person says no, the extension pauses for 30 seconds', async ({ profile }) => {
  const app = await launchPerson(profile);
  try {
    const ui = await uiOf(app);
    await answerQuestions(app, { press: DONT_ALLOW });
    await turnOnClaude(app, ui);
    const { doc } = await rendezvousOf(profile);

    const first = await open(doc.path);
    expect((await hello(first, doc)).answer).toEqual({ t: 'refused', reason: 'person' });
    await first.closed;
    expect(await programQuestions(app)).toHaveLength(1);

    const second = await open(doc.path);
    expect((await hello(second, doc)).answer).toEqual({ t: 'refused', reason: 'paused' });
    await second.closed;
    expect(await programQuestions(app), 'no second question').toHaveLength(1);
    await noProgramShown(app);
  } finally {
    await app.close();
  }
});

test('one question at a time, and a client that leaves takes its question away', async ({
  profile,
}) => {
  const app = await launchPerson(profile);
  try {
    const ui = await uiOf(app);
    await answerQuestions(app, 'later');
    await turnOnClaude(app, ui);
    const { doc } = await rendezvousOf(profile);

    const first = await open(doc.path);
    await sendHello(first, doc);
    await expect.poll(async () => (await programQuestions(app)).length).toBe(1);

    const second = await open(doc.path);
    expect((await hello(second, doc, { session: 'other' })).answer).toEqual({
      t: 'refused',
      reason: 'busy',
    });
    await second.closed;
    expect(await programQuestions(app)).toHaveLength(1);

    first.end();
    await expect
      .poll(async () => (await programQuestions(app)).map((each) => each.aborted))
      .toEqual([true]);
    // The box was dismissed, so nothing is left for the person to answer, and the program that left is not shown.
    await noProgramShown(app);
  } finally {
    await app.close();
  }
});

test('“Don’t ask again until Oriel quits” lasts until Oriel quits', async ({ profile }) => {
  test.setTimeout(90_000);
  const app = await launchPerson(profile);
  try {
    const ui = await uiOf(app);
    await answerQuestions(app, { press: ALLOW, checked: true });
    await turnOnClaude(app, ui);
    const { doc } = await rendezvousOf(profile);
    const first = await admitted(doc);
    expect(await programQuestions(app)).toHaveLength(1);
    first.end();
    await first.closed;

    const second = await admitted(doc, { session: 'again' });
    expect(await programQuestions(app), 'let in without a question').toHaveLength(1);
    second.end();
  } finally {
    await app.close();
  }

  // The same profile, started again: the yes was kept in memory alone.
  const again = await launchPerson(profile);
  try {
    const ui = await uiOf(again);
    await answerQuestions(again, { press: ALLOW });
    if (!(await claudeItem(ui)).enabled) {
      await turnOnClaude(again, ui);
    }
    const { doc } = await rendezvousOf(profile);
    const client = await admitted(doc);
    expect(await programQuestions(again), 'asked again').toHaveLength(1);
    client.end();
  } finally {
    await again.close();
  }
});

test('a client’s name is cleaned before the person sees it', async ({ profile }) => {
  const app = await launchPerson(profile);
  try {
    const ui = await uiOf(app);
    await answerQuestions(app, { press: DONT_ALLOW });
    await turnOnClaude(app, ui);
    const { doc } = await rendezvousOf(profile);

    const lead = 'Bad<b>"Name"\n‮evil ';
    const name = lead + 'a'.repeat(100 - lead.length);
    expect(name).toHaveLength(100);
    const connection = await open(doc.path);
    expect((await hello(connection, doc, { client: { name, version: '1' } })).answer).toEqual({
      t: 'refused',
      reason: 'person',
    });
    const [asked] = await programQuestions(app);
    const cleaned = `BadbNameevil ${'a'.repeat(51)}`;
    expect(cleaned).toHaveLength(64);
    expect(asked?.detail).toBe(programDetail(cleaned));
    const named = /“(.*)”/.exec(asked?.detail ?? '')?.[1] ?? '';
    expect(named).toMatch(/^[A-Za-z0-9 ._-]{1,64}$/);
  } finally {
    await app.close();
  }
});

test('a message over the limit ends its connection, and a fifth client is refused', async ({
  profile,
}) => {
  test.setTimeout(60_000);
  const app = await launchSeeded(profile);
  try {
    const { doc } = await rendezvousOf(profile);

    const large = await admitted(doc);
    large.sendRaw(`${JSON.stringify({ t: 'msg', data: 'x'.repeat(1_048_600) })}\n`);
    expect(await large.next()).toEqual({ t: 'end', reason: 'too-large' });
    await large.closed;

    const four = [];
    for (let n = 1; n <= 4; n++) {
      four.push(await admitted(doc, { session: `s${n}` }));
    }
    const fifth = await open(doc.path);
    expect((await hello(fifth, doc, { session: 's5' })).answer).toEqual({
      t: 'refused',
      reason: 'full',
    });
    await fifth.closed;
    for (const client of four) {
      expect(client.isClosed()).toBe(false);
      client.end();
    }
  } finally {
    await app.close();
  }
});

test('nothing listens unless the extension is on', async ({ profile }) => {
  test.setTimeout(90_000);
  const app = await launchPerson(profile);
  let closed = false;
  try {
    const ui = await uiOf(app);
    await answerQuestions(app, { press: ALLOW });
    expect((await claudeItem(ui)).enabled).toBe(false);
    // Long enough for the endpoint's first sync to have run, had it anything to start.
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(await hasRendezvous(profile), 'no endpoint.json while Claude is off').toBe(false);

    await turnOnClaude(app, ui);
    const { doc } = await rendezvousOf(profile);
    const client = await admitted(doc);

    expect(await invoke(ui, 'extensions:enable', { id: 'claude', on: false })).toBe('done');
    expect(await client.next()).toEqual({ t: 'end', reason: 'extension-off' });
    await client.closed;
    await expect.poll(() => hasRendezvous(profile)).toBe(false);
    await expect(open(doc.path), 'a new connection is refused').rejects.toThrow();

    // On again, and then Oriel quits: what it made goes.
    await turnOnClaude(app, ui);
    const next = await rendezvousOf(profile);
    expect(next.doc.token).not.toBe(doc.token);
    await app.close();
    closed = true;
    expect(await hasRendezvous(profile), 'endpoint.json is removed at quit').toBe(false);
    if (process.platform !== 'win32') {
      await expect(
        lstat(path.dirname(next.doc.path)),
        'the socket’s folder goes',
      ).rejects.toThrow();
    }
  } finally {
    if (!closed) {
      await app.close();
    }
  }
});
