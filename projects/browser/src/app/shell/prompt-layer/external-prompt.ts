import { Component, computed, input, output } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { readable } from '@oriel/contract';
import { siteName } from './prompt-text';

/** How much of the address is shown: enough to see where it leads, not so much that the question is lost. */
const ADDRESS_LENGTH = 80;
/** A scheme is a short word (`mailto`, `tel`); one that is not is cut like any other text a page chose. */
const SCHEME_LENGTH = 24;

let nextId = 0;

/**
 * A page asking leave to open a link in another app (`mailto:`, `tel:`, an app's own scheme). Like the
 * library's permission prompt it is a WAI-ARIA `dialog` that is not modal, labelled by its heading and
 * described by who asks and what would open. "Open" and "Cancel" carry equal weight, as "Allow" and "Block"
 * do: the card must not nudge. Escape is "Cancel".
 */
@Component({
  selector: 'ori-external-prompt',
  imports: [MatButton],
  template: `
    <h2 class="prompt-card__title" [id]="titleId">Open another app?</h2>

    <div class="prompt-card__request" [id]="requestId">
      <p class="prompt-card__sentence">{{ request() }}</p>
      <p class="external__address" dir="ltr">{{ address() }}</p>
    </div>

    <div class="prompt-card__actions">
      <button matButton="outlined" type="button" (click)="decided.emit(false)">Cancel</button>
      <button matButton="outlined" type="button" (click)="decided.emit(true)">Open</button>
    </div>
  `,
  styleUrls: ['./prompt-card.scss', './external-prompt.scss'],
  host: {
    role: 'dialog',
    tabindex: '-1',
    '[attr.aria-labelledby]': 'titleId',
    '[attr.aria-describedby]': 'requestId',
    '(keydown.escape)': 'decided.emit(false)',
  },
})
export class ExternalPrompt {
  /** The page that asks, as its origin: `https://mail.example`. */
  readonly origin = input.required<string>();
  /** The kind of link: `mailto`, `tel`, an app's own scheme. */
  readonly scheme = input.required<string>();
  /** The address that would be handed to the other app. */
  readonly url = input.required<string>();

  /** `true` for "Open", `false` for "Cancel" and Escape. */
  readonly decided = output<boolean>();

  protected readonly titleId = `ori-external-title-${nextId}`;
  protected readonly requestId = `ori-external-request-${nextId++}`;

  protected readonly request = computed(() => {
    const who = siteName(this.origin()) || 'This page';
    const kind = readable(this.scheme(), SCHEME_LENGTH);
    return `${who} wants to open this ${kind ? `${kind} link` : 'link'} in another app:`;
  });

  protected readonly address = computed(() => readable(this.url(), ADDRESS_LENGTH));
}
