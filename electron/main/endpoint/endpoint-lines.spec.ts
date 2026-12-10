import { EXTENSION_ID } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import {
  cleanClientName,
  cleanClientVersion,
  EXTENSION_PATTERN,
  isOtherVersion,
  proofText,
  readFromClient,
  readRendezvous,
  SESSION_PATTERN,
} from './endpoint-lines';
import { ENDPOINT_LIMITS, type FromOriel, PROOF } from './endpoint-protocol';

const DIGEST = 'A'.repeat(43);
const NONCE = 'n'.repeat(43);

function hello(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    t: 'hello',
    v: 1,
    extension: 'claude',
    client: { name: 'Claude Code', version: '2.1.0' },
    session: 'abc_1.2-3',
    nonce: NONCE,
    proof: DIGEST,
    ...overrides,
  };
}

function without(value: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...value };
  delete copy[key];
  return copy;
}

const line = (value: unknown): string => JSON.stringify(value);

function rendezvous(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    pid: 4242,
    path: '/var/folders/x/T/oriel-endpoint-AbC123/e.sock',
    token: DIGEST,
    since: '2026-12-10T12:00:00.000Z',
    packaged: false,
    version: '0.1.0',
    ...overrides,
  };
}

describe("a client's lines", () => {
  it('reads a hello before the client is greeted', () => {
    expect(readFromClient(line(hello()), false)).toEqual(hello());
  });

  it('reads a msg and a bye after it', () => {
    expect(readFromClient(line({ t: 'msg', data: { a: [1, 'b', null] } }), true)).toEqual({
      t: 'msg',
      data: { a: [1, 'b', null] },
    });
    expect(readFromClient(line({ t: 'msg', data: null }), true)).toEqual({ t: 'msg', data: null });
    expect(readFromClient(line({ t: 'bye' }), true)).toEqual({ t: 'bye' });
  });

  it('refuses a msg or a bye before the hello, and a hello after it', () => {
    expect(readFromClient(line({ t: 'msg', data: 1 }), false)).toBeNull();
    expect(readFromClient(line({ t: 'bye' }), false)).toBeNull();
    expect(readFromClient(line(hello()), true)).toBeNull();
  });

  it('refuses a key more and a key missing, at every level', () => {
    expect(readFromClient(line(hello({ extra: 1 })), false)).toBeNull();
    for (const key of Object.keys(hello())) {
      expect(readFromClient(line(without(hello(), key)), false), key).toBeNull();
    }
    expect(
      readFromClient(line(hello({ client: { name: 'a', version: '', more: 1 } })), false),
    ).toBeNull();
    expect(readFromClient(line(hello({ client: { name: 'a' } })), false)).toBeNull();
    expect(readFromClient(line({ t: 'msg', data: 1, more: 1 }), true)).toBeNull();
    expect(readFromClient(line({ t: 'msg' }), true)).toBeNull();
    expect(readFromClient(line({ t: 'bye', data: 1 }), true)).toBeNull();
  });

  it('refuses __proto__ as a key', () => {
    expect(readFromClient(`{"t":"msg","data":1,"__proto__":{"x":1}}`, true)).toBeNull();
    const text = line(hello()).replace('{"t"', '{"__proto__":{},"t"');
    expect(readFromClient(text, false)).toBeNull();
    expect(readFromClient(`{"__proto__":{"t":"bye"}}`, true)).toBeNull();
  });

  it('refuses a wrong type', () => {
    for (const [key, value] of [
      ['v', '1'],
      ['v', 2],
      ['extension', 7],
      ['client', 'Claude'],
      ['client', null],
      ['client', ['Claude', '1']],
      ['session', 1],
      ['nonce', null],
      ['proof', 43],
      ['t', 'Hello'],
    ] as const) {
      expect(readFromClient(line(hello({ [key]: value })), false), `${key}`).toBeNull();
    }
    expect(readFromClient(line(hello({ client: { name: 1, version: '' } })), false)).toBeNull();
    expect(readFromClient(line(hello({ client: { name: 'a', version: 1 } })), false)).toBeNull();
    expect(readFromClient(line({ t: 'msg', data: 1 }).replace('"msg"', '"MSG"'), true)).toBeNull();
  });

  it('holds each pattern', () => {
    const refused: Record<string, readonly unknown[]> = {
      extension: ['Claude', 'c', '1claude', 'a'.repeat(33), 'claude_x', 'claude ', ''],
      session: ['', 'a'.repeat(33), 'a b', 'a/b', '\u00e9'],
      nonce: ['n'.repeat(21), 'n'.repeat(87), `${'n'.repeat(42)}=`, `${'n'.repeat(42)}+`],
      proof: ['A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}=`, `${'A'.repeat(42)}/`],
    };
    for (const [key, values] of Object.entries(refused)) {
      for (const value of values) {
        expect(
          readFromClient(line(hello({ [key]: value })), false),
          `${key} ${String(value)}`,
        ).toBeNull();
      }
    }
    for (const [key, value] of [
      ['extension', 'ab'],
      ['extension', `a${'b'.repeat(31)}`],
      ['session', 'a'.repeat(32)],
      ['nonce', 'n'.repeat(22)],
      ['nonce', 'n'.repeat(86)],
    ] as const) {
      expect(readFromClient(line(hello({ [key]: value })), false), key).not.toBeNull();
    }
    // A client's name and version before cleaning: 1 to 256 and 0 to 64 UTF-16 units.
    const client = (name: string, version: string): Record<string, unknown> =>
      hello({ client: { name, version } });
    expect(readFromClient(line(client('a'.repeat(256), 'v'.repeat(64))), false)).not.toBeNull();
    expect(readFromClient(line(client('a'.repeat(257), '')), false)).toBeNull();
    expect(readFromClient(line(client('', '')), false)).toBeNull();
    expect(readFromClient(line(client('a', 'v'.repeat(65))), false)).toBeNull();
  });

  it('refuses a hello whose name cleans to nothing', () => {
    expect(
      readFromClient(line(hello({ client: { name: '\u202e\u200b \u0000', version: '' } })), false),
    ).toBeNull();
    expect(
      readFromClient(
        line(hello({ client: { name: '\u041a\u043b\u043e\u0434', version: '' } })),
        false,
      ),
    ).toBeNull();
  });

  it('refuses a line that is not JSON, or not an object', () => {
    for (const text of [
      '',
      'nope',
      '{',
      '{"t":"bye"',
      '[]',
      '"bye"',
      'null',
      '1',
      '[{"t":"bye"}]',
    ]) {
      expect(readFromClient(text, true), text).toBeNull();
      expect(readFromClient(text, false), text).toBeNull();
    }
  });

  it('tells a hello of another version', () => {
    expect(isOtherVersion(line(hello({ v: 2 })))).toBe(true);
    expect(isOtherVersion(line({ t: 'hello', v: 0 }))).toBe(true);
    expect(isOtherVersion(line(hello()))).toBe(false);
    expect(isOtherVersion(line(hello({ v: '2' })))).toBe(false);
    expect(isOtherVersion(line({ t: 'msg', v: 2 }))).toBe(false);
    expect(isOtherVersion('nope')).toBe(false);
  });
});

describe('the patterns and lengths shared with others', () => {
  it("names an extension as the contract's EXTENSION_ID does", () => {
    expect(EXTENSION_PATTERN.source).toBe(EXTENSION_ID.source);
    expect(EXTENSION_PATTERN.flags).toBe(EXTENSION_ID.flags);
  });

  it('holds a session to ENDPOINT_LIMITS.session', () => {
    expect(SESSION_PATTERN.source).toBe(`^[A-Za-z0-9_.-]{1,${ENDPOINT_LIMITS.session}}$`);
  });
});

describe("Oriel's lines", () => {
  it('are the shapes of FromOriel', () => {
    // The lines the endpoint writes: each a FromOriel, as the bridge reads them.
    const lines: FromOriel[] = [
      { t: 'welcome', v: 1, nonce: NONCE },
      { t: 'ok', client: 'c1', proof: DIGEST },
      { t: 'refused', reason: 'token' },
      { t: 'msg', data: { x: 1 } },
      { t: 'end', reason: 'quitting' },
    ];
    for (const one of lines) {
      expect(JSON.parse(JSON.stringify(one))).toEqual(one);
    }
  });
});

describe('the rendezvous document', () => {
  it('is read with its seven keys', () => {
    expect(readRendezvous(rendezvous())).toEqual(rendezvous());
  });

  it('is refused with a key more, a key missing or a wrong type', () => {
    expect(readRendezvous(rendezvous({ extra: 1 }))).toBeNull();
    for (const key of Object.keys(rendezvous())) {
      expect(readRendezvous(without(rendezvous(), key)), key).toBeNull();
    }
    for (const [key, value] of [
      ['v', 2],
      ['v', '1'],
      ['pid', 0],
      ['pid', -1],
      ['pid', 1.5],
      ['pid', 2 ** 53],
      ['pid', '1'],
      ['path', ''],
      ['path', 'a'.repeat(513)],
      ['path', '/tmp/a\nb'],
      ['path', '/tmp/a\u0085b'],
      ['token', 'A'.repeat(42)],
      ['token', `${'A'.repeat(42)}=`],
      ['since', 'yesterday'],
      ['since', `2026-12-10T12:00:00.000Z${' '.repeat(60)}`],
      ['since', 1],
      ['packaged', 'false'],
      ['version', ''],
      ['version', 'v'.repeat(33)],
      ['version', '1.0 beta'],
    ] as const) {
      expect(readRendezvous(rendezvous({ [key]: value })), `${key}`).toBeNull();
    }
    expect(readRendezvous(null)).toBeNull();
    expect(readRendezvous([rendezvous()])).toBeNull();
    expect(readRendezvous(JSON.parse(`{"__proto__":{},${line(rendezvous()).slice(1)}`))).toBeNull();
  });
});

describe('the proof', () => {
  it('is computed over the label and both nonces, one to a line', () => {
    expect(proofText(PROOF.client, 'server', 'client')).toBe(
      'oriel-endpoint/1/client\nserver\nclient',
    );
    expect(proofText(PROOF.server, 'S', 'C')).toBe('oriel-endpoint/1/server\nS\nC');
  });
});

describe("a client's name", () => {
  it('keeps ASCII letters, digits, spaces and ._- alone', () => {
    expect(cleanClientName('Claude Code')).toBe('Claude Code');
    expect(cleanClientName('my_tool-2.0')).toBe('my_tool-2.0');
  });

  it('takes out bidi and format characters', () => {
    expect(cleanClientName('Safe\u202eedoC\u202c')).toBe('SafeedoC');
    expect(cleanClientName('Cl\u200baude\u2066\u2069\ufeff')).toBe('Claude');
  });

  it('takes out letters of other scripts', () => {
    // A Cyrillic a and ie, which look like Latin ones.
    expect(cleanClientName('Cl\u0430ud\u0435 Code')).toBe('Clud Code');
    expect(cleanClientName('\u00dcn\u00efc\u00f6d\u00e9')).toBe('ncd');
  });

  it('takes out control characters, and collapses and trims spaces', () => {
    expect(cleanClientName('\u0000Claude\u0007\n\tCode\u007f')).toBe('ClaudeCode');
    expect(cleanClientName('   Claude    Code   ')).toBe('Claude Code');
  });

  it('is cut to 64', () => {
    const long = 'a'.repeat(200);
    expect(cleanClientName(long)).toBe('a'.repeat(ENDPOINT_LIMITS.name));
    expect(cleanClientName(`${'a'.repeat(63)} b`)).toBe('a'.repeat(63));
  });

  it('may clean to nothing', () => {
    expect(cleanClientName('\u202e\u200b  \u0000')).toBe('');
    expect(cleanClientName('\u65e5\u672c\u8a9e')).toBe('');
  });

  it('a version keeps [0-9A-Za-z.+-], cut to 32', () => {
    expect(cleanClientVersion('2.1.0+build-7')).toBe('2.1.0+build-7');
    expect(cleanClientVersion('v 1_0\u202e')).toBe('v10');
    expect(cleanClientVersion('1'.repeat(64))).toBe('1'.repeat(32));
    expect(cleanClientVersion('')).toBe('');
  });
});
