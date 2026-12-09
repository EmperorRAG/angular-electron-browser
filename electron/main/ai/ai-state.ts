/**
 * The `ai` slice, made from what the main process knows in parts: which models this computer is offered, what
 * is on the disk of each, which of them is in use, and how the engine that runs that one is doing. Pure.
 */
import type { AiDownloadFailure, AiState, AiStatus } from '@oriel/contract';
import { describeModel, isShipped, type KnownModel } from './catalogue';

/** What is on the disk of a model's file. */
export type FileState =
  | { readonly kind: 'absent' }
  /**
   * The file was asked for, and waits until no other model's file is being fetched (`job-line.ts`).
   * `receivedBytes` is what an earlier try kept of it.
   */
  | { readonly kind: 'waiting'; readonly receivedBytes: number }
  | { readonly kind: 'downloading'; readonly receivedBytes: number }
  /** Part of the file, and nothing fetching the rest. */
  | { readonly kind: 'partial'; readonly receivedBytes: number }
  | {
      readonly kind: 'failed';
      readonly reason: AiDownloadFailure;
      readonly receivedBytes: number;
    }
  /** A file the person added is being copied into Oriel's folder. `receivedBytes` is what the copy holds. */
  | { readonly kind: 'copying'; readonly receivedBytes: number }
  /** The whole file, being hashed. */
  | { readonly kind: 'checking' }
  /** The whole file, and it is the one its list names, or the one that was added. */
  | { readonly kind: 'ready' };

/**
 * How the engine is doing: `ok` as far as anybody knows, `stopped` after it failed too often to be started
 * again unasked, `unusable` when it cannot run on this computer at all.
 */
export type EngineState = 'ok' | 'stopped' | 'unusable';

/** One model the computer can use, and what is on the disk of its file. */
export interface ModelPart {
  readonly model: KnownModel;
  readonly file: FileState;
}

export interface AiParts {
  /**
   * Every model the computer can use: those it is offered, in the order it is offered them, then the files the
   * person added, oldest first. None: it has too little memory for any of Oriel's, and nothing was added.
   */
  readonly models: readonly ModelPart[];
  /** The model the person chose, by its id. `null`: they chose none, or none that is among `models`. */
  readonly chosen: string | null;
  /** The model Oriel picks while the person has chosen none, by its id. `null`: there is none it may pick. */
  readonly picked: string | null;
  /** How the engine is doing. It runs the model in use and no other. */
  readonly engine: EngineState;
  /** Whether a model file of the person's own can be added. */
  readonly canAdd: boolean;
}

export const NO_FILE: FileState = { kind: 'absent' };

/** A count of bytes that is at least nothing and at most the whole file, whatever it was given. */
function within(bytes: number, sizeBytes: number): number {
  return Number.isFinite(bytes) ? Math.min(Math.max(0, Math.trunc(bytes)), sizeBytes) : 0;
}

/** Where one model stands. `inUse`: it is the model the engine runs. */
function statusOf({ model, file }: ModelPart, engine: EngineState, inUse: boolean): AiStatus {
  const { sizeBytes } = model;
  // An engine that cannot run here is said first, and of every model: there is then no use in fetching five
  // gigabytes for any of them.
  if (engine === 'unusable') {
    return { kind: 'unusable' };
  }
  // A file that came with Oriel is never fetched, so nothing can be said of a download. When it is not there,
  // or not the file the package listed, the model does not work, and asking again looks at the file again.
  if (isShipped(model) && (file.kind === 'absent' || file.kind === 'failed')) {
    return { kind: 'stopped' };
  }
  switch (file.kind) {
    case 'absent':
    case 'checking':
      return { kind: file.kind };
    case 'waiting':
    case 'downloading':
    case 'partial':
    case 'copying':
      return { kind: file.kind, receivedBytes: within(file.receivedBytes, sizeBytes) };
    case 'failed':
      return {
        kind: 'failed',
        reason: file.reason,
        receivedBytes: within(file.receivedBytes, sizeBytes),
      };
    case 'ready':
      // Only a model that could run is said to have stopped, and the engine runs the model in use alone.
      return { kind: inUse && engine === 'stopped' ? 'stopped' : 'ready' };
  }
}

/** What the window UI is told about the models on this computer. */
export function aiStateOf({ models, chosen, picked, engine, canAdd }: AiParts): AiState {
  // An id that names none of the models says nothing: the slice never points at a model it does not list.
  const named = (id: string | null): string | null =>
    id !== null && models.some(({ model }) => model.id === id) ? id : null;
  const choice = named(chosen);
  const pick = named(picked);
  const active = choice ?? pick;
  return {
    models: models.map((part) => ({
      model: describeModel(part.model),
      status: statusOf(part, engine, part.model.id === active),
    })),
    chosen: choice,
    picked: pick,
    active,
    canAdd,
  };
}
