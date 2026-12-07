import { Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { MatButton } from '@angular/material/button';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { readable, serverName } from './prompt-text';

/** What the person typed, for as long as it takes to hand it on. */
export interface SignInDetails {
  readonly username: string;
  readonly password: string;
}

const NOTHING: SignInDetails = { username: '', password: '' };
/** A realm is the server's own choice of words: this much of it is quoted. */
const REALM_LENGTH = 80;

let nextId = 0;

/**
 * A server asking for a user name and password (HTTP authentication). Like the library's permission prompt it
 * is a WAI-ARIA `dialog` that is not modal, labelled by its heading and described by who asks; the layer moves
 * focus into it or announces it. Escape is "Cancel".
 *
 * The password is never shown, and neither value outlives the answer: both fields are emptied the moment the
 * answer is handed on.
 */
@Component({
  selector: 'ori-sign-in-prompt',
  imports: [FormField, FormRoot, MatButton, MatFormField, MatInput, MatLabel],
  templateUrl: './sign-in-prompt.html',
  styleUrls: ['./prompt-card.scss', './sign-in-prompt.scss'],
  host: {
    role: 'dialog',
    tabindex: '-1',
    '[attr.aria-labelledby]': 'titleId',
    '[attr.aria-describedby]': 'requestId',
    '(keydown.escape)': 'cancel($event)',
  },
})
export class SignInPrompt {
  /** The server that asks, as `host:port`. */
  readonly server = input.required<string>();
  /** What the server calls the place it guards. It may be empty. */
  readonly realm = input('');
  /** It is a proxy asking, not the site. */
  readonly proxy = input(false);

  /** "Sign in" was chosen. */
  readonly answered = output<SignInDetails>();
  /** "Cancel" was chosen, or Escape pressed. */
  readonly cancelled = output<void>();

  protected readonly titleId = `ori-sign-in-title-${nextId}`;
  protected readonly requestId = `ori-sign-in-request-${nextId++}`;

  protected readonly request = computed(() => {
    const name = serverName(this.server());
    return this.proxy()
      ? `The proxy ${name} asks for a user name and password.`
      : `${name} asks for a user name and password.`;
  });

  /** The realm, in quotation marks and with its speaker named: the words are the server's, not Oriel's. */
  protected readonly said = computed(() => {
    const realm = readable(this.realm(), REALM_LENGTH);
    return realm ? `${this.proxy() ? 'The proxy' : 'The site'} says: “${realm}”` : '';
  });

  private readonly details = signal<SignInDetails>(NOTHING);
  // No rule makes either field required: a server may accept an empty user name or password, and it is the
  // server that says whether the answer was right.
  protected readonly detailsForm = form(this.details, {
    submission: {
      action: async (field) => {
        const { username, password } = field().value();
        field().reset(NOTHING);
        this.answered.emit({ username, password });
        return undefined;
      },
    },
  });

  private readonly username = viewChild.required<ElementRef<HTMLInputElement>>('username');

  /** Puts focus in the user name field, where a person starts. */
  focus(): void {
    this.username().nativeElement.focus();
  }

  protected cancel(event?: Event): void {
    // While text is being composed, Escape belongs to the composition: it withdraws the text on offer.
    if (event instanceof KeyboardEvent && event.isComposing) {
      return;
    }
    this.detailsForm().reset(NOTHING);
    this.cancelled.emit();
  }
}
