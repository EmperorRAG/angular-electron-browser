import { describe, expect, it } from 'vitest';
import { canEncode, decode, encode, isPlain, MAX_ELEMENTS } from './inline-markup';
import type { Part } from './types';

/** `Das ist <a>ein Haus</a>.` */
const LINK: readonly Part[] = ['Das ist ', 1, 'ein Haus', -1, '.'];
/** `<b>Hallo</b> <i>Welt</i>`: two elements side by side, with a space between. */
const TWO: readonly Part[] = [1, 'Hallo', -1, ' ', 2, 'Welt', -2];
/** `<b>Hallo</b><i>Welt</i>`: two elements with nothing between. */
const TOUCHING: readonly Part[] = [1, 'Hallo', -1, 2, 'Welt', -2];
/** `Ein <b>kleines <i>Haus</i></b> heute`: nested. */
const NESTED: readonly Part[] = ['Ein ', 1, 'kleines ', 2, 'Haus', -2, -1, ' heute'];

/** A unit of `count` elements side by side, each round one text. */
function elements(count: number): Part[] {
  const parts: Part[] = [];
  for (let n = 1; n <= count; n += 1) parts.push(n, `t${n}`, -n);
  return parts;
}

describe('isPlain', () => {
  it('is one text and no element', () => {
    expect(isPlain(['Hallo Welt'])).toBe(true);
    expect(isPlain([''])).toBe(true);
  });

  it('is not anything else', () => {
    expect(isPlain([])).toBe(false);
    expect(isPlain(['Hallo', 'Welt'])).toBe(false);
    expect(isPlain([1, 'Hallo', -1])).toBe(false);
    expect(isPlain(LINK)).toBe(false);
    expect(isPlain([1])).toBe(false);
  });
});

describe('canEncode', () => {
  it('takes balanced units with a text', () => {
    expect(canEncode(['Hallo'])).toBe(true);
    expect(canEncode(LINK)).toBe(true);
    expect(canEncode(TWO)).toBe(true);
    expect(canEncode(TOUCHING)).toBe(true);
    expect(canEncode(NESTED)).toBe(true);
    expect(canEncode([1, 2, 'Haus', -2, -1])).toBe(true);
  });

  it('refuses numbers that are not balanced or not properly nested', () => {
    expect(canEncode([1, 'Hallo'])).toBe(false);
    expect(canEncode(['Hallo', -1])).toBe(false);
    expect(canEncode([1, 'Hallo', -2])).toBe(false);
    expect(canEncode([-1, 'Hallo', 1])).toBe(false);
    expect(canEncode([1, 'a', 2, 'b', -1, -2])).toBe(false);
    expect(canEncode([1, 'a', -1, -1])).toBe(false);
  });

  it('refuses an element number used twice', () => {
    expect(canEncode([1, 'a', -1, ' ', 1, 'b', -1])).toBe(false);
    expect(canEncode([1, 1, 'a', -1, -1])).toBe(false);
  });

  it('refuses two texts side by side', () => {
    expect(canEncode(['Hallo', 'Welt'])).toBe(false);
    expect(canEncode([1, 'Hallo', ' Welt', -1])).toBe(false);
    expect(canEncode(['Hallo', '', 1, 'Welt', -1])).toBe(false);
  });

  it(`takes ${MAX_ELEMENTS} elements and no more`, () => {
    expect(canEncode(elements(MAX_ELEMENTS))).toBe(true);
    expect(canEncode(elements(MAX_ELEMENTS + 1))).toBe(false);
  });

  it('refuses numbers that are not whole numbers from 1', () => {
    for (const bad of [0, 1.5, Number.NaN, Infinity, 2 ** 53]) {
      expect(canEncode([bad, 'a', -bad]), String(bad)).toBe(false);
    }
  });

  it('refuses a unit without a text', () => {
    expect(canEncode([])).toBe(false);
    expect(canEncode([1, -1])).toBe(false);
  });
});

describe('encode', () => {
  it('rounds each element with a numbered span', () => {
    expect(encode(LINK)).toBe('Das ist <span x="1">ein Haus</span>.');
    expect(encode(NESTED)).toBe('Ein <span x="1">kleines <span x="2">Haus</span></span> heute');
    expect(encode(TOUCHING)).toBe('<span x="1">Hallo</span><span x="2">Welt</span>');
    expect(encode(['Hallo'])).toBe('Hallo');
  });

  it('escapes &, < and > in a text, and nothing else', () => {
    expect(encode(['a & b < c > d', 1, `"q" 'p' &amp;`, -1])).toBe(
      `a &amp; b &lt; c &gt; d<span x="1">"q" 'p' &amp;amp;</span>`,
    );
  });

  it('makes a tag in a text plain text', () => {
    expect(encode(['<span x="1">', 1, '</span><script>', -1])).toBe(
      '&lt;span x="1"&gt;<span x="1">&lt;/span&gt;&lt;script&gt;</span>',
    );
  });
});

describe('decode', () => {
  it('reads back what encode wrote', () => {
    for (const parts of [
      ['Hallo'],
      LINK,
      TWO,
      TOUCHING,
      NESTED,
      ['a & b < c > d', 1, `"q" 'p' &amp; &lt;`, -1],
      ['<span x="1">', 1, '</span>', -1, '&#39;'],
      elements(MAX_ELEMENTS),
    ]) {
      const texts = parts.filter((part) => typeof part === 'string');
      expect(decode(encode(parts), parts), JSON.stringify(parts)).toEqual(texts);
    }
  });

  it('reads an answer in other words', () => {
    expect(decode('This is <span x="1">a house</span>.', LINK)).toEqual([
      'This is ',
      'a house',
      '.',
    ]);
    expect(decode('A <span x="1">small <span x="2">house</span></span> today', NESTED)).toEqual([
      'A ',
      'small ',
      'house',
      ' today',
    ]);
    expect(decode('Hello world', ['Hallo Welt'])).toEqual(['Hello world']);
  });

  it('lets text move between the places that had text', () => {
    const parts: Part[] = ['Ich habe ', 1, 'ihn', -1, ' gesehen.'];
    expect(decode('I have seen <span x="1">him</span>.', parts)).toEqual([
      'I have seen ',
      'him',
      '.',
    ]);
  });

  it('gives the empty string to a place that had words and has none', () => {
    const parts: Part[] = ['Ich habe ', 1, 'ihn', -1, ' gesehen'];
    expect(decode('I have seen <span x="1">him</span>', parts)).toEqual([
      'I have seen ',
      'him',
      '',
    ]);
    expect(decode('<span x="1">a house</span>', LINK)).toEqual(['', 'a house', '']);
    expect(decode('<span x="1"><span x="2">house</span></span>', NESTED)).toEqual([
      '',
      '',
      'house',
      '',
    ]);
  });

  it('keeps one space where a text of white space alone comes back empty', () => {
    expect(decode('<span x="1">Hello</span><span x="2">world</span>', TWO)).toEqual([
      'Hello',
      ' ',
      'world',
    ]);
    const nbsp: Part[] = ['a', 1, 'b', -1, '\u{a0}', 2, 'c', -2];
    expect(decode('A<span x="1">B</span><span x="2">C</span>', nbsp)).toEqual(['A', 'B', ' ', 'C']);
    // White space that comes back is kept as it came.
    expect(decode('<span x="1">Hello</span>\u{a0} <span x="2">world</span>', TWO)).toEqual([
      'Hello',
      '\u{a0} ',
      'world',
    ]);
    // An empty source text is no white space.
    expect(decode('<span x="1">Hello</span>', [1, 'Hallo', -1, ''])).toEqual(['Hello', '']);
  });

  it('refuses text in a place that had none', () => {
    expect(decode('Oh <span x="1">hello</span>', [1, 'Hallo', -1])).toBeNull();
    expect(decode('<span x="1">hello</span>!', [1, 'Hallo', -1])).toBeNull();
    expect(decode('<span x="1">Hello</span> and <span x="2">world</span>', TOUCHING)).toBeNull();
    expect(decode('A <span x="1">small <span x="2">house</span>!</span>', NESTED)).toBeNull();
  });

  describe('white space in a place that had no text', () => {
    it('joins the text before it as one space', () => {
      expect(decode('<span x="1">Hello</span> <span x="2">world</span>', TOUCHING)).toEqual([
        'Hello ',
        'world',
      ]);
      expect(
        decode('<span x="1">Hello</span> \u{a0}\n\t<span x="2">world</span>', TOUCHING),
      ).toEqual(['Hello ', 'world']);
      expect(decode('A <span x="1">small <span x="2">house</span> </span> today', NESTED)).toEqual([
        'A ',
        'small ',
        'house ',
        ' today',
      ]);
      expect(decode('<span x="1">hello</span>\n', [1, 'Hallo', -1])).toEqual(['hello ']);
    });

    it('adds nothing to a text before it that ends in white space', () => {
      expect(decode('<span x="1">Hello </span> <span x="2">world</span>', TOUCHING)).toEqual([
        'Hello ',
        'world',
      ]);
      expect(decode('<span x="1">Hello\u{a0}</span> <span x="2">world</span>', TOUCHING)).toEqual([
        'Hello\u{a0}',
        'world',
      ]);
    });

    it('goes to the start of the next text where no text comes before', () => {
      expect(decode(' <span x="1">hello</span>', [1, 'Hallo', -1])).toEqual([' hello']);
      expect(decode(' <span x="1">hello</span>\n', [1, 'Hallo', -1])).toEqual([' hello ']);
      expect(
        decode(' <span x="1"> <span x="2">hello</span></span>', [1, 2, 'Hallo', -2, -1]),
      ).toEqual([' hello']);
      expect(decode('\n<span x="1"> hello</span>', [1, 'Hallo', -1])).toEqual([' hello']);
    });

    it('adds nothing when it is empty', () => {
      expect(decode('<span x="1">Hello</span><span x="2">world</span>', TOUCHING)).toEqual([
        'Hello',
        'world',
      ]);
    });
  });

  it('refuses an element that held words and comes back without any', () => {
    // What Bergamot answered for `Preis: 5 € &amp; Versand <span x="1">kostenlos</span>.`
    const shipping: Part[] = ['Preis: 5 € & Versand ', 1, 'kostenlos', -1, '.'];
    expect(decode('Price: 5 € &amp; free shipping<span x="1"></span>.', shipping)).toBeNull();
    expect(decode('<span x="1"></span>', LINK)).toBeNull();
    expect(decode('This is <span x="1"> \u{a0}</span>a house.', LINK)).toBeNull();
    expect(decode('A <span x="1">small house<span x="2"></span></span> today', NESTED)).toBeNull();
    expect(decode('A <span x="1"><span x="2"> </span></span> small house', NESTED)).toBeNull();
  });

  it('takes an element whose words come back at any depth inside it', () => {
    expect(decode('A <span x="1"><span x="2">small house</span></span> today', NESTED)).toEqual([
      'A ',
      '',
      'small house',
      ' today',
    ]);
    expect(decode('<span x="1"><span x="2">&amp;</span></span>', [1, 2, '&', -2, -1])).toEqual([
      '&',
    ]);
  });

  it('lets an element that held white space alone come back empty', () => {
    expect(decode('A<span x="1"></span>B', ['a', 1, ' ', -1, 'b'])).toEqual(['A', ' ', 'B']);
  });

  it("reads Bergamot's own answers", () => {
    // Verbatim from the engine's measurements on 30 German blocks.
    expect(
      decode(
        'He said, <span x="1">“I’m <span x="2">definitely</span> coming back tomorrow.”</span>',
        ['Er sagte: ', 1, 'Ich komme morgen ', 2, 'ganz bestimmt', -2, ' zurück.', -1],
      ),
    ).toEqual(['He said, ', '“I’m ', 'definitely', ' coming back tomorrow.”']);
    expect(
      decode(
        '<span x="1">Roses</span><span x="2">, tulips</span> and <span x="3">lilies</span> grow in the garden.',
        [
          'Im Garten wachsen ',
          1,
          'Rosen',
          -1,
          ', ',
          2,
          'Tulpen',
          -2,
          ' und ',
          3,
          'Lilien',
          -3,
          '.',
        ],
      ),
    ).toEqual(['', 'Roses', '', ', tulips', ' and ', 'lilies', ' grow in the garden.']);
    expect(
      decode(
        'The train to <span x="1">Hamburg</span> departs today <span x="2">with delay.</span>',
        ['Der Zug nach ', 1, 'Hamburg', -1, ' fährt heute ', 2, 'mit Verspätung', -2, ' ab.'],
      ),
    ).toEqual(['The train to ', 'Hamburg', ' departs today ', 'with delay.', '']);
    expect(
      decode('The value must be <span x="1">less than 5 &lt; 10</span>.', [
        'Der Wert muss ',
        1,
        'kleiner als 5 < 10',
        -1,
        ' sein.',
      ]),
    ).toEqual(['The value must be ', 'less than 5 < 10', '.']);
    // Text between two tags that had none.
    expect(
      decode(
        'The museum shows works by <span x="1">Picasso</span> and <span x="2">Klee</span> from <span x="3"><span x="4">the Berggruen</span> collection</span>.',
        // prettier-ignore
        ['Das Museum zeigt Werke von ', 1, 'Picasso', -1, ' und ', 2, 'Klee', -2, ' aus der ', 3, 'Sammlung ', 4, 'Berggruen', -4, -3, '.'],
      ),
    ).toBeNull();
    // A tag written twice, and two tags in another order.
    expect(
      decode(
        'Please read <span x="1">the terms</span> of <span x="1">use</span> before <span x="2">signing up</span>.',
        [
          'Bitte lesen Sie ',
          1,
          'die Nutzungsbedingungen',
          -1,
          ', bevor Sie sich ',
          2,
          'anmelden',
          -2,
          '.',
        ],
      ),
    ).toBeNull();
    expect(
      decode(
        'You can cancel your order <span x="2">free of charge</span> <span x="1">at any time</span>.',
        [
          'Sie können Ihre Bestellung ',
          1,
          'jederzeit',
          -1,
          ' ',
          2,
          'kostenlos',
          -2,
          ' stornieren.',
        ],
      ),
    ).toBeNull();
  });

  describe('entities', () => {
    it('takes the five, and makes each its character', () => {
      expect(decode('&amp; &lt; &gt; &quot; &#39;', ['x'])).toEqual([`& < > " '`]);
      expect(decode('&amp;amp;', ['x'])).toEqual(['&amp;']);
      expect(decode('&amp;lt;', ['x'])).toEqual(['&lt;']);
    });

    it('makes a tag spelt with entities plain text', () => {
      expect(decode('&lt;script&gt;alert(1)&lt;/script&gt;', ['x'])).toEqual([
        '<script>alert(1)</script>',
      ]);
      expect(decode('&lt;span x="1"&gt;a', [1, 'b', -1])).toBeNull();
      expect(decode('<span x="1">&lt;/span&gt;</span>', [1, 'b', -1])).toEqual(['</span>']);
    });

    it('refuses every other entity, and everything that looks like one', () => {
      for (const entity of [
        '&nbsp;',
        '&apos;',
        '&copy;',
        '&AMP;',
        '&Amp;',
        '&LT;',
        '&#60;',
        '&#060;',
        '&#x3c;',
        '&#X3C;',
        '&#x27;',
        '&#34;',
        '&#39',
        '&amp',
        '&lt',
        '&ampx;',
        '&#;',
        '&#',
        '&a',
        '&1',
        '&lt ;',
        'AT&T',
      ]) {
        expect(decode(`a ${entity} b`, ['x']), entity).toBeNull();
      }
    });

    it('takes a & that nothing after it could make an entity, as itself', () => {
      expect(decode('Tom & Jerry', ['x'])).toEqual(['Tom & Jerry']);
      expect(decode('a &; b', ['x'])).toEqual(['a &; b']);
      expect(decode('a&', ['x'])).toEqual(['a&']);
      expect(decode('<span x="1">a&</span>&', [1, 'b', -1, 'c'])).toEqual(['a&', '&']);
    });
  });

  describe('hostile answers', () => {
    it('refuses an answer with no tags at all when tags were sent', () => {
      expect(decode('This is a house.', LINK)).toBeNull();
      expect(decode('', LINK)).toBeNull();
      expect(decode('   ', TWO)).toBeNull();
    });

    it('refuses extra tags', () => {
      expect(decode('<span x="1">Hello</span>', ['Hallo'])).toBeNull();
      expect(decode('This <span x="1">is</span> <span x="1">a house</span>.', LINK)).toBeNull();
      expect(decode('This is <span x="1">a house</span>.</span>', LINK)).toBeNull();
      expect(decode('This is <span x="1">a <span x="2">house</span></span>.', LINK)).toBeNull();
      expect(decode('This is <span x="1"><span x="1">a house</span></span>.', LINK)).toBeNull();
    });

    it('refuses a script tag, and every other tag', () => {
      for (const tag of [
        '<script>alert(1)</script>',
        '<script src="x"></script>',
        '<img src=x onerror=alert(1)>',
        '<b>',
        '</b>',
        '<br>',
        '<br/>',
        '<!-- a -->',
        '<!DOCTYPE html>',
        '<![CDATA[x]]>',
        '<?xml?>',
        '<span>',
        '<span x="1"/>',
        '<a href="javascript:alert(1)">',
        '<',
        '< span x="1">',
        'a < b',
        '<<span x="1">',
      ]) {
        expect(decode(`This is ${tag}<span x="1">a house</span>.`, LINK), tag).toBeNull();
        expect(decode(`Hello ${tag} world`, ['Hallo Welt']), tag).toBeNull();
      }
    });

    it('reads a tag where its < is, and never looks further on for one', () => {
      expect(decode('<i>x</i><span x="1">y</span>', [1, 'y', -1])).toBeNull();
      // A reader that looked on from a stray `<` would take the `</span>` after it for the stray, read that
      // `</span>` again as the next tag, and so take the answer.
      const nested: Part[] = [1, 2, 'Haus', -2, -1];
      expect(decode('<span x="1"><span x="2">house</span></span>', nested)).toEqual(['house']);
      expect(decode('<span x="1"><span x="2">house<abcdef </span>', nested)).toBeNull();
      expect(decode('<span x="1"><span x="2">house<i>bold </span>', nested)).toBeNull();
    });

    it('refuses a tag written any other way than the one it reads', () => {
      for (const tag of [
        '<SPAN x="1">',
        '<Span x="1">',
        '<span X="1">',
        '<span x="1" class="a">',
        '<span class="a" x="1">',
        '<span x="1" onclick="alert(1)">',
        '<span x="1" >',
        '<span  x="1">',
        '<span\tx="1">',
        '<span x = "1">',
        '<span x=1>',
        "<span x='1'>",
        '<span x="1"',
        '<span x="1"">',
        '<span x="1">>',
        '<span y="1">',
        '<span x="1"/>',
      ]) {
        expect(decode(`This is ${tag}a house</span>.`, LINK), tag).toBeNull();
      }
      for (const close of [
        '</SPAN>',
        '</span >',
        '</ span>',
        '</span x="1">',
        '</b>',
        '</span',
        '</',
      ]) {
        expect(decode(`This is <span x="1">a house${close}.`, LINK), close).toBeNull();
      }
    });

    it('refuses a bare >', () => {
      expect(decode('a > b', ['a &gt; b'])).toBeNull();
      expect(decode('This is <span x="1">a house</span>>.', LINK)).toBeNull();
    });

    it('refuses tags that are not balanced', () => {
      expect(decode('This is <span x="1">a house.', LINK)).toBeNull();
      expect(decode('This is a house</span>.', LINK)).toBeNull();
      expect(decode('A <span x="1">small <span x="2">house</span> today', NESTED)).toBeNull();
      expect(decode('A <span x="1">small <span x="2">house today', NESTED)).toBeNull();
      expect(decode('A </span></span><span x="1"><span x="2">house today', NESTED)).toBeNull();
    });

    it('refuses tags in another order or another nesting', () => {
      // The engine that answers by rule sends them back reversed for `umgekehrt`.
      expect(decode('<span x="2">world</span> <span x="1">Hello</span>', TWO)).toBeNull();
      expect(decode('<span x="1">Hello <span x="2">world</span></span>', TWO)).toBeNull();
      expect(
        decode('A <span x="1">small </span><span x="2">house</span> today', NESTED),
      ).toBeNull();
      expect(
        decode('A <span x="2">small <span x="1">house</span></span> today', NESTED),
      ).toBeNull();
    });

    it('refuses numbers out of range, or written otherwise', () => {
      for (const number of ['0', '2', '9', '-1', '01', '001', '1.0', '1e0', '+1', ' 1', '1 ', '']) {
        expect(decode(`This is <span x="${number}">a house</span>.`, LINK), number).toBeNull();
      }
      for (const number of ['99999999999999999999', '9007199254740993', '1'.repeat(10_000)]) {
        expect(decode(`This is <span x="${number}">a house</span>.`, LINK)).toBeNull();
      }
    });

    it('refuses to read an answer for parts that cannot be encoded', () => {
      expect(decode('Hello world', ['Hallo', 'Welt'])).toBeNull();
      expect(decode('<span x="1">a</span>', [1, 'a'])).toBeNull();
      expect(decode('', [])).toBeNull();
    });

    it('takes characters that are no markup as text', () => {
      expect(decode(`"Quotes" 'and' = / \u0000 \u{2028} \u{1f600}`, ['x'])).toEqual([
        `"Quotes" 'and' = / \u0000 \u{2028} \u{1f600}`,
      ]);
    });
  });

  describe('very long answers, read in time linear in their length', () => {
    const MEGA = 2 ** 20;
    /** Runs `read` and fails when it takes longer than any linear reader of a few megabytes could. */
    function inTime<T>(read: () => T): T {
      const started = performance.now();
      const result = read();
      expect(performance.now() - started).toBeLessThan(2_000);
      return result;
    }

    it('reads megabytes of text and of entities', () => {
      const text = 'Haus '.repeat(MEGA);
      expect(inTime(() => decode(`<span x="1">${text}</span>${text}`, [1, 'a', -1, 'b']))).toEqual([
        text,
        text,
      ]);
      expect(inTime(() => decode('&amp;'.repeat(MEGA), ['x']))).toEqual(['&'.repeat(MEGA)]);
      expect(inTime(() => decode('& '.repeat(MEGA), ['x']))).toEqual(['& '.repeat(MEGA)]);
    });

    it('refuses megabytes of hostile markup', () => {
      for (const answer of [
        '<'.repeat(4 * MEGA),
        '<span x="'.repeat(MEGA),
        `<span x="${'1'.repeat(4 * MEGA)}">`,
        '&#'.repeat(2 * MEGA),
        `${' '.repeat(4 * MEGA)}x<span x="1">a</span>`,
        `${'&amp;'.repeat(MEGA)}<span x="1">a</span>`,
        `<span x="1">${'a'.repeat(4 * MEGA)}</span>${'</span>'.repeat(MEGA)}`,
        '<span x="1"></span>'.repeat(MEGA),
      ]) {
        expect(inTime(() => decode(answer, [1, 'a', -1]))).toBeNull();
      }
    });

    it('makes megabytes of white space where there was no text one space', () => {
      const blank = ' \n'.repeat(2 * MEGA);
      expect(inTime(() => decode(`${blank}<span x="1">a</span>${blank}`, [1, 'b', -1]))).toEqual([
        ' a ',
      ]);
      const words = 'Haus '.repeat(MEGA);
      expect(inTime(() => decode(`<span x="1">${words}x</span>${blank}`, [1, 'b', -1]))).toEqual([
        `${words}x `,
      ]);
    });
  });
});
