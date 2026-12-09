import {
  Component,
  computed,
  DOCUMENT,
  effect,
  ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  untracked,
  viewChild,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { OriDownload, OriDownloadState } from '../models';
import { OriBytes } from '../pipes/bytes';

const FILE_ICONS: readonly (readonly [RegExp, string])[] = [
  [/\.(png|jpe?g|gif|webp|avif|svg)$/i, 'ori:image'],
  [/\.(zip|tar|gz|tgz|7z|rar|dmg)$/i, 'ori:folder_zip'],
  [/\.(pdf|docx?|odt|txt|md|rtf)$/i, 'ori:description'],
];

/** What the primary button is in each state: its tooltip, its icon, its name and the output it emits. */
interface PrimaryStep {
  readonly tooltip: string;
  readonly icon: string;
  readonly name: (fileName: string) => string;
  readonly output: 'pause' | 'resume' | 'showInFolder' | 'retry';
}

const RETRY: PrimaryStep = {
  tooltip: 'Retry',
  icon: 'ori:replay',
  name: (fileName) => `Retry ${fileName}`,
  output: 'retry',
};

const PRIMARY: Readonly<Record<OriDownloadState, PrimaryStep>> = {
  'in-progress': {
    tooltip: 'Pause',
    icon: 'ori:pause',
    name: (fileName) => `Pause ${fileName}`,
    output: 'pause',
  },
  paused: {
    tooltip: 'Resume',
    icon: 'ori:play_arrow',
    name: (fileName) => `Resume ${fileName}`,
    output: 'resume',
  },
  complete: {
    tooltip: 'Show in folder',
    icon: 'ori:folder_open',
    name: (fileName) => `Show ${fileName} in folder`,
    output: 'showInFolder',
  },
  failed: RETRY,
  cancelled: RETRY,
};

/**
 * One download. Its host is a `listitem`: place items in a container with `role="list"` and an
 * accessible name (`aria-label="Downloads"`). Progress is a labelled `progressbar` with a spoken
 * value (`aria-valuetext`).
 *
 * The row has one primary button, the same element in every state (`.ori-download-item__primary`):
 * Pause, Resume, Show in folder or Retry. Focus on it survives a change of state. Cancel shows while
 * the download runs; when it leaves with focus on it, focus goes to the primary button.
 *
 * Completion and failure are announced once, through a polite `status` region, and only when the row
 * sees the change happen: a row that is drawn with its download already finished says nothing, and
 * progress ticks are never said. Set `announce` to `false` where another list says the same news.
 */
@Component({
  selector: 'ori-download-item',
  imports: [MatIconButton, MatIcon, MatProgressBar, MatTooltip, OriBytes],
  templateUrl: './download-item.html',
  styleUrl: './download-item.scss',
  host: {
    class: 'ori-download-item',
    role: 'listitem',
    '[class.ori-download-item--failed]': 'download().state === "failed"',
  },
})
export class OriDownloadItem {
  private readonly document = inject(DOCUMENT);

  readonly download = input.required<OriDownload>();
  /** Whether the row says when its download finishes or fails. Off where another list says it. */
  readonly announce = input(true);

  readonly pause = output<string>();
  readonly resume = output<string>();
  readonly cancel = output<string>();
  readonly retry = output<string>();
  readonly openFile = output<string>();
  readonly showInFolder = output<string>();

  // The buttons are Material components: `read` asks for their elements.
  private readonly primaryButton = viewChild.required('primaryButton', { read: ElementRef<HTMLElement> });
  private readonly cancelButton = viewChild('cancelButton', { read: ElementRef<HTMLElement> });

  protected readonly icon = computed(
    () => FILE_ICONS.find(([pattern]) => pattern.test(this.download().fileName))?.[1] ?? 'ori:draft',
  );
  /** The download is running or paused: it can be cancelled, and its progress shows. */
  protected readonly active = computed(() => ['in-progress', 'paused'].includes(this.download().state));
  protected readonly sizeKnown = computed(() => this.download().totalBytes > 0);
  protected readonly percent = computed(() => {
    const { receivedBytes, totalBytes } = this.download();
    return totalBytes > 0 ? Math.round((receivedBytes / totalBytes) * 100) : 0;
  });
  protected readonly primary = computed(() => {
    const { state, fileName } = this.download();
    const step = PRIMARY[state];
    return { tooltip: step.tooltip, icon: step.icon, name: step.name(fileName) };
  });

  /**
   * The state the row last saw its download change to, while it was drawn and allowed to speak. `null` when
   * it has seen no change: a row drawn with its download already finished has nothing to say.
   */
  private readonly seen = linkedSignal<OriDownloadState, OriDownloadState | null>({
    source: () => this.download().state,
    computation: (state, previous) =>
      previous && previous.source !== state && untracked(this.announce) ? state : null,
  });
  /** What the status region says: a finish or a failure the row saw happen. */
  protected readonly announcement = computed(() => {
    const state = this.seen();
    const { fileName, error } = this.download();
    if (state === 'complete') return `Download complete: ${fileName}`;
    if (state === 'failed') return `Download failed: ${fileName}. ${error ?? ''}`.trim();
    return '';
  });

  /**
   * Cancel leaves when the download stops running. If it has focus then, focus goes to the primary button,
   * which stays, and not to the document. An effect of a component runs before the component's template is
   * updated, so Cancel is still on the page here, and it loses focus before it leaves.
   */
  private readonly keepFocus = effect(() => {
    if (this.active()) {
      return;
    }
    const cancel = untracked(this.cancelButton)?.nativeElement;
    if (cancel && this.document.activeElement === cancel) {
      untracked(this.primaryButton).nativeElement.focus();
    }
  });

  protected runPrimary(): void {
    const { id, state } = this.download();
    this[PRIMARY[state].output].emit(id);
  }
}
