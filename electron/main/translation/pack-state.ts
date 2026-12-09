/**
 * Where a pair's files stand, as the window UI is told: one `LanguageFiles` out of the states of its three files,
 * each looked after by a store of its own (`pack-store.ts`). Pure.
 */
import type { AiDownloadFailure, LanguageFailure, LanguageFiles } from '@oriel/contract';
import type { FileState } from '../ai/ai-state';
import { pairSize } from './language-catalogue';
import type { PackState, PairSpec } from './types';

const ABSENT: LanguageFiles = { kind: 'absent' };
const READY: LanguageFiles = { kind: 'ready' };

/** A download's failure as a language's: a file that is gone from its address could not be fetched. */
export const languageFailure = (reason: AiDownloadFailure): LanguageFailure =>
  reason === 'gone' ? 'network' : reason;

/** Whether something runs for the file: it waits to be fetched, is fetched or is hashed. */
const running = (state: FileState): boolean =>
  state.kind === 'waiting' ||
  state.kind === 'downloading' ||
  state.kind === 'checking' ||
  state.kind === 'copying';

/** The bytes of a file of `sizeBytes` that are on the disk, as its state says. */
function bytesOf(state: FileState, sizeBytes: number): number {
  switch (state.kind) {
    case 'ready':
    case 'checking':
      return sizeBytes;
    case 'absent':
      return 0;
    default:
      return Math.min(state.receivedBytes, sizeBytes);
  }
}

/**
 * The pair's files, out of the states of its parts in the pair's order: `downloading` while anything runs for
 * one of them, with the bytes of all three that are on the disk; else `failed` when one failed; `ready` when all
 * three are; and `absent` otherwise, also when part of a file is kept for the next download to go on from.
 */
export function pairFiles(sizes: readonly number[], states: readonly FileState[]): LanguageFiles {
  if (states.length === 0) {
    return ABSENT;
  }
  if (states.some(running)) {
    const receivedBytes = states.reduce(
      (sum, state, at) => sum + bytesOf(state, sizes[at] ?? 0),
      0,
    );
    return { kind: 'downloading', receivedBytes };
  }
  for (const state of states) {
    if (state.kind === 'failed') {
      return { kind: 'failed', reason: languageFailure(state.reason) };
    }
  }
  return states.every((state) => state.kind === 'ready') ? READY : ABSENT;
}

/** The pair as the store of packs says it: its languages, what Download fetches, and where its files stand. */
export function packState(pair: PairSpec, states: readonly FileState[]): PackState {
  return {
    from: pair.from,
    to: pair.to,
    sizeBytes: pairSize(pair),
    files: pairFiles(
      pair.parts.map((part) => part.sizeBytes),
      states,
    ),
  };
}

/** Whether two pairs' states say the same. */
export function samePack(one: PackState, other: PackState): boolean {
  const a = one.files;
  const b = other.files;
  return (
    one.from === other.from &&
    one.to === other.to &&
    one.sizeBytes === other.sizeBytes &&
    a.kind === b.kind &&
    (a.kind !== 'downloading' || b.kind !== 'downloading' || a.receivedBytes === b.receivedBytes) &&
    (a.kind !== 'failed' || b.kind !== 'failed' || a.reason === b.reason)
  );
}
