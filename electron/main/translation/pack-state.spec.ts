import { describe, expect, it } from 'vitest';
import type { FileState } from '../ai/ai-state';
import { packState, pairFiles, samePack } from './pack-state';
import type { PairSpec } from './types';

const SIZES = [100, 20, 5];
const READY: FileState = { kind: 'ready' };
const ABSENT: FileState = { kind: 'absent' };

const PAIR: PairSpec = {
  from: 'de',
  to: 'en',
  parts: (['model', 'lex', 'vocab'] as const).map((kind, at) => ({
    kind,
    id: `de-en.${kind}`,
    url: `https://files.example/${kind}`,
    sizeBytes: SIZES[at] ?? 0,
    sha256: 'a'.repeat(64),
    rawBytes: 1,
    rawSha256: 'b'.repeat(64),
  })),
};

describe('pairFiles', () => {
  it('is ready when all three files are', () => {
    expect(pairFiles(SIZES, [READY, READY, READY])).toEqual({ kind: 'ready' });
  });

  it('is absent when nothing runs and a file is missing, also with part of one kept', () => {
    expect(pairFiles(SIZES, [ABSENT, ABSENT, ABSENT])).toEqual({ kind: 'absent' });
    expect(pairFiles(SIZES, [READY, ABSENT, READY])).toEqual({ kind: 'absent' });
    expect(pairFiles(SIZES, [{ kind: 'partial', receivedBytes: 40 }, ABSENT, ABSENT])).toEqual({
      kind: 'absent',
    });
    expect(pairFiles([], [])).toEqual({ kind: 'absent' });
  });

  it('is downloading while anything runs, with the bytes of all three on the disk', () => {
    expect(
      pairFiles(SIZES, [
        READY,
        { kind: 'downloading', receivedBytes: 7 },
        { kind: 'waiting', receivedBytes: 2 },
      ]),
    ).toEqual({ kind: 'downloading', receivedBytes: 109 });
    expect(pairFiles(SIZES, [{ kind: 'checking' }, READY, READY])).toEqual({
      kind: 'downloading',
      receivedBytes: 125,
    });
    // Running wins over a failure that is being tried again.
    expect(
      pairFiles(SIZES, [
        { kind: 'failed', reason: 'network', receivedBytes: 3 },
        { kind: 'waiting', receivedBytes: 0 },
        ABSENT,
      ]),
    ).toEqual({ kind: 'downloading', receivedBytes: 3 });
  });

  it('never says more bytes than a file has', () => {
    expect(pairFiles(SIZES, [{ kind: 'downloading', receivedBytes: 1e9 }, ABSENT, ABSENT])).toEqual(
      {
        kind: 'downloading',
        receivedBytes: 100,
      },
    );
  });

  it('is failed when a file failed and nothing runs, with the download’s own reason', () => {
    expect(
      pairFiles(SIZES, [READY, { kind: 'failed', reason: 'mismatch', receivedBytes: 0 }, ABSENT]),
    ).toEqual({ kind: 'failed', reason: 'mismatch' });
    // Neither a file gone from its address nor a server's refusal is told as a lost connection.
    for (const reason of ['network', 'space', 'disk', 'gone', 'refused'] as const) {
      expect(
        pairFiles(SIZES, [{ kind: 'failed', reason, receivedBytes: 0 }, ABSENT, ABSENT]),
      ).toEqual({
        kind: 'failed',
        reason,
      });
    }
    // The first file that failed says why.
    expect(
      pairFiles(SIZES, [
        READY,
        { kind: 'failed', reason: 'refused', receivedBytes: 0 },
        { kind: 'failed', reason: 'network', receivedBytes: 0 },
      ]),
    ).toEqual({ kind: 'failed', reason: 'refused' });
  });
});

describe('packState', () => {
  it('says the pair, what Download fetches and where its files stand', () => {
    expect(packState(PAIR, [READY, READY, READY])).toEqual({
      from: 'de',
      to: 'en',
      sizeBytes: 125,
      files: { kind: 'ready' },
    });
  });

  it('tells a change from none', () => {
    const one = packState(PAIR, [{ kind: 'downloading', receivedBytes: 1 }, ABSENT, ABSENT]);
    expect(
      samePack(one, packState(PAIR, [{ kind: 'downloading', receivedBytes: 1 }, ABSENT, ABSENT])),
    ).toBe(true);
    expect(
      samePack(one, packState(PAIR, [{ kind: 'downloading', receivedBytes: 2 }, ABSENT, ABSENT])),
    ).toBe(false);
    expect(samePack(one, packState(PAIR, [READY, READY, READY]))).toBe(false);
    const failed = packState(PAIR, [
      { kind: 'failed', reason: 'disk', receivedBytes: 0 },
      ABSENT,
      ABSENT,
    ]);
    expect(
      samePack(
        failed,
        packState(PAIR, [{ kind: 'failed', reason: 'space', receivedBytes: 0 }, ABSENT, ABSENT]),
      ),
    ).toBe(false);
  });
});
