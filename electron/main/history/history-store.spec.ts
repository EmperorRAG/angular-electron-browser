import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HISTORY_INDEX_SIZE,
  type HistoryEntry,
  type HistoryQuery,
  MAX_HISTORY_PAGE,
} from '@oriel/contract';
import type { HistoryStore, Visit } from '../services';
import { frecency } from './frecency';
import { openHistoryDatabase } from './history-database';
import { MAX_RECORDED_URL_LENGTH } from './history-rules';
import { createMemoryHistory, createNoHistory, type HistoryOptions } from './history-store';

const NOW = Date.UTC(2026, 11, 7, 12);
const DAY = 24 * 60 * 60 * 1000;
const A = 'https://a.example/';
const B = 'https://b.example/';
const C = 'https://c.example/';

const visit = (url: string, at: number, title = '', typed = false): Visit => ({
  url,
  title,
  typed,
  at,
});
/** The place a page starts at when it follows `entry`: what the UI sends to get the page after the one it shows. */
const after = (entry: HistoryEntry | undefined): Pick<HistoryQuery, 'after'> =>
  entry ? { after: { visitedAt: entry.visitedAt, id: entry.id } } : {};
/** A place after every visit of `time`: the id is not one a store gives out, so it names none of them. */
const before = (time: number): Pick<HistoryQuery, 'after'> => ({
  after: { visitedAt: time, id: 'no visit' },
});
const entries = async (history: HistoryStore, text = '') =>
  (await history.query({ text, limit: MAX_HISTORY_PAGE })).entries;
const titles = async (history: HistoryStore, text = '') =>
  (await entries(history, text)).map((entry) => entry.title);
/** Long enough for listeners to have been told, had there been anything to tell. */
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 25));

/**
 * What a history store does, whichever one it is. The store in memory and the one in a database are held to the
 * same cases; what only a database can do is in `history-database.spec.ts`.
 */
describe.each(['in memory', 'in a database'] as const)('history %s', (kind) => {
  let folder: string;
  let stores: HistoryStore[];

  const open = (options: HistoryOptions = {}): HistoryStore => {
    const all = { now: () => NOW, notifyDelayMs: 0, ...options };
    const store =
      kind === 'in memory'
        ? createMemoryHistory(all)
        : openHistoryDatabase({
            sqlite: { DatabaseSync },
            file: path.join(folder, 'history.sqlite'),
            ...all,
          });
    stores.push(store);
    return store;
  };

  beforeEach(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'oriel-history-'));
    stores = [];
  });
  afterEach(async () => {
    for (const store of stores) {
      store.close();
    }
    await rm(folder, { recursive: true, force: true });
  });

  describe('visits', () => {
    it('lists visits newest first, a page at a time', async () => {
      const history = open();
      history.record(visit(A, 1, 'A'));
      history.record(visit(B, 2, 'B'));
      history.record(visit(C, 3, 'C'));
      const first = await history.query({ text: '', limit: 2 });
      expect(first.entries.map((entry) => entry.title)).toEqual(['C', 'B']);
      expect(first.more).toBe(true);
      const next = await history.query({ text: '', ...after(first.entries[1]), limit: 2 });
      expect(next.entries.map((entry) => entry.title)).toEqual(['A']);
      expect(next.more).toBe(false);
    });

    it('passes over no visit, and lists none twice, when a page ends among visits of one millisecond', async () => {
      const history = open();
      history.record(visit(A, 1, 'Old'));
      // A page that restores its tabs, or redirects, records several visits in the same millisecond.
      for (const name of ['One', 'Two', 'Three', 'Four', 'Five']) {
        history.record(visit(`https://a.example/${name}`, 7, name));
      }
      history.record(visit(B, 9, 'New'));

      const listed: string[] = [];
      let page = await history.query({ text: '', limit: 2 });
      listed.push(...page.entries.map((entry) => entry.title));
      while (page.more) {
        page = await history.query({ text: '', ...after(page.entries.at(-1)), limit: 2 });
        listed.push(...page.entries.map((entry) => entry.title));
      }

      expect(listed).toEqual(['New', 'Five', 'Four', 'Three', 'Two', 'One', 'Old']);
    });

    it('pages through a search the same way', async () => {
      const history = open();
      for (const name of ['One', 'Two', 'Three', 'Four', 'Five']) {
        history.record(visit(`https://tides.example/${name}`, 7, `Tide ${name}`));
        history.record(visit(`https://other.example/${name}`, 7, `Other ${name}`));
      }

      const listed: string[] = [];
      let page = await history.query({ text: 'tide', limit: 2 });
      listed.push(...page.entries.map((entry) => entry.title));
      while (page.more) {
        page = await history.query({ text: 'tide', ...after(page.entries.at(-1)), limit: 2 });
        listed.push(...page.entries.map((entry) => entry.title));
      }

      expect(listed).toEqual(['Tide Five', 'Tide Four', 'Tide Three', 'Tide Two', 'Tide One']);
    });

    it('orders visits by their time, and of two at the same time puts the one recorded last first', async () => {
      const history = open();
      history.record(visit(B, 2, 'B'));
      history.record(visit(C, 3, 'C'));
      history.record(visit(A, 1, 'A'));
      history.record(visit('https://d.example/', 2, 'D'));
      expect(await titles(history)).toEqual(['C', 'D', 'B', 'A']);
    });

    it('gives each visit its own id, a string, and says when and where it was', async () => {
      const history = open();
      history.record(visit(A, 1));
      history.record(visit(A, 2));
      const found = await entries(history);
      expect(found).toEqual([
        { id: expect.any(String), url: A, title: A, visitedAt: 2, favicon: null },
        { id: expect.any(String), url: A, title: A, visitedAt: 1, favicon: null },
      ]);
      expect(new Set(found.map((entry) => entry.id)).size).toBe(2);
    });

    it('gives no more visits at a time than a page may hold, and never fewer than one', async () => {
      const history = open();
      for (let index = 0; index < MAX_HISTORY_PAGE + 5; index++) {
        history.record(visit(`https://a.example/${index}`, index));
      }
      const page = await history.query({ text: '', limit: 100_000 });
      expect(page.entries).toHaveLength(MAX_HISTORY_PAGE);
      expect(page.more).toBe(true);
      expect((await history.query({ text: '', limit: 0 })).entries).toHaveLength(1);
      expect((await history.query({ text: '', limit: Number.NaN })).entries).toHaveLength(1);
    });

    it('reads a page that starts at no time at all as one that starts at the newest visit', async () => {
      const history = open();
      history.record(visit(A, 5, 'A'));
      const [only] = await entries(history);
      const from = async (visitedAt: number, id = 'no visit') =>
        (await history.query({ text: '', after: { visitedAt, id }, limit: 5 })).entries;

      expect(await from(Number.NaN)).toHaveLength(1);
      expect(await from(Infinity)).toHaveLength(1);
      expect(await from(-Infinity)).toEqual([]);
      // After the visit itself, and after every visit of its millisecond, there is nothing.
      expect(await from(5, only?.id)).toEqual([]);
      expect(await from(5)).toEqual([]);
      // An id that names a later visit of that millisecond leaves this one still to come.
      expect(await from(5, '999')).toHaveLength(1);
    });

    it('keeps a time as a whole number of milliseconds', async () => {
      const history = open();
      history.record(visit(A, 1234.6));
      expect((await entries(history))[0]?.visitedAt).toBe(1235);
    });
  });

  describe('what is kept', () => {
    it.each([
      ['a page on the web', 'https://tides.example/hout-bay?day=2#noon'],
      ['a page without encryption', 'http://tides.example/'],
      ['a file', 'file:///home/sam/notes.html'],
    ])('keeps a visit to %s', async (_what, url) => {
      const history = open();
      history.record(visit(url, 1));
      expect((await entries(history)).map((entry) => entry.url)).toEqual([url]);
    });

    it.each([
      ['a page of the browser itself', 'oriel://settings'],
      ['a script', 'javascript:alert(1)'],
      ['a page made of its own address', 'data:text/html,<p>hi</p>'],
      ['an empty page', 'about:blank'],
      ['no address', ''],
      ['an address that cannot be read', 'https://'],
      ['an address with a space in it', 'https://a.example/a b'],
      ['an address with a line break in it', `https://a.example/a${String.fromCharCode(10)}b`],
      [
        'an address longer than is kept',
        `https://a.example/${'x'.repeat(MAX_RECORDED_URL_LENGTH)}`,
      ],
    ])('does not keep a visit to %s', async (_what, url) => {
      const history = open();
      expect(() => history.record(visit(url, 1, 'Title'))).not.toThrow();
      expect(await entries(history)).toEqual([]);
      expect(await history.index()).toEqual([]);
      expect(await history.sites(0)).toEqual([]);
    });

    it.each([Number.NaN, Infinity, -1, 8.64e15 + 1])(
      'does not keep a visit at the time %s',
      async (at) => {
        const history = open();
        expect(() => history.record(visit(A, at))).not.toThrow();
        expect(await entries(history)).toEqual([]);
      },
    );

    it('keeps the longest address it may', async () => {
      const history = open();
      const url = `https://a.example/${'x'.repeat(MAX_RECORDED_URL_LENGTH)}`.slice(
        0,
        MAX_RECORDED_URL_LENGTH,
      );
      history.record(visit(url, 1));
      expect((await entries(history))[0]?.url).toBe(url);
    });
  });

  describe('titles', () => {
    it('uses the address when there is no title', async () => {
      const history = open();
      history.record(visit(A, 1));
      expect(await titles(history)).toEqual([A]);
    });

    it('retitles every visit of an address', async () => {
      const history = open();
      history.record(visit(A, 1));
      history.record(visit(A, 2));
      history.record(visit(B, 3, 'Beta'));
      history.retitle(A, 'Alpha');
      expect(await titles(history)).toEqual(['Beta', 'Alpha', 'Alpha']);
    });

    it('keeps one title for an address: the last one a visit or the page gave', async () => {
      const history = open();
      history.record(visit(A, 1, 'First'));
      history.record(visit(A, 2, 'Second'));
      expect(await titles(history)).toEqual(['Second', 'Second']);

      // A visit that brings no title leaves the one there is.
      history.record(visit(A, 3));
      history.record(visit(A, 4, A));
      history.retitle(A, '');
      history.retitle(A, A);
      expect(await titles(history)).toEqual(['Second', 'Second', 'Second', 'Second']);

      history.retitle(A, 'Third');
      expect(await titles(history)).toEqual(['Third', 'Third', 'Third', 'Third']);
    });

    it('does not make a visit of a title for an address it has not seen', async () => {
      const history = open();
      history.retitle(A, 'Alpha');
      expect(await entries(history)).toEqual([]);
      expect(await history.index()).toEqual([]);
    });

    it('keeps a title on one line and of a bounded length', async () => {
      const history = open();
      const tab = String.fromCharCode(9);
      const lineBreak = String.fromCharCode(10);
      history.record(visit(A, 1, `  Tide${tab}times${lineBreak}${'x'.repeat(2000)}`));
      const title = (await titles(history))[0] ?? '';
      expect(title).toHaveLength(1024);
      expect(title.startsWith('Tide times xxx')).toBe(true);
    });

    it('never cuts a title in the middle of a character', async () => {
      const history = open();
      const face = String.fromCodePoint(0x1f600);
      history.record(visit(A, 1, `${'a'.repeat(1023)}${face}`));
      expect((await titles(history))[0]).toBe('a'.repeat(1023));
      history.retitle(A, `${'b'.repeat(1022)}${face}`);
      expect((await titles(history))[0]).toBe(`${'b'.repeat(1022)}${face}`);
    });
  });

  describe('search', () => {
    it('finds every word in the title or the address, whatever the case', async () => {
      const history = open();
      history.record(visit('https://tides.example/hout-bay', 1, 'Tide times, Hout Bay'));
      history.record(visit('https://docs.example/signals', 2, 'Signals guide'));
      expect(await entries(history, 'TIDE hout')).toHaveLength(1);
      expect(await entries(history, 'docs.example')).toHaveLength(1);
      expect(await entries(history, 'tide signals')).toHaveLength(0);
      expect(await entries(history, '  guide   SIGNALS  ')).toHaveLength(1);
      expect(await entries(history, 'example')).toHaveLength(2);
      expect(await entries(history, '   ')).toHaveLength(2);
    });

    it('finds words in any alphabet, whatever the case', async () => {
      const history = open();
      const school = `${String.fromCharCode(0xc9)}cole de voile`;
      const island = `${String.fromCharCode(0x39d, 0x397, 0x3a3, 0x399)} harbour`;
      history.record(visit('https://voile.example/', 1, school));
      history.record(visit('https://nisi.example/', 2, island));
      expect(await titles(history, school.toLowerCase())).toEqual([school]);
      expect(await titles(history, school.toUpperCase())).toEqual([school]);
      expect(await titles(history, String.fromCharCode(0x3bd, 0x3b7))).toEqual([island]);
    });

    it('takes the characters of a search as they are', async () => {
      const history = open();
      history.record(visit('https://shop.example/sale', 1, '100% wool'));
      history.record(visit('https://shop.example/a_b', 2, 'Snake case'));
      history.record(visit('https://shop.example/axb', 3, '1000 wool'));
      expect(await titles(history, '100%')).toEqual(['100% wool']);
      expect(await titles(history, '%')).toEqual(['100% wool']);
      expect(await titles(history, 'a_b')).toEqual(['Snake case']);
      expect(await titles(history, '_')).toEqual(['Snake case']);
      expect(await titles(history, 'wool\\')).toEqual([]);
      expect(await titles(history, "' OR 1=1 --")).toEqual([]);
      expect(await titles(history, 'wool')).toEqual(['1000 wool', '100% wool']);
    });

    it('pages through what a search finds', async () => {
      const history = open();
      for (let index = 0; index < 10; index++) {
        history.record(visit(`https://tides.example/${index}`, 2 * index, `Tide ${index}`));
        history.record(visit(`https://other.example/${index}`, 2 * index + 1, `Other ${index}`));
      }
      const first = await history.query({ text: 'tide', limit: 4 });
      expect(first.entries.map((entry) => entry.title)).toEqual([
        'Tide 9',
        'Tide 8',
        'Tide 7',
        'Tide 6',
      ]);
      expect(first.more).toBe(true);
      const next = await history.query({ text: 'tide', ...after(first.entries[3]), limit: 4 });
      expect(next.entries.map((entry) => entry.title)).toEqual([
        'Tide 5',
        'Tide 4',
        'Tide 3',
        'Tide 2',
      ]);
      expect(next.more).toBe(true);
      const last = await history.query({ text: 'tide', ...after(next.entries[3]), limit: 4 });
      expect(last.entries.map((entry) => entry.title)).toEqual(['Tide 1', 'Tide 0']);
      expect(last.more).toBe(false);
    });

    it('finds a word that many addresses hold, and one that a single address holds', async () => {
      const history = open();
      for (let index = 0; index < 600; index++) {
        history.record(visit(`https://site-${index}.example/`, index, `Site ${index}`));
        history.record(visit(`https://site-${index}.example/`, 1000 + index));
      }
      history.record(visit('https://quay.example/needle', 500, 'A needle'));

      const common = await history.query({ text: 'site example', limit: 3 });
      expect(common.entries.map((entry) => entry.title)).toEqual([
        'Site 599',
        'Site 598',
        'Site 597',
      ]);
      expect(common.more).toBe(true);
      expect(await titles(history, 'needle')).toEqual(['A needle']);
      expect(await titles(history, 'needle site')).toEqual([]);
      expect((await entries(history, 'site-42.')).map((entry) => entry.visitedAt)).toEqual([
        1042, 42,
      ]);
    });
  });

  describe('removing and clearing', () => {
    it('removes visits by id and clears from a time on', async () => {
      const history = open();
      history.record(visit(A, 10));
      history.record(visit(B, 20));
      history.record(visit(C, 30));
      const all = await entries(history);
      await history.remove([all[0]?.id ?? '']);
      expect((await entries(history)).map((entry) => entry.url)).toEqual([B, A]);
      await history.clear(20);
      expect((await entries(history)).map((entry) => entry.url)).toEqual([A]);
      await history.clear(0);
      expect(await entries(history)).toEqual([]);
    });

    it('removes nothing for an id it never gave out', async () => {
      const history = open();
      history.record(visit(A, 10));
      const [only] = await entries(history);
      await history.remove(['nope', '', '0', '-1', '1.5', '1e3', '99999999', `${only?.id} `]);
      expect(await entries(history)).toHaveLength(1);
      await history.remove([]);
      expect(await entries(history)).toHaveLength(1);
    });

    it('removes many visits at once, each id once', async () => {
      const history = open();
      for (let index = 0; index < 1200; index++) {
        history.record(visit(`https://a.example/${index % 7}`, index));
      }
      const ids = [
        ...(await history.query({ text: '', limit: MAX_HISTORY_PAGE })).entries,
        ...(await history.query({ text: '', ...before(400), limit: MAX_HISTORY_PAGE })).entries,
      ].map((entry) => entry.id);
      await history.remove([...ids, ...ids]);
      const left = await history.query({ text: '', limit: MAX_HISTORY_PAGE });
      expect(left.entries[0]?.visitedAt).toBe(999);
      const index = await history.index();
      expect(index.map((entry) => entry.url).sort()).toEqual(
        Array.from({ length: 7 }, (_, page) => `https://a.example/${page}`),
      );
    });

    it('clears nothing from a time that is no time at all, or later than every visit', async () => {
      const history = open();
      history.record(visit(A, 10));
      await history.clear(Number.NaN);
      await history.clear(Infinity);
      await history.clear(11);
      expect(await entries(history)).toHaveLength(1);
      await history.clear(-Infinity);
      expect(await entries(history)).toEqual([]);
    });

    it('clears everything when no visit is older than the time given', async () => {
      const history = open();
      history.record(visit(A, 10));
      history.record(visit(B, 20));
      await history.clear(10);
      expect(await entries(history)).toEqual([]);
      expect(await history.index()).toEqual([]);
      history.record(visit(C, 30, 'C'));
      expect(await titles(history)).toEqual(['C']);
    });

    it('forgets an address when its last visit goes, and counts again when some of them go', async () => {
      const history = open();
      history.record(visit(A, NOW - 3000, 'Alpha', true));
      history.record(visit(A, NOW - 2000, 'Alpha'));
      history.record(visit(B, NOW - 1000, 'Beta'));
      const [, newerA, olderA] = await entries(history);

      await history.remove([olderA?.id ?? '']);
      expect(await history.index()).toEqual([
        {
          url: B,
          title: 'Beta',
          score: frecency({ visits: 1, typed: 0, lastVisit: NOW - 1000 }, NOW),
        },
        {
          url: A,
          title: 'Alpha',
          score: frecency({ visits: 1, typed: 0, lastVisit: NOW - 2000 }, NOW),
        },
      ]);

      await history.remove([newerA?.id ?? '']);
      expect((await history.index()).map((entry) => entry.url)).toEqual([B]);
      expect(await history.sites(0)).toEqual(['https://b.example']);
      expect(await entries(history, 'alpha')).toEqual([]);

      // The address is new again: the title it had went with it.
      history.record(visit(A, NOW - 500));
      expect((await titles(history))[0]).toBe(A);

      await history.clear(NOW - 1500);
      expect(await history.index()).toEqual([]);
      expect(await history.sites(0)).toEqual([]);
    });
  });

  describe('sites', () => {
    it('names the sites visited since a moment', async () => {
      const history = open();
      history.record(visit('https://a.example/one', 1));
      history.record(visit('https://b.example/', 5));
      history.record(visit('https://a.example/two', 6));
      history.record(visit('file:///tmp/notes.html', 7));
      history.record(visit('http://b.example:8080/', 7));
      expect(await history.sites(5)).toEqual([
        'http://b.example:8080',
        'https://a.example',
        'https://b.example',
      ]);
      expect(await history.sites(0)).toEqual([
        'http://b.example:8080',
        'https://a.example',
        'https://b.example',
      ]);
      expect(await history.sites(6)).toEqual(['http://b.example:8080', 'https://a.example']);
      expect(await history.sites(8)).toEqual([]);
      expect(await history.sites(Number.NaN)).toEqual([]);
    });
  });

  describe('the index', () => {
    it('holds one entry per address, scored by how often and how lately it was visited', async () => {
      const history = open();
      history.record(visit(A, NOW - 3 * DAY, 'A'));
      history.record(visit(B, NOW - 2 * DAY, 'B'));
      history.record(visit(B, NOW - DAY, 'B again'));
      history.record(visit(C, NOW - 40 * DAY, '', true));
      expect(await history.index()).toEqual([
        {
          url: B,
          title: 'B again',
          score: frecency({ visits: 2, typed: 0, lastVisit: NOW - DAY }, NOW),
        },
        {
          url: A,
          title: 'A',
          score: frecency({ visits: 1, typed: 0, lastVisit: NOW - 3 * DAY }, NOW),
        },
        {
          url: C,
          title: C,
          score: frecency({ visits: 1, typed: 1, lastVisit: NOW - 40 * DAY }, NOW),
        },
      ]);
    });

    it('counts a visit that was typed for more than one that was not', async () => {
      const history = open();
      history.record(visit(A, NOW - DAY, 'A'));
      history.record(visit(A, NOW - DAY, 'A'));
      history.record(visit(B, NOW - DAY, 'B', true));
      expect((await history.index()).map((entry) => entry.url)).toEqual([B, A]);
    });

    it('scores an address at the time it is asked', async () => {
      let now = NOW;
      const history = open({ now: () => now });
      history.record(visit(A, NOW, 'A'));
      expect((await history.index())[0]?.score).toBe(100);
      now = NOW + 30 * DAY;
      expect((await history.index())[0]?.score).toBe(50);
    });

    it('puts the address visited last first when two score the same', async () => {
      const history = open();
      history.record(visit(B, 2));
      history.record(visit(C, 3));
      history.record(visit(A, 1));
      history.record(visit('https://d.example/', 1));
      expect((await history.index()).map((entry) => [entry.url, entry.score])).toEqual([
        [C, 0],
        [B, 0],
        [A, 0],
        ['https://d.example/', 0],
      ]);
    });

    it('holds no more addresses than it may', async () => {
      const history = open();
      for (let index = 0; index < HISTORY_INDEX_SIZE + 5; index++) {
        history.record(visit(`https://site-${index}.example/`, NOW - index * 1000));
      }
      const index = await history.index();
      expect(index).toHaveLength(HISTORY_INDEX_SIZE);
      expect(index[0]?.url).toBe('https://site-0.example/');
      expect(index.at(-1)?.url).toBe(`https://site-${HISTORY_INDEX_SIZE - 1}.example/`);
    });
  });

  describe('listeners', () => {
    it('are told once for a burst of changes, after it, and not about what changed nothing', async () => {
      const history = open();
      let told = 0;
      const stop = history.subscribe(() => told++);
      history.record(visit(A, 1, 'A'));
      history.record(visit(B, 2, 'B'));
      history.retitle(A, 'Alpha');
      expect(told).toBe(0);
      await vi.waitFor(() => expect(told).toBe(1));

      history.retitle(A, 'Alpha');
      history.retitle('https://unknown.example/', 'Unknown');
      history.record(visit('oriel://settings', 3));
      await history.remove(['nope']);
      await history.clear(100);
      await settled();
      expect(told).toBe(1);

      const [newest] = await entries(history);
      await history.remove([newest?.id ?? '']);
      await vi.waitFor(() => expect(told).toBe(2));
      await history.clear(0);
      await vi.waitFor(() => expect(told).toBe(3));
      await history.clear(0);
      await settled();
      expect(told).toBe(3);

      stop();
      history.record(visit(B, 4));
      await settled();
      expect(told).toBe(3);
    });

    it('are each told, even when one of them fails', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const history = open();
      let told = 0;
      history.subscribe(() => {
        throw new Error('This listener fails.');
      });
      history.subscribe(() => told++);
      history.record(visit(A, 1));
      await vi.waitFor(() => expect(told).toBe(1));
      expect(errors).toHaveBeenCalledTimes(1);
    });
  });

  it('does nothing, and does not throw, once it is closed', async () => {
    const history = open();
    history.record(visit(A, 1, 'A'));
    let told = 0;
    history.subscribe(() => told++);
    history.close();
    history.close();

    expect(() => {
      history.record(visit(B, 2));
      history.retitle(A, 'Alpha');
    }).not.toThrow();
    expect(await history.query({ text: '', limit: 10 })).toEqual({ entries: [], more: false });
    expect(await history.index()).toEqual([]);
    expect(await history.sites(0)).toEqual([]);
    await expect(history.remove(['1'])).resolves.toBeUndefined();
    await expect(history.clear(0)).resolves.toBeUndefined();
    expect(history.subscribe(() => told++)()).toBeUndefined();
    await settled();
    expect(told).toBe(0);
  });
});

describe('no history', () => {
  it('records nothing', async () => {
    const history = createNoHistory();
    history.record(visit(A, 1));
    expect(await history.query({ text: '', limit: 10 })).toEqual({ entries: [], more: false });
    expect(await history.index()).toEqual([]);
    expect(await history.sites(0)).toEqual([]);
  });
});
