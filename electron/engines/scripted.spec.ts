import { describe, expect, it, vi } from 'vitest';
import { createScriptedEngine, scriptedBatch, scriptedText, SLOW_MS } from './scripted';

describe('the engine that answers by rule', () => {
  it('replaces each run of letters that is in its table, whatever its case, and keeps everything else', () => {
    expect(scriptedText('Hallo Welt!', false)).toBe('hello world!');
    expect(scriptedText('DAS ist ein kleines Haus, und heute.', false)).toBe(
      'the is a kleines house, and today.',
    );
    expect(scriptedText('Katze, Hund; Seite 3 klein', false)).toBe('cat, dog; page 3 small');
    // A word that only holds a word of the table is another word.
    expect(scriptedText('Hallowelt Dashund Weltall', false)).toBe('Hallowelt Dashund Weltall');
    expect(scriptedText('  Unbekannt  ', false)).toBe('  Unbekannt  ');
    expect(scriptedText('', false)).toBe('');
  });

  it('finds Japanese words where the script changes, without spaces', () => {
    expect(scriptedText('こんにちは世界', false)).toBe('helloworld');
    expect(scriptedText('猫は家にいます。', false)).toBe('catは家にいます。');
    expect(scriptedText('こんにちは、世界。', false)).toBe('hello、world。');
  });

  it('keeps the tags of markup where they are, and reads no word inside a tag', () => {
    expect(
      scriptedText('Das ist <span x="1">ein Haus</span> und <span x="2">eine Katze</span>.', true),
    ).toBe('the is <span x="1">a house</span> and <span x="2">eine cat</span>.');
    expect(scriptedText('<span x="1">Hallo <span x="2">Welt</span></span>', true)).toBe(
      '<span x="1">hello <span x="2">world</span></span>',
    );
    // In plain text a tag is text, and its words are words.
    expect(scriptedText('<das>', false)).toBe('<the>');
    expect(scriptedText('<das>', true)).toBe('<das>');
    expect(scriptedText('Haus &amp; Hund &lt; Katze', true)).toBe('house &amp; dog &lt; cat');
  });

  it('gives the tags back in reverse order for umgekehrt, in markup only', () => {
    expect(
      scriptedText(
        'Umgekehrt: <span x="1">ein Haus</span> und <span x="2">eine Katze</span>.',
        true,
      ),
    ).toBe('Umgekehrt: </span>a house<span x="2"> and </span>eine cat<span x="1">.');
    expect(scriptedText('umgekehrt <span x="1">Haus</span>', true)).toBe(
      'umgekehrt </span>house<span x="1">',
    );
    expect(scriptedText('umgekehrt Haus', false)).toBe('umgekehrt house');
    expect(scriptedText('UMGEKEHRT', true)).toBe('UMGEKEHRT');
    // A tag that names the word does not steer.
    expect(scriptedText('<span umgekehrt="1">Haus</span>', true)).toBe(
      '<span umgekehrt="1">house</span>',
    );
  });

  it('fails a batch that says absturz, and marks one that says langsam as slow', () => {
    expect(scriptedBatch(['Hallo', 'ABSTURZ hier'], false)).toEqual({ ok: false });
    expect(scriptedBatch(['Hallo', 'langsam'], false)).toEqual({
      ok: true,
      texts: ['hello', 'langsam'],
      slow: true,
    });
    expect(scriptedBatch(['Hallo', 'Welt'], false)).toEqual({
      ok: true,
      texts: ['hello', 'world'],
      slow: false,
    });
    expect(scriptedBatch(['<span absturz="1">x</span>'], true)).toMatchObject({ ok: true });
    expect(scriptedBatch([], false)).toEqual({ ok: true, texts: [], slow: false });
  });

  it('as a backend: translates a loaded pair, waits for langsam, fails absturz and a pair it lacks', async () => {
    const wait = vi.fn(() => Promise.resolve());
    const engine = createScriptedEngine(wait);
    await expect(engine.translate('de-en', ['Hallo'], false)).rejects.toThrow();
    engine.load('de-en', 'de', 'en', {
      model: new Uint8Array(1),
      lex: new Uint8Array(1),
      vocab: new Uint8Array(1),
    });
    await expect(engine.translate('de-en', ['Hallo', 'Welt'], false)).resolves.toEqual([
      'hello',
      'world',
    ]);
    expect(wait).not.toHaveBeenCalled();
    await expect(engine.translate('de-en', ['Langsam, Hund'], false)).resolves.toEqual([
      'Langsam, dog',
    ]);
    expect(wait).toHaveBeenCalledWith(SLOW_MS);
    await expect(engine.translate('de-en', ['absturz'], false)).rejects.toThrow();
    engine.drop('de-en');
    await expect(engine.translate('de-en', ['Hallo'], false)).rejects.toThrow();
  });
});
