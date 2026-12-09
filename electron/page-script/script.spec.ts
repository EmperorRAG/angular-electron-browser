// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { Layout } from './layout';
import { PAGE_LIMITS, type Collected, type Part, type Unit } from './page-shapes';
import { BUDGET, createPageScript, TEXT_LENGTH, type Budget, type PageScript } from './script';

/** jsdom has no layout: blocks by tag, or by an inline `display`; hidden by `hidden` or `display: none`. */
const BLOCKS = new Set([
  'html',
  'body',
  'div',
  'p',
  'h1',
  'h2',
  'ul',
  'ol',
  'li',
  'section',
  'pre',
  'table',
  'tr',
  'td',
  'form',
]);
const testLayout: Layout = {
  isBlock(element) {
    const display = (element as HTMLElement).style?.display ?? '';
    return display === '' ? BLOCKS.has(element.localName) : !display.startsWith('inline');
  },
  isShown(element) {
    const html = element as HTMLElement;
    return !html.hidden && html.style?.display !== 'none';
  },
};

let clock = 0;
const script = (budget?: Budget, layout: Layout = testLayout): PageScript =>
  createPageScript({ document, layout, now: () => clock, budget });

const page = (body: string, lang: string | null = 'de'): void => {
  document.documentElement.innerHTML = `<head></head><body>${body}</body>`;
  if (lang === null) {
    document.documentElement.removeAttribute('lang');
  } else {
    document.documentElement.setAttribute('lang', lang);
  }
};

const texts = (unit: Unit): string[] =>
  unit.parts.filter((part): part is string => typeof part === 'string');

/** Every unit until `done`, with a limit on the calls. */
function collectAll(
  oriel: PageScript,
  token = 't',
  from = 'de',
): { units: Unit[]; last: Collected } {
  const units: Unit[] = [];
  for (let call = 0; call < 500; call += 1) {
    const answer = oriel.collect(token, from);
    if (answer === null) {
      throw new Error('collect answered null');
    }
    units.push(...answer.units);
    if (answer.done) {
      return { units, last: answer };
    }
  }
  throw new Error('collect never finished');
}

/** Writes each unit's texts in upper case. */
const shout = (unit: Unit) => ({
  id: unit.id,
  texts: texts(unit).map((text) => text.toUpperCase()),
});

const FIXTURE = `
  <h1>Hallo Welt</h1>
  <p>Das ist ein Haus.</p>
  <p>Die <a href="/x">Katze</a> ist klein.</p>
  <form><input value="Feld"><textarea>Text</textarea><select><option>Wahl</option></select></form>
  <p>Nimm <code>npm</code> heute.</p>
  <p translate="no">Markenname</p>
  <p hidden>Versteckt</p>
  <p style="display: none">Auch versteckt</p>
  <script>var x = "Skript";</script>
  <div contenteditable="true">Editierbar</div>
  <p class="notranslate">Nicht</p>
  <p lang="fr">Bonjour</p>
  <p lang="de-AT">Servus</p>`;

beforeEach(() => {
  clock = 0;
});

describe('probe', () => {
  it('takes the first token, and answers null to any other ever after', () => {
    page('<p>Hallo</p>');
    const oriel = script();
    expect(oriel.probe('a')).toEqual({ fresh: true, lang: 'de', sample: 'Hallo' });
    expect(oriel.probe('a')).toEqual({ fresh: false, lang: 'de', sample: 'Hallo' });
    expect(oriel.probe('b')).toBeNull();
    expect(oriel.collect('b', 'de')).toBeNull();
    expect(oriel.apply('b', [])).toBeNull();
    expect(oriel.restore('b')).toBeNull();
  });

  it('refuses a token that is not a short string', () => {
    page('<p>Hallo</p>');
    const oriel = script();
    expect(oriel.probe(7)).toBeNull();
    expect(oriel.probe('')).toBeNull();
    expect(oriel.probe('x'.repeat(257))).toBeNull();
    expect(oriel.probe('ok')?.fresh).toBe(true);
  });

  it('reads the content-language meta when <html> has no lang, and cuts both', () => {
    page('<p>Hallo</p>', null);
    document.head.innerHTML = '<meta http-equiv="Content-Language" content=" ja ">';
    expect(script().probe('t')?.lang).toBe('ja');
    page('<p>Hallo</p>', 'x'.repeat(50));
    expect(script().probe('t')?.lang).toBe('x'.repeat(PAGE_LIMITS.langLength));
  });

  it('samples shown text only, with single spaces, up to its length', () => {
    page(FIXTURE);
    const { sample } = script().probe('t') ?? { sample: '' };
    expect(sample).toContain('Hallo Welt Das ist ein Haus. Die Katze ist klein.');
    for (const unread of [
      'Feld',
      'npm',
      'Markenname',
      'Versteckt',
      'Skript',
      'Editierbar',
      'Nicht',
    ]) {
      expect(sample).not.toContain(unread);
    }
    page(`<p>${'Wort '.repeat(1000)}</p>`);
    expect(script().probe('t')?.sample.length).toBe(PAGE_LIMITS.sampleLength);
  });
});

describe('collect', () => {
  it('gives the blocks in document order, and skips what is not read', () => {
    page(FIXTURE);
    const oriel = script();
    oriel.probe('t');
    const { units, last } = collectAll(oriel);
    expect(units.map((unit) => unit.parts)).toEqual([
      ['Hallo Welt'],
      ['Das ist ein Haus.'],
      ['Die ', 1, 'Katze', -1, ' ist klein.'],
      ['Nimm ', ' heute.'],
      ['Servus'],
    ]);
    expect(last).toMatchObject({ done: true, partial: false });
    expect(new Set(units.map((unit) => unit.id)).size).toBe(units.length);
  });

  it('answers null without a token, or with a language that is not a code', () => {
    page('<p>Hallo</p>');
    const oriel = script();
    expect(oriel.collect('t', 'de')).toBeNull();
    oriel.probe('t');
    expect(oriel.collect('t', 'DE')).toBeNull();
    expect(oriel.collect('t', 7)).toBeNull();
    for (const from of ['d', 'deut', 'de-at', 'de_at', ' de', 'de ']) {
      expect(oriel.collect('t', from), from).toBeNull();
    }
    expect(oriel.collect('t', 'deu')).not.toBeNull();
  });

  it('reads German under <html lang="en"> when the person chose German', () => {
    page('<p>Hallo</p><p lang="en">Hello</p>', 'en');
    const oriel = script();
    oriel.probe('t');
    expect(collectAll(oriel).units.map((unit) => unit.parts)).toEqual([['Hallo']]);
  });

  it('reads translate="yes" inside translate="no", and a source language inside another one', () => {
    page(
      '<div translate="no">Nein <p translate="yes">Ja</p></div><div lang="fr">Non <p lang="de">Doch</p></div>',
    );
    const oriel = script();
    oriel.probe('t');
    expect(collectAll(oriel).units.map((unit) => unit.parts)).toEqual([['Ja'], ['Doch']]);
  });

  it('makes white space single, and keeps the unit’s own white space aside', () => {
    page('<p>\n   Ein   <b> kleines\tHaus </b>  \n</p>');
    const oriel = script();
    oriel.probe('t');
    const [unit] = collectAll(oriel).units;
    expect(unit?.parts).toEqual(['Ein ', 1, ' kleines Haus', -1]);
  });

  it('keeps a blank text between two parts as one space, and leaves it out at the unit’s ends', () => {
    page('<p> <b>Hallo</b>\n  <i>Welt</i> </p>');
    const oriel = script();
    oriel.probe('t');
    const [unit] = collectAll(oriel).units;
    expect(unit?.parts).toEqual([1, 'Hallo', -1, ' ', 2, 'Welt', -2]);
    expect(oriel.apply('t', [{ id: unit?.id, texts: ['Hello', ' ', 'world'] }])).toEqual({
      written: 1,
      lost: 0,
    });
    expect(document.querySelector('p')?.innerHTML).toBe(' <b>Hello</b> <i>world</i> ');
  });

  it('numbers the inline elements that hold text, balanced and nested, and a <br> is a boundary', () => {
    page('<p><a><b>Eins</b> zwei</a><img> drei<span></span><br>vier <i>fünf</i></p>');
    const oriel = script();
    oriel.probe('t');
    expect(collectAll(oriel).units.map((unit) => unit.parts)).toEqual([
      [1, 2, 'Eins', -2, ' zwei', -1, ' drei'],
      ['vier ', 1, 'fünf', -1],
    ]);
  });

  it('closes and opens an inline element around a block inside it', () => {
    page('<div><span>vor <div>mitten</div> nach</span></div>');
    const oriel = script();
    oriel.probe('t');
    expect(collectAll(oriel).units.map((unit) => unit.parts)).toEqual([
      [1, 'vor', -1],
      ['mitten'],
      [1, 'nach', -1],
    ]);
  });

  it('gives each text as a unit of its own past the elements or texts of a unit', () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) => `<b>w${index}</b>`).join('');
    page(`<p>${many(PAGE_LIMITS.elementsAUnit)}</p><p>${many(PAGE_LIMITS.elementsAUnit + 1)}</p>`);
    const oriel = script();
    oriel.probe('t');
    const units = collectAll(oriel).units;
    expect(units[0]?.parts.filter((part) => typeof part === 'number' && part > 0)).toHaveLength(
      PAGE_LIMITS.elementsAUnit,
    );
    expect(units.slice(1).map((unit) => unit.parts)).toEqual(
      Array.from({ length: PAGE_LIMITS.elementsAUnit + 1 }, (_, index) => [`w${index}`]),
    );
    const texts13 = Array.from({ length: 13 }, (_, index) => `t${index}`).join('<span></span>');
    page(`<p>${texts13}</p>`);
    const again = script();
    again.probe('t');
    expect(collectAll(again).units).toHaveLength(13);
  });

  it('leaves out a unit over its length, and the page is then read in part', () => {
    page(`<p>${'a'.repeat(PAGE_LIMITS.charsAUnit + 1)}</p><p>kurz</p>`);
    const oriel = script();
    oriel.probe('t');
    const { units, last } = collectAll(oriel);
    expect(units.map((unit) => unit.parts)).toEqual([['kurz']]);
    expect(last.partial).toBe(true);
  });

  it('keeps to the limits of a call, and goes on in the next', () => {
    page(Array.from({ length: 150 }, (_, index) => `<p>Satz ${index}</p>`).join(''));
    const oriel = script();
    oriel.probe('t');
    const first = oriel.collect('t', 'de');
    expect(first?.units).toHaveLength(PAGE_LIMITS.unitsACall);
    expect(first?.done).toBe(false);
    const { units } = collectAll(oriel);
    expect([...(first?.units ?? []), ...units].map((unit) => texts(unit)[0])).toEqual(
      Array.from({ length: 150 }, (_, index) => `Satz ${index}`),
    );
    const long = 'b'.repeat(3_000);
    page(Array.from({ length: 20 }, () => `<p>${long}</p>`).join(''));
    const chars = script();
    chars.probe('t');
    const call = chars.collect('t', 'de');
    expect(call?.units).toHaveLength(Math.floor(PAGE_LIMITS.charsACall / 3_000));
  });

  it('stops at the limits of a document and says it read the page in part', () => {
    page(Array.from({ length: PAGE_LIMITS.unitsADocument + 5 }, () => '<p>x</p>').join(''));
    const oriel = script();
    oriel.probe('t');
    const { units, last } = collectAll(oriel);
    expect(units).toHaveLength(PAGE_LIMITS.unitsADocument);
    expect(last).toMatchObject({ done: true, partial: true });
  });

  it('walks a bounded number of steps a call, and keeps its place', () => {
    page(
      Array.from({ length: 40 }, (_, index) => `<p><span></span><span></span>S${index}</p>`).join(
        '',
      ),
    );
    const oriel = script({ ...BUDGET, stepsACall: 25 });
    oriel.probe('t');
    const first = oriel.collect('t', 'de');
    expect(first?.done).toBe(false);
    expect(first?.units.length).toBeLessThan(40);
    const { units } = collectAll(oriel);
    expect([...(first?.units ?? []), ...units].map((unit) => texts(unit)[0])).toEqual(
      Array.from({ length: 40 }, (_, index) => `S${index}`),
    );
  });

  it('stops by the clock too, after it has walked some way', () => {
    page(
      Array.from({ length: 200 }, (_, index) => `<p><span></span><span></span>S${index}</p>`).join(
        '',
      ),
    );
    let calls = 0;
    const timed = createPageScript({
      document,
      layout: testLayout,
      now: () => {
        calls += 1;
        return calls * 100;
      },
      budget: { ...BUDGET, msACall: 50 },
    });
    timed.probe('t');
    const answer = timed.collect('t', 'de');
    expect(answer?.done).toBe(false);
    expect(answer?.units.length).toBeGreaterThan(0);
    expect(answer?.units.length).toBeLessThan(PAGE_LIMITS.unitsACall);
  });

  it('never gives a node twice, also when the page moves it after the place', () => {
    page('<p id="a">Eins</p><p id="b">Zwei</p><div id="c"></div>');
    const oriel = script();
    oriel.probe('t');
    const first = oriel.collect('t', 'de');
    expect(first?.units.map(texts)).toEqual([['Eins'], ['Zwei']]);
    document.getElementById('c')?.append(document.getElementById('a') as Node);
    expect(collectAll(oriel).units).toEqual([]);
  });

  it('goes on from an ancestor when the page removes the node it stopped at', () => {
    page(
      `<section id="s">${Array.from({ length: 70 }, (_, index) => `<p>S${index}</p>`).join('')}</section>`,
    );
    const oriel = script();
    oriel.probe('t');
    const first = oriel.collect('t', 'de');
    expect(first?.units).toHaveLength(60);
    // The walk stopped at the 61st paragraph: take it out of the document.
    document.querySelectorAll('p')[60]?.remove();
    const rest = collectAll(oriel).units.map((unit) => texts(unit)[0]);
    expect(rest).toEqual(Array.from({ length: 9 }, (_, index) => `S${index + 61}`));
  });

  it('answers null rather than throw', () => {
    page('<p>Hallo</p>');
    const broken: Layout = {
      isBlock: () => {
        throw new Error('no');
      },
      isShown: () => true,
    };
    const oriel = script(undefined, broken);
    expect(oriel.probe('t')).toBeNull();
    expect(oriel.collect('t', 'de')).toBeNull();
  });
});

describe('apply and restore', () => {
  it('writes the texts and lang, and restore gives back the very same markup', () => {
    page(FIXTURE);
    const before = document.documentElement.outerHTML;
    const link = document.querySelector('a');
    const oriel = script();
    oriel.probe('t');
    const { units } = collectAll(oriel);
    expect(oriel.apply('t', units.map(shout))).toEqual({ written: units.length, lost: 0 });
    expect(document.querySelector('h1')?.textContent).toBe('HALLO WELT');
    expect(document.querySelector('a')).toBe(link);
    expect(link?.textContent).toBe('KATZE');
    expect(document.querySelector('p:nth-of-type(2)')?.textContent).toBe('DIE KATZE IST KLEIN.');
    expect(document.documentElement.getAttribute('lang')).toBe('en');
    expect(
      document.querySelector('[lang="de-AT"], [lang="en"]:not(html)')?.getAttribute('lang'),
    ).toBe('en');
    expect((document.querySelector('input') as HTMLInputElement).value).toBe('Feld');
    expect(document.querySelector('code')?.textContent).toBe('npm');
    expect(oriel.restore('t')).toBe(true);
    expect(document.documentElement.outerHTML).toBe(before);
    expect(document.querySelector('a')).toBe(link);
  });

  it('puts the unit’s own white space back', () => {
    page('<p>\n  Ein <b>Haus</b>  \n</p>');
    const oriel = script();
    oriel.probe('t');
    const [unit] = collectAll(oriel).units;
    oriel.apply('t', [{ id: unit?.id, texts: ['A ', 'house'] }]);
    expect(document.querySelector('p')?.innerHTML).toBe('\n  A <b>house</b>  \n');
  });

  it('writes a unit whole or not at all, and only while it holds what was read', () => {
    page('<p>Eins <b>zwei</b></p><p>Drei</p><p>Vier</p>');
    const oriel = script();
    oriel.probe('t');
    const [one, three, four] = collectAll(oriel).units;
    const bold = document.querySelector('b')?.firstChild as Text;
    bold.nodeValue = 'geändert';
    document.querySelectorAll('p')[2]?.firstChild?.remove();
    const answer = oriel.apply('t', [
      shout(one as Unit),
      shout(three as Unit),
      shout(four as Unit),
    ]);
    expect(answer).toEqual({ written: 1, lost: 2 });
    expect(document.querySelector('p')?.textContent).toBe('Eins geändert');
    expect(document.querySelectorAll('p')[1]?.textContent).toBe('DREI');
  });

  it('counts a write it cannot use as lost, and the unit then still takes a good one', () => {
    const bad: unknown[] = [
      { id: 999, texts: ['x', 'y'] },
      { texts: ['a', 'b'] },
      { id: 'one', texts: ['a', 'b'] },
      { id: 1, texts: 'ab' },
      { id: 1, texts: ['a', 7] },
      { id: 1, texts: ['a', 'x'.repeat(TEXT_LENGTH + 1)] },
      null,
      'write',
    ];
    for (const write of bad) {
      page('<p>Eins <b>zwei</b></p>');
      const oriel = script();
      oriel.probe('t');
      const [unit] = collectAll(oriel).units;
      expect(unit?.id).toBe(1);
      expect(oriel.apply('t', [write]), JSON.stringify(write)).toEqual({ written: 0, lost: 1 });
      expect(oriel.apply('t', [{ id: 1, texts: ['One ', 'two'] }])).toEqual({
        written: 1,
        lost: 0,
      });
    }
    page('<p>Eins</p>');
    const oriel = script();
    oriel.probe('t');
    collectAll(oriel);
    expect(oriel.apply('t', 'nope')).toBeNull();
  });

  it('reads no text of a write with more texts than a unit has', () => {
    page('<p>Eins</p>');
    const oriel = script();
    oriel.probe('t');
    const [unit] = collectAll(oriel).units;
    let reads = 0;
    const texts = new Proxy(
      Array.from({ length: PAGE_LIMITS.textsAUnit + 1 }, () => 'x'),
      {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) {
            reads += 1;
          }
          return Reflect.get(target, key, receiver) as unknown;
        },
      },
    );
    expect(oriel.apply('t', [{ id: unit?.id, texts }])).toEqual({ written: 0, lost: 1 });
    expect(reads).toBe(0);
  });

  it('refuses more writes in one call than a document has units', () => {
    page('<p>Eins</p>');
    const oriel = script();
    oriel.probe('t');
    collectAll(oriel);
    const writes = Array.from({ length: PAGE_LIMITS.unitsADocument + 1 }, (_, index) => ({
      id: 10_000 + index,
      texts: ['x'],
    }));
    expect(oriel.apply('t', writes)).toBeNull();
    expect(oriel.apply('t', writes.slice(1))).toEqual({
      written: 0,
      lost: PAGE_LIMITS.unitsADocument,
    });
  });

  it('counts a unit as lost when the page moved a node of it into another document', () => {
    page('<p>Eins</p><p>Zwei</p>');
    const oriel = script();
    oriel.probe('t');
    const [one, two] = collectAll(oriel).units;
    const other = document.implementation.createHTMLDocument('');
    const moved = document.querySelector('p')?.firstChild as Text;
    other.body.append(moved);
    expect(moved.isConnected).toBe(true);
    expect(oriel.apply('t', [shout(one as Unit), shout(two as Unit)])).toEqual({
      written: 1,
      lost: 1,
    });
    expect(moved.nodeValue).toBe('Eins');
  });

  it('forgets a lost unit, also when the page puts its text back', () => {
    page('<p>Eins</p>');
    const oriel = script();
    oriel.probe('t');
    const [unit] = collectAll(oriel).units;
    const text = document.querySelector('p')?.firstChild as Text;
    text.nodeValue = 'anders';
    expect(oriel.apply('t', [shout(unit as Unit)])).toEqual({ written: 0, lost: 1 });
    text.nodeValue = 'Eins';
    expect(oriel.apply('t', [shout(unit as Unit)])).toEqual({ written: 0, lost: 1 });
    expect(text.nodeValue).toBe('Eins');
  });

  it('writes a unit again only where it still holds what was written, as the check does', () => {
    page('<p>Eins</p>');
    const oriel = script();
    oriel.probe('t');
    const [unit] = collectAll(oriel).units;
    const id = unit?.id ?? 0;
    expect(oriel.apply('t', [{ id, texts: ['One'] }])).toEqual({ written: 1, lost: 0 });
    expect(oriel.apply('t', [{ id, texts: ['Uno'] }])).toEqual({ written: 1, lost: 0 });
    expect(document.querySelector('p')?.textContent).toBe('Uno');
    (document.querySelector('p')?.firstChild as Text).nodeValue = 'page';
    expect(oriel.apply('t', [{ id, texts: ['Again'] }])).toEqual({ written: 0, lost: 1 });
  });

  it('puts back what was first read after a unit was written twice', () => {
    page('<p>Eins</p>');
    const oriel = script();
    oriel.probe('t');
    const [unit] = collectAll(oriel).units;
    const id = unit?.id ?? 0;
    oriel.apply('t', [{ id, texts: ['One'] }]);
    oriel.apply('t', [{ id, texts: ['Uno'] }]);
    expect(oriel.restore('t')).toBe(true);
    expect(document.querySelector('p')?.textContent).toBe('Eins');
  });

  it('never gives a node it has written', () => {
    page('<p>Eins</p>');
    const oriel = script();
    oriel.probe('t');
    const [unit] = collectAll(oriel).units;
    oriel.apply('t', [shout(unit as Unit)]);
    const moved = document.createElement('div');
    document.body.append(moved);
    moved.append(document.querySelector('p') as Node);
    expect(collectAll(oriel).units).toEqual([]);
  });

  it('leaves alone at restore what the page changed since, and then reads from the top again', () => {
    page('<p>Eins</p><p>Zwei</p>', null);
    const oriel = script();
    oriel.probe('t');
    const units = collectAll(oriel).units;
    oriel.apply('t', units.map(shout));
    expect(document.documentElement.getAttribute('lang')).toBe('en');
    (document.querySelector('p')?.firstChild as Text).nodeValue = 'Seite';
    document.documentElement.setAttribute('lang', 'fr');
    expect(oriel.restore('t')).toBe(true);
    expect([...document.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'Seite',
      'Zwei',
    ]);
    expect(document.documentElement.getAttribute('lang')).toBe('fr');
    const again = collectAll(oriel).units;
    expect(again.map(texts)).toEqual([['Seite'], ['Zwei']]);
    expect(Math.min(...again.map((unit) => unit.id))).toBeGreaterThan(
      Math.max(...units.map((unit) => unit.id)),
    );
    // A write for a unit of before the restore is lost.
    expect(oriel.apply('t', units.map(shout))).toEqual({ written: 0, lost: units.length });
  });

  it('removes the lang it added where <html> had none', () => {
    page('<p>Eins</p>', null);
    const oriel = script();
    oriel.probe('t');
    oriel.apply('t', collectAll(oriel).units.map(shout));
    expect(document.documentElement.getAttribute('lang')).toBe('en');
    oriel.restore('t');
    expect(document.documentElement.hasAttribute('lang')).toBe(false);
  });

  it('sets no lang when nothing was written', () => {
    page('<p>Eins</p>');
    const oriel = script();
    oriel.probe('t');
    oriel.apply('t', [{ id: 42, texts: ['x'] }]);
    expect(document.documentElement.getAttribute('lang')).toBe('de');
  });
});

describe('parts', () => {
  it('are strings and non-zero integers only', () => {
    page(FIXTURE);
    const oriel = script();
    oriel.probe('t');
    const parts: Part[] = collectAll(oriel).units.flatMap((unit) => [...unit.parts]);
    for (const part of parts) {
      expect(typeof part === 'string' || (Number.isInteger(part) && part !== 0)).toBe(true);
    }
  });
});

describe('passes and places', () => {
  it('gives, when asked again after the end, only the text the page added since', () => {
    page('<p>Eins</p>');
    const oriel = script();
    oriel.probe('t');
    expect(collectAll(oriel).units.map(texts)).toEqual([['Eins']]);
    const added = document.createElement('p');
    added.textContent = 'Neu';
    document.body.append(added);
    expect(collectAll(oriel).units.map(texts)).toEqual([['Neu']]);
  });

  it('gives nothing more after a limit of the document', () => {
    page(Array.from({ length: PAGE_LIMITS.unitsADocument + 1 }, () => '<p>x</p>').join(''));
    const oriel = script();
    oriel.probe('t');
    collectAll(oriel);
    document.body.insertAdjacentHTML('afterbegin', '<p>Neu</p>');
    expect(oriel.collect('t', 'de')).toEqual({ units: [], done: true, partial: true });
  });

  it('goes on after a part the page has made one that is not read', () => {
    page(
      `<section>${Array.from({ length: 70 }, (_, index) => `<p>S${index}</p>`).join('')}</section>`,
    );
    const oriel = script();
    oriel.probe('t');
    expect(oriel.collect('t', 'de')?.units).toHaveLength(60);
    document.querySelector('section')?.classList.add('notranslate');
    document.body.insertAdjacentHTML('beforeend', '<p>Danach</p>');
    expect(collectAll(oriel).units.map(texts)).toEqual([['Danach']]);
  });

  it('leaves a block that takes a whole call without a boundary, and goes on after it', () => {
    const empty = '<span></span>'.repeat(40);
    page(`<p>Anfang${empty} Ende</p><p>Weiter</p>`);
    const oriel = script({ ...BUDGET, stepsACall: 50 });
    oriel.probe('t');
    const { units, last } = collectAll(oriel);
    const read = units.map(texts).flat();
    expect(read).not.toContain('Anfang');
    expect(read).toContain('Weiter');
    expect(last.partial).toBe(true);
  });
});

describe('what apply and restore keep and forget', () => {
  it('remembers the lang an element had at the first write, not at a later one', () => {
    page('<p>Eins</p><p>Zwei</p>');
    const oriel = script();
    oriel.probe('t');
    const [one, two] = collectAll(oriel).units;
    oriel.apply('t', [shout(one as Unit)]);
    oriel.apply('t', [shout(two as Unit)]);
    expect(document.documentElement.getAttribute('lang')).toBe('en');
    oriel.restore('t');
    expect(document.documentElement.getAttribute('lang')).toBe('de');
  });

  it('sets no lang on a declaring element the page took out of the document', () => {
    page('<div lang="de-AT"><p>Servus</p></div>');
    const oriel = script();
    oriel.probe('t');
    const [unit] = collectAll(oriel).units;
    const declaring = document.querySelector('div') as HTMLElement;
    document.body.append(document.querySelector('p')?.firstChild as Text);
    declaring.remove();
    expect(oriel.apply('t', [shout(unit as Unit)])).toEqual({ written: 1, lost: 0 });
    expect(declaring.getAttribute('lang')).toBe('de-AT');
    expect(document.documentElement.getAttribute('lang')).toBe('en');
  });

  it('reads from the top after a restore in the middle of a reading', () => {
    page(Array.from({ length: 150 }, (_, index) => `<p>Satz ${index}</p>`).join(''));
    const oriel = script();
    oriel.probe('t');
    const first = oriel.collect('t', 'de');
    expect(first?.done).toBe(false);
    oriel.restore('t');
    expect(texts(oriel.collect('t', 'de')?.units[0] as Unit)).toEqual(['Satz 0']);
  });

  it('forgets at restore what it wrote: a second restore leaves the page’s own text alone', () => {
    page('<p>Eins</p>');
    const oriel = script();
    oriel.probe('t');
    oriel.apply('t', collectAll(oriel).units.map(shout));
    oriel.restore('t');
    const text = document.querySelector('p')?.firstChild as Text;
    text.nodeValue = 'EINS';
    expect(oriel.restore('t')).toBe(true);
    expect(text.nodeValue).toBe('EINS');
  });

  it('forgets at restore the units it gave: a write for one of them is lost', () => {
    page('<p>Eins</p>');
    const oriel = script();
    oriel.probe('t');
    const units = collectAll(oriel).units;
    oriel.restore('t');
    expect(oriel.apply('t', units.map(shout))).toEqual({ written: 0, lost: 1 });
    expect(document.querySelector('p')?.textContent).toBe('Eins');
  });
});

describe('the limits of a document', () => {
  it('stops at its characters, and gives nothing more after that limit', () => {
    const long = 'a'.repeat(3_999);
    page(Array.from({ length: 160 }, () => `<p>${long}</p>`).join(''));
    const oriel = script();
    oriel.probe('t');
    const { units, last } = collectAll(oriel);
    expect(units).toHaveLength(Math.floor(PAGE_LIMITS.charsADocument / 3_999));
    expect(last).toMatchObject({ done: true, partial: true });
    // Three characters would still fit under the limit: the reading is over all the same.
    document.body.insertAdjacentHTML('afterbegin', '<p>Neu</p>');
    expect(oriel.collect('t', 'de')).toEqual({ units: [], done: true, partial: true });
  });

  it('stops after the steps a document may take', () => {
    page(Array.from({ length: 40 }, (_, index) => `<p>S${index}</p>`).join(''));
    const oriel = script({ ...BUDGET, stepsADocument: 50 });
    oriel.probe('t');
    const first = oriel.collect('t', 'de');
    expect(first).toMatchObject({ done: true, partial: true });
    document.body.insertAdjacentHTML('afterbegin', '<p>Neu</p>');
    expect(oriel.collect('t', 'de')).toEqual({ units: [], done: true, partial: true });
  });

  it('stops at its depth, and says it read the page in part', () => {
    page('<p>Oben</p><div id="deep"></div>');
    let at = document.getElementById('deep') as HTMLElement;
    for (let depth = 0; depth < 4_200; depth += 1) {
      const inner = document.createElement('div');
      at.append(inner);
      at = inner;
    }
    at.append('Tief');
    const oriel = script();
    oriel.probe('t');
    const { units, last } = collectAll(oriel);
    expect(units.map(texts)).toEqual([['Oben']]);
    expect(last).toMatchObject({ done: true, partial: true });
  });
});

describe('what the walk passes over', () => {
  it('passes over style, pre, noscript, template, iframe, head and title, svg and math', () => {
    page(
      '<p>Lesen</p><style>.x { color: red }</style><pre>Vorformatiert</pre>' +
        '<noscript><p>Ohne Skript</p></noscript><template></template><iframe>Rahmen</iframe>' +
        '<svg><text>Vektor</text></svg><math><mi>Formel</mi></math>',
    );
    document.head.innerHTML = '<title>Titel</title>';
    document.querySelector('template')?.append('Vorlage');
    const oriel = script();
    oriel.probe('t');
    expect(collectAll(oriel).units.map(texts)).toEqual([['Lesen']]);
  });

  it('passes over what the browser calls editable without the attribute', () => {
    page('<p>Lesen</p><div id="e"><p>Editierbar</p></div>');
    Object.defineProperty(document.getElementById('e'), 'isContentEditable', { get: () => true });
    const oriel = script();
    oriel.probe('t');
    expect(collectAll(oriel).units.map(texts)).toEqual([['Lesen']]);
  });
});

describe('where the walk goes on', () => {
  const seventy = `<section><div id="d">${Array.from({ length: 70 }, (_, index) => `<p>S${index}</p>`).join('')}</div></section>`;

  it('goes on from the nearest ancestor still in the document', () => {
    page(`${seventy}<p>Nach</p>`);
    const oriel = script();
    oriel.probe('t');
    expect(oriel.collect('t', 'de')?.units).toHaveLength(60);
    // The walk stopped at a paragraph of #d: take #d, the place's parent, out of the document.
    document.getElementById('d')?.remove();
    expect(collectAll(oriel).units.map(texts)).toEqual([['Nach']]);
  });

  it('goes on in this document when the page moved its place into another one', () => {
    page(seventy);
    const oriel = script();
    oriel.probe('t');
    expect(oriel.collect('t', 'de')?.units).toHaveLength(60);
    const other = document.implementation.createHTMLDocument('');
    const place = document.querySelectorAll('p')[60] as HTMLElement;
    other.body.append(place);
    expect(place.isConnected).toBe(true);
    expect(collectAll(oriel).units.map((unit) => texts(unit)[0])).toEqual(
      Array.from({ length: 9 }, (_, index) => `S${index + 61}`),
    );
  });
});
