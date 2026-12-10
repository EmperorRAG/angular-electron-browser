import { describe, expect, it } from 'vitest';
import { createFakeTimers } from './fake-oriel';
import { createSessions, type Session } from './sessions';

const HALF_HOUR = 1_800_000;
const program = { name: 'Claude Code', version: '2.1.0' };

function setUp() {
  const clock = createFakeTimers();
  const released: string[] = [];
  const sessions = createSessions({ timers: clock.timers, release: (tab) => released.push(tab) });
  const live = (client: string): Session => {
    const standing = sessions.standing(client);
    if (standing.kind !== 'live') {
      throw new Error(`${client} is ${standing.kind}`);
    }
    return standing.session;
  };
  return { clock, released, sessions, live };
}

describe('sessions', () => {
  it('makes a session at the first client and finds it again by name', () => {
    const { sessions, live } = setUp();
    sessions.connect('c1', program, 'work');
    const first = live('c1');
    expect(first.name).toBe('work');
    sessions.adopt(first, 't1', 'opened');
    sessions.gone('c1');
    sessions.connect('c2', program, 'work');
    const again = live('c2');
    expect(again).toBe(first);
    expect(sessions.tabsOf(again)).toEqual(['t1']);
  });

  it('answers a second live client of the same session as a second, and lets it in when the first goes', () => {
    const { sessions, live } = setUp();
    sessions.connect('c1', program, 'work');
    sessions.connect('c2', program, 'work');
    expect(sessions.standing('c1').kind).toBe('live');
    expect(sessions.standing('c2')).toMatchObject({ kind: 'second', session: { name: 'work' } });
    sessions.gone('c1');
    expect(live('c2').name).toBe('work');
    expect(sessions.standing('nobody').kind).toBe('unknown');
  });

  it('numbers tabs and windows once for the host life, and a session sees only its own tabs', () => {
    const { sessions, live } = setUp();
    expect(sessions.numberOf('tab', 'a')).toBe(1);
    expect(sessions.numberOf('window', 'w')).toBe(2);
    expect(sessions.numberOf('tab', 'b')).toBe(3);
    expect(sessions.numberOf('tab', 'a')).toBe(1);
    expect(sessions.idOf('tab', 1)).toBe('a');
    expect(sessions.idOf('window', 1)).toBeNull();
    expect(sessions.idOf('tab', 2)).toBeNull();
    sessions.connect('c1', program, 'one');
    sessions.connect('c2', program, 'two');
    const one = live('c1');
    const two = live('c2');
    sessions.adopt(one, 'a', 'opened');
    sessions.adopt(two, 'b', 'opened');
    expect(sessions.tabsOf(one)).toEqual(['a']);
    expect(sessions.tabsOf(two)).toEqual(['b']);
    expect(sessions.howOf(one, 'b')).toBeNull();
    expect(sessions.numberOf('tab', 'b')).toBe(3);
  });

  it('lets the first session that claims a handed tab hold it, and never a second', () => {
    const { sessions, live } = setUp();
    sessions.connect('c1', program, 'one');
    sessions.connect('c2', program, 'two');
    const one = live('c1');
    const two = live('c2');
    expect(sessions.adopt(one, 'h', 'handed')).toBe(true);
    expect(sessions.adopt(two, 'h', 'handed')).toBe(false);
    expect(sessions.ownerOf('h')).toBe('one');
    expect(sessions.howOf(one, 'h')).toBe('handed');
    sessions.leave(one, 'h');
    expect(sessions.ownerOf('h')).toBeNull();
    expect(sessions.adopt(two, 'h', 'handed')).toBe(true);
  });

  it('keeps a session 30 minutes after its last client, then drops it with its tabs released', () => {
    const { clock, released, sessions, live } = setUp();
    sessions.connect('c1', program, 'work');
    const work = live('c1');
    sessions.adopt(work, 't1', 'opened');
    sessions.adopt(work, 't2', 'handed');
    sessions.keepFrame(work, 'tab:t1', {
      width: 1,
      height: 1,
      viewport: { width: 1, height: 1 },
      scale: 1,
    });
    sessions.gone('c1');
    clock.advance(HALF_HOUR - 1);
    expect(released).toEqual([]);
    expect(sessions.tabsOf(work)).toEqual(['t1', 't2']);
    clock.advance(1);
    expect(released).toEqual(['t1', 't2']);
    expect(sessions.ownerOf('t1')).toBeNull();
    sessions.connect('c2', program, 'work');
    const fresh = live('c2');
    expect(fresh).not.toBe(work);
    expect(sessions.tabsOf(fresh)).toEqual([]);
    expect(sessions.frame(fresh, 'tab:t1')).toBeUndefined();
  });

  it('does not drop a session a client came back to', () => {
    const { clock, released, sessions, live } = setUp();
    sessions.connect('c1', program, 'work');
    sessions.adopt(live('c1'), 't1', 'opened');
    sessions.gone('c1');
    clock.advance(HALF_HOUR / 2);
    sessions.connect('c2', program, 'work');
    clock.advance(HALF_HOUR);
    expect(released).toEqual([]);
    expect(clock.pending()).toBe(0);
  });

  it('drops the session idle the longest when a ninth is made', () => {
    const { clock, released, sessions, live } = setUp();
    for (let n = 1; n <= 8; n += 1) {
      sessions.connect(`c${n}`, program, `s${n}`);
      sessions.adopt(live(`c${n}`), `t${n}`, 'opened');
    }
    sessions.gone('c3');
    clock.advance(1_000);
    sessions.gone('c5');
    sessions.connect('c9', program, 's9');
    expect(live('c9').name).toBe('s9');
    expect(released).toEqual(['t3']);
    expect(sessions.ownerOf('t5')).toBe('s5');
  });

  it('answers full when all eight sessions have live clients, and lets the client in once one is free', () => {
    const { clock, sessions, live } = setUp();
    for (let n = 1; n <= 8; n += 1) {
      sessions.connect(`c${n}`, program, `s${n}`);
    }
    sessions.connect('c9', program, 's9');
    expect(sessions.standing('c9').kind).toBe('full');
    sessions.gone('c4');
    clock.advance(10);
    expect(live('c9').name).toBe('s9');
  });

  it('drops tabs that targets no longer lists, but not one adopted after the mark', () => {
    const { sessions, live } = setUp();
    sessions.connect('c1', program, 'work');
    const work = live('c1');
    sessions.adopt(work, 'old', 'opened');
    const mark = sessions.mark();
    sessions.adopt(work, 'new', 'opened');
    sessions.sync(new Set(), mark);
    expect(sessions.tabsOf(work)).toEqual(['new']);
  });

  it('keeps what a page was refused until it is said, once', () => {
    const { sessions } = setUp();
    sessions.noteRefused('t1', [{ what: 'download' }]);
    sessions.noteRefused('t1', [{ what: 'fullscreen' }]);
    expect(sessions.takeRefused('t1')).toEqual([{ what: 'download' }, { what: 'fullscreen' }]);
    expect(sessions.takeRefused('t1')).toEqual([]);
  });

  it('lists the connected programs for the view', () => {
    const { sessions } = setUp();
    sessions.connect('c1', program, 'a');
    sessions.connect('c2', { name: 'oriel-agent', version: '1.0.0' }, 'a');
    expect(sessions.programs()).toEqual([program, { name: 'oriel-agent', version: '1.0.0' }]);
    sessions.gone('c1');
    expect(sessions.programs()).toEqual([{ name: 'oriel-agent', version: '1.0.0' }]);
  });
});
