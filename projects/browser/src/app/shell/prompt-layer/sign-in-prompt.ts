import {
  Component,
  computed,
  ElementRef,
  input,
  linkedSignal,
  output,
  viewChild,
} from '@angular/core';
import { form, FormField, FormRoot, validate } from '@angular/forms/signals';
import { MatButton } from '@angular/material/button';
import { MatError, MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MAX_CREDENTIAL_LENGTH, quotable } from '@oriel/contract';
import { serverName } from './prompt-text';

/** What the person typed, for as long as it takes to hand it on. */
export interface SignInDetails {
  readonly username: string;
  readonly password: string;
}

const NOTHING: SignInDetails = { username: '', password: '' };
/** A realm is the server's own choice of words: this much of it is quoted. */
const REALM_LENGTH = 80;
/** The longest user name or password, as people write the number. */
const LONGEST = MAX_CREDENTIAL_LENGTH.toLocaleString('en');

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
  imports: [FormField, FormRoot, MatButton, MatError, MatFormField, MatIcon, MatInput, MatLabel],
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
  /** What is typed would travel to the site without encryption. */
  readonly insecure = input(false);
  /** The server refused the answer it was given before: this is the same question again. */
  readonly retry = input(false);
  /** The user name of the answer that was refused. The person starts again from it. */
  readonly tried = input('');

  /** "Sign in" was chosen. */
  readonly answered = output<SignInDetails>();
  /** "Cancel" was chosen, or Escape pressed. */
  readonly cancelled = output<void>();

  protected readonly titleId = `ori-sign-in-title-${nextId}`;
  protected readonly requestId = `ori-sign-in-request-${nextId++}`;

  protected readonly request = computed(() => {
    const name = serverName(this.server(), this.insecure());
    return this.proxy()
      ? `The proxy ${name} asks for a user name and password.`
      : `${name} asks for a user name and password.`;
  });

  /** Whose words the realm is: they are the server's, not Oriel's, and the card says so. */
  protected readonly speaker = computed(() => (this.proxy() ? 'The proxy' : 'The site'));
  /** The realm, fit to stand between quotation marks. Empty when the server names no place. */
  protected readonly quoted = computed(() => quotable(this.realm(), REALM_LENGTH));

  private readonly details = linkedSignal<SignInDetails>(() => ({
    username: this.tried(),
    password: '',
  }));
  // No rule makes either field required: a server may accept an empty user name or password, and it is the
  // server that says whether the answer was right. The length is held to what the main process takes. It is a
  // rule that says so, not the field's own `maxlength`: that would cut a pasted password short without a word.
  protected readonly detailsForm = form(
    this.details,
    (path) => {
      validate(path.username, ({ value }) =>
        value().length > MAX_CREDENTIAL_LENGTH
          ? { kind: 'tooLong', message: `Use a user name of ${LONGEST} characters or fewer.` }
          : undefined,
      );
      validate(path.password, ({ value }) =>
        value().length > MAX_CREDENTIAL_LENGTH
          ? { kind: 'tooLong', message: `Use a password of ${LONGEST} characters or fewer.` }
          : undefined,
      );
    },
    {
      submission: {
        action: async (field) => {
          const { username, password } = field().value();
          field().reset(NOTHING);
          this.answered.emit({ username, password });
          return undefined;
        },
        // WCAG 3.3.1: take the person to the problem instead of leaving them at the button.
        onInvalid: (field) => field().errorSummary()[0]?.fieldTree().focusBoundControl(),
      },
    },
  );

  private readonly username = viewChild.required<ElementRef<HTMLInputElement>>('username');

  /**
   * Puts focus in the user name field, where a person starts. A name that is there from the last try is
   * selected: typing replaces it, Tab keeps it.
   */
  focus(): void {
    const field = this.username().nativeElement;
    field.focus();
    field.select();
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
