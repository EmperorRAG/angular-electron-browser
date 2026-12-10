import { describe, expect, it } from 'vitest';
import { INVOKE_CHANNELS } from './channels';
import { INVOKE_GUARDS } from './guards';
import { NO_PICTURES, type PictureReader, type PicturesPart, type TabPictures } from './pictures';
import type { Slices, TabState } from './state';
import { isLanguageCode, type LanguagesState } from './translation';

describe('NO_PICTURES', () => {
  it('is a tab whose pictures nobody asked to read: no language, no count and no problem', () => {
    expect(NO_PICTURES).toEqual({
      phase: 'none',
      from: null,
      done: 0,
      total: 0,
      lines: 0,
      skipped: 0,
      more: false,
      problem: null,
      part: null,
    } satisfies TabPictures);
  });

  it('survives the copy that carries a snapshot to the window UI', () => {
    expect(structuredClone(NO_PICTURES)).toEqual(NO_PICTURES);
  });
});

describe('the pictures in the state', () => {
  it('gives a tab its pictures and the window its readers, as plain data', () => {
    const readers: readonly PictureReader[] = [
      { from: 'ja', sizeBytes: 160_458_632, files: { kind: 'absent' } },
      { from: 'ko', sizeBytes: 1_024, files: { kind: 'downloading', receivedBytes: 512 } },
      { from: 'zh', sizeBytes: 2_048, files: { kind: 'failed', reason: 'mismatch' } },
    ];
    const languages: Slices['languages'] = {
      pairs: [
        { from: 'ja', to: 'en', sizeBytes: 31_000_000, files: { kind: 'ready' }, always: false },
      ],
      readers,
      canChange: true,
    } satisfies LanguagesState;
    expect(structuredClone(languages)).toEqual(languages);
    for (const reader of languages.readers) {
      expect(isLanguageCode(reader.from)).toBe(true);
    }

    const working: TabState['pictures'] = {
      ...NO_PICTURES,
      phase: 'working',
      from: 'ja',
      done: 3,
      total: 12,
      lines: 7,
      skipped: 1,
      more: true,
    };
    expect(structuredClone(working)).toEqual(working);
    const failed: TabState['pictures'] = {
      ...NO_PICTURES,
      phase: 'failed',
      from: 'ja',
      problem: 'site',
    };
    expect(structuredClone(failed)).toEqual(failed);
  });

  it('names the part of the files downloading now, and the part missing or failed', () => {
    const parts: readonly PicturesPart[] = ['language', 'reader'];
    for (const part of parts) {
      const fetching: TabPictures = { ...NO_PICTURES, phase: 'fetching', from: 'ja', part };
      expect(structuredClone(fetching)).toEqual(fetching);
      const failed: TabPictures = {
        ...NO_PICTURES,
        phase: 'failed',
        from: 'ja',
        problem: 'files',
        part,
      };
      expect(structuredClone(failed)).toEqual(failed);
    }
  });

  it('says a reader whose server would not give its files, apart from one that no longer offers them', () => {
    const readers: readonly PictureReader[] = [
      { from: 'ja', sizeBytes: 160_458_632, files: { kind: 'failed', reason: 'refused' } },
      { from: 'ko', sizeBytes: 1_024, files: { kind: 'failed', reason: 'gone' } },
    ];
    expect(structuredClone(readers)).toEqual(readers);
    expect(readers.map(({ files }) => (files.kind === 'failed' ? files.reason : null))).toEqual([
      'refused',
      'gone',
    ]);
  });
});

describe('the requests for pictures', () => {
  const channels = [
    'pictures:translate',
    'readers:download',
    'readers:cancel',
    'readers:remove',
  ] as const;

  it('are channels the window UI may invoke, each with its guard', () => {
    for (const channel of channels) {
      expect(INVOKE_CHANNELS).toContain(channel);
      expect(typeof INVOKE_GUARDS[channel]).toBe('function');
    }
  });

  it('asks to translate the pictures of one tab, from a language, and nothing more', () => {
    const guard = INVOKE_GUARDS['pictures:translate'];
    expect(guard({ id: 'tab-1', from: 'ja' })).toBe(true);
    expect(guard({ id: 'tab-1', from: 'ja', to: 'en' })).toBe(false);
    expect(guard({ id: 'tab-1', from: 'ja', pictures: [1, 2] })).toBe(false);
    expect(guard({ id: 'tab-1', from: 'ja', url: 'https://pictures.example/a.png' })).toBe(false);
    expect(guard({ id: 'tab-1', from: 'Japanese' })).toBe(false);
    expect(guard({ from: 'ja' })).toBe(false);
  });

  it.each(['readers:download', 'readers:cancel', 'readers:remove'] as const)(
    '%s names a reader by its language alone: no address, no file and no part',
    (channel) => {
      const guard = INVOKE_GUARDS[channel];
      expect(guard({ from: 'ja' })).toBe(true);
      expect(guard({ from: 'ja', url: 'https://huggingface.co/x/resolve/y/z.onnx' })).toBe(false);
      expect(guard({ from: 'ja', file: 'ja.detector.onnx' })).toBe(false);
      expect(guard({ from: 'ja', part: 'detector' })).toBe(false);
      expect(guard({ from: '../ja' })).toBe(false);
      expect(guard({ from: 'ja.detector' })).toBe(false);
      expect(guard({ id: 'tab-1', from: 'ja' })).toBe(false);
      expect(guard(undefined)).toBe(false);
    },
  );
});
