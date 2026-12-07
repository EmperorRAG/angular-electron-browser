import { Component, computed, input, output } from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { OriDownload } from '../models';
import { OriBytes } from '../pipes/bytes';

const FILE_ICONS: readonly (readonly [RegExp, string])[] = [
  [/\.(png|jpe?g|gif|webp|avif|svg)$/i, 'ori:image'],
  [/\.(zip|tar|gz|tgz|7z|rar|dmg)$/i, 'ori:folder_zip'],
  [/\.(pdf|docx?|odt|txt|md|rtf)$/i, 'ori:description'],
];

/**
 * One download. Its host is a `listitem`: place items in a container with `role="list"` and an
 * accessible name (`aria-label="Downloads"`). Progress is a labelled `progressbar` with a spoken
 * value (`aria-valuetext`); completion and failure are announced once through a polite `status`
 * region — progress ticks are not, so screen readers are not flooded.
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
  readonly download = input.required<OriDownload>();

  readonly pause = output<string>();
  readonly resume = output<string>();
  readonly cancel = output<string>();
  readonly retry = output<string>();
  readonly openFile = output<string>();
  readonly showInFolder = output<string>();

  protected readonly icon = computed(
    () => FILE_ICONS.find(([pattern]) => pattern.test(this.download().fileName))?.[1] ?? 'ori:draft',
  );
  protected readonly active = computed(() => ['in-progress', 'paused'].includes(this.download().state));
  protected readonly sizeKnown = computed(() => this.download().totalBytes > 0);
  protected readonly percent = computed(() => {
    const { receivedBytes, totalBytes } = this.download();
    return totalBytes > 0 ? Math.round((receivedBytes / totalBytes) * 100) : 0;
  });
  /** Announced once, when the state settles. */
  protected readonly announcement = computed(() => {
    const { state, fileName, error } = this.download();
    if (state === 'complete') return `Download complete: ${fileName}`;
    if (state === 'failed') return `Download failed: ${fileName}. ${error ?? ''}`.trim();
    return '';
  });
}
