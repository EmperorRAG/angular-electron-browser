import { describe, expect, it } from 'vitest';
import { PROOF } from '../electron/main/endpoint/endpoint-protocol';
import type { ErrorCode } from '../extensions/claude/claude-protocol';
import {
  ANSWER_LIMITS,
  ERROR_CODES,
  answerId,
  isOtherVersionWelcome,
  proofText,
  readAnswer,
  readFromOriel,
  readRendezvous,
} from './protocol-read';

const NONCE = 'A'.repeat(43);
const DIGEST = 'b'.repeat(43);
const line = (value: unknown): string => JSON.stringify(value);

describe('readFromOriel', () => {
  const shapes = [
    { t: 'welcome', v: 1, nonce: NONCE },
    { t: 'ok', client: 'c1', proof: DIGEST },
    ...['version', 'token', 'extension', 'person', 'busy', 'full', 'paused'].map((reason) => ({
      t: 'refused',
      reason,
    })),
    { t: 'msg', data: { anything: [1, 'two', null] } },
    { t: 'msg', data: null },
    ...['extension-off', 'host-ended', 'quitting', 'too-large', 'slow-reader', 'broken'].map(
      (reason) => ({
        t: 'end',
        reason,
      }),
    ),
  ];

  it('accepts each shape Oriel sends', () => {
    for (const shape of shapes) {
      expect(readFromOriel(line(shape)), JSON.stringify(shape)).toEqual(shape);
    }
  });

  it('refuses each shape with a key more, or a key missing', () => {
    for (const shape of shapes) {
      expect(readFromOriel(line({ ...shape, more: 1 })), JSON.stringify(shape)).toBeNull();
      const [first] = Object.keys(shape).filter((key) => key !== 't');
      if (first !== undefined) {
        const less: Record<string, unknown> = { ...shape };
        delete less[first];
        expect(readFromOriel(line(less)), JSON.stringify(less)).toBeNull();
      }
    }
  });

  it('refuses `__proto__` as a key, and a line that is not JSON or not an object', () => {
    expect(
      readFromOriel(`{"t":"welcome","v":1,"nonce":"${NONCE}","__proto__":{"x":1}}`),
    ).toBeNull();
    expect(readFromOriel(`{"__proto__":{"t":"welcome","v":1,"nonce":"${NONCE}"}}`)).toBeNull();
    for (const text of ['', 'nope', '{', '[]', '"welcome"', 'null', '1']) {
      expect(readFromOriel(text), text).toBeNull();
    }
  });

  it('refuses a wrong type, a broken pattern and an unknown word', () => {
    for (const shape of [
      { t: 'welcome', v: 2, nonce: NONCE },
      { t: 'welcome', v: '1', nonce: NONCE },
      { t: 'welcome', v: 1, nonce: 'short' },
      { t: 'welcome', v: 1, nonce: 'A'.repeat(87) },
      { t: 'welcome', v: 1, nonce: `${'A'.repeat(42)}=` },
      { t: 'ok', client: '', proof: DIGEST },
      { t: 'ok', client: 'c'.repeat(17), proof: DIGEST },
      { t: 'ok', client: 'c 1', proof: DIGEST },
      { t: 'ok', client: 'c1', proof: 'b'.repeat(42) },
      { t: 'ok', client: 'c1', proof: `${'b'.repeat(42)}+` },
      { t: 'refused', reason: 'nope' },
      { t: 'refused', reason: 1 },
      { t: 'end', reason: 'later' },
      { t: 'hello' },
    ]) {
      expect(readFromOriel(line(shape)), JSON.stringify(shape)).toBeNull();
    }
  });
});

describe('isOtherVersionWelcome', () => {
  it('knows a welcome of another version, and nothing else', () => {
    expect(isOtherVersionWelcome(line({ t: 'welcome', v: 2, nonce: NONCE }))).toBe(true);
    expect(isOtherVersionWelcome(line({ t: 'welcome', v: 0 }))).toBe(true);
    expect(isOtherVersionWelcome(line({ t: 'welcome', v: 1, nonce: NONCE }))).toBe(false);
    expect(isOtherVersionWelcome(line({ t: 'welcome', v: '2', nonce: NONCE }))).toBe(false);
    expect(isOtherVersionWelcome(line({ t: 'welcome', v: 1.5 }))).toBe(false);
    expect(isOtherVersionWelcome(line({ t: 'ok', v: 2 }))).toBe(false);
    expect(isOtherVersionWelcome('{"__proto__":{"t":"welcome","v":2}}')).toBe(false);
    expect(isOtherVersionWelcome('not json')).toBe(false);
    expect(isOtherVersionWelcome(line([2]))).toBe(false);
  });
});

describe('readRendezvous', () => {
  const doc = {
    v: 1,
    pid: 4242,
    path: '/var/folders/x/T/oriel-endpoint-AbC123/e.sock',
    token: DIGEST,
    since: '2026-12-10T11:00:00.000Z',
    packaged: false,
    version: '0.0.0',
  };

  it('accepts the seven keys', () => {
    expect(readRendezvous(doc)).toEqual(doc);
    expect(readRendezvous({ ...doc, version: '1.2.3-beta+4', packaged: true })).not.toBeNull();
  });

  it('refuses a key more or missing, and `__proto__`', () => {
    expect(readRendezvous({ ...doc, more: 1 })).toBeNull();
    const { token: _token, ...less } = doc;
    expect(readRendezvous(less)).toBeNull();
    expect(
      readRendezvous(JSON.parse(`{"__proto__":{"v":1},${JSON.stringify(doc).slice(1)}`)),
    ).toBeNull();
    const { v: _v, ...ownSix } = doc;
    // `v` inherited, not its own: refused.
    expect(readRendezvous(Object.assign(Object.create({ v: 1 }) as object, ownSix))).toBeNull();
  });

  it('refuses each field out of its rules', () => {
    for (const [key, value] of [
      ['v', 2],
      ['pid', 0],
      ['pid', -1],
      ['pid', 1.5],
      ['pid', 2 ** 60],
      ['pid', '1'],
      ['path', ''],
      ['path', 'x'.repeat(513)],
      ['path', '/tmp/a\nb'],
      ['path', '/tmp/a\u0085b'],
      ['token', 'short'],
      ['token', `${'b'.repeat(42)}/`],
      ['since', 'yesterday'],
      ['since', `2026-12-10T11:00:00.000Z${' '.repeat(50)}`],
      ['packaged', 'no'],
      ['version', ''],
      ['version', 'v 1'],
      ['version', '1'.repeat(33)],
    ] as const) {
      expect(readRendezvous({ ...doc, [key]: value }), `${key}=${String(value)}`).toBeNull();
    }
    expect(readRendezvous({ ...doc, path: 'x'.repeat(512) })).not.toBeNull();
    expect(readRendezvous(null)).toBeNull();
    expect(readRendezvous([doc])).toBeNull();
  });
});

describe('proofText', () => {
  it('is the label, the server nonce and the client nonce, a line each, as PROOF says', () => {
    expect(proofText(PROOF.client, 'S', 'C')).toBe('oriel-endpoint/1/client\nS\nC');
    expect(proofText(PROOF.server, 'S', 'C')).toBe('oriel-endpoint/1/server\nS\nC');
  });
});

describe('readAnswer', () => {
  const image = { type: 'image', mime: 'image/jpeg', data: 'AAAA' };
  const text = { type: 'text', text: 'hello' };

  it('accepts a result with its parts in order, and an error', () => {
    expect(readAnswer({ op: 'result', id: 1, content: [text, image] })).toEqual({
      op: 'result',
      id: 1,
      content: [text, image],
    });
    expect(
      readAnswer({
        op: 'result',
        id: 2,
        content: [{ type: 'image', mime: 'image/png', data: 'iVBO+w==' }],
      }),
    ).not.toBeNull();
    expect(
      readAnswer({ op: 'result', id: 3, content: [{ type: 'text', text: '' }] }),
    ).not.toBeNull();
    expect(
      readAnswer({ op: 'error', id: 4, code: 'stale-shot', message: 'Take a screenshot again.' }),
    ).toEqual({
      op: 'error',
      id: 4,
      code: 'stale-shot',
      message: 'Take a screenshot again.',
    });
  });

  it('accepts every ErrorCode and refuses one more', () => {
    for (const code of ERROR_CODES) {
      expect(readAnswer({ op: 'error', id: 1, code, message: 'm' }), code).not.toBeNull();
    }
    expect(readAnswer({ op: 'error', id: 1, code: 'teapot', message: 'm' })).toBeNull();
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });

  it('lists ErrorCode exactly (a code missing from the list fails to compile)', () => {
    type Listed = (typeof ERROR_CODES)[number];
    const exhaustive = (code: ErrorCode): Listed => {
      switch (code) {
        case 'not-allowed':
        case 'not-yours':
        case 'site-asked':
        case 'site-refused':
        case 'stopped':
        case 'gone':
        case 'crashed':
        case 'stale-ref':
        case 'busy':
        case 'asking':
        case 'devtools':
        case 'dialog':
        case 'out-of-reach':
        case 'timeout':
        case 'invalid':
        case 'stale-shot':
        case 'unknown-tool':
        case 'arguments':
          return code;
      }
    };
    const back: readonly ErrorCode[] = ERROR_CODES;
    expect(back.map(exhaustive)).toEqual([...ERROR_CODES]);
    expect(ERROR_CODES).toHaveLength(18);
  });

  it('refuses a key more or missing, a wrong type, each pattern broken, and `__proto__`', () => {
    for (const answer of [
      { op: 'result', id: 1, content: [text], more: 1 },
      { op: 'result', id: 1 },
      { op: 'result', content: [text] },
      { op: 'result', id: 0, content: [text] },
      { op: 'result', id: 1.5, content: [text] },
      { op: 'result', id: '1', content: [text] },
      { op: 'result', id: 1, content: [] },
      { op: 'result', id: 1, content: Array.from({ length: ANSWER_LIMITS.parts + 1 }, () => text) },
      {
        op: 'result',
        id: 1,
        content: [{ type: 'text', text: 'x'.repeat(ANSWER_LIMITS.text + 1) }],
      },
      { op: 'result', id: 1, content: [{ type: 'text', text: 1 }] },
      { op: 'result', id: 1, content: [{ ...text, more: 1 }] },
      { op: 'result', id: 1, content: [{ type: 'image', mime: 'image/gif', data: 'AAAA' }] },
      { op: 'result', id: 1, content: [{ type: 'image', mime: 'image/png', data: '' }] },
      { op: 'result', id: 1, content: [{ type: 'image', mime: 'image/png', data: 'AAA' }] },
      { op: 'result', id: 1, content: [{ type: 'image', mime: 'image/png', data: 'AA-_' }] },
      { op: 'result', id: 1, content: [{ type: 'image', mime: 'image/png', data: 'A===' }] },
      { op: 'result', id: 1, content: [{ type: 'video', data: 'AAAA' }] },
      { op: 'result', id: 1, content: 'hello' },
      { op: 'error', id: 1, code: 'gone', message: '' },
      { op: 'error', id: 1, code: 'gone', message: 'x'.repeat(ANSWER_LIMITS.message + 1) },
      { op: 'error', id: 1, code: 'gone' },
      { op: 'error', id: 1, code: 'gone', message: 'm', more: 1 },
      { op: 'cancel', id: 1 },
    ]) {
      expect(readAnswer(answer), JSON.stringify(answer).slice(0, 120)).toBeNull();
    }
    expect(
      readAnswer(
        JSON.parse(`{"op":"result","id":1,"content":[{"type":"text","text":"x","__proto__":{}}]}`),
      ),
    ).toBeNull();
    expect(
      readAnswer(JSON.parse(`{"__proto__":{"op":"error"},"id":1,"code":"gone","message":"m"}`)),
    ).toBeNull();
    // A hole in the array is not a part.
    const holes: unknown[] = [text];
    holes.length = 2;
    expect(readAnswer({ op: 'result', id: 1, content: holes })).toBeNull();
  });

  it('reads the id of an answer it refused, when there is one', () => {
    expect(answerId({ op: 'result', id: 7, content: [] })).toBe(7);
    expect(answerId({ op: 'result', content: [] })).toBeNull();
    expect(answerId({ id: -1 })).toBeNull();
    expect(answerId('7')).toBeNull();
  });
});
