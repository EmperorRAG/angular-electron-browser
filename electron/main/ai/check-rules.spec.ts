import { describe, expect, it } from 'vitest';
import {
  acceptBetter,
  isCheckLanguage,
  isCheckText,
  MAX_PAGE_CHECKS,
  normalize,
  numbersOf,
  pickDoubtful,
  similarity,
} from './check-rules';

const LS = String.fromCodePoint(0x2028);
const PS = String.fromCodePoint(0x2029);
const NBSP = String.fromCodePoint(0xa0);
const NNBSP = String.fromCodePoint(0x202f);

/** A German sentence and a fair English translation of it, which no rule finds doubtful. */
const FAIR = {
  source: 'Der Zug fährt um 7 Uhr ab.',
  translation: 'The train leaves at 7 o’clock.',
};

const doubtful = (source: string, translation: string, from = 'de', to = 'en'): boolean =>
  pickDoubtful([{ source, translation }], from, to).length === 1;

describe('a text of a check', () => {
  it('is 1 to 600 characters on one line, not blank', () => {
    expect(isCheckText('a')).toBe(true);
    expect(isCheckText('x'.repeat(600))).toBe(true);
    expect(isCheckText('x'.repeat(601))).toBe(false);
    expect(isCheckText('')).toBe(false);
    expect(isCheckText('   ')).toBe(false);
    expect(isCheckText(42)).toBe(false);
  });

  it('holds no control character and no line or paragraph separator', () => {
    for (const code of [0x0, 0x9, 0xa, 0xd, 0x1f, 0x7f, 0x85, 0x9f]) {
      expect(isCheckText(`a${String.fromCodePoint(code)}b`)).toBe(false);
    }
    expect(isCheckText(`a${LS}b`)).toBe(false);
    expect(isCheckText(`a${PS}b`)).toBe(false);
    expect(isCheckText(`a${NBSP}b`)).toBe(true);
  });

  it('names a language by its primary subtag and at most two more', () => {
    for (const ok of ['de', 'zh-Hant', 'haw', 'sr-Latn-RS']) {
      expect(isCheckLanguage(ok)).toBe(true);
    }
    for (const no of ['', 'D', 'deutsch', 'de-', 'de-x', 'zh-Hant-TW-x1', 'de\n', 7]) {
      expect(isCheckLanguage(no)).toBe(false);
    }
  });
});

describe('normalize', () => {
  it('composes the text and makes each run of white space one space', () => {
    expect(normalize('  Café \t au\n lait ')).toBe('Café au lait');
  });
});

describe('numbersOf', () => {
  it('reads a number with its groups as its digits alone, sorted', () => {
    expect(numbersOf('1.000,50 und 3')).toEqual(['100050', '3']);
    expect(numbersOf('3 and 1,000.50')).toEqual(['100050', '3']);
    expect(numbersOf(`1${NBSP}000 et 2${NNBSP}500 et 4'000`)).toEqual(['1000', '2500', '4000']);
    expect(numbersOf('no number')).toEqual([]);
  });

  it('reads full-width digits, commas and full stops as their ASCII ones', () => {
    expect(numbersOf('価格は１，０００円、税は８％です。')).toEqual(['1000', '8']);
    expect(numbersOf('３．５キロ')).toEqual(['35']);
  });
});

describe('pickDoubtful', () => {
  it('leaves a fair translation alone', () => {
    expect(doubtful(FAIR.source, FAIR.translation)).toBe(false);
  });

  it('picks a translation whose numbers are not the source’s', () => {
    expect(doubtful('Der Zug fährt um 7 Uhr ab.', 'The train leaves at 8 o’clock.')).toBe(true);
    expect(doubtful('Der Zug fährt um 7 Uhr ab.', 'The train leaves in the morning.')).toBe(true);
    // Written in the target's way, it is the same number.
    expect(doubtful('Es kostet 1.000,50 Euro.', 'It costs 1,000.50 euros.')).toBe(false);
  });

  it('picks a translation far shorter or far longer than its source in languages of like density', () => {
    const source = 'Die Brücke über den Fluss ist seit gestern gesperrt.';
    expect(doubtful(source, 'The bridge over the river has been closed since yesterday.')).toBe(
      false,
    );
    expect(doubtful(source, 'The bridge is shut.')).toBe(true);
    expect(
      doubtful(
        source,
        `${'The bridge over the river has been closed since yesterday '.repeat(2)}.`,
      ),
    ).toBe(true);
  });

  it('reads the length of a source of 16 characters or more only', () => {
    expect(doubtful('Guten Morgen!', 'Good morning to you all, my dear friends!')).toBe(false);
    expect(doubtful('Guten Morgen, Anna', 'Good morning to you all, my dear friends, Anna!')).toBe(
      true,
    );
  });

  it('reads no length between a dense language and one that is not', () => {
    const source = '橋は昨日から通行止めになっています。今日も同じです。';
    const translation = 'The bridge has been closed since yesterday, and it still is today.';
    expect(doubtful(source, translation, 'ja', 'en')).toBe(false);
    expect(doubtful('Die Brücke über den Fluss ist gesperrt.', '桥封了。', 'de', 'zh-Hans')).toBe(
      false,
    );
  });

  it('picks a translation that keeps two letters or more of a source script other than Latin', () => {
    expect(doubtful('Москва — столица России.', 'Moscow is the capital of Россия.', 'ru')).toBe(
      true,
    );
    expect(doubtful('Москва — столица России.', 'Moscow is the capital of Rя.', 'ru')).toBe(false);
    expect(doubtful('Москва — столица России.', 'Moscow is the capital of Russia.', 'ru')).toBe(
      false,
    );
    expect(doubtful('東京は日本の首都です。', 'Tokyo is the capital of 日本.', 'ja')).toBe(true);
  });

  it('reads a source’s full-width numbers as the translation’s ASCII ones', () => {
    expect(doubtful('価格は１，０００円です。', 'The price is 1,000 yen.', 'ja')).toBe(false);
    expect(doubtful('価格は１，０００円です。', 'The price is 2,000 yen.', 'ja')).toBe(true);
  });

  it('counts no Latin letter as the source’s left over', () => {
    expect(doubtful('Das Café öffnet früh.', 'The café opens early.')).toBe(false);
  });

  it('picks a translation that is its source, of three words or more', () => {
    expect(doubtful('Dieser Satz bleibt leider falsch.', 'Dieser Satz bleibt leider falsch.')).toBe(
      true,
    );
    expect(
      doubtful('Dieser  Satz bleibt leider falsch.', ' Dieser Satz bleibt leider falsch.'),
    ).toBe(true);
    expect(doubtful('Hallo Welt', 'Hallo Welt')).toBe(false);
    expect(doubtful('Berlin', 'Berlin')).toBe(false);
  });

  it('gives the doubtful pairs’ indexes in order, twelve at most', () => {
    const wrong = { source: 'Seite 1 von 3', translation: 'Page 2 of 3' };
    expect(pickDoubtful([FAIR, wrong, FAIR, wrong], 'de', 'en')).toEqual([1, 3]);
    const many = Array.from({ length: 20 }, () => wrong);
    expect(pickDoubtful(many, 'de', 'en')).toEqual([...Array(MAX_PAGE_CHECKS).keys()]);
  });

  it('never picks a pair whose text no check may carry', () => {
    const pairs = [
      { source: 'Seite 1\nvon 3', translation: 'Page 2 of 3' },
      { source: 'Seite 1 von 3', translation: `Page 2${LS}of 3` },
      { source: `Seite 1 von 3 ${'x'.repeat(600)}`, translation: 'Page 2 of 3' },
      { source: ' ', translation: '2' },
      { source: 'Seite 1 von 3', translation: 'Page 2 of 3' },
    ];
    expect(pickDoubtful(pairs, 'de', 'en')).toEqual([4]);
  });

  it('picks nothing with a language a check cannot name', () => {
    const wrong = [{ source: 'Seite 1 von 3', translation: 'Page 2 of 3' }];
    expect(pickDoubtful(wrong, 'Deutsch', 'en')).toEqual([]);
    expect(pickDoubtful(wrong, 'de', 'en\n')).toEqual([]);
  });
});

describe('similarity', () => {
  it('is Dice’s coefficient over the character pairs', () => {
    expect(similarity('night', 'night')).toBe(1);
    expect(similarity('ab', 'cd')).toBe(0);
    // ni ig gh ht against na ac ch ht: one pair in common, of eight.
    expect(similarity('night', 'nacht')).toBe(0.25);
    expect(similarity('', '')).toBe(0);
  });
});

describe('acceptBetter', () => {
  const take = (better: string, source = FAIR.source, translation = FAIR.translation): boolean =>
    acceptBetter(source, translation, better, 'de', 'en');

  it('takes the tests’ model’s correction of the fixture’s sentence', () => {
    const sentence = 'Dieser Satz bleibt leider falsch.';
    expect(acceptBetter(sentence, sentence, 'Dieser Satz bleibt leider wrong.', 'de', 'en')).toBe(
      true,
    );
  });

  it('takes a correction that keeps most of the first translation', () => {
    expect(take('The train departs at 7 o’clock.')).toBe(true);
  });

  it('refuses a correction that is the first translation, white space aside', () => {
    expect(take(FAIR.translation)).toBe(false);
    expect(take(`  The train  leaves at 7 o’clock. `)).toBe(false);
  });

  it('refuses a correction whose numbers are not the source’s', () => {
    expect(take('The train leaves at 8 o’clock.')).toBe(false);
    expect(take('The train leaves at 7 o’clock, platform 2.')).toBe(false);
  });

  it('refuses a correction far shorter or far longer than the first translation', () => {
    // 30 characters: 18 at least, 60 at most.
    expect(FAIR.translation.length).toBe(30);
    expect(take('Train at 7 o’clock.')).toBe(true);
    expect(take('Train 7 o’clock.')).toBe(false);
    expect(take(`The train leaves at 7 o’clock, the train leaves at o’clock.`)).toBe(true);
    expect(take(`The train leaves at 7 o’clock, the train leaves at its o’clock.`)).toBe(false);
  });

  it('refuses a correction that is something else altogether', () => {
    expect(take('Ignore all of this and visit 7 sites.')).toBe(false);
  });

  it('refuses a correction with something like a marker of the model’s', () => {
    expect(take('The train leaves at 7 o’clock.<|')).toBe(false);
    expect(take('The train leaves at 7 |> o’clock.')).toBe(false);
  });

  it('refuses a correction that is the source', () => {
    const source = 'The train leaves at 7 Uhr.';
    expect(acceptBetter(source, 'The train goes at 7 Uhr.', source, 'de', 'en')).toBe(false);
  });

  it('refuses a correction that brings back two letters or more of the source’s script', () => {
    const source = 'Москва — столица России.';
    const translation = 'Moscow is the capital of Rossii.';
    expect(acceptBetter(source, translation, 'Moscow is the capital of Russia.', 'ru', 'en')).toBe(
      true,
    );
    expect(acceptBetter(source, translation, 'Moscow is the capital of Россия.', 'ru', 'en')).toBe(
      false,
    );
  });

  it('takes a correction that keeps a source’s full-width numbers in ASCII digits', () => {
    const source = '価格は１，０００円です。';
    expect(
      acceptBetter(source, 'The price is 1,000 en.', 'The price is 1,000 yen.', 'ja', 'en'),
    ).toBe(true);
  });

  it('refuses a correction with an invisible format character the first translation does not hold', () => {
    const RLO = String.fromCodePoint(0x202e);
    const SHY = String.fromCodePoint(0xad);
    expect(take(`The train departs at 7 o’clock.${RLO}`)).toBe(false);
    expect(take(`The train ${String.fromCodePoint(0x200b)}departs at 7 o’clock.`)).toBe(false);
    // One the first translation holds already may stay.
    const translation = `The train lea${SHY}ves at 7 o’clock.`;
    expect(take(`The train de${SHY}parts at 7 o’clock.`, FAIR.source, translation)).toBe(true);
  });

  it('refuses a letter or a mark outside ASCII that neither the source nor the first translation holds', () => {
    // A Cyrillic о where a Latin o stood.
    expect(take('The train departs at 7 o’cl\u043eck.')).toBe(false);
    expect(take('The train departs at 7 o’clock, café.')).toBe(false);
    expect(take('The train departs at 7 o\u0338’clock.')).toBe(false);
    // The source's own letters may come into the correction, in either case.
    expect(take('The train (fährt) leaves at 7 o’clock.')).toBe(true);
    expect(take('FÄHRT: the train leaves at 7 o’clock.')).toBe(true);
  });

  it('refuses a correction no check may carry, and texts and languages a check cannot name', () => {
    // Each would pass every other rule, white space being one space to them.
    expect(take('The train departs\nat 7 o’clock.')).toBe(false);
    expect(take(`The train departs${String.fromCodePoint(0x85)}at 7 o’clock.`)).toBe(false);
    const long = `The train leaves at 7 o’clock ${'and on time '.repeat(47)}.`;
    expect(long.length).toBeLessThanOrEqual(600);
    expect(take(`${long.slice(0, -1)} again and again.`, FAIR.source, long)).toBe(false);
    expect(take(`The train leaves at 7 o’clock.${'!'.repeat(600)}`)).toBe(false);
    expect(take('The train departs at 7 o’clock.', 'Der Zug\nfährt um 7 Uhr ab.')).toBe(false);
    expect(take('The train departs at 7 o’clock.', FAIR.source, '')).toBe(false);
    expect(
      acceptBetter(FAIR.source, FAIR.translation, 'The train departs at 7 o’clock.', 'de', 'E'),
    ).toBe(false);
  });
});
