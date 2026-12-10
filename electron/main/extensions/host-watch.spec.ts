import { describe, expect, it } from 'vitest';
import { createHostWatch } from './host-watch';
import type { HostClient, HostEnd } from './types';

interface FakeClient {
  readonly events: string[];
  readonly hooks: { ready(): void; ended(end: HostEnd): void };
  holds: number;
  ends: number;
  answer: 'sent' | 'busy';
}

function setup() {
  let now = 0;
  const clients: FakeClient[] = [];
  const watch = createHostWatch({
    timers: {
      now: () => now,
      setTimeout: () => {
        throw new Error('the watch keeps no timer');
      },
      clearTimeout: () => undefined,
    },
    client(hooks): HostClient {
      const fake: FakeClient = { events: [], hooks, holds: 0, ends: 0, answer: 'sent' };
      clients.push(fake);
      let ended = false;
      return {
        event(name) {
          fake.events.push(name);
          return fake.answer;
        },
        hold() {
          fake.holds += 1;
          let released = false;
          return () => {
            if (!released) {
              released = true;
              fake.holds -= 1;
            }
          };
        },
        end() {
          fake.ends += 1;
          if (!ended) {
            ended = true;
            hooks.ended({ kind: 'off' });
          }
        },
      };
    },
  });
  const deliver = () => watch.deliver('commands.command', { id: 'go' });
  const last = (): FakeClient => {
    const client = clients.at(-1);
    if (client === undefined) {
      throw new Error('no client');
    }
    return client;
  };
  return {
    watch,
    clients,
    deliver,
    last,
    advance: (ms: number) => {
      now += ms;
    },
    /** The client of now dies. */
    die: () => {
      last().hooks.ended({ kind: 'gone' });
    },
  };
}

describe('createHostWatch', () => {
  it('is off until turned on, and delivers nothing while off', () => {
    const host = setup();
    expect(host.watch.get()).toEqual({ kind: 'off' });
    expect(host.deliver()).toBe('off');
    expect(host.clients).toHaveLength(0);
    host.watch.turnOn();
    expect(host.watch.get()).toEqual({ kind: 'idle' });
  });

  it('starts a client at the first event, running at its ready', () => {
    const host = setup();
    host.watch.turnOn();
    expect(host.deliver()).toBe('sent');
    expect(host.watch.get()).toEqual({ kind: 'starting' });
    expect(host.last().events).toEqual(['commands.command']);
    expect(host.deliver()).toBe('sent');
    expect(host.clients).toHaveLength(1);
    host.last().hooks.ready();
    expect(host.watch.get()).toEqual({ kind: 'running' });
  });

  it('passes on the client’s busy', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.last().answer = 'busy';
    expect(host.deliver()).toBe('busy');
  });

  it('is idle again when its client ends idle, and the next event starts another', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.last().hooks.ended({ kind: 'idle' });
    expect(host.watch.get()).toEqual({ kind: 'idle' });
    host.deliver();
    expect(host.clients).toHaveLength(2);
  });

  it('turns off: the client is ended and the status is off', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.watch.turnOff();
    expect(host.last().ends).toBe(1);
    expect(host.watch.get()).toEqual({ kind: 'off' });
    expect(host.deliver()).toBe('off');
  });

  it('waits after a death: busy during the delay, a new client after it', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.die();
    expect(host.watch.get()).toEqual({ kind: 'waiting' });
    host.advance(999);
    expect(host.deliver()).toBe('busy');
    expect(host.clients).toHaveLength(1);
    host.advance(1);
    expect(host.deliver()).toBe('sent');
    expect(host.clients).toHaveLength(2);
    expect(host.watch.get()).toEqual({ kind: 'starting' });
  });

  it('turned off and on again during a delay, still waits the delay out', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.die();
    host.watch.turnOff();
    host.watch.turnOn();
    expect(host.watch.get()).toEqual({ kind: 'waiting' });
    host.advance(999);
    expect(host.deliver()).toBe('busy');
    expect(host.clients).toHaveLength(1);
    host.advance(1);
    expect(host.deliver()).toBe('sent');
    expect(host.clients).toHaveLength(2);
  });

  it('turned off and on again after a delay ran out, is idle', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.die();
    host.watch.turnOff();
    host.advance(1_000);
    host.watch.turnOn();
    expect(host.watch.get()).toEqual({ kind: 'idle' });
  });

  it('waits 1, 5 and 30 seconds, and is stopped at the fourth death in ten minutes', () => {
    const host = setup();
    host.watch.turnOn();
    for (const delay of [1_000, 5_000, 30_000]) {
      host.deliver();
      host.die();
      expect(host.watch.get()).toEqual({ kind: 'waiting' });
      host.advance(delay - 1);
      expect(host.deliver()).toBe('busy');
      host.advance(1);
    }
    host.deliver();
    host.die();
    expect(host.watch.get()).toEqual({ kind: 'stopped', deaths: 4 });
    expect(host.deliver()).toBe('off');
  });

  it('does not count deaths older than ten minutes', () => {
    const host = setup();
    host.watch.turnOn();
    for (let death = 0; death < 3; death += 1) {
      host.deliver();
      host.die();
      host.advance(30_000);
    }
    host.advance(10 * 60_000);
    host.deliver();
    host.die();
    expect(host.watch.get()).toEqual({ kind: 'waiting' });
    host.advance(1_000);
    expect(host.deliver()).toBe('sent');
  });

  it('restarts from stopped: the deaths are forgotten', () => {
    const host = setup();
    host.watch.turnOn();
    for (let death = 0; death < 4; death += 1) {
      host.deliver();
      host.die();
      host.advance(30_000);
    }
    expect(host.watch.get()).toEqual({ kind: 'stopped', deaths: 4 });
    host.watch.restart();
    expect(host.watch.get()).toEqual({ kind: 'idle' });
    host.deliver();
    host.die();
    expect(host.watch.get()).toEqual({ kind: 'waiting' });
  });

  it('stays broken across events, and restarts from broken', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.last().hooks.ended({ kind: 'broken', why: 'flood' });
    expect(host.watch.get()).toEqual({ kind: 'broken', why: 'flood' });
    host.advance(60 * 60_000);
    expect(host.deliver()).toBe('off');
    expect(host.clients).toHaveLength(1);
    host.watch.restart();
    expect(host.watch.get()).toEqual({ kind: 'idle' });
    expect(host.deliver()).toBe('sent');
    expect(host.clients).toHaveLength(2);
  });

  it('stays broken through off and on: only restart mends it', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.last().hooks.ended({ kind: 'broken', why: 'script' });
    host.watch.turnOff();
    expect(host.watch.get()).toEqual({ kind: 'off' });
    host.watch.restart();
    expect(host.watch.get()).toEqual({ kind: 'off' });
    host.watch.turnOn();
    expect(host.watch.get()).toEqual({ kind: 'broken', why: 'script' });
  });

  it('restarts from nothing but stopped and broken', () => {
    const host = setup();
    host.watch.restart();
    expect(host.watch.get()).toEqual({ kind: 'off' });
    host.watch.turnOn();
    host.deliver();
    host.die();
    host.watch.restart();
    expect(host.watch.get()).toEqual({ kind: 'waiting' });
  });

  it('regrant ends the client without a death, and the next event starts another', () => {
    const host = setup();
    host.watch.turnOn();
    for (let round = 0; round < 5; round += 1) {
      host.deliver();
      host.watch.regrant();
      expect(host.last().ends).toBe(1);
      expect(host.watch.get()).toEqual({ kind: 'idle' });
    }
    expect(host.clients).toHaveLength(5);
  });

  it('keeps a hold across clients, and a hold starts no client by itself', () => {
    const host = setup();
    host.watch.turnOn();
    const release = host.watch.hold();
    expect(host.clients).toHaveLength(0);
    host.deliver();
    expect(host.last().holds).toBe(1);
    host.last().hooks.ended({ kind: 'gone' });
    host.advance(1_000);
    host.deliver();
    expect(host.clients).toHaveLength(2);
    expect(host.last().holds).toBe(1);
    release();
    release();
    expect(host.last().holds).toBe(0);
    host.watch.regrant();
    host.deliver();
    expect(host.last().holds).toBe(0);
  });

  it('a hold taken while a client runs holds that client', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    const release = host.watch.hold();
    expect(host.last().holds).toBe(1);
    release();
    expect(host.last().holds).toBe(0);
  });

  it('close ends the client and changes nothing more', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.last().hooks.ready();
    host.watch.close();
    expect(host.last().ends).toBe(1);
    expect(host.watch.get()).toEqual({ kind: 'running' });
    expect(host.deliver()).toBe('off');
    host.watch.turnOff();
    expect(host.watch.get()).toEqual({ kind: 'running' });
    expect(host.clients).toHaveLength(1);
  });

  it('a client that cannot be made is a death', () => {
    let now = 0;
    const watch = createHostWatch({
      timers: { now: () => now, setTimeout: () => 0, clearTimeout: () => undefined },
      client: () => {
        throw new Error('no client');
      },
    });
    watch.turnOn();
    expect(watch.deliver('commands.command', { id: 'go' })).toBe('busy');
    expect(watch.get()).toEqual({ kind: 'waiting' });
    now += 1_000;
    expect(watch.deliver('commands.command', { id: 'go' })).toBe('busy');
  });

  it('tells its listeners each change', () => {
    const host = setup();
    const seen: string[] = [];
    host.watch.subscribe((status) => seen.push(status.kind));
    host.watch.turnOn();
    host.deliver();
    host.last().hooks.ready();
    host.die();
    expect(seen).toEqual(['idle', 'starting', 'running', 'waiting']);
  });
});
