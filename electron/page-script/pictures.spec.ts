// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Layout, MakeWatch, PictureLayout, Placement } from './layout';
import {
  PICTURE_LIMITS,
  type Picture,
  type PictureList,
  type Pixels,
  type Shown,
  type ShownLine,
} from './picture-shapes';
import {
  BOX_GAP,
  type Box,
  GROUP_NAME,
  HIDDEN_ATTRIBUTE,
  HOST_ATTRIBUTE,
  LOOKS_A_CALL,
  NO_HOST_IN,
  SHEET,
  settleBoxes,
} from './pictures';
import { createPageScript, type PageScript } from './script';

/** Numbers written in an attribute, split by `by`. */
const numbers = (element: Element | null, name: string, fallback: string, by: string): number[] =>
  (element?.getAttribute(name) ?? fallback).split(by).map(Number);

/**
 * jsdom loads no picture and has no layout, no canvas and no observer. An `<img>` here is complete unless it
 * has `data-loading`, its own pixels are `data-w` by `data-h`, and `currentSrc` is `data-current` or else its
 * `src`. Every element is shown at 300 by 300 unless `data-shown` says otherwise (`0x0`: it has no box), and
 * shown unless it or an ancestor has `hidden` or `data-unseen`. A picture's box on the screen is `data-box`
 * (left, top, width, height). A host is placed in the nearest `data-container` around it, or else the root,
 * whose origin on the screen is its `data-origin` (left, top); one that is hidden, or inside `data-unplaced`,
 * has no box and no place.
 */
const pictureLayout: PictureLayout = {
  isShown: (element) => element.closest('[hidden], [data-unseen]') === null,
  shownSize(element) {
    const [width = 0, height = 0] = numbers(element, 'data-shown', '300x300', 'x');
    return { width, height };
  },
  placeOver(element, host): Placement | null {
    if (host.hasAttribute(HIDDEN_ATTRIBUTE) || host.closest('[data-unplaced]') !== null) {
      return null;
    }
    const container = host.parentElement?.closest('[data-container]') ?? document.documentElement;
    const [x = 0, y = 0] = numbers(container, 'data-origin', '0,0', ',');
    const [left = 0, top = 0, width = 0, height = 0] = numbers(
      element,
      'data-box',
      '0,0,300,300',
      ',',
    );
    return { left: left - x, top: top - y, width, height, container };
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

/** The same `<img>`, made by the DOM's own calls, for parents the parser puts none in. */
function imgElement(name: string): HTMLImageElement {
  const made = document.createElement('img');
  made.src = `/${name}.png`;
  made.dataset['w'] = '800';
  made.dataset['h'] = '1200';
  return made;
}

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
        `<svg><foreignObject>${img('svg')}<div>${img('svgdeep')}</div></foreignObject></svg>` +
        `<math><mtext><div>${img('math')}</div></mtext></math>` +
        img('plain'),
    );
    expect(document.images.length).toBe(14);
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

  it('leaves out a picture whose host could not go after it, in a parent that draws nothing', () => {
    page(img('a'));
    for (const name of NO_HOST_IN) {
      const parent = document.createElement(name);
      parent.append(imgElement(name));
      document.body.append(parent);
    }
    const foreign = document.createElementNS('urn:oriel:test', 'box');
    foreign.append(imgElement('foreign'));
    const picture = document.createElement('picture');
    picture.append(imgElement('inpicture'));
    const video = document.createElement('video');
    video.append(picture);
    document.body.append(foreign, video);
    expect(document.images.length).toBe(NO_HOST_IN.size + 3);
    expect(names(list(script()))).toEqual(['a']);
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

  it('lists again a canvas gone through or with an overlay, after the others, and more counts none', () => {
    const canvas = '<canvas width="800" height="600"></canvas>';
    page(`${canvas}${img('a')}${canvas}${img('b')}${canvas}`);
    const oriel = script();
    expect(names(list(oriel))).toEqual(['canvas', 'a', 'canvas', 'b', 'canvas']);
    expect(oriel.pixels('t', 1)).toMatchObject({ ok: true });
    expect(oriel.overlay('t', shown(3))).toBe(true);
    expect(oriel.pixels('t', 2)).toMatchObject({ ok: true });
    // The <img> gone through is not listed again; the canvases are, in document order after the others.
    expect(list(oriel)).toMatchObject({
      pictures: [{ id: 4 }, { id: 5 }, { id: 1 }, { id: 3 }],
      more: false,
    });
    expect(oriel.pixels('t', 4)).toMatchObject({ ok: true });
    expect(oriel.pixels('t', 5)).toMatchObject({ ok: true });
    expect(list(oriel)).toMatchObject({ pictures: [{ id: 1 }, { id: 3 }, { id: 5 }], more: false });
    expect(oriel.clear('t')).toBe(true);
    expect(list(oriel).pictures.map((picture) => picture.id)).toEqual([1, 2, 3, 4, 5]);
  });

  it('lists canvases again only in the room the others leave, and looks at no more than fit', () => {
    const canvases = (count: number): string =>
      '<canvas width="800" height="600"></canvas>'.repeat(count);
    page(`${canvases(1)}${Array.from({ length: 24 }, (_, index) => img(`p${index}`)).join('')}`);
    const oriel = script();
    expect(list(oriel).more).toBe(true);
    oriel.pixels('t', 1);
    const full = list(oriel);
    expect(names(full)).toEqual(Array.from({ length: 24 }, (_, index) => `p${index}`));
    expect(full.more).toBe(false);
    for (const picture of full.pictures) {
      oriel.pixels('t', picture.id);
    }
    expect(names(list(oriel))).toEqual(['canvas']);

    page(canvases(PICTURE_LIMITS.aCall + 6));
    let looked = 0;
    const counting: PictureLayout = {
      ...pictureLayout,
      shownSize(element) {
        looked += 1;
        return pictureLayout.shownSize(element);
      },
    };
    const many = script(counting);
    const ids = (answer: PictureList): number[] => answer.pictures.map((picture) => picture.id);
    const from = (first: number, count: number): number[] =>
      Array.from({ length: count }, (_, index) => first + index);
    const first = list(many);
    expect(ids(first)).toEqual(from(1, 24));
    expect(first.more).toBe(true);
    for (const id of ids(first)) {
      many.pixels('t', id);
    }
    const second = list(many);
    expect(ids(second)).toEqual([...from(25, 6), ...from(1, 18)]);
    expect(second.more).toBe(false);
    for (const id of from(25, 6)) {
      many.pixels('t', id);
    }
    // Thirty canvases were read: the first 24 fill the list, and the walk asks nothing of the other six.
    looked = 0;
    const third = list(many);
    expect(ids(third)).toEqual(from(1, 24));
    expect(third.more).toBe(false);
    expect(looked).toBe(24);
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

  it('takes away the overlay of a picture it reads anew, an <img>’s or a canvas’s, then stops', () => {
    page(`${img('a')}<canvas width="800" height="600"></canvas>`);
    const oriel = script();
    list(oriel);
    expect(oriel.overlay('t', shown(1))).toBe(true);
    expect(oriel.overlay('t', shown(2))).toBe(true);
    expect(oriel.pixels('t', 1)).toMatchObject({ ok: true });
    expect(hosts().map((host) => host.getAttribute(HOST_ATTRIBUTE))).toEqual(['2']);
    expect(watch.disconnected).toBe(0);
    expect(oriel.pixels('t', 2)).toMatchObject({ ok: true });
    expect(hosts()).toEqual([]);
    expect(watch.disconnected).toBe(1);
    // New lines bring a new overlay.
    expect(oriel.overlay('t', shown(2, [line('again')]))).toBe(true);
    expect(hosts().map(texts)).toEqual([['again']]);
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
    expect(host?.hasAttribute(HIDDEN_ATTRIBUTE)).toBe(false);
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
    // Centred on its region both ways, at least as wide as it, as tall as its text: no height of its own.
    expect(paragraphs.map(placed)).toEqual([
      ['25%', '30%', '25%', '', 'max(25%, 8em)'],
      ['50%', '50%', '100%', '', 'max(100%, 8em)'],
    ]);
    // jsdom lays nothing out, so the lines are not moved.
    expect(paragraphs.map((p) => (p as HTMLElement).style.length)).toEqual([4, 4]);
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
    // The page's colour scheme, which `all: initial` would set to `normal`.
    expect(SHEET).toContain('color-scheme: inherit !important');
    expect(SHEET).not.toContain('light dark');
    // Centred by half its size, and moved by the settling's two properties.
    expect(SHEET).toContain(
      'translate: calc(var(--oriel-x, 0px) - 50%) calc(var(--oriel-y, 0px) - 50%)',
    );
    expect(SHEET).not.toMatch(/min-height|overflow:\s*(hidden|clip)/);
  });

  it('puts a host in hidden, and shows it once it is placed', () => {
    page(img('a'));
    const oriel = script();
    list(oriel);
    const seen = new MutationObserver(() => undefined);
    seen.observe(document.body, { subtree: true, attributes: true, attributeOldValue: true });
    expect(oriel.overlay('t', shown(1))).toBe(true);
    const changes = seen
      .takeRecords()
      .filter((record) => record.attributeName === HIDDEN_ATTRIBUTE)
      .map((record) => record.oldValue);
    seen.disconnect();
    expect(changes).toEqual(['']);
    expect(hosts()[0]?.hasAttribute(HIDDEN_ATTRIBUTE)).toBe(false);
  });

  it('hides the host of a picture that is not shown, or of a host that finds no place', () => {
    page(`${img('a')}<div data-unplaced>${img('b')}</div>`);
    const oriel = script();
    list(oriel);
    document.images[0]?.setAttribute('data-unseen', '');
    expect(oriel.overlay('t', shown(1))).toBe(true);
    expect(oriel.overlay('t', shown(2))).toBe(true);
    expect(hosts().map((host) => host.hasAttribute(HIDDEN_ATTRIBUTE))).toEqual([true, true]);
    const rules = [...(hosts()[0]?.shadowRoot?.adoptedStyleSheets[0]?.cssRules ?? [])];
    expect(rules.map((rule) => rule.cssText)).toContain(
      `:host([${HIDDEN_ATTRIBUTE}]) { display: none !important; }`,
    );
  });

  it('places the host in its own block, not in the one its picture’s offsets are measured from', () => {
    page(
      `<div id="outer" data-container data-origin="10,20"><picture data-container data-origin="100,100">${img(
        'a',
        800,
        1200,
        'data-box="150,170,400,600"',
      )}</picture></div>`,
    );
    const oriel = script();
    list(oriel);
    expect(oriel.overlay('t', shown(1))).toBe(true);
    const [host] = hosts();
    expect(host?.parentElement?.id).toBe('outer');
    expect(host?.getAttribute('style')).toBe(
      '--oriel-left: 140px; --oriel-top: 150px; --oriel-width: 400px; --oriel-height: 600px;',
    );
    expect([...watch.observed]).toEqual([document.images[0], document.getElementById('outer')]);
  });

  it('answers false, and puts nothing in, where its picture is no longer drawn', () => {
    page(`${img('a')}${img('b')}${img('c')}`);
    const oriel = script();
    list(oriel);
    const [a, b] = [...document.images];
    const waiting = document.createElement('script');
    waiting.type = 'text/plain';
    document.body.append(waiting);
    if (a !== undefined) {
      waiting.append(a);
    }
    b?.setAttribute('data-shown', '0x0');
    expect(oriel.overlay('t', shown(1))).toBe(false);
    expect(oriel.overlay('t', shown(2))).toBe(false);
    expect([...waiting.childNodes]).toEqual([a]);
    expect(hosts()).toEqual([]);
    expect(oriel.overlay('t', shown(3))).toBe(true);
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
      '',
      'max(100%, 8em)',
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

  it('hides a host while its picture has no box, and shows it over the box when it is back', () => {
    page(img('a', 800, 1200, 'data-box="0,0,400,600"'));
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1));
    const [picture] = [...document.images];
    const [host] = hosts();
    picture?.setAttribute('data-shown', '0x0');
    picture?.setAttribute('data-box', '0,0,0,0');
    watch.fire();
    expect(host?.isConnected).toBe(true);
    expect(host?.hasAttribute(HIDDEN_ATTRIBUTE)).toBe(true);
    // Hidden, it keeps the place it had: its lines never gather at a corner.
    expect(host?.style.getPropertyValue('--oriel-width')).toBe('400px');
    picture?.removeAttribute('data-shown');
    picture?.setAttribute('data-box', '30,40,200,300');
    watch.fire();
    expect(host?.hasAttribute(HIDDEN_ATTRIBUTE)).toBe(false);
    expect(host?.style.getPropertyValue('--oriel-left')).toBe('30px');
    expect(host?.style.getPropertyValue('--oriel-width')).toBe('200px');
    // A box with no width, or no height, is no box either.
    for (const size of ['300x0', '0x300']) {
      picture?.setAttribute('data-shown', size);
      watch.fire();
      expect(host?.hasAttribute(HIDDEN_ATTRIBUTE), size).toBe(true);
      picture?.removeAttribute('data-shown');
      watch.fire();
      expect(host?.hasAttribute(HIDDEN_ATTRIBUTE), size).toBe(false);
    }
  });

  it('hides the host of a picture made invisible or transparent at each call and each change', () => {
    page(`${img('a')}${img('b')}${img('c')}`);
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1));
    const [a] = [...document.images];
    const [host] = hosts();
    const hidden = (): boolean | undefined => host?.hasAttribute(HIDDEN_ATTRIBUTE);
    a?.setAttribute('data-unseen', '');
    list(oriel);
    expect(hidden()).toBe(true);
    a?.removeAttribute('data-unseen');
    oriel.pixels('t', 2);
    expect(hidden()).toBe(false);
    a?.setAttribute('data-unseen', '');
    oriel.overlay('t', shown(3));
    expect(hidden()).toBe(true);
    a?.removeAttribute('data-unseen');
    watch.fire();
    expect(hidden()).toBe(false);
  });

  it('never puts a host into a <script>: a picture moved there loses its host, and is read again', () => {
    page(`${img('a')}<p>y</p>`);
    const oriel = script();
    list(oriel);
    expect(oriel.pixels('t', 1)).toMatchObject({ ok: true });
    expect(oriel.overlay('t', shown(1))).toBe(true);
    const waiting = document.createElement('script');
    waiting.type = 'text/plain';
    waiting.textContent = 'document.title = "ran"';
    document.body.append(waiting);
    const [picture] = [...document.images];
    if (picture !== undefined) {
      waiting.append(picture);
    }
    waiting.type = 'text/javascript';
    watch.fire();
    expect(hosts()).toEqual([]);
    expect([...waiting.childNodes].map((node) => node.nodeName)).toEqual(['#text', 'IMG']);
    expect(watch.disconnected).toBe(1);
    // Where it is drawn again, it counts as not gone through.
    if (picture !== undefined) {
      document.body.prepend(picture);
    }
    expect(list(oriel).pictures.map((listed) => listed.id)).toEqual([1]);
  });

  it('never follows a picture into a parent that draws nothing, of HTML’s or of another namespace', () => {
    const parents = [
      ...[...NO_HOST_IN].map((name) => (): Element => document.createElement(name)),
      (): Element => document.createElementNS('urn:oriel:test', 'box'),
      (): Element => document.createElementNS('http://www.w3.org/2000/svg', 'g'),
    ];
    for (const make of parents) {
      page(img('a'));
      const oriel = script();
      list(oriel);
      expect(oriel.overlay('t', shown(1))).toBe(true);
      const parent = make();
      document.body.append(parent);
      const [picture] = [...document.images];
      if (picture !== undefined) {
        parent.append(picture);
      }
      list(oriel);
      expect(hosts(), parent.localName).toEqual([]);
      expect([...parent.childNodes], parent.localName).toEqual([picture]);
    }
  });

  it('does not follow a picture moved to where it has no box, which is read again once it has', () => {
    page(`${img('a')}<div id="two"></div>`);
    const oriel = script();
    list(oriel);
    oriel.pixels('t', 1);
    oriel.overlay('t', shown(1));
    const [picture] = [...document.images];
    const two = document.getElementById('two');
    picture?.setAttribute('data-shown', '0x0');
    if (picture !== undefined) {
      two?.append(picture);
    }
    watch.fire();
    expect(hosts()).toEqual([]);
    expect([...(two?.childNodes ?? [])]).toEqual([picture]);
    picture?.removeAttribute('data-shown');
    expect(list(oriel).pictures.map((listed) => listed.id)).toEqual([1]);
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
      placeOver(element, host) {
        if (fail) {
          throw new Error('layout');
        }
        return pictureLayout.placeOver(element, host);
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

describe('settleBoxes', () => {
  const picture: Box = { left: 0, top: 0, width: 400, height: 600 };
  const box = (left: number, top: number, width = 100, height = 40): Box => ({
    left,
    top,
    width,
    height,
  });
  const still = { x: 0, y: 0 };

  it('moves nothing when no two boxes meet and each lies inside the picture', () => {
    expect(settleBoxes([box(10, 10), box(200, 10), box(10, 100), box(110, 50)], picture)).toEqual([
      still,
      still,
      still,
      still,
    ]);
    // Boxes that only touch do not meet, one above the other or side by side, either way round.
    expect(settleBoxes([box(10, 10), box(10, 50), box(110, 10)], picture)).toEqual([
      still,
      still,
      still,
    ]);
    expect(settleBoxes([box(110, 10), box(10, 20)], picture)).toEqual([still, still]);
  });

  it('moves the second of two boxes that meet below the first, a gap away', () => {
    expect(BOX_GAP).toBe(2);
    expect(settleBoxes([box(10, 10), box(50, 30)], picture)).toEqual([still, { x: 0, y: 22 }]);
  });

  it('moves each box of a chain of three below all those it meets', () => {
    expect(settleBoxes([box(10, 10), box(20, 20), box(30, 30)], picture)).toEqual([
      still,
      { x: 0, y: 32 },
      { x: 0, y: 64 },
    ]);
  });

  it('settles the boxes in the order of their tops, whatever order they were given in', () => {
    expect(settleBoxes([box(10, 30), box(20, 10)], picture)).toEqual([{ x: 0, y: 22 }, still]);
    // Equal tops: the left one first.
    expect(settleBoxes([box(60, 10), box(10, 10)], picture)).toEqual([{ x: 0, y: 42 }, still]);
  });

  it('moves a box above the one it meets when below would leave the picture and above does not', () => {
    expect(settleBoxes([box(10, 540), box(20, 550)], picture)).toEqual([still, { x: 0, y: -52 }]);
  });

  it('moves a box past the bottom only when above would leave the picture too', () => {
    const small: Box = { left: 0, top: 0, width: 400, height: 100 };
    expect(settleBoxes([box(0, 0, 100, 60), box(0, 30, 100, 60)], small)).toEqual([
      still,
      { x: 0, y: 32 },
    ]);
  });

  it('moves a box that runs past a side or an edge inside, when it fits there', () => {
    expect(settleBoxes([box(-30, 10)], picture)).toEqual([{ x: 30, y: 0 }]);
    expect(settleBoxes([box(350, 100)], picture)).toEqual([{ x: -50, y: 0 }]);
    expect(settleBoxes([box(150, -20)], picture)).toEqual([{ x: 0, y: 20 }]);
    expect(settleBoxes([box(150, 580)], picture)).toEqual([{ x: 0, y: -20 }]);
    // Wider or taller than the picture: left where it is that way.
    expect(settleBoxes([box(-50, 200, 500)], picture)).toEqual([still]);
    expect(settleBoxes([box(-10, -5, 50, 700)], picture)).toEqual([{ x: 10, y: 0 }]);
  });

  it('measures against the picture’s own box, wherever it lies', () => {
    const away: Box = { left: 100, top: 200, width: 400, height: 600 };
    expect(settleBoxes([box(50, 150), box(120, 210)], away)).toEqual([
      { x: 50, y: 50 },
      { x: 0, y: 32 },
    ]);
    // Its bottom is at 800: below still fits there.
    expect(settleBoxes([box(150, 640), box(160, 650)], away)).toEqual([still, { x: 0, y: 32 }]);
  });

  it('moves nothing for a box with no area, as jsdom lays out every one, or in a picture with none', () => {
    const empty = box(0, 0, 0, 0);
    expect(
      settleBoxes([empty, empty, box(10, 10, Number.NaN, 40), box(Number.NaN, 10)], picture),
    ).toEqual([still, still, still, still]);
    for (const none of [box(0, 0, 0, 0), box(0, 0, 0, 600), box(0, 0, 400, 0)]) {
      expect(settleBoxes([box(10, 10), box(10, 10)], none)).toEqual([still, still]);
    }
    // An empty box takes no room from the others.
    expect(settleBoxes([box(10, 10), box(10, 10, 0, 0), box(10, 10)], picture)).toEqual([
      still,
      still,
      { x: 0, y: 42 },
    ]);
    expect(settleBoxes([], picture)).toEqual([]);
  });
});

describe('the lines’ boxes in a laid-out page', () => {
  /**
   * A stand-in layout: each host is 400 by 600, each line laid out where `boxes` says by its text (its
   * centre, as the sheet places it, and its size), everything else empty. Each read of a line's box and each
   * shift written is logged in order.
   */
  function laidOut(boxes: Map<string, readonly [number, number, number, number]>): string[] {
    const events: string[] = [];
    const fields = ['offsetLeft', 'offsetTop', 'offsetWidth', 'offsetHeight'] as const;
    fields.forEach((field, index) => {
      vi.spyOn(HTMLElement.prototype, field, 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        if (this.hasAttribute(HOST_ATTRIBUTE)) {
          return [0, 0, 400, 600][index] ?? 0;
        }
        const box = this.localName === 'p' ? boxes.get(this.textContent ?? '') : undefined;
        if (box === undefined) {
          return 0;
        }
        events.push(`read ${this.textContent ?? ''}`);
        return box[index];
      });
    });
    const setProperty = CSSStyleDeclaration.prototype.setProperty;
    const removeProperty = CSSStyleDeclaration.prototype.removeProperty;
    vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty').mockImplementation(function (
      this: CSSStyleDeclaration,
      name: string,
      value: string | null,
      priority?: string,
    ) {
      if (name === '--oriel-x' || name === '--oriel-y') {
        events.push(`write ${name} ${value ?? ''}`);
      }
      setProperty.call(this, name, value, priority);
    });
    vi.spyOn(CSSStyleDeclaration.prototype, 'removeProperty').mockImplementation(function (
      this: CSSStyleDeclaration,
      name: string,
    ) {
      if (name === '--oriel-x' || name === '--oriel-y') {
        events.push(`remove ${name}`);
      }
      return removeProperty.call(this, name);
    });
    return events;
  }

  const shifts = (host: HTMLElement | undefined): string[][] =>
    [...(host?.shadowRoot?.querySelectorAll('p') ?? [])].map((p) => [
      p.style.getPropertyValue('--oriel-x'),
      p.style.getPropertyValue('--oriel-y'),
    ]);

  it('moves apart the lines that would cover each other, and into the picture’s sides', () => {
    // Centres and sizes: `one` and `two` meet, `side` runs past the left edge, `free` meets nothing.
    const boxes = new Map([
      ['one', [100, 100, 100, 40]],
      ['two', [120, 110, 100, 40]],
      ['side', [20, 300, 100, 40]],
      ['free', [300, 500, 100, 40]],
      // Laid out by their centres: these two only touch.
      ['tall', [300, 100, 60, 100]],
      ['short', [300, 160, 60, 20]],
    ] as const);
    laidOut(boxes);
    page(`${img('a')}`);
    const oriel = script();
    list(oriel);
    expect(
      oriel.overlay(
        't',
        shown(
          1,
          ['two', 'one', 'side', 'free', 'tall', 'short'].map((text) => line(text)),
        ),
      ),
    ).toBe(true);
    expect(shifts(hosts()[0])).toEqual([
      ['', '32px'],
      ['', ''],
      ['30px', ''],
      ['', ''],
      ['', ''],
      ['', ''],
    ]);
  });

  it('reads every line of every shown host before it writes any shift, and settles again on a change', () => {
    const boxes = new Map<string, readonly [number, number, number, number]>([
      ['a1', [100, 100, 100, 40]],
      ['a2', [100, 110, 100, 40]],
      ['b1', [100, 100, 100, 40]],
      ['b2', [100, 110, 100, 40]],
    ]);
    const events = laidOut(boxes);
    page(`${img('a')}${img('b')}`);
    const oriel = script();
    list(oriel);
    oriel.overlay('t', shown(1, [line('a1'), line('a2')]));
    oriel.overlay('t', shown(2, [line('b1'), line('b2')]));
    events.length = 0;
    // The page moves `b2` away from `b1`, and the observer settles both hosts again.
    boxes.set('b2', [300, 400, 100, 40]);
    watch.fire();
    // Four fields of each line, every one before the first write.
    const firstWrite = events.findIndex((event) => !event.startsWith('read'));
    expect(events.slice(0, firstWrite).sort()).toEqual(
      ['a1', 'a2', 'b1', 'b2'].flatMap((name) => Array.from({ length: 4 }, () => `read ${name}`)),
    );
    expect(events.slice(firstWrite)).toEqual(['remove --oriel-y']);
    expect(hosts().map(shifts)).toEqual([
      [
        ['', ''],
        ['', '32px'],
      ],
      [
        ['', ''],
        ['', ''],
      ],
    ]);
  });
});
