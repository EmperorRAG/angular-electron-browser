import { Component, computed, inject, input } from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import type { OriPermissionKind, Prompt } from '@oriel/contract';
import { OriToolbarAction } from 'oriel-ui';
import { PromptView } from '../../../state/prompt-view';
import { tooltipSide } from '../tooltip-side';

const PERMISSION_ICONS: Readonly<Record<OriPermissionKind, string>> = {
  camera: 'ori:videocam',
  microphone: 'ori:mic',
  location: 'ori:location_on',
  notifications: 'ori:notifications',
  clipboard: 'ori:content_paste',
  'language-model': 'ori:neurology',
};

/**
 * A question of the page that was put aside without an answer waits behind this button. Choosing it shows the
 * question again. The button's name says what is waiting, and its icon is the icon of the thing asked for.
 */
@Component({
  selector: 'ori-waiting-question',
  imports: [MatIconButton, MatIcon, OriToolbarAction],
  template: `
    <button
      matIconButton
      type="button"
      class="waiting-question"
      [oriToolbarAction]="label()"
      [tooltipPosition]="side()"
      (click)="prompts.bringBack()"
    >
      <mat-icon aria-hidden="true" [svgIcon]="icon()" />
    </button>
  `,
  styleUrl: './waiting-question.scss',
})
export class WaitingQuestion {
  protected readonly prompts = inject(PromptView);
  protected readonly side = tooltipSide();

  readonly question = input.required<Prompt>();

  protected readonly label = computed(() => {
    switch (this.question().kind) {
      case 'permission':
        return 'Show the request from this site';
      case 'signIn':
        return 'Show the sign-in request';
      case 'external':
        return 'Show the request to open another app';
    }
  });

  protected readonly icon = computed(() => {
    const question = this.question();
    switch (question.kind) {
      case 'permission':
        return PERMISSION_ICONS[question.permission];
      case 'signIn':
        return 'ori:account_circle';
      case 'external':
        return 'ori:open_in_new';
    }
  });
}
