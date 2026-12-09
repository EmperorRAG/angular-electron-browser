// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Layout, MakeWatch, OffsetBox, PictureLayout } from './layout';
import {
  PICTURE_LIMITS,
  type Picture,
  type PictureList,
  type Pixels,
  type Shown,
  type ShownLine,
} from './picture-shapes';
import { GROUP_NAME, HOST_ATTRIBUTE, LOOKS_A_CALL, SHEET } from './pictures';
import { createPageScript, type PageScript } from './script';

/**
 * jsdom loads no picture and has no layout, no canvas and no observer. An `<img>` here is complete unless it
 * has `data-loading`, its own pixels are `data-w` by `data-h`, and `currentSrc` is `data-current` or else its
 * `src`. Every element is shown at 300 by 300 unless `data-shown` says otherwise, and shown unless it or an
 * ancestor has `hidden` or `data-unseen`. Its offset box is `data-box` (left, top, width, height).
 */
const pictureLayout: PictureLayout = {
  isShown: (element) => element.closest('[hidden], [data-unseen]') === null,
  shownSize(element) {
    const [width = 0, height = 0] = (element.getAttribute('data-shown') ?? '300x300')
      .split('x')
      .map(Number);
    return { width, height };
  },
  offsetBox(element): OffsetBox {
    const [left = 0, top = 0, width = 0, height = 0] = (
      element.getAttribute('data-box') ?? '0,0,300,300'
    )
      .split(',')
      .map(Number);
    return { left, top, width, height, parent: element.closest('[data-container]') };
  },
};
const textLayout: Layout = { isBlock: () => true, isShown: () => true };

/** A stand-in for the one `ResizeObserver`: what it observes, and a way to make it call. */
interface Watch {
  readonly make: MakeWatch;
  readonly observed: Set<Element>;
  readonly made: number;
  readonly disconnected: number;
  fire(): void;
}
function fakeWatch(): Watch {
  const observed = new Set<Element>();
  let changed: (() => void) | null = null;
  let made = 0;
  let disconnected = 0;
  return {
    make(callback) {
      made += 1;
      changed = callback;
      return {
        observe: (element) => observed.add(element),
        unobserve: (element) => observed.delete(element),
        disconnect() {
          observed.clear();
          disconnected += 1;
          changed = null;
        },
      };
    },
    observed,
    get made() {
      return made;
    },
    get disconnected() {
      return disconnected;
    },
    fire: () => changed?.(),
  };
}

/** What the stand-in canvas did: the canvases the script made, and each picture drawn. */
interface Drawn {
  readonly canvas: HTMLCanvasElement;
  readonly source: Element;
  readonly width: number;
  readonly height: number;
  readonly quality: string;
}
let drawn: Drawn[] = [];
let made: HTMLCanvasElement[] = [];
let noContext = false;
let pngOf = (canvas: HTMLCanvasElement): string =>
  `data:image/png;base64,${btoa(`${canvas.width}x${canvas.height}`)}`;

let clock = 0;
let watch: Watch;

beforeEach(() => {
  clock = 0;
  drawn = [];
  made = [];
  noContext = false;
  pngOf = (canvas) => `data:image/png;base64,${btoa(`${canvas.width}x${canvas.height}`)}`;
  watch = fakeWatch();
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockImplementation(function (
    this: HTMLImageElement,
  ) {
    return !this.hasAttribute('data-loading');
  });
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockImplementation(function (
    this: HTMLImageElement,
  ) {
    return Number(this.dataset['w'] ?? 0);
  });
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockImplementation(function (
    this: HTMLImageElement,
  ) {
    return Number(this.dataset['h'] ?? 0);
  });
  vi.spyOn(HTMLImageElement.prototype, 'currentSrc', 'get').mockImplementation(function (
    this: HTMLImageElement,
  ) {
    return this.dataset['current'] ?? this.src;
  });
  const tainted = new WeakSet<HTMLCanvasElement>();
  vi.spyOn(
    HTMLCanvasElement.prototype as unknown as { getContext(this: HTMLCanvasElement): unknown },
    'getContext',
  ).mockImplementation(function (this: HTMLCanvasElement) {
    if (noContext) {
      return null;
    }
    const canvas = this;
    made.push(canvas);
    const context = {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      drawImage(source: Element, _x: number, _y: number, width: number, height: number) {
        if (source.hasAttribute('data-broken')) {
          throw new DOMException('broken', 'InvalidStateError');
        }
        if (source.hasAttribute('data-foreign')) {
          tainted.add(canvas);
        }
        drawn.push({ canvas, source, width, height, quality: context.imageSmoothingQuality });
      },
    };
    return context;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    if (tainted.has(this)) {
      throw new DOMException('The canvas has been tainted', 'SecurityError');
    }
    return pngOf(this);
  });
});

const page = (body: string): void => {
  document.documentElement.innerHTML = `<head></head><body>${body}</body>`;
};

/** An `<img>` named by its address, `/<name>.png`, with its own pixels. */
const img = (name: string, width = 800, height = 1200, more = ''): string =>
  `<img src="/${name}.png" data-w="${width}" data-h="${height}" ${more}>`;

const address = (name: string): string => new URL(`/${name}.png`, document.baseURI).href;

/** The script with `t` as its token. */
function script(layout: PictureLayout = pictureLayout, msACall?: number): PageScript {
  const oriel = createPageScript({
    document,
    layout: textLayout,
    now: () => clock,
    budget:
      msACall === undefined
        ? undefined
        : { stepsACall: 200_000, msACall, stepsADocument: 20_000_000, stepsASample: 50_000 },
    pictures: { layout, watch: watch.make },
  });
  oriel.probe('t');
  return oriel;
}

const list = (oriel: PageScript): PictureList => {
  const answer = oriel.pictures('t');
  if (answer === null) {
    throw new Error('pictures answered null');
  }
  return answer;
};

/** The listed pictures by name: an `<img>`'s file name, `canvas` for a canvas. */
const names = (answer: PictureList): string[] =>
  answer.pictures.map((picture) =>
    picture.url === null ? picture.kind : (picture.url.split('/').pop() ?? '').replace('.png', ''),
  );

const line = (text: string, x = 10, y = 20, w = 100, h = 50): ShownLine => ({ x, y, w, h, text });
const shown = (id: number, lines: readonly ShownLine[] = [line('Hello')]): Shown => ({
  id,
  width: 800,
  height: 1200,
  lang: 'en',
  lines,
});

const hosts = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>(`[${HOST_ATTRIBUTE}]`),
];
/** Where a line's box is placed: `left`, `top`, `min-width`, `min-height` and `max-width`. */
const placed = (paragraph: Element | null | undefined): string[] =>
  ['left', 'top', 'min-width', 'min-height', 'max-width'].map(
    (property) =>
      (paragraph as HTMLElement | null | undefined)?.style.getPropertyValue(property) ?? '',
  );
const texts = (host: Element): string[] =>
  [...(host.shadowRoot?.querySelectorAll('p') ?? [])].map((p) => p.textContent ?? '');

describe('pictures', () => {
  it('lists the loaded <img> and every <canvas> in document order, with their own pixels', () => {
    page(
      `<p>${img('a')}</p><canvas width="400" height="300"></canvas>` +
        `<img src="https://pictures.example/b.png" data-w="640" data-h="480">`,
    );
    expect(list(script())).toEqual({
      pictures: [
        { id: 1, kind: 'img', url: address('a'), width: 800, height: 1200 },
        { id: 2, kind: 'canvas', url: null, width: 400, height: 300 },
        { id: 3, kind: 'img', url: 'https://pictures.example/b.png', width: 640, height: 480 },
      ],
      more: false,
    });
  });

  it('answers null for another token, and before the document has one', () => {
    page(img('a'));
    const oriel = createPageScript({
      document,
      layout: textLayout,
      now: () => clock,
      pictures: { layout: pictureLayout, watch: watch.make },
    });
    expect(oriel.pictures('t')).toBeNull();
    expect(oriel.pixels('t', 1)).toBeNull();
    expect(oriel.overlay('t', shown(1))).toBeNull();
    expect(oriel.clear('t')).toBeNull();
    oriel.probe('t');
    expect(oriel.pictures('u')).toBeNull();
    expect(oriel.pixels('u', 1)).toBeNull();
    expect(oriel.overlay('u', shown(1))).toBeNull();
    expect(oriel.clear('u')).toBeNull();
    expect(names(list(oriel))).toEqual(['a']);
  });

  it('lists a picture only when it is shown large enough, has pixels enough and is no strip', () => {
    page(
      img('shown119', 800, 800, 'data-shown="119x300"') +
        img('shown120', 800, 800, 'data-shown="300x120"') +
        img('own159', 159, 800) +
        img('own160', 160, 480) +
        img('strip', 800, 2401) +
        img('three', 800, 2400) +
        img('wide', 2401, 800) +
        img('loading', 800, 800, 'data-loading') +
        img('none', 0, 0) +
        img('hidden', 800, 800, 'hidden') +
        `<div data-unseen>${img('unseen')}</div>` +
        '<canvas width="159" height="400"></canvas>',
    );
    expect(names(list(script()))).toEqual(['shown120', 'own160', 'three']);
  });

  it('leaves out what is not translated, what is editable, and what is inside SVG', () => {
    page(
      `<div translate="no">${img('no')}<div translate="yes">${img('yes')}</div>` +
        `<div translate="maybe">${img('maybe')}</div><div translate="">${img('emptyyes')}</div></div>` +
        `<div class="notranslate">${img('notranslate')}<div translate="yes">${img('stillnot')}</div></div>` +
        `<div contenteditable="true">${img('editable')}<span contenteditable="false">${img('island')}</span></div>` +
        `<div contenteditable="">${img('empty')}</div>` +
        `<div contenteditable="false">${img('fixed')}</div>` +
        `<svg><foreignObject>${img('svg')}</foreignObject></svg>` +
        img('plain'),
    );
    expect(names(list(script()))).toEqual(['yes', 'emptyyes', 'island', 'fixed', 'plain']);
  });

  it('leaves out what the browser calls editable without the attribute, as under designMode', () => {
    page(`${img('a')}${img('b')}`);
    Object.defineProperty(document.images[0], 'isContentEditable', { value: true });
    expect(names(list(script()))).toEqual(['b']);
  });

  it('skips frames, shadow trees, templates and elements of other namespaces', () => {
    page(`<template>${img('template')}</template><div id="host"></div>${img('own')}`);
    const host = document.getElementById('host');
    host
      ?.attachShadow({ mode: 'open' })
      .append(Object.assign(document.createElement('img'), { src: '/shadow.png' }));
    // An element of another namespace named img, that otherwise looks like a loaded picture.
    const foreign = Object.assign(document.createElementNS('urn:other', 'img'), {
      complete: true,
      naturalWidth: 800,
      naturalHeight: 800,
      currentSrc: address('foreign'),
      width: 800,
      height: 800,
    });
    document.body.append(foreign);
    const frame = document.createElement('iframe');
    document.body.append(frame);
    frame.contentDocument?.body.append(frame.contentDocument.createElement('img'));
    expect(names(list(script()))).toEqual(['own']);
  });

  it('gives an http: or https: address within its length, and no other', () => {
    const long = `https://pictures.example/${'x'.repeat(PICTURE_LIMITS.urlLength)}.png`;
    const longest = `https://pictures.example/${'x'.repeat(PICTURE_LIMITS.urlLength - 29)}.png`;
    expect(longest.length).toBe(PICTURE_LIMITS.urlLength);
    // Short enough as written, longer than the limit once the parser has escaped its spaces.
    const escaped = `https://pictures.example/${' '.repeat(PICTURE_LIMITS.urlLength - 29)}.png`;
    expect(escaped.length).toBe(PICTURE_LIMITS.urlLength);
    page(
      img('a', 800, 800, 'data-current="data:image/png;base64,AAAA"') +
        img('b', 800, 800, 'data-current="blob:https://pictures.example/1"') +
        img('c', 800, 800, 'data-current="ftp://pictures.example/c.png"') +
        img('d', 800, 800, `data-current="${long}"`) +
        img('e', 800, 800, `data-current="${longest}"`) +
        img('g', 800, 800, `data-current="${escaped}"`) +
        img('f', 800, 800, 'data-current="http://pictures.example/f.png"'),
    );
    expect(list(script()).pictures.map((picture) => picture.url)).toEqual([
      null,
      null,
      null,
      null,
      longest,
      null,
      'http://pictures.example/f.png',
    ]);
  });

  it('keeps a picture’s id for the document, and gives each new one a higher id', () => {
    page(`<div id="box">${img('a')}${img('b')}</div>`);
    const oriel = script();
    expect(list(oriel).pictures.map((picture) => picture.id)).toEqual([1, 2]);
    expect(list(oriel).pictures.map((picture) => picture.id)).toEqual([1, 2]);
    const box = document.getElementById('box');
    const [a, b] = [...document.images];
    box?.insertAdjacentHTML('afterbegin', img('c'));
    expect(list(oriel).pictures.map((picture) => [picture.id, picture.url])).toEqual([
      [3, address('c')],
      [1, address('a')],
      [2, address('b')],
    ]);
    a?.remove();
    expect(list(oriel).pictures.map((picture) => picture.id)).toEqual([3, 2]);
    if (a !== undefined) {
      box?.append(a);
    }
    b?.remove();
    box?.insertAdjacentHTML('beforeend', img('d'));
    expect(list(oriel).pictures.map((picture) => picture.id)).toEqual([3, 1, 4]);
  });

  it(`lists ${PICTURE_LIMITS.aCall} at most and says there are more, then those without an overlay`, () => {
    page(Array.from({ length: 30 }, (_, index) => img(`p${index}`)).join(''));
    const oriel = script();
    const first = list(oriel);
    expect(first.pictures.length).toBe(PICTURE_LIMITS.aCall);
    expect(first.more).toBe(true);
    expect(list(oriel)).toEqual(first);
    for (const picture of first.pictures.slice(0, 20)) {
      expect(oriel.overlay('t', shown(picture.id))).toBe(true);
    }
    const second = list(oriel);
    expect(names(second)).toEqual(Array.from({ length: 10 }, (_, index) => `p${index + 20}`));
    expect(second.more).toBe(false);
  });

  it('lists the next pictures once the first ones were gone through, and all again after clear', () => {
    page(Array.from({ length: 30 }, (_, index) => img(`p${index}`)).join(''));
    const oriel = script();
    const first = list(oriel);
    expect(first.more).toBe(true);
    for (const picture of first.pictures) {
      oriel.pixels('t', picture.id);
    }
    const second = list(oriel);
    expect(names(second)).toEqual(Array.from({ length: 6 }, (_, index) => `p${index + 24}`));
    expect(second.more).toBe(false);
    for (const picture of second.pictures) {
      oriel.pixels('t', picture.id);
    }
    expect(list(oriel)).toEqual({ pictures: [], more: false });
    expect(oriel.clear('t')).toBe(true);
    expect(list(oriel)).toEqual(first);
  });

  it('does not list again a picture whose pixels were tainted, gone or empty', () => {
    page(`${img('foreign', 800, 800, 'data-foreign')}${img('gone')}${img('empty')}${img('other')}`);
    const oriel = script();
    expect(names(list(oriel))).toEqual(['foreign', 'gone', 'empty', 'other']);
    const [, gone, empty] = [...document.images];
    gone?.remove();
    empty?.setAttribute('data-loading', '');
    expect([1, 2, 3].map((id) => oriel.pixels('t', id))).toEqual([
      { ok: false, why: 'tainted' },
      { ok: false, why: 'gone' },
      { ok: false, why: 'empty' },
    ]);
    if (gone !== undefined) {
      document.body.append(gone);
    }
    empty?.removeAttribute('data-loading');
    expect(names(list(oriel))).toEqual(['other']);
    // Ids that are no id, or that were never listed, mark nothing.
    expect(oriel.pixels('t', '4')).toBeNull();
    expect(oriel.pixels('t', 99)).toEqual({ ok: false, why: 'gone' });
    expect(names(list(oriel))).toEqual(['other']);
  });

  it('lists again, under its id, an <img> that shows another address since it was gone through', () => {
    page(`${img('placeholder')}${img('next')}`);
    const oriel = script();
    list(oriel);
    expect(oriel.pixels('t', 1)).toMatchObject({ ok: true });
    expect(list(oriel).pictures.map((picture) => picture.id)).toEqual([2]);
    document.images[0]?.setAttribute('data-current', address('real'));
    expect(list(oriel).pictures.map((picture) => [picture.id, picture.url])).toEqual([
      [1, address('real')],
      [2, address('next')],
    ]);
    expect(oriel.pixels('t', 1)).toMatchObject({ ok: true });
    expect(list(oriel).pictures.map((picture) => picture.id)).toEqual([2]);
  });

  it('marks a listed <img> whose address changed before pixels with the address it was listed with', () => {
    page(img('a'));
    const oriel = script();
    list(oriel);
    document.images[0]?.setAttribute('data-current', address('b'));
    expect(oriel.pixels('t', 1)).toEqual({ ok: false, why: 'gone' });
    expect(list(oriel).pictures).toMatchObject([{ id: 1, url: address('b') }]);
    document.images[0]?.setAttribute('data-current', address('a'));
    expect(list(oriel).pictures).toEqual([]);
  });

  it('says there may be more when its time is up, and asks the clock only now and then', () => {
    page(Array.from({ length: 200 }, () => img('small', 800, 800, 'data-shown="50x50"')).join(''));
    const asked: number[] = [];
    const slow: PictureLayout = {
      ...pictureLayout,
      shownSize(element) {
        clock += 20;
        asked.push(clock);
        return pictureLayout.shownSize(element);
      },
    };
    expect(list(script(slow, 1_000))).toEqual({ pictures: [], more: true });
    // 64 pictures looked at, 1,280 ms gone, then the clock was asked and the call stopped.
    expect(asked.length).toBe(64);
  });

  it(`looks at ${LOOKS_A_CALL.toLocaleString('en')} elements at most`, () => {
    page(`${'<img>'.repeat(LOOKS_A_CALL)}${img('late')}`);
    expect(list(script())).toEqual({ pictures: [], more: true });
    page(`${'<img>'.repeat(LOOKS_A_CALL - 1)}${img('late')}`);
    expect(names(list(script()))).toEqual(['late']);
  });

  it('answers null rather than throw', () => {
    page(img('a'));
    const broken: PictureLayout = {
      ...pictureLayout,
      shownSize: () => {
        throw new Error('layout');
      },
    };
    expect(script(broken).pictures('t')).toBeNull();
  });
});

describe('pixels', () => {
  it('draws the picture at its own size on a canvas of the script’s own, and empties that canvas', () => {
    page(`${img('a', 800, 600)}<canvas width="400" height="300"></canvas>`);
    const before = document.body.innerHTML;
    const oriel = script();
    list(oriel);
    expect(oriel.pixels('t', 1)).toEqual({
      ok: true,
      width: 800,
      height: 600,
      data: `data:image/png;base64,${btoa('800x600')}`,
    });
    expect(oriel.pixels('t', 2)).toEqual({
      ok: true,
      width: 400,
      height: 300,
      data: `data:image/png;base64,${btoa('400x300')}`,
    });
    expect(
      drawn.map(({ source, width, height, quality }) => [source.localName, width, height, quality]),
    ).toEqual([
      ['img', 800, 600, 'high'],
      ['canvas', 400, 300, 'high'],
    ]);
    expect(made.length).toBe(2);
    for (const canvas of made) {
      expect(canvas.isConnected).toBe(false);
      expect([canvas.width, canvas.height]).toEqual([0, 0]);
    }
    expect(document.body.innerHTML).toBe(before);
  });

  it(`draws a larger picture smaller, its longer side ${PICTURE_LIMITS.side} pixels`, () => {
    page(
      img('wide', 5_000, 2_000) +
        img('tall', 1_500, 4_096) +
        img('edge', PICTURE_LIMITS.side, 1_000) +
        img('odd', 6_143, 2_048),
    );
    const oriel = script();
    expect(names(list(oriel))).toEqual(['wide', 'tall', 'edge', 'odd']);
    const sizes = [1, 2, 3, 4].map((id) => {
      const answer = oriel.pixels('t', id);
      return answer?.ok === true ? [answer.width, answer.height] : answer;
    });
    expect(sizes).toEqual([
      [2_048, 819],
      [750, 2_048],
      [2_048, 1_000],
      [2_048, 683],
    ]);
  });

  it('answers tainted for another site’s picture, and the next picture is drawn on a clean canvas', () => {
    page(`${img('foreign', 800, 800, 'data-foreign')}${img('own', 800, 800)}`);
    const oriel = script();
    list(oriel);
    expect(oriel.pixels('t', 1)).toEqual({ ok: false, why: 'tainted' });
    expect(oriel.pixels('t', 2)).toMatchObject({ ok: true });
    expect(new Set(made).size).toBe(2);
  });

  it('answers gone for a picture it never listed, or one no longer in this document', () => {
    page(`${img('a')}${img('b')}${img('c')}${img('d')}<div id="host"></div>`);
    const oriel = script();
    list(oriel);
    const [a, b, c] = [...document.images];
    expect(oriel.pixels('t', 99)).toEqual({ ok: false, why: 'gone' });
    a?.remove();
    expect(oriel.pixels('t', 1)).toEqual({ ok: false, why: 'gone' });
    if (b !== undefined) {
      document.getElementById('host')?.attachShadow({ mode: 'open' }).append(b);
    }
    expect(oriel.pixels('t', 2)).toEqual({ ok: false, why: 'gone' });
    if (c !== undefined) {
      document.implementation.createHTMLDocument('').body.append(c);
    }
    expect(oriel.pixels('t', 3)).toEqual({ ok: false, why: 'gone' });
    expect(oriel.pixels('t', 4)).toMatchObject({ ok: true });
    expect(drawn.length).toBe(1);
  });

  it('answers gone for an <img> that shows another address than the listed one', () => {
    page(img('a'));
    const oriel = script();
    list(oriel);
    document.images[0]?.setAttribute('data-current', address('b'));
    expect(oriel.pixels('t', 1)).toEqual({ ok: false, why: 'gone' });
    // Listed again, it is the same element, and keeps its id: the new picture is drawn.
    expect(list(oriel).pictures).toMatchObject([{ id: 1, url: address('b') }]);
    expect(oriel.pixels('t', 1)).toMatchObject({ ok: true });
  });

  it('answers empty for a picture without pixels to give', () => {
    page(
      `${img('a')}${img('b')}${img('c')}${img('d')}${img('e')}<canvas width="400" height="400"></canvas>`,
    );
    const oriel = script();
    expect(list(oriel).pictures.length).toBe(6);
    const [a, b, c, d, e] = [...document.images];
    a?.setAttribute('data-loading', '');
    expect(oriel.pixels('t', 1)).toEqual({ ok: false, why: 'empty' });
    b?.setAttribute('data-w', '0');
    expect(oriel.pixels('t', 2)).toEqual({ ok: false, why: 'empty' });
    c?.setAttribute('data-broken', '');
    expect(oriel.pixels('t', 3)).toEqual({ ok: false, why: 'empty' });
    pngOf = () => 'data:,';
    expect(oriel.pixels('t', 4)).toEqual({ ok: false, why: 'empty' });
    pngOf = () => `data:image/png;base64,${'A'.repeat(PICTURE_LIMITS.dataLength)}`;
    expect(oriel.pixels('t', 4)).toEqual({ ok: false, why: 'empty' });
    pngOf = () => `data:image/png;base64,${'A'.repeat(PICTURE_LIMITS.dataLength - 22)}`;
    expect(oriel.pixels('t', 4)).toMatchObject({ ok: true });
    noContext = true;
    expect(oriel.pixels('t', 5)).toEqual({ ok: false, why: 'empty' });
    noContext = false;
    document.querySelector('canvas')?.setAttribute('width', '0');
    expect(oriel.pixels('t', 6)).toEqual({ ok: false, why: 'empty' });
    expect(e?.isConnected).toBe(true);
  });

  it('answers null for an id that is no id', () => {
    page(img('a'));
    const oriel = script();
    list(oriel);
    for (const id of ['1', 0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, null, {}]) {
      expect(oriel.pixels('t', id), String(id)).toBeNull();
    }
    expect(drawn).toEqual([]);
  });
});

describe('overlay', () => {
  it('puts one host after the picture, with its lines as text in an open shadow root', () => {
    page(
      `<p id="before">x</p>${img('a', 800, 1200, 'data-box="16,40,400,600"')}<p id="after">y</p>`,
    );
    const oriel = script();
    list(oriel);
    expect(
      oriel.overlay('t', {
        id: 1,
        width: 800,
        height: 1200,
        lang: 'en',
        lines: [line('Hello', 100, 300, 200, 120), line('<b>cat</b> & dog', 0, 0, 800, 1200)],
      }),
    ).toBe(true);
    const [host] = hosts();
    expect(hosts().length).toBe(1);
    expect(host?.previousElementSibling).toBe(document.images[0]);
    expect(host?.nextElementSibling?.id).toBe('after');
    expect(host?.localName).toBe('div');
    expect(host?.getAttribute(HOST_ATTRIBUTE)).toBe('1');
    expect(host?.getAttribute('style')).toBe(
      '--oriel-left: 16px; --oriel-top: 40px; --oriel-width: 400px; --oriel-height: 600px;',
    );
    const root = host?.shadowRoot;
    expect(root?.mode).toBe('open');
    expect(root?.adoptedStyleSheets.length).toBe(1);
    expect(root?.querySelector('style')).toBeNull();
    const group = root?.firstElementChild;
    expect(root?.children.length).toBe(1);
    expect(group?.getAttribute('role')).toBe('group');
    expect(group?.getAttribute('aria-label')).toBe(GROUP_NAME);
    expect(group?.getAttribute('lang')).toBe('en');
    expect(group?.getAttribute('dir')).toBe('ltr');
    const paragraphs = [...(group?.children ?? [])];
    expect(paragraphs.map((p) => p.localName)).toEqual(['p', 'p']);
    expect(paragraphs.map((p) => p.textContent)).toEqual(['Hello', '<b>cat</b> & dog']);
    expect(paragraphs[1]?.children.length).toBe(0);
    expect(paragraphs.map(placed)).toEqual([
      ['25%', '25%', '25%', '10%', 'max(25%, 12em)'],
      ['50%', '0%', '100%', '100%', 'max(100%, 12em)'],
    ]);
  });

  it('styles the host by one constructed stylesheet that keeps the page out and takes no pointer', () => {
    page(`${img('a')}${img('b')}`);
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1));
    oriel.overlay('t', shown(2));
    const [one, two] = hosts().map((host) => host.shadowRoot?.adoptedStyleSheets[0]);
    expect(one).toBeDefined();
    expect(one).toBe(two);
    const rules = [...(one?.cssRules ?? [])].map((rule) => rule.cssText).join('\n');
    expect(rules).toContain(':host');
    expect(rules).toContain('pointer-events: none !important');
    expect(rules).toContain('position: absolute !important');
    expect(rules).toContain('left: var(--oriel-left) !important');
    expect(rules).toMatch(/background(-color)?: canvas/i);
    expect(rules).toMatch(/color: canvastext/i);
    expect(SHEET).toContain('all: initial !important');
    expect(SHEET).toContain('border: 1px solid CanvasText');
  });

  it('goes after the <picture> an <img> is in', () => {
    page(`<picture><source srcset="/a.webp">${img('a')}</picture><p id="after">y</p>`);
    const oriel = script();
    list(oriel);
    expect(oriel.overlay('t', shown(1))).toBe(true);
    const [host] = hosts();
    expect(host?.previousElementSibling?.localName).toBe('picture');
    expect(host?.nextElementSibling?.id).toBe('after');
  });

  it('keeps each box inside the picture, and makes no group for no lines', () => {
    page(`${img('a')}${img('b')}`);
    const oriel = script();
    list(oriel);
    expect(oriel.overlay('t', shown(1, [line('out', -50, 1_300, 2_000, 40)]))).toBe(true);
    expect(placed(hosts()[0]?.shadowRoot?.querySelector('p'))).toEqual([
      '50%',
      '100%',
      '100%',
      '0%',
      'max(100%, 12em)',
    ]);
    expect(oriel.overlay('t', shown(2, []))).toBe(true);
    expect(hosts()[1]?.shadowRoot?.children.length).toBe(0);
  });

  it('replaces the first overlay of a picture with a second one', () => {
    page(img('a'));
    const oriel = script();
    list(oriel);
    expect(oriel.overlay('t', shown(1, [line('one')]))).toBe(true);
    expect(oriel.overlay('t', shown(1, [line('two'), line('three')]))).toBe(true);
    expect(hosts().map(texts)).toEqual([['two', 'three']]);
  });

  it('answers false for a picture it never listed, that has gone, or that shows another address', () => {
    page(`${img('a')}${img('b')}${img('c')}`);
    const oriel = script();
    list(oriel);
    const [a, b] = [...document.images];
    expect(oriel.overlay('t', shown(9))).toBe(false);
    a?.remove();
    expect(oriel.overlay('t', shown(1))).toBe(false);
    b?.setAttribute('data-current', address('z'));
    expect(oriel.overlay('t', shown(2))).toBe(false);
    expect(oriel.overlay('t', shown(3))).toBe(true);
    expect(hosts().length).toBe(1);
  });

  it('answers null for what is not a shown picture within its limits', () => {
    page(img('a'));
    const oriel = script();
    list(oriel);
    const good = shown(1);
    const lines = (count: number): ShownLine[] => Array.from({ length: count }, () => line('x'));
    for (const bad of [
      null,
      'shown',
      { ...good, id: '1' },
      { ...good, id: 0 },
      { ...good, width: 0 },
      { ...good, height: Number.POSITIVE_INFINITY },
      { ...good, width: 65_537 },
      { ...good, lang: '' },
      { ...good, lang: 'en US' },
      { ...good, lang: 'e' },
      { ...good, lang: `en-${'a'.repeat(40)}` },
      { ...good, lang: 'en-aaaaaaaa-aaaaaaaa-aaaaaaaa-aaaaaaaa' },
      { ...good, lines: 'Hello' },
      { ...good, lines: lines(PICTURE_LIMITS.lines + 1) },
      { ...good, lines: [line('x'.repeat(PICTURE_LIMITS.lineLength + 1))] },
      { ...good, lines: [{ ...line('x'), x: Number.NaN }] },
      { ...good, lines: [{ ...line('x'), h: '5' }] },
      { ...good, lines: [{ ...line('x'), text: 7 }] },
      { ...good, lines: [null] },
    ]) {
      expect(oriel.overlay('t', bad), JSON.stringify(bad)).toBeNull();
    }
    expect(hosts()).toEqual([]);
    expect(
      oriel.overlay('t', {
        ...good,
        lang: 'pt-BR',
        lines: [...lines(PICTURE_LIMITS.lines - 1), line('x'.repeat(PICTURE_LIMITS.lineLength))],
      }),
    ).toBe(true);
    expect(hosts()[0]?.shadowRoot?.firstElementChild?.getAttribute('lang')).toBe('pt-BR');
  });

  it(`holds ${PICTURE_LIMITS.overlays} overlays in a document at most`, () => {
    page(
      Array.from({ length: PICTURE_LIMITS.overlays + 1 }, (_, index) => img(`p${index}`)).join(''),
    );
    const oriel = script();
    const answers: boolean[] = [];
    for (let round = 0; round < 10; round += 1) {
      for (const picture of list(oriel).pictures) {
        answers.push(oriel.overlay('t', shown(picture.id)) === true);
      }
    }
    expect(answers.filter(Boolean).length).toBe(PICTURE_LIMITS.overlays);
    expect(hosts().length).toBe(PICTURE_LIMITS.overlays);
    // A second overlay for a shown picture still takes the first one's place.
    expect(oriel.overlay('t', shown(1, [line('again')]))).toBe(true);
    expect(hosts().length).toBe(PICTURE_LIMITS.overlays);
  });

  it('does not touch the text, and restore does not touch the overlays', () => {
    page(`<p>Hallo</p>${img('a')}`);
    const oriel = script();
    const collected = oriel.collect('t', 'de');
    list(oriel);
    expect(oriel.overlay('t', shown(1))).toBe(true);
    expect(collected?.units.length).toBe(1);
    expect(oriel.apply('t', [{ id: collected?.units[0]?.id, texts: ['Hello'] }])).toEqual({
      written: 1,
      lost: 0,
    });
    expect(oriel.restore('t')).toBe(true);
    expect(document.querySelector('p')?.textContent).toBe('Hallo');
    expect(hosts().map(texts)).toEqual([['Hello']]);
    expect(oriel.clear('t')).toBe(true);
    expect(oriel.apply('t', [])).toEqual({ written: 0, lost: 0 });
  });
});

describe('the observer', () => {
  it('is made at the first overlay, and watches each picture and what its box is measured from', () => {
    page(`<div data-container>${img('a')}${img('b')}</div>${img('c')}`);
    const oriel = script();
    list(oriel);
    expect(watch.made).toBe(0);
    oriel.overlay('t', shown(1));
    oriel.overlay('t', shown(2));
    oriel.overlay('t', shown(3));
    expect(watch.made).toBe(1);
    const [a, b, c] = [...document.images];
    expect([...watch.observed]).toEqual([
      a,
      document.querySelector('[data-container]'),
      b,
      c,
      document.documentElement,
    ]);
  });

  it('keeps a host over its picture’s box and after it', () => {
    page(
      `<div id="one">${img('a', 800, 1200, 'data-box="0,0,400,600"')}</div><div id="two"></div>`,
    );
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1));
    const [picture] = [...document.images];
    const [host] = hosts();
    picture?.setAttribute('data-box', '10,700,200,300');
    if (picture !== undefined) {
      document.getElementById('two')?.append(picture);
    }
    watch.fire();
    expect(host?.isConnected).toBe(true);
    expect(host?.previousElementSibling).toBe(picture);
    expect(host?.parentElement?.id).toBe('two');
    expect(host?.style.getPropertyValue('--oriel-top')).toBe('700px');
    expect(host?.style.getPropertyValue('--oriel-width')).toBe('200px');
  });

  it('removes a host whose picture has gone or shows another address, and then stops', () => {
    page(`${img('a')}${img('b')}`);
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1));
    oriel.overlay('t', shown(2));
    const [a, b] = [...document.images];
    a?.remove();
    watch.fire();
    expect(hosts().map((host) => host.getAttribute(HOST_ATTRIBUTE))).toEqual(['2']);
    expect(watch.observed.has(a as Element)).toBe(false);
    expect(watch.disconnected).toBe(0);
    b?.setAttribute('data-current', address('z'));
    watch.fire();
    expect(hosts()).toEqual([]);
    expect(watch.disconnected).toBe(1);
    expect(watch.observed.size).toBe(0);
    // Listed again, the picture that shows another address may have an overlay again.
    expect(list(oriel).pictures.map((picture) => picture.id)).toEqual([2]);
    expect(oriel.overlay('t', shown(2))).toBe(true);
    expect(watch.made).toBe(2);
  });

  it('forgets a host the page took away, and lists its picture again', () => {
    page(img('a'));
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1));
    hosts()[0]?.remove();
    expect(list(oriel).pictures.map((picture) => picture.id)).toEqual([1]);
    expect(watch.disconnected).toBe(1);
  });

  it('never throws into the page from its call', () => {
    page(img('a'));
    let fail = false;
    const failing: PictureLayout = {
      ...pictureLayout,
      offsetBox(element) {
        if (fail) {
          throw new Error('layout');
        }
        return pictureLayout.offsetBox(element);
      },
    };
    const oriel = script(failing);
    list(oriel);
    oriel.overlay('t', shown(1));
    fail = true;
    expect(() => watch.fire()).not.toThrow();
  });
});

/**
 * Records the listeners added to each element and not removed since, by their event's name, and answers a
 * way to read them. It wraps the DOM's own methods, which still do their work.
 */
function trackListeners(): (element: EventTarget | null | undefined) => string[] {
  type Listening = {
    addEventListener(type: string, listener: unknown, options?: unknown): void;
  } & {
    removeEventListener(type: string, listener: unknown, options?: unknown): void;
  };
  const target = Object.getPrototypeOf(Node.prototype) as Listening;
  const live = new Map<unknown, { type: string; listener: unknown }[]>();
  const add = target.addEventListener;
  const drop = target.removeEventListener;
  vi.spyOn(target, 'addEventListener').mockImplementation(function (
    this: unknown,
    type: string,
    listener: unknown,
    options?: unknown,
  ) {
    live.set(this, [...(live.get(this) ?? []), { type, listener }]);
    add.call(this as Listening, type, listener, options);
  });
  vi.spyOn(target, 'removeEventListener').mockImplementation(function (
    this: unknown,
    type: string,
    listener: unknown,
    options?: unknown,
  ) {
    const left = (live.get(this) ?? []).filter(
      (entry) => entry.type !== type || entry.listener !== listener,
    );
    live.set(this, left);
    drop.call(this as Listening, type, listener, options);
  });
  return (element) => (live.get(element) ?? []).map((entry) => entry.type).sort();
}

describe('an <img> that loads another picture', () => {
  it('loses its host at once, and is listed again as a picture not gone through', () => {
    const listeners = trackListeners();
    page(img('a'));
    const oriel = script();
    list(oriel);
    expect(oriel.pixels('t', 1)).toMatchObject({ ok: true });
    expect(oriel.overlay('t', shown(1))).toBe(true);
    const [picture] = [...document.images];
    expect(listeners(picture)).toEqual(['error', 'load']);
    picture?.setAttribute('data-current', address('b'));
    picture?.dispatchEvent(new Event('load'));
    expect(hosts()).toEqual([]);
    expect(listeners(picture)).toEqual([]);
    expect(watch.disconnected).toBe(1);
    expect(list(oriel).pictures).toMatchObject([{ id: 1, url: address('b') }]);
  });

  it('loses its host when loading another picture fails too', () => {
    page(img('a'));
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1));
    document.images[0]?.setAttribute('data-current', address('b'));
    document.images[0]?.dispatchEvent(new Event('error'));
    expect(hosts()).toEqual([]);
  });

  it('keeps its host on a load of the same picture; a canvas gets no listener', () => {
    const listeners = trackListeners();
    page(`${img('a')}<canvas width="400" height="400"></canvas>`);
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1));
    oriel.overlay('t', shown(2));
    document.images[0]?.dispatchEvent(new Event('load'));
    document.images[0]?.dispatchEvent(new Event('error'));
    expect(hosts().length).toBe(2);
    expect(listeners(document.images[0])).toEqual(['error', 'load']);
    expect(listeners(document.querySelector('canvas'))).toEqual([]);
  });

  it('adds its listeners once for a second overlay of the same picture', () => {
    const listeners = trackListeners();
    page(img('a'));
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1, [line('one')]));
    oriel.overlay('t', shown(1, [line('two')]));
    expect(listeners(document.images[0])).toEqual(['error', 'load']);
  });

  it('takes its listeners away with clear, and with a host that goes for another reason', () => {
    const listeners = trackListeners();
    page(`${img('a')}${img('b')}`);
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1));
    oriel.overlay('t', shown(2));
    const [a, b] = [...document.images];
    a?.remove();
    watch.fire();
    expect(listeners(a)).toEqual([]);
    expect(listeners(b)).toEqual(['error', 'load']);
    expect(oriel.clear('t')).toBe(true);
    expect(listeners(b)).toEqual([]);
    // A later load of another picture finds nothing of the script's.
    b?.setAttribute('data-current', address('z'));
    b?.dispatchEvent(new Event('load'));
    expect(hosts()).toEqual([]);
  });

  it('never throws into the page from its listener', () => {
    page(img('a'));
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1));
    const [host] = hosts();
    if (host !== undefined) {
      host.remove = () => {
        throw new Error('remove');
      };
    }
    const errors: unknown[] = [];
    const caught = (event: Event): void => {
      errors.push(event);
      event.preventDefault();
    };
    window.addEventListener('error', caught);
    document.images[0]?.setAttribute('data-current', address('b'));
    document.images[0]?.dispatchEvent(new Event('load'));
    window.removeEventListener('error', caught);
    expect(errors).toEqual([]);
  });
});

describe('clear', () => {
  it('removes every host and stops the observer, and the pictures keep their ids', () => {
    page(`${img('a')}${img('b')}<p>Hallo</p>`);
    const oriel = script();
    const ids = list(oriel).pictures.map((picture: Picture) => picture.id);
    oriel.overlay('t', shown(1));
    oriel.overlay('t', shown(2));
    expect(hosts().length).toBe(2);
    expect(oriel.clear('t')).toBe(true);
    expect(hosts()).toEqual([]);
    expect(watch.disconnected).toBe(1);
    expect(watch.observed.size).toBe(0);
    expect(document.body.innerHTML).toBe(`${img('a')}${img('b')}<p>Hallo</p>`.replace(/ >/g, '>'));
    expect(list(oriel).pictures.map((picture) => picture.id)).toEqual(ids);
    expect(oriel.clear('t')).toBe(true);
  });

  it('answers what the pixels of a listed picture are after a clear', () => {
    page(img('a'));
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1));
    oriel.clear('t');
    const answer: Pixels | null = oriel.pixels('t', 1);
    expect(answer).toMatchObject({ ok: true, width: 800, height: 1200 });
  });
});
