import { booleanAttribute, Component, computed, input, model, output } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatCheckbox } from '@angular/material/checkbox';
import { MatIcon } from '@angular/material/icon';
import { OriPermissionDecision, OriPermissionKind } from '../models';

const REQUESTS: Readonly<Record<OriPermissionKind, { icon: string; text: string }>> = {
  camera: { icon: 'ori:videocam', text: 'Use your camera' },
  microphone: { icon: 'ori:mic', text: 'Use your microphone' },
  location: { icon: 'ori:location_on', text: 'Know your location' },
  notifications: { icon: 'ori:notifications', text: 'Show notifications' },
  clipboard: { icon: 'ori:content_paste', text: 'See text and images copied to the clipboard' },
  'language-model': { icon: 'ori:neurology', text: 'Use the AI model on this computer' },
};

let nextId = 0;

/**
 * Who asks, as the heading names them: a website by the host of its origin, with its port, exactly as the origin
 * has it. `www.` stays: `www.meet.example` and `meet.example` are two sites, each with an answer of its own, and
 * the question is about the one that asks. Text that is no web address stays as it is.
 */
function askerOf(origin: string): string {
  if (!URL.canParse(origin)) {
    return origin;
  }
  const url = new URL(origin);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.host : origin;
}

/**
 * A site asking for a capability. A non-modal WAI-ARIA `dialog` labelled by its heading and described by
 * the request; it does not steal focus from the page (the shell moves focus to it — e.g. on F6 — or
 * announces it). Escape dismisses without deciding. Allow and Block carry equal visual weight on purpose.
 */
@Component({
  selector: 'ori-permission-prompt',
  imports: [MatButton, MatIconButton, MatCheckbox, MatIcon],
  templateUrl: './permission-prompt.html',
  styleUrl: './permission-prompt.scss',
  host: {
    class: 'ori-permission-prompt',
    role: 'dialog',
    tabindex: '-1',
    '[attr.aria-labelledby]': 'titleId',
    '[attr.aria-describedby]': 'requestId',
    '(keydown.escape)': 'dismissed.emit()',
  },
})
export class OriPermissionPrompt {
  /**
   * Who asks. The origin of the requesting site, e.g. `https://meet.example.com`, is shown as its host, exactly
   * (`www.` is not dropped). Text that is no web address is shown as it is, for an asker that has no host:
   * "This file".
   */
  readonly origin = input.required<string>();
  readonly permission = input.required<OriPermissionKind>();
  /** Offer “Remember this decision”. */
  readonly rememberable = input(true, { transform: booleanAttribute });
  readonly remember = model(false);

  readonly decided = output<OriPermissionDecision>();
  readonly dismissed = output<void>();

  protected readonly titleId = `ori-permission-title-${nextId}`;
  protected readonly requestId = `ori-permission-request-${nextId++}`;
  protected readonly request = computed(() => REQUESTS[this.permission()]);
  protected readonly asker = computed(() => askerOf(this.origin()));

  protected decide(allow: boolean): void {
    this.decided.emit({ permission: this.permission(), allow, remember: this.remember() });
  }
}
