import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JsonFile } from '../services';
import { faviconAddress, faviconKey } from './favicon-rules';
import { createFavicons } from './favicons';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const ICON = 'https://tides.example/favicon.png';
const PAGE = 'https://tides.example/za/hout-bay';
const ADDRESS = faviconAddress(faviconKey(ICON));

/** A stand-in for the network: answers every address from a table and counts the requests. */
function network(table: Readonly<Record<string, () => Response>>) {
  const asked: string[] = [];
  return {
    asked,
    request: (url: string): Promise<Response> => {
      asked.push(url);
      const answer = table[url];
      return answer ? Promise.resolve(answer()) : Promise.reject(new Error('no route'));
    },
  };
}

function memoryFile(initial?: unknown): JsonFile & { readonly saved: () => unknown } {
  let value = initial;
  return {
    read: () => value,
    write: (next) => {
      value = next;
    },
    saved: () => value,
  };
}

describe('createFavicons', () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'oriel-favicons-'));
  });
  afterEach(() => rm(folder, { recursive: true, force: true }));

  it('fetches an icon once and hands it out under its key', async () => {
    const web = network({ [ICON]: () => new Response(PNG) });
    const favicons = createFavicons({ request: web.request, folder: null });

    expect(await favicons.fetch(PAGE, ICON)).toBe(ADDRESS);
    expect(await favicons.fetch(PAGE, ICON)).toBe(ADDRESS);

    expect(web.asked).toEqual([ICON]);
    const image = await favicons.read(faviconKey(ICON));
    expect(image?.type).toBe('image/png');
    expect([...(image?.bytes ?? [])]).toEqual([...PNG]);
  });

  it('asks once when several tabs want the same icon at the same time', async () => {
    const web = network({ [ICON]: () => new Response(PNG) });
    const favicons = createFavicons({ request: web.request, folder: null });

    const answers = await Promise.all([
      favicons.fetch(PAGE, ICON),
      favicons.fetch('https://tides.example/', ICON),
    ]);

    expect(answers).toEqual([ADDRESS, ADDRESS]);
    expect(web.asked).toHaveLength(1);
  });

  it('remembers which icon a site shows, and says when that changes', async () => {
    const web = network({ [ICON]: () => new Response(PNG) });
    const sites = memoryFile();
    const favicons = createFavicons({ request: web.request, folder: null, sites });
    let changes = 0;
    favicons.subscribe(() => changes++);
    expect(favicons.ofPage(PAGE)).toBeNull();

    await favicons.fetch(PAGE, ICON);
    await favicons.fetch(PAGE, ICON);

    expect(favicons.ofPage('https://tides.example/another/page')).toBe(ADDRESS);
    expect(favicons.ofPage('https://radio.example/')).toBeNull();
    expect(changes).toBe(1);
    expect(sites.saved()).toEqual([['https://tides.example', faviconKey(ICON)]]);
  });

  it('keeps icons and sites between runs, in the folder and the file it is given', async () => {
    const sites = memoryFile();
    const first = createFavicons({
      request: network({ [ICON]: () => new Response(PNG) }).request,
      folder,
      sites,
    });
    await first.fetch(PAGE, ICON);
    expect(await readdir(folder)).toEqual([faviconKey(ICON)]);

    const offline = network({});
    const second = createFavicons({ request: offline.request, folder, sites });

    expect(second.ofPage(PAGE)).toBe(ADDRESS);
    expect((await second.read(faviconKey(ICON)))?.type).toBe('image/png');
    expect(await second.fetch(PAGE, ICON)).toBe(ADDRESS);
    expect(offline.asked).toEqual([]);
  });

  it('writes nothing to disk without a folder', async () => {
    const favicons = createFavicons({
      request: network({ [ICON]: () => new Response(PNG) }).request,
      folder: null,
    });
    await favicons.fetch(PAGE, ICON);
    expect(await readdir(folder)).toEqual([]);
  });

  it.each([
    ['a page instead of an image', () => new Response('<!DOCTYPE html><p>Not found</p>')],
    ['an error', () => new Response(PNG, { status: 404 })],
    [
      'more than an icon may weigh',
      () => new Response(PNG, { headers: { 'content-length': String(8 * 1024 * 1024) } }),
    ],
    ['a body that never ends being large', () => new Response(new Uint8Array(1024 * 1024 + 1))],
  ])('has no icon when the answer is %s, and does not ask again at once', async (_name, answer) => {
    const web = network({ [ICON]: answer });
    let time = 1_000_000;
    const favicons = createFavicons({ request: web.request, folder, now: () => time });

    expect(await favicons.fetch(PAGE, ICON)).toBeNull();
    expect(await favicons.fetch(PAGE, ICON)).toBeNull();
    expect(web.asked).toHaveLength(1);
    expect(favicons.ofPage(PAGE)).toBeNull();
    expect(await readdir(folder)).toEqual([]);

    time += 6 * 60_000;
    await favicons.fetch(PAGE, ICON);
    expect(web.asked).toHaveLength(2);
  });

  it('has no icon when the network fails', async () => {
    const favicons = createFavicons({ request: network({}).request, folder: null });
    expect(await favicons.fetch(PAGE, ICON)).toBeNull();
  });

  it('gives up on an icon that takes too long', async () => {
    const favicons = createFavicons({
      request: (_url, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
      folder: null,
      timeoutMs: 10,
    });
    expect(await favicons.fetch(PAGE, ICON)).toBeNull();
  });

  it('takes an icon written into the page without asking the network', async () => {
    const web = network({});
    const favicons = createFavicons({ request: web.request, folder: null });
    const inline = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"/>')}`;

    const address = await favicons.fetch(PAGE, inline);

    expect(address).toBe(faviconAddress(faviconKey(inline)));
    expect((await favicons.read(faviconKey(inline)))?.type).toBe('image/svg+xml');
    expect(web.asked).toEqual([]);
  });

  it('fetches nothing from an address that is neither the web nor an image', async () => {
    const web = network({});
    const favicons = createFavicons({ request: web.request, folder: null });
    expect(await favicons.fetch(PAGE, 'file:///etc/passwd')).toBeNull();
    expect(await favicons.fetch(PAGE, 'data:text/html,<p>hello</p>')).toBeNull();
    expect(web.asked).toEqual([]);
  });

  it('reads nothing for a key that is not one, and no file that is not an image', async () => {
    await writeFile(path.join(folder, 'a'.repeat(32)), 'not an image');
    const favicons = createFavicons({ request: network({}).request, folder });
    expect(await favicons.read('../settings.json')).toBeNull();
    expect(await favicons.read('a'.repeat(32))).toBeNull();
    expect(await favicons.read('b'.repeat(32))).toBeNull();
  });

  it('drops a saved list of sites that is not one', () => {
    const favicons = createFavicons({
      request: network({}).request,
      folder: null,
      sites: memoryFile([
        ['https://tides.example', faviconKey(ICON)],
        ['https://radio.example', 'not-a-key'],
        'nonsense',
        ['one'],
      ]),
    });
    expect(favicons.ofPage(PAGE)).toBe(ADDRESS);
    expect(favicons.ofPage('https://radio.example/')).toBeNull();
  });

  it('forgets everything when asked', async () => {
    const sites = memoryFile();
    const favicons = createFavicons({
      request: network({ [ICON]: () => new Response(PNG) }).request,
      folder,
      sites,
    });
    await favicons.fetch(PAGE, ICON);
    let changes = 0;
    favicons.subscribe(() => changes++);

    await favicons.clear();

    expect(favicons.ofPage(PAGE)).toBeNull();
    expect(await favicons.read(faviconKey(ICON))).toBeNull();
    expect(sites.saved()).toEqual([]);
    expect(changes).toBe(1);
    await expect(readdir(folder)).rejects.toThrow();
  });
});
