/**
 * The `ai` slice, made from what the main process knows in parts: which model this computer is offered, what
 * is on the disk of it, and how the engine that runs it is doing. Pure.
 */
import type { AiDownloadFailure, AiState, AiStatus } from '@oriel/contract';
import { type CatalogueModel, describeModel } from './catalogue';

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
  readonly model: CatalogueModel | null;
  /** The model's file came with this copy of Oriel. */
  readonly shipped: boolean;
  readonly file: FileState;
  readonly engine: EngineState;
}

export const NO_FILE: FileState = { kind: 'absent' };

/** A count of bytes that is at least nothing and at most the whole file, whatever it was given. */
function within(bytes: number, sizeBytes: number): number {
  return Number.isFinite(bytes) ? Math.min(Math.max(0, Math.trunc(bytes)), sizeBytes) : 0;
}

function statusOf(file: FileState, engine: EngineState, sizeBytes: number): AiStatus {
  // An engine that cannot run here is said first: there is then no use in fetching five gigabytes.
  if (engine === 'unusable') {
    return { kind: 'unusable' };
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
export function aiStateOf({ model, shipped, file, engine }: AiParts): AiState {
  if (!model) {
    return { model: null, status: { kind: 'absent' } };
  }
  return {
    model: describeModel(model, shipped),
    status: statusOf(file, engine, model.sizeBytes),
  };
}
