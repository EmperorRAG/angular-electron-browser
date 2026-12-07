import { InteractivityChecker, LiveAnnouncer } from '@angular/cdk/a11y';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatActionList, MatListItem, MatListItemIcon } from '@angular/material/list';
import { MatTooltip } from '@angular/material/tooltip';
import { type OriPermissionKind, PERMISSION_KINDS, type SitePermissions } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { PermissionChoice } from './permission-choice';
import {
  CHOICES,
  choicesOf,
  type PermissionChoiceValue,
  PERMISSIONS,
  type SiteFacts,
} from './site-facts';

/** What Tab can stop at, before the checks that only a browser can make. */
const TAB_STOPS = 'a[href], button, input, select, textarea, [tabindex]';
const NO_GRANTS: SitePermissions['grants'] = {};

let nextId = 0;

/**
 * What the site-information popup shows: the site's name, what its connection is, the answers the site has been
 * given, and what can be done about the site. A WAI-ARIA `dialog` that is not modal, named by its heading and
 * described by the connection lines. It takes focus when it appears.
 *
 * It lives exactly as long as the popup is open, so what it remembers between two choices starts afresh each
 * time the popup opens.
 */
@Component({
  selector: 'ori-site-info-panel',
  imports: [
    MatIconButton,
    MatIcon,
    MatTooltip,
    MatActionList,
    MatListItem,
    MatListItemIcon,
    FormField,
    PermissionChoice,
  ],
  templateUrl: './site-info-panel.html',
  styleUrl: './site-info-panel.scss',
  host: {
    class: 'site-info-panel',
    role: 'dialog',
    tabindex: '-1',
    '[attr.aria-labelledby]': 'nameId',
    '[attr.aria-describedby]': 'connectionId',
    '(keydown.tab)': 'leave($event, false)',
    '(keydown.shift.tab)': 'leave($event, true)',
  },
})
export class SiteInfoPanel {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly notifier = inject(Notifier);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly checker = inject(InteractivityChecker);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  readonly facts = input.required<SiteFacts>();
  /** The person is done with the popup: the close button, or Tab past either end of it. */
  readonly dismiss = output<void>();
  readonly clearData = output<void>();
  readonly openSettings = output<void>();

  protected readonly nameId = `ori-site-info-name-${nextId}`;
  protected readonly connectionId = `ori-site-info-connection-${nextId}`;
  protected readonly permissionsId = `ori-site-info-permissions-${nextId++}`;

  /** The site's remembered answers, as the main process holds them. */
  private readonly grants = computed(() => {
    const origin = this.facts().origin;
    const site = this.state.sitePermissions().find((each) => each.origin === origin);
    return site?.grants ?? NO_GRANTS;
  });
  /**
   * The permissions answered here since the popup opened. Each keeps its row, so that choosing "Ask", which
   * forgets the answer, does not take the row away from under the keyboard.
   */
  private readonly answered = signal<readonly OriPermissionKind[]>([]);
  protected readonly rows = computed(() => {
    const grants = this.grants();
    const answered = this.answered();
    return PERMISSION_KINDS.filter(
      (kind) => grants[kind] !== undefined || answered.includes(kind),
    ).map((kind) => ({ kind, ...PERMISSIONS[kind] }));
  });

  /** The form's model follows the main process, and holds a new choice while it is on its way there. */
  protected readonly choices = linkedSignal(() => choicesOf(this.grants()));
  protected readonly choicesForm = form(this.choices);

  private readonly focused = afterNextRender(() => this.element.focus());

  protected choose(kind: OriPermissionKind, setting: PermissionChoiceValue): void {
    const { origin, subject } = this.facts();
    if (!origin) {
      return;
    }
    this.answered.update((kinds) => (kinds.includes(kind) ? kinds : [...kinds, kind]));
    const permission = PERMISSIONS[kind].label;
    const choice = CHOICES.find((each) => each.value === setting)?.label ?? setting;
    this.bridge.invoke('permissions:set', { origin, permission: kind, setting }).then(
      () => void this.announcer.announce(`${permission} for ${subject} set to ${choice}`),
      () => {
        this.notifier.show({
          message: `${permission} for ${subject} was not changed. Try again.`,
        });
        this.putBack();
      },
    );
  }

  /**
   * Shows the remembered answers again, after a choice that was not taken.
   *
   * Signal Forms gives a control a value only when it differs from the one it gave it last, and the control
   * made the refused choice itself. So the true choice goes back after the view has drawn the refused one;
   * put back before that, it would look like no change, and the control would go on showing the refused one.
   */
  private putBack(): void {
    if (this.destroyRef.destroyed) {
      return; // the popup has closed: there is nothing to put back
    }
    afterNextRender(() => this.choices.set(choicesOf(this.grants())), { injector: this.injector });
  }

  /**
   * Tab past the last stop, or Shift+Tab before the first, closes the popup, and focus goes back to the button
   * that opened it. The popup is drawn at the end of the document, so without this the keyboard would land at
   * the far end of the window with the popup still open behind it.
   */
  protected leave(event: Event, back: boolean): void {
    const stops = [...this.element.querySelectorAll<HTMLElement>(TAB_STOPS)].filter(
      (stop) => this.checker.isFocusable(stop) && this.checker.isTabbable(stop),
    );
    const active = this.document.activeElement;
    const atEdge = back ? active === this.element || active === stops[0] : active === stops.at(-1);
    if (atEdge) {
      event.preventDefault();
      this.dismiss.emit();
    }
  }
}
