import { describe, expect, it } from 'vitest';
import { createMemoryHistory, createNoHistory } from './history-store';

const visit = (url: string, at: number, title = '') => ({ url, title, typed: false, at });

describe('history in memory', () => {
  it('names the sites visited since a moment', async () => {
    const history = createMemoryHistory();
    history.record(visit('https://a.example/one', 1));
    history.record(visit('https://b.example/', 5));
    history.record(visit('https://a.example/two', 6));
    history.record(visit('file:///tmp/notes.html', 7));
    expect(await history.sites(5)).toEqual(['https://a.example', 'https://b.example']);
    expect(await history.sites(0)).toEqual(['https://a.example', 'https://b.example']);
    expect(await history.sites(8)).toEqual([]);
    expect(await createNoHistory().sites(0)).toEqual([]);
  });

  it('lists visits newest first, a page at a time', async () => {
    const history = createMemoryHistory();
    history.record(visit('https://a.example/', 1, 'A'));
    history.record(visit('https://b.example/', 2, 'B'));
    history.record(visit('https://c.example/', 3, 'C'));
    const first = await history.query({ text: '', limit: 2 });
    expect(first.entries.map((entry) => entry.title)).toEqual(['C', 'B']);
    expect(first.more).toBe(true);
    const next = await history.query({ text: '', before: first.entries[1]?.visitedAt, limit: 2 });
    expect(next.entries.map((entry) => entry.title)).toEqual(['A']);
    expect(next.more).toBe(false);
  });

  it('finds every word in the title or the address, whatever the case', async () => {
    const history = createMemoryHistory();
    history.record(visit('https://tides.example/hout-bay', 1, 'Tide times, Hout Bay'));
    history.record(visit('https://docs.example/signals', 2, 'Signals guide'));
    expect((await history.query({ text: 'TIDE hout', limit: 10 })).entries).toHaveLength(1);
    expect((await history.query({ text: 'docs.example', limit: 10 })).entries).toHaveLength(1);
    expect((await history.query({ text: 'tide signals', limit: 10 })).entries).toHaveLength(0);
  });

  it('gives each visit its own id and uses the address when there is no title', async () => {
    const history = createMemoryHistory();
    history.record(visit('https://a.example/', 1));
    history.record(visit('https://a.example/', 2));
    const { entries } = await history.query({ text: '', limit: 10 });
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(2);
    expect(entries[0]?.title).toBe('https://a.example/');
  });

  it('retitles every visit of an address', async () => {
    const history = createMemoryHistory();
    history.record(visit('https://a.example/', 1));
    history.retitle('https://a.example/', 'Alpha');
    expect((await history.query({ text: '', limit: 10 })).entries[0]?.title).toBe('Alpha');
  });

  it('removes visits by id and clears from a time on', async () => {
    const history = createMemoryHistory();
    history.record(visit('https://a.example/', 10));
    history.record(visit('https://b.example/', 20));
    history.record(visit('https://c.example/', 30));
    const all = (await history.query({ text: '', limit: 10 })).entries;
    await history.remove([all[0]?.id ?? '']);
    expect((await history.query({ text: '', limit: 10 })).entries).toHaveLength(2);
    await history.clear(20);
    expect((await history.query({ text: '', limit: 10 })).entries.map((e) => e.url)).toEqual([
      'https://a.example/',
    ]);
    await history.clear(0);
    expect((await history.query({ text: '', limit: 10 })).entries).toEqual([]);
  });

  it('indexes one entry per address, most visited first', async () => {
    const history = createMemoryHistory();
    history.record(visit('https://a.example/', 1, 'A'));
    history.record(visit('https://b.example/', 2, 'B'));
    history.record(visit('https://b.example/', 3, 'B again'));
    expect(await history.index()).toEqual([
      { url: 'https://b.example/', title: 'B again', score: 2 },
      { url: 'https://a.example/', title: 'A', score: 1 },
    ]);
  });

  it('tells listeners about changes only', async () => {
    const history = createMemoryHistory();
    let told = 0;
    const stop = history.subscribe(() => told++);
    history.record(visit('https://a.example/', 1, 'A'));
    history.retitle('https://a.example/', 'A');
    await history.remove(['nope']);
    expect(told).toBe(1);
    stop();
    history.record(visit('https://b.example/', 2));
    expect(told).toBe(1);
  });
});

describe('no history', () => {
  it('records nothing', async () => {
    const history = createNoHistory();
    history.record(visit('https://a.example/', 1));
    expect(await history.query({ text: '', limit: 10 })).toEqual({ entries: [], more: false });
    expect(await history.index()).toEqual([]);
  });
});
