/**
 * The on-device AI section of the Settings page as it is drawn and said, from the `ai` slice: which models it
 * lists, where each stands, the buttons of each, the news a change of them is, and the words of its questions
 * and refusals. Pure: the components draw what this returns.
 */
import type {
  AiAddRefusal,
  AiDownloadFailure,
  AiModel,
  AiModelState,
  AiState,
  AiStatus,
  InvokeChannel,
} from '@oriel/contract';
import type { ConfirmRequest } from '../../shared/confirm';

/** Sizes as the Downloads page writes them: "1.2 GB". */
export type Bytes = (bytes: number) => string;

/** The requests about one model, which each name it by its id. */
export type AiChannel = Exclude<Extract<InvokeChannel, `ai:${string}`>, 'ai:add-file'>;

/**
 * Each button: its words, which of the model's controls it is (a button of the same kind takes focus when one
 * leaves), what it asks the main process for, and what a notice says when the main process refuses. Remove
 * asks first, and its refusal names the model.
 */
export const AI_ACTIONS = {
  download: {
    label: 'Download',
    part: 'main',
    channel: 'ai:download',
    refused: 'The download did not start. Try again.',
  },
  continue: {
    label: 'Continue',
    part: 'main',
    channel: 'ai:download',
    refused: 'The download did not start. Try again.',
  },
  retry: {
    label: 'Try again',
    part: 'main',
    channel: 'ai:download',
    refused: 'The download did not start. Try again.',
  },
  cancel: {
    label: 'Cancel',
    part: 'main',
    channel: 'ai:cancel',
    refused: 'The download did not stop. Try again.',
  },
  /** Stops the copy of a file the person added, which then leaves the list. */
  stop: {
    label: 'Cancel',
    part: 'main',
    channel: 'ai:cancel',
    refused: 'The copy did not stop. Try again.',
  },
  restart: {
    label: 'Try again',
    part: 'main',
    channel: 'ai:restart',
    refused: 'The model did not start again. Try again.',
  },
  remove: { label: 'Remove', part: 'remove', channel: 'ai:remove', refused: null },
} as const satisfies Readonly<
  Record<
    string,
    {
      readonly label: string;
      readonly part: 'main' | 'remove';
      readonly channel: AiChannel;
      readonly refused: string | null;
    }
  >
>;

export type AiActionId = keyof typeof AI_ACTIONS;

/** Why a file the person picked was not added, in a sentence or two, by the button that adds one. */
export const ADD_REFUSED: Readonly<Record<AiAddRefusal, string>> = {
  busy: 'Another model file is being added. Try again when it is done.',
  unreadable: 'The file was not added. It could not be read.',
  'not-a-model':
    'The file was not added. It is not a model file that Oriel can read, or it is damaged.',
  split: 'The file was not added. It is one part of a model that was split into several files.',
  'not-chat':
    'The file was not added. It is not a model to talk with, but a part of another model or a model for another task.',
  unknown: 'The file was not added. Oriel cannot run this kind of model.',
  'too-large': 'The file was not added. The model needs more memory than this computer has.',
  space: 'The file was not added. The disk has too little free space for Oriel’s copy of it.',
};

/** What the button that adds a file says when the main process did not answer. */
export const ADD_FAILED = 'The file was not added. Try again.';

/** Why a download failed, after "Download failed.". */
function downloadFailure(reason: AiDownloadFailure, source: string | null): string {
  switch (reason) {
    case 'network':
      return 'The connection was lost.';
    case 'space':
      return 'The disk has too little free space for the file.';
    case 'disk':
      return 'The file could not be saved.';
    case 'gone':
      // Only a file that is fetched can be gone; one that came with Oriel has no site to name.
      return source ? `${source} no longer offers this file.` : 'The file is no longer offered.';
    case 'mismatch':
      return 'The file that arrived was not the right one, so it was deleted.';
    case 'refused':
      return 'The server would not give the file.';
  }
}

/** Why the copy of a file the person added failed, after "Copy failed.". */
function copyFailure(reason: AiDownloadFailure): string {
  switch (reason) {
    case 'space':
      return 'The disk has too little free space for the copy.';
    case 'mismatch':
      return 'The copy did not match the file you picked.';
    case 'disk':
    case 'network':
    case 'gone':
    case 'refused':
      return 'The file could not be copied.';
  }
}

/** What failed and why, in the line of a model and in the news. `of` names the model: " of Gemma 4 E4B". */
function failureOf(model: AiModel, reason: AiDownloadFailure, of = ''): string {
  return model.origin === 'added'
    ? `Copy${of} failed. ${copyFailure(reason)}`
    : `Download${of} failed. ${downloadFailure(reason, model.source)}`;
}

/** How much of the model's file is on this computer. */
export function bytesOnDisk(model: AiModel, status: AiStatus): number {
  switch (status.kind) {
    case 'waiting':
    case 'downloading':
    case 'partial':
    case 'failed':
    case 'copying':
      return status.receivedBytes;
    case 'checking':
    case 'ready':
    case 'stopped':
      return model.sizeBytes;
    case 'absent':
    case 'unusable':
      return 0;
  }
}

/** A progress bar: how far, what it is about, and how far in words. */
export interface AiProgress {
  /** 0 to 100, or `null` when how far it is cannot be known. */
  readonly percent: number | null;
  readonly label: string;
  readonly valueText: string | null;
}

/**
 * What a model is to sites while the person can choose one: `in-use`, the model in use, which pages are
 * answered by; `not-ready`, the model in use, which cannot answer them yet; `null`, another.
 */
export type AiUse = 'in-use' | 'not-ready' | null;

/** One model as the section shows it. */
export interface AiModelView {
  readonly model: AiModel;
  /** The one line that says where the model stands. */
  readonly line: string;
  /** The line is about something that went wrong. */
  readonly problem: boolean;
  readonly progress: AiProgress | null;
  /** The buttons, in order. */
  readonly actions: readonly AiActionId[];
  /** How much a removal would delete: what is on this computer of the file. */
  readonly onDisk: number;
  readonly use: AiUse;
}

/**
 * Whether the section offers to add a model file of the person's own: `yes`; `full`, it shows the way and says
 * that as many were added as Oriel keeps, so that one of them must go first; `no`, it says nothing of it.
 */
export type AiAdding = 'yes' | 'full' | 'no';

/**
 * What the section shows under the switch:
 * - `note`: no model is listed, and why. A file of the person's own may be added all the same (`adding`).
 * - `choice`: the switch is on. "Chosen by Oriel", with `oriel` under it, then every model to choose from, and
 *   whether a file of the person's own can be added to them (`adding`).
 * - `list`: the switch is off. The models that have something on this computer, to be removed; often none.
 */
export type AiView =
  | { readonly kind: 'note'; readonly text: string; readonly adding: AiAdding }
  | {
      readonly kind: 'choice';
      readonly oriel: string;
      readonly models: readonly AiModelView[];
      readonly adding: AiAdding;
    }
  | { readonly kind: 'list'; readonly models: readonly AiModelView[] };

/** What the section says where none of Oriel's own models can run, and a file of the person's own may. */
const NONE_OFFERED = 'This computer has too little memory for the models Oriel offers.';
/** What the button that adds a file says of itself once as many were added as Oriel keeps. */
export const ADD_FULL =
  'No more model files can be added. To add another, remove one that you added.';

/** What a model is to sites: the model in use is ready for them, or not yet. */
function useOf({ model, status }: AiModelState, active: string | null): AiUse {
  if (model.id !== active) {
    return null;
  }
  return status.kind === 'ready' ? 'in-use' : 'not-ready';
}

/** What the section shows under the switch, from the `ai` slice and the switch. */
export function aiView(state: AiState, switchedOn: boolean, bytes: Bytes): AiView {
  const { models, active } = state;
  if (!models.length) {
    if (!state.canAdd) {
      return {
        kind: 'note',
        text: 'This computer has too little memory to run an AI model.',
        adding: 'no',
      };
    }
    // None of Oriel's own models runs here. A smaller one of the person's own may: while the switch is on,
    // they can add its file.
    return {
      kind: 'note',
      text: switchedOn ? `${NONE_OFFERED} You can add a model file of your own.` : NONE_OFFERED,
      adding: switchedOn ? 'yes' : 'no',
    };
  }
  // The main process says so of every model: what runs them cannot run here.
  if (models.every(({ status }) => status.kind === 'unusable')) {
    return { kind: 'note', text: 'On-device AI cannot run on this computer.', adding: 'no' };
  }
  if (!switchedOn) {
    // Nothing to choose, and only what can be removed.
    return {
      kind: 'list',
      models: models
        .filter(({ status }) => status.kind !== 'absent' && status.kind !== 'unusable')
        .map((each) => modelView(each, null, bytes)),
    };
  }
  const picked = models.find(({ model }) => model.id === state.picked)?.model;
  return {
    kind: 'choice',
    oriel: picked
      ? `Oriel picks ${picked.name} for this computer.`
      : 'Oriel picks no model by itself on this computer. Choose one for sites to use.',
    models: models.map((each) => modelView(each, useOf(each, active), bytes)),
    adding: addingTo(state),
  };
}

/**
 * Whether a file can be added to the models that are listed. Where none can and some were, the list of them is
 * full: nothing else stands in the way while models are listed that can run.
 */
function addingTo({ models, canAdd }: AiState): AiAdding {
  if (canAdd) {
    return 'yes';
  }
  return models.some(({ model }) => model.origin === 'added') ? 'full' : 'no';
}

/** One model as the section shows it: its line, its progress and its buttons, by where it stands. */
export function modelView(entry: AiModelState, use: AiUse, bytes: Bytes): AiModelView {
  const { model, status } = entry;
  const view = (
    line: string,
    actions: readonly (AiActionId | false)[],
    extra: Partial<Pick<AiModelView, 'problem' | 'progress'>> = {},
  ): AiModelView => ({
    model,
    line,
    problem: extra.problem ?? false,
    progress: extra.progress ?? null,
    actions: actions.filter((action): action is AiActionId => action !== false),
    onDisk: bytesOnDisk(model, status),
    use,
  });
  const size = bytes(model.sizeBytes);
  const kept = (received: number): string => `${bytes(received)} of ${size}`;
  const bar = (verb: string, received: number): AiProgress => ({
    percent: percentOf(received, model.sizeBytes),
    label: `${verb} ${model.name}`,
    valueText: kept(received),
  });
  const checking = { percent: null, label: `Checking ${model.name}`, valueText: null };

  if (status.kind === 'unusable') {
    return view('This model cannot run on this computer.', []);
  }
  if (model.origin === 'added') {
    // A file the person added is copied, never fetched, and Oriel keeps no way back to the file it came from.
    switch (status.kind) {
      case 'copying':
        return view(kept(status.receivedBytes), ['stop'], {
          progress: bar('Copying', status.receivedBytes),
        });
      case 'checking':
        return view('Checking the file', [], { progress: checking });
      case 'ready':
        return view('Ready', ['remove']);
      case 'stopped':
        return view('The model stopped working.', ['restart', 'remove'], { problem: true });
      case 'failed':
        return view(
          `${failureOf(model, status.reason)} To try again, remove it and add the file again.`,
          ['remove'],
          { problem: true },
        );
      case 'absent':
      // The three below are states of a download, which the main process never says of such a file.
      case 'waiting':
      case 'downloading':
      case 'partial':
        return view(
          'Oriel’s copy of this file is gone or was changed. To use the model again, remove it and add the file again.',
          ['remove'],
          { problem: true },
        );
    }
  }
  const removable = model.origin !== 'shipped';
  switch (status.kind) {
    case 'absent':
      return view(
        model.source ? `Not downloaded. The file comes from ${model.source}.` : 'Not downloaded.',
        ['download'],
      );
    case 'waiting':
      return view(
        status.receivedBytes > 0
          ? `Waiting for another download to finish. ${kept(status.receivedBytes)} is on this computer.`
          : 'Waiting for another download to finish.',
        ['cancel'],
      );
    case 'downloading':
      return view(kept(status.receivedBytes), ['cancel'], {
        progress: bar('Downloading', status.receivedBytes),
      });
    case 'copying':
      return view(kept(status.receivedBytes), [], {
        progress: bar('Copying', status.receivedBytes),
      });
    case 'partial':
      return view(`Download stopped. ${kept(status.receivedBytes)} is on this computer.`, [
        'continue',
        removable && 'remove',
      ]);
    case 'failed': {
      const some = status.receivedBytes > 0;
      const line = failureOf(model, status.reason);
      return view(
        some ? `${line} ${kept(status.receivedBytes)} is on this computer.` : line,
        ['retry', some && removable && 'remove'],
        { problem: true },
      );
    }
    case 'checking':
      return view('Checking the file', [], { progress: checking });
    case 'ready':
      return view(model.origin === 'shipped' ? 'Ready. This model came with Oriel.' : 'Ready', [
        removable && 'remove',
      ]);
    case 'stopped':
      return view('The model stopped working.', ['restart', removable && 'remove'], {
        problem: true,
      });
  }
}

function percentOf(received: number, size: number): number {
  return size > 0 ? Math.min(100, Math.max(0, Math.round((received / size) * 100))) : 0;
}

/** Where a model stands, in a few words: a change of it is news. A download that moves on is not. */
function phaseOf(status: AiStatus): string {
  return status.kind === 'failed' ? `failed ${status.reason}` : status.kind;
}

/** Which models there are and where each stands, in a few words: two slices that say the same are one moment. */
export function aiPhase({ models }: AiState): string {
  return models.map(({ model, status }) => `${model.id} ${phaseOf(status)}`).join('|');
}

/** The news of a model that went from `was` to `status`. `named`: the news names the model. */
function changeNews(model: AiModel, was: AiStatus, status: AiStatus, named: boolean): string {
  if (phaseOf(was) === phaseOf(status)) {
    return '';
  }
  const { name } = model;
  const of = named ? ` of ${name}` : '';
  switch (status.kind) {
    case 'waiting':
      return named
        ? `${name} is waiting for another download to finish`
        : 'Waiting for another download to finish';
    case 'downloading':
      return `Download${of} ${status.receivedBytes > 0 ? 'continued' : 'started'}`;
    case 'copying':
      return named ? `Copying ${name}` : 'Copying the file';
    case 'partial':
      return `Download${of} stopped`;
    case 'failed':
      return failureOf(model, status.reason, of);
    case 'checking':
      if (was.kind === 'downloading') {
        return `Download${of} finished. Checking the file`;
      }
      if (was.kind === 'copying') {
        return `Copy${of} finished. Checking the file`;
      }
      return named ? `Checking ${name}` : 'Checking the file';
    case 'ready':
      return `${name} is ready`;
    case 'stopped':
      return named ? `${name} stopped working.` : 'The model stopped working.';
    case 'absent':
      if (model.origin === 'added') {
        // Still listed, and without its copy: a copy that is not the file that was added is deleted. A file
        // that is removed leaves the list, which is other news (`departureNews`).
        return was.kind === 'unusable' ? '' : `Oriel’s copy of ${name} is gone or was changed`;
      }
      if (was.kind === 'downloading' || was.kind === 'waiting') {
        return `Download${of} stopped`;
      }
      return was.kind === 'unusable' ? '' : `${name} removed from this computer`;
    case 'unusable':
      return '';
  }
}

/** The news of a model that came into the list: a file the person added, which is being copied. */
function arrivalNews({ model, status }: AiModelState, named: boolean): string {
  if (status.kind !== 'copying') {
    return '';
  }
  return named ? `Copying ${model.name}` : 'Copying the file';
}

/**
 * The news of a model that left the list: a file the person added, whose copy was stopped or deleted. Another
 * model that leaves says nothing of its file.
 */
function departureNews({ model, status }: AiModelState): string {
  if (model.origin !== 'added') {
    return '';
  }
  return status.kind === 'copying'
    ? `Copying ${model.name} stopped`
    : `${model.name} removed from this computer`;
}

/** Ends a piece of news as a sentence, to stand among others. */
const sentence = (news: string): string => (news.endsWith('.') ? news : `${news}.`);

/**
 * What to say when the models go from `before` to `now`, once, politely: for each model, a download that
 * started, stopped, failed (and why), finished, a copy that started, stopped or failed, a model that is ready,
 * stopped working or was removed. Never how far a download or a copy has got: that is on the page, and said
 * at every change it would drown everything else. `named`: each piece of news names its model, as it must
 * where the section lists more than one.
 */
export function aiNews(before: AiState, now: AiState, named: boolean): string {
  const earlier = new Map(before.models.map(({ model, status }) => [model.id, status]));
  const still = new Set(now.models.map(({ model }) => model.id));
  const said = [
    ...now.models.map((entry) => {
      const was = earlier.get(entry.model.id);
      return was ? changeNews(entry.model, was, entry.status, named) : arrivalNews(entry, named);
    }),
    ...before.models.filter(({ model }) => !still.has(model.id)).map(departureNews),
  ].filter(Boolean);
  return said.length > 1 ? said.map(sentence).join(' ') : (said[0] ?? '');
}

/**
 * The question Remove asks: what it deletes, how much, and what becomes of the choice. A file the person
 * added is Oriel's copy of it: their own file stays where it is.
 */
export function removeQuestion(
  { model, onDisk }: AiModelView,
  { chosen, active }: Pick<AiState, 'chosen' | 'active'>,
  bytes: Bytes,
): ConfirmRequest {
  const size = bytes(onDisk);
  const added = model.origin === 'added';
  const what = added
    ? `This deletes Oriel’s copy of the model (${size}) from this computer. The file you added it from stays as it is.`
    : `This deletes the model’s file (${size}) from this computer.`;
  let then = '';
  if (chosen === model.id) {
    then = ' Your choice of model goes back to “Chosen by Oriel”.';
  } else if (active === model.id && !added) {
    then = ' Sites cannot use on-device AI until it is downloaded again.';
  }
  return {
    title: `Remove ${model.name}?`,
    message: `${what}${then}`,
    confirm: 'Remove',
    destructive: true,
  };
}
