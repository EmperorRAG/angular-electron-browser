import { booleanAttribute, Component, computed, input, model, output } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatCheckbox } from '@angular/material/checkbox';
import { MatIcon } from '@angular/material/icon';
import { OriPermissionDecision, OriPermissionKind } from '../models';
import { OriDisplayUrl } from '../pipes/display-url';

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
 * A site asking for a capability. A non-modal WAI-ARIA `dialog` labelled by its heading and described by
 * the request; it does not steal focus from the page (the shell moves focus to it — e.g. on F6 — or
 * announces it). Escape dismisses without deciding. Allow and Block carry equal visual weight on purpose.
 */
@Component({
  selector: 'ori-permission-prompt',
  imports: [MatButton, MatIconButton, MatCheckbox, MatIcon, OriDisplayUrl],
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
   * Who asks. The origin of the requesting site, e.g. `https://meet.example.com`, is shown as its host. Text that
   * is no web address is shown as it is, for an asker that has no host: "This file".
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

  protected decide(allow: boolean): void {
    this.decided.emit({ permission: this.permission(), allow, remember: this.remember() });
  }
}
