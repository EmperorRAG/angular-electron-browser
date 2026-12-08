/**
 * The `ai` slice, made from what the main process knows in parts: which model this computer is offered, what
 * is on the disk of it, and how the engine that runs it is doing. Pure.
 */
import type { AiDownloadFailure, AiState, AiStatus } from '@oriel/contract';
import { describeModel, isShipped, type OfferedModel } from './catalogue';

/** What is on the disk of the model's file. */
export type FileState =
  | { readonly kind: 'absent' }
  | { readonly kind: 'downloading'; readonly receivedBytes: number }
  /** Part of the file, and nothing fetching the rest. */
  | { readonly kind: 'partial'; readonly receivedBytes: number }
  | {
      readonly kind: 'failed';
      readonly reason: AiDownloadFailure;
      readonly receivedBytes: number;
    }
  /** The whole file, being hashed. */
  | { readonly kind: 'checking' }
  /** The whole file, and it is the one the catalogue names. */
  | { readonly kind: 'ready' };

/**
 * How the engine is doing: `ok` as far as anybody knows, `stopped` after it failed too often to be started
 * again unasked, `unusable` when it cannot run on this computer at all.
 */
export type EngineState = 'ok' | 'stopped' | 'unusable';

export interface AiParts {
  /** `null`: the computer has too little memory for any model. */
  readonly model: OfferedModel | null;
  readonly file: FileState;
  readonly engine: EngineState;
}

export const NO_FILE: FileState = { kind: 'absent' };

/** A count of bytes that is at least nothing and at most the whole file, whatever it was given. */
function within(bytes: number, sizeBytes: number): number {
  return Number.isFinite(bytes) ? Math.min(Math.max(0, Math.trunc(bytes)), sizeBytes) : 0;
}

function statusOf(
  file: FileState,
  engine: EngineState,
  sizeBytes: number,
  shipped: boolean,
): AiStatus {
  // An engine that cannot run here is said first: there is then no use in fetching five gigabytes.
  if (engine === 'unusable') {
    return { kind: 'unusable' };
  }
  // A file that came with Oriel is never fetched, so nothing can be said of a download. When it is not there,
  // or not the file the package listed, the model does not work, and asking again looks at the file again.
  if (shipped && (file.kind === 'absent' || file.kind === 'failed')) {
    return { kind: 'stopped' };
  }
  switch (file.kind) {
    case 'absent':
    case 'checking':
      return { kind: file.kind };
    case 'downloading':
    case 'partial':
      return { kind: file.kind, receivedBytes: within(file.receivedBytes, sizeBytes) };
    case 'failed':
      return {
        kind: 'failed',
        reason: file.reason,
        receivedBytes: within(file.receivedBytes, sizeBytes),
      };
    case 'ready':
      // Only a model that could run is said to have stopped.
      return { kind: engine === 'stopped' ? 'stopped' : 'ready' };
  }
}

/** What the window UI is told about the model on this computer. */
export function aiStateOf({ model, file, engine }: AiParts): AiState {
  if (!model) {
    return { model: null, status: { kind: 'absent' } };
  }
  return {
    model: describeModel(model),
    status: statusOf(file, engine, model.sizeBytes, isShipped(model)),
  };
}
