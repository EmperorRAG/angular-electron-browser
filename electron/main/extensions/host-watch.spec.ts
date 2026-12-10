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

/** Timers on a clock that moves only when told to, and runs what falls due as it moves. */
function fakeClock() {
  let now = 0;
  let handles = 0;
  const waiting = new Map<number, { readonly at: number; readonly run: () => void }>();
  return {
    timers: {
      now: () => now,
      setTimeout: (run: () => void, ms: number): unknown => {
        handles += 1;
        waiting.set(handles, { at: now + ms, run });
        return handles;
      },
      clearTimeout: (handle: unknown): void => {
        waiting.delete(handle as number);
      },
    },
    advance(ms: number): void {
      const until = now + ms;
      for (;;) {
        const next = [...waiting]
          .filter(([, timer]) => timer.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (next === undefined) {
          break;
        }
        waiting.delete(next[0]);
        now = next[1].at;
        next[1].run();
      }
      now = until;
    },
    waiting: () => waiting.size,
  };
}

function setup() {
  const clock = fakeClock();
  const clients: FakeClient[] = [];
  const ended: HostEnd[] = [];
  const watch = createHostWatch({
    timers: clock.timers,
    ended: (end) => {
      ended.push(end);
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
    ended,
    clock,
    deliver,
    last,
    advance: (ms: number) => {
      clock.advance(ms);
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

  it('close ends the client, is idle, and changes nothing more', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.last().hooks.ready();
    host.watch.close();
    expect(host.last().ends).toBe(1);
    // No host runs any more: running is idle (the service's rule, which it shows as it quits).
    expect(host.watch.get()).toEqual({ kind: 'idle' });
    expect(host.deliver()).toBe('off');
    host.watch.turnOff();
    host.watch.turnOn();
    expect(host.watch.get()).toEqual({ kind: 'idle' });
    expect(host.clients).toHaveLength(1);
    expect(host.ended).toEqual([]);
  });

  it('close ends a waiting delay and its timer: idle, and nothing starts after it', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.die();
    expect(host.clock.waiting()).toBe(1);
    host.watch.close();
    expect(host.clock.waiting()).toBe(0);
    expect(host.watch.get()).toEqual({ kind: 'idle' });
    host.advance(60_000);
    expect(host.deliver()).toBe('off');
    expect(host.clients).toHaveLength(1);
  });

  it('is idle by itself once a death’s delay has passed, and keeps no timer after it', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.die();
    host.advance(999);
    expect(host.watch.get()).toEqual({ kind: 'waiting' });
    host.advance(1);
    expect(host.watch.get()).toEqual({ kind: 'idle' });
    expect(host.clock.waiting()).toBe(0);
    expect(host.clients).toHaveLength(1);
  });

  it('starts a client for an event at the delay’s end even before its timer has run, and that timer then changes nothing', () => {
    const clock = fakeClock();
    const late: (() => void)[] = [];
    const made: { ready(): void; ended(end: HostEnd): void }[] = [];
    /** The latest client's hooks. */
    const hooks = () => {
      const last = made.at(-1);
      if (last === undefined) {
        throw new Error('no client');
      }
      return last;
    };
    const watch = createHostWatch({
      // A timer that runs only when the test says: a busy main runs it late.
      timers: {
        now: clock.timers.now,
        setTimeout: (run) => {
          late.push(run);
          return late.length;
        },
        clearTimeout: () => undefined,
      },
      client(given) {
        made.push(given);
        return { event: () => 'sent', hold: () => () => undefined, end: () => undefined };
      },
    });
    watch.turnOn();
    watch.deliver('commands.command', { id: 'go' });
    hooks().ended({ kind: 'gone' });
    clock.advance(1_000);
    expect(watch.deliver('commands.command', { id: 'go' })).toBe('sent');
    expect(made).toHaveLength(2);
    // The second dies at once: a delay of 5 seconds, which the first delay's late timer must not cut short.
    hooks().ended({ kind: 'gone' });
    expect(watch.get()).toEqual({ kind: 'waiting' });
    expect(late).toHaveLength(2);
    late[0]?.();
    expect(watch.get()).toEqual({ kind: 'waiting' });
    expect(watch.deliver('commands.command', { id: 'go' })).toBe('busy');
    late[1]?.();
    expect(watch.get()).toEqual({ kind: 'idle' });
  });

  it('says a client’s own end, and never the end of a client it let go of', () => {
    const host = setup();
    host.watch.turnOn();
    host.deliver();
    host.last().hooks.ended({ kind: 'idle' });
    host.deliver();
    host.die();
    host.advance(1_000);
    host.deliver();
    host.last().hooks.ended({ kind: 'broken', why: 'message' });
    expect(host.ended).toEqual([
      { kind: 'idle' },
      { kind: 'gone' },
      { kind: 'broken', why: 'message' },
    ]);
    host.watch.restart();
    host.deliver();
    host.watch.regrant();
    host.deliver();
    host.watch.turnOff();
    host.watch.turnOn();
    host.deliver();
    host.watch.close();
    // Each let-go client said `off` as it ended (the fake does, as P3's client does): none of it is passed on.
    expect(host.clients.slice(-3).map((client) => client.ends)).toEqual([1, 1, 1]);
    expect(host.ended).toHaveLength(3);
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
