import {
  Component,
  computed,
  type ElementRef,
  inject,
  input,
  linkedSignal,
  viewChild,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import type {
  AiDownloadFailure,
  AiModel,
  AiModelState,
  AiState,
  AiStatus,
  InvokeChannel,
} from '@oriel/contract';
import { OriBytes } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { Confirm } from '../../shared/confirm';
import { ListFocus } from '../../shared/list-focus';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';

/** Sizes as the Downloads page writes them: "1.2 GB". */
type Bytes = (bytes: number) => string;

/**
 * Each button: its words, which of the model's controls it is (a button of the same kind takes focus when one
 * leaves), and what it asks the main process for.
 */
const ACTIONS = {
  download: { label: 'Download', part: 'main', channel: 'ai:download' },
  continue: { label: 'Continue', part: 'main', channel: 'ai:download' },
  retry: { label: 'Try again', part: 'main', channel: 'ai:download' },
  cancel: { label: 'Cancel', part: 'main', channel: 'ai:cancel' },
  restart: { label: 'Try again', part: 'main', channel: 'ai:restart' },
  remove: { label: 'Remove', part: 'remove', channel: 'ai:remove' },
} as const satisfies Readonly<
  Record<string, { label: string; part: 'main' | 'remove'; channel: AiChannel }>
>;

/** The requests about one model, which each name it by its id. */
type AiChannel = Exclude<Extract<InvokeChannel, `ai:${string}`>, 'ai:add-file'>;
export type AiActionId = keyof typeof ACTIONS;

/** A refused request, in one sentence and the next step. */
const REFUSED: Readonly<Record<Exclude<AiChannel, 'ai:remove'>, string>> = {
  'ai:download': 'The download did not start. Try again.',
  'ai:cancel': 'The download did not stop. Try again.',
  'ai:restart': 'The model did not start again. Try again.',
};

/** Why a download failed, as the status line says it. */
function failure(reason: AiDownloadFailure, source: string | null): string {
  switch (reason) {
    case 'network':
      return 'Download failed. The connection was lost.';
    case 'space':
      return 'Download failed. The disk has too little free space for the file.';
    case 'disk':
      return 'Download failed. The file could not be saved.';
    case 'gone':
      // Only a file that is fetched can be gone; one that came with Oriel has no site to name.
      return source
        ? `Download failed. ${source} no longer offers this file.`
        : 'Download failed. The file is no longer offered.';
    case 'mismatch':
      return 'Download failed. The file that arrived was not the right one, so it was deleted.';
  }
}

/**
 * The model this section shows, and where it stands: the one in use, or the first this computer is offered
 * while none is in use. `null`: this computer is offered none.
 */
export function shownModel({ models, active }: AiState): AiModelState | null {
  return models.find(({ model }) => model.id === active) ?? models[0] ?? null;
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

/** The model as the section shows it. */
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
}

/** What the section shows under the switch: a note, the model, or nothing. */
export type AiView =
  | { readonly kind: 'nothing' }
  | { readonly kind: 'note'; readonly text: string }
  | ({ readonly kind: 'model' } & AiModelView);

/**
 * What the section shows under the switch, from the `ai` slice and the switch. The model shows while the switch is
 * on, and also while anything of its file is on the disk, so that it can be removed with the switch off.
 */
export function aiView(state: AiState, switchedOn: boolean, bytes: Bytes): AiView {
  const shown = shownModel(state);
  if (!shown) {
    return { kind: 'note', text: 'This computer has too little memory to run an AI model.' };
  }
  const { model, status } = shown;
  if (status.kind === 'unusable') {
    return { kind: 'note', text: 'On-device AI cannot run on this computer.' };
  }
  if (!switchedOn && status.kind === 'absent') {
    return { kind: 'nothing' };
  }
  const shipped = model.origin === 'shipped';
  const size = bytes(model.sizeBytes);
  const kept = (received: number): string => `${bytes(received)} of ${size}`;
  const removable = !shipped;
  const view = (
    line: string,
    actions: readonly (AiActionId | false)[],
    extra: Partial<Pick<AiModelView, 'problem' | 'progress'>> = {},
  ): AiView => ({
    kind: 'model',
    model,
    line,
    problem: extra.problem ?? false,
    progress: extra.progress ?? null,
    actions: actions.filter((action): action is AiActionId => action !== false),
    onDisk: bytesOnDisk(model, status),
  });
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
        progress: {
          percent: percentOf(status.receivedBytes, model.sizeBytes),
          label: `Downloading ${model.name}`,
          valueText: kept(status.receivedBytes),
        },
      });
    case 'copying':
      return view(kept(status.receivedBytes), [], {
        progress: {
          percent: percentOf(status.receivedBytes, model.sizeBytes),
          label: `Copying ${model.name}`,
          valueText: kept(status.receivedBytes),
        },
      });
    case 'partial':
      return view(`Download stopped. ${kept(status.receivedBytes)} is on this computer.`, [
        'continue',
        removable && 'remove',
      ]);
    case 'failed': {
      const some = status.receivedBytes > 0;
      const line = failure(status.reason, model.source);
      return view(
        some ? `${line} ${kept(status.receivedBytes)} is on this computer.` : line,
        ['retry', some && removable && 'remove'],
        { problem: true },
      );
    }
    case 'checking':
      return view('Checking the file', [], {
        progress: { percent: null, label: `Checking ${model.name}`, valueText: null },
      });
    case 'ready':
      return view(shipped ? 'Ready. This model came with Oriel.' : 'Ready', [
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

/**
 * Which model the section shows and where it stands, in a few words: a change of it is news. A download that
 * moves on is not.
 */
function phaseOf(state: AiState): string {
  const shown = shownModel(state);
  if (!shown) {
    return 'none';
  }
  const { model, status } = shown;
  return `${model.id} ${status.kind === 'failed' ? `failed ${status.reason}` : status.kind}`;
}

/**
 * What to say when the model goes from `before` to `now`, once, politely: a download that started, stopped,
 * failed (and why), finished, a model that is ready, stopped working or was removed. Never how far a download
 * has got: that is on the page, and said at every change it would drown everything else.
 */
export function aiNews(before: AiState, now: AiState): string {
  const shown = shownModel(now);
  const shownBefore = shownModel(before);
  // Another model in its place is no change of this one's state.
  if (!shown || shownBefore?.model.id !== shown.model.id) {
    return '';
  }
  const { model, status } = shown;
  const was = shownBefore.status.kind;
  switch (status.kind) {
    case 'waiting':
      return 'Waiting for another download to finish';
    case 'downloading':
      return status.receivedBytes > 0 ? 'Download continued' : 'Download started';
    case 'copying':
      return 'Copying the file';
    case 'partial':
      return 'Download stopped';
    case 'failed':
      return failure(status.reason, model.source);
    case 'checking':
      return was === 'downloading' ? 'Download finished. Checking the file' : 'Checking the file';
    case 'ready':
      return `${model.name} is ready`;
    case 'stopped':
      return 'The model stopped working.';
    case 'absent':
      if (was === 'downloading' || was === 'waiting') {
        return 'Download stopped';
      }
      return was === 'unusable' ? '' : `${model.name} removed from this computer`;
    case 'unusable':
      return '';
  }
}

let nextId = 0;

/**
 * The on-device AI section of the Settings page, under its switch: the model this computer is offered, where
 * its file stands, and what can be done about it, or a note when no model can run here. The main process owns
 * all of it (`BrowserState.ai()`); this draws it and sends the person's requests.
 *
 * A button that a change of state takes away (Download becomes Cancel, Cancel becomes Continue, Remove leaves
 * Download) takes focus with it, whether the person asked for the change or the download moved on by itself.
 * `ListFocus` gives focus to the button that took its place, or to the model's name when no button is left, or
 * to `otherwise` when the model itself leaves.
 */
@Component({
  selector: 'ori-on-device-ai',
  imports: [ListFocus, MatButton, MatIcon, MatProgressBar, OriBytes],
  providers: [OriBytes],
  templateUrl: './on-device-ai.html',
  styleUrl: './on-device-ai.scss',
})
export class OnDeviceAi {
  /** The switch above is on: sites may use the model. */
  readonly switchedOn = input.required<boolean>();
  /** What takes focus when the model leaves the section with the focus in it: the switch is off, the file gone. */
  readonly otherwise = input<HTMLElement | null>(null);

  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly confirm = inject(Confirm);
  private readonly notifier = inject(Notifier);
  private readonly bytes = inject(OriBytes);
  private readonly name = viewChild<ElementRef<HTMLElement>>('name');

  /** Starts every id in the section: ids are unique in the window, and several tabs can show Settings. */
  protected readonly id = `ori-on-device-ai-${nextId++}`;
  protected readonly actions = ACTIONS;

  private readonly view = computed(() =>
    aiView(this.state.ai(), this.switchedOn(), (bytes) => this.bytes.transform(bytes)),
  );
  protected readonly note = computed(() => {
    const view = this.view();
    return view.kind === 'note' ? view.text : null;
  });
  protected readonly shown = computed<AiModelView | null>(() => {
    const view = this.view();
    return view.kind === 'model' ? view : null;
  });

  /** The model is the one entry of the section's list, for `ListFocus`. */
  protected readonly entries = computed(() => {
    const shown = this.shown();
    return shown ? [shown.model.id] : [];
  });
  /** Focus goes to the model's name when none of its buttons is left, and elsewhere when the model is gone. */
  protected readonly fallback = computed(() => this.name()?.nativeElement ?? this.otherwise());

  /** The slice, compared by where the model stands: a download that only moves on is the same moment. */
  private readonly moment = computed(() => this.state.ai(), {
    equal: (a, b) => phaseOf(a) === phaseOf(b),
  });
  /**
   * The words of the section's status region: empty when the page opens, then what changed last. The region is
   * there from the start, so that each change is announced, and only a change is.
   */
  protected readonly announcement = linkedSignal<AiState, string>({
    source: this.moment,
    computation: (now, previous) => (previous ? aiNews(previous.source, now) : ''),
  });

  protected act(id: AiActionId, view: AiModelView): void {
    if (id === 'remove') {
      void this.remove(view);
      return;
    }
    const { channel } = ACTIONS[id];
    void this.request(channel, view.model, REFUSED[channel]);
  }

  /** Remove deletes a file that takes a long time to fetch again: it asks first. */
  private async remove({ model, onDisk }: AiModelView): Promise<void> {
    const sure = await this.confirm.ask({
      title: `Remove ${model.name}?`,
      message: `This deletes the model’s file (${this.bytes.transform(onDisk)}) from this computer. Sites cannot use on-device AI until it is downloaded again.`,
      confirm: 'Remove',
      destructive: true,
    });
    if (sure) {
      await this.request('ai:remove', model, `${model.name} was not removed. Try again.`);
    }
  }

  /**
   * Asks the main process for a change to a model. How it goes is in the `ai` slice; a refusal is said in a
   * notice.
   */
  private async request(channel: AiChannel, model: AiModel, refused: string): Promise<void> {
    try {
      await this.bridge.invoke(channel, { id: model.id });
    } catch {
      this.notifier.show({ message: refused });
    }
  }
}
