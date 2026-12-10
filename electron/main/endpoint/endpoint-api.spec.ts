import { describe, expect, it } from 'vitest';
import { isEndpointConnected } from '../../extension-host/api-endpoint';
import type { JsonValue } from '../../extension-host/json-value';
import type { Endpoint } from './endpoint';
import { createEndpointApi } from './endpoint-api';
import { cleanClientName, cleanClientVersion, VERSION_UNITS } from './endpoint-lines';
import { ENDPOINT_LIMITS } from './endpoint-protocol';

function fakeEndpoint(answer: ReturnType<Endpoint['send']> = 'sent') {
  const sent: [string, string, JsonValue][] = [];
  const ended: [string, string | null, string][] = [];
  const endpoint: Pick<Endpoint, 'send' | 'end'> = {
    send: (extensionId, client, data) => {
      sent.push([extensionId, client, data]);
      return answer;
    },
    end: (extensionId, client, reason) => {
      ended.push([extensionId, client, reason]);
    },
  };
  return { endpoint, sent, ended };
}

const caller = (id: string) => ({ id, signal: new AbortController().signal });

describe("the endpoint's handlers", () => {
  it("send with the caller's id, never another, and answer what the endpoint said", async () => {
    for (const answer of ['sent', 'gone', 'too-large'] as const) {
      const fake = fakeEndpoint(answer);
      const api = createEndpointApi({ endpoint: fake.endpoint });
      expect(await api.send({ client: 'c1', data: { x: [1] } }, caller('claude'))).toEqual({
        ok: true,
        value: answer,
      });
      expect(fake.sent).toEqual([['claude', 'c1', { x: [1] }]]);
    }
  });

  it("end with the caller's id and broken, never another", async () => {
    const fake = fakeEndpoint();
    const api = createEndpointApi({ endpoint: fake.endpoint });
    expect(await api.end({ client: 'c7' }, caller('other'))).toEqual({ ok: true, value: null });
    expect(fake.ended).toEqual([['other', 'c7', 'broken']]);
    expect(fake.sent).toEqual([]);
  });
});

describe("the host's guards and the endpoint's limits", () => {
  const connected = (name: string, session = 's', version = ''): boolean =>
    isEndpointConnected({ client: 'c1', name, version, session });

  it('hold a name to ENDPOINT_LIMITS.name and a session to ENDPOINT_LIMITS.session', () => {
    expect(connected('a'.repeat(ENDPOINT_LIMITS.name))).toBe(true);
    expect(connected('a'.repeat(ENDPOINT_LIMITS.name + 1))).toBe(false);
    expect(connected('a', 's'.repeat(ENDPOINT_LIMITS.session))).toBe(true);
    expect(connected('a', 's'.repeat(ENDPOINT_LIMITS.session + 1))).toBe(false);
    expect(connected('a', 's', 'v'.repeat(VERSION_UNITS))).toBe(true);
    expect(connected('a', 's', 'v'.repeat(VERSION_UNITS + 1))).toBe(false);
  });

  it('take every name and version the endpoint cleans', () => {
    for (const raw of [
      'Claude Code',
      `  ${'x y '.repeat(80)}`,
      'Cl\u0430ude\u202e\u0000 2',
      '-._ ',
      '\u00e9 a',
    ]) {
      const name = cleanClientName(raw);
      expect(connected(name, 's', cleanClientVersion(`${raw}+1.0`)), raw).toBe(true);
    }
  });
});
