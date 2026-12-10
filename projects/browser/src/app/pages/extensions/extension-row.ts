import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  afterNextRender,
  Component,
  computed,
  effect,
  inject,
  Injector,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { disabled, form, FormField } from '@angular/forms/signals';
import { MatButton } from '@angular/material/button';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import type { ExtensionAnswer, ExtensionItem, ExtensionSwitch } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import {
  FORGET_SITES,
  MAY,
  metaWords,
  ONLY_A_BUTTON,
  originWords,
  PERMISSION_WORDS,
  START_AGAIN,
  sitesWords,
  statusWords,
  SWITCH_LABELS,
  turnedWords,
  turnOnLabel,
} from './extensions-view';

let nextId = 0;

/** Which of a row's switches: the one that turns the extension on, or one of its own. */
type SwitchName = 'on' | ExtensionSwitch;

/** The row's switches as the form holds them: each of an extension's own that main does not list is off. */
type Switches = Readonly<Record<SwitchName, boolean>>;

function switchesOf(item: ExtensionItem): Switches {
  const own = (name: ExtensionSwitch): boolean =>
    item.switches.some((each) => each.name === name && each.on);
  return { on: item.enabled, interface: own('interface'), 'every-site': own('every-site') };
}

function sameSwitches(a: Switches, b: Switches): boolean {
  return a.on === b.on && a.interface === b.interface && a['every-site'] === b['every-site'];
}

/** The status words a change into is said aloud: Oriel stopped the extension, and only the person starts it. */
const ALARMING: ReadonlySet<ExtensionItem['status']['kind']> = new Set(['stopped', 'broken']);

/** The status line's words now, and whether they are said aloud when they come. */
interface StatusNow {
  readonly text: string;
  readonly alarming: boolean;
}

/**
 * One extension on the Extensions page: its name, where it came from, what it says it does and what it may do;
 * then its switch, its own switches, its status and the sites the person chose for it, all as the main process
 * publishes them. Everything the extension wrote is drawn as text.
 *
 * A flip asks the main process, which asks the person in a box of the system's. Until it answers, the row's
 * switches take no other flip. On `done` the slice brings the new state; on `cancelled`, or a refusal, the slice
 * does not change, so the row puts its switch back itself. Where the window may change no extension (`locked`),
 * every control stays in the keyboard's path, disabled and described by the page's words of why, and sends
 * nothing.
 */
@Component({
  selector: 'ori-extension-row',
  imports: [FormField, MatButton, MatSlideToggle],
  templateUrl: './extension-row.html',
  styleUrl: './extension-row.scss',
  host: { class: 'extension' },
})
export class ExtensionRow {
  /** The extension, as the slice lists it. */
  readonly item = input.required<ExtensionItem>();
  /** This window may change no extension. */
  readonly locked = input(false);
  /** The id of the page's words of why it may not, while `locked`. */
  readonly lockedBy = input<string | null>(null);

  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly injector = inject(Injector);

  /** Starts every id in the row: several tabs can show the page, each with every extension. */
  protected readonly id = `ori-extension-${nextId++}`;

  protected readonly may = MAY;
  protected readonly onlyAButton = ONLY_A_BUTTON;
  protected readonly startAgain = START_AGAIN;
  protected readonly forgetSites = FORGET_SITES;
  protected readonly switchLabels = SWITCH_LABELS;

  protected readonly origin = computed(() => originWords(this.item().origin));
  protected readonly meta = computed(() => metaWords(this.item()));
  protected readonly permissions = computed(() =>
    this.item().permissions.map((permission) => PERMISSION_WORDS[permission]),
  );
  protected readonly turnOn = computed(() => turnOnLabel(this.item().name));
  protected readonly status = computed(() => statusWords(this.item().status));
  protected readonly sites = computed(() => sitesWords(this.item().sites));

  /** What describes each switch: why it does nothing here, while locked, and the extension's status. */
  protected readonly switchDescribedBy = computed(() => {
    const lockedBy = this.lockedBy();
    return this.locked() && lockedBy ? `${lockedBy} ${this.id}-status` : `${this.id}-status`;
  });
  /** What describes each button: why it does nothing here, while locked. */
  protected readonly buttonDescribedBy = computed(() => (this.locked() ? this.lockedBy() : null));

  /** A request of the row's is out: its switches take no other flip until it is answered. */
  private readonly busy = signal(false);

  /** Main's switches for the extension. A change of its status alone changes none of them. */
  private readonly held = computed(() => switchesOf(this.item()), { equal: sameSwitches });
  /** The switches' model: it follows main's, and holds the person's flip while main asks them. */
  private readonly model = linkedSignal<Switches>(() => this.held());
  protected readonly switches = form(this.model, (path) => {
    disabled(path.on, { when: () => this.locked() || this.busy() });
    // An extension's own switches mean nothing while it is off.
    disabled(path.interface, {
      when: () => this.locked() || this.busy() || !this.item().enabled,
    });
    disabled(path['every-site'], {
      when: () => this.locked() || this.busy() || !this.item().enabled,
    });
  });

  /**
   * The status, by its words, and whether it is one that is said aloud: only a change into a status where Oriel
   * stopped the extension is announced. Every other change would speak too often (an extension that starts and
   * idles again would every few minutes).
   */
  private readonly statusNow = computed(
    () => ({ text: this.status().text, alarming: ALARMING.has(this.item().status.kind) }),
    { equal: (a, b) => a.text === b.text },
  );
  private readonly alarm = linkedSignal<StatusNow, string | null>({
    source: this.statusNow,
    computation: (now, previous) => (previous !== undefined && now.alarming ? now.text : null),
  });
  private readonly announcing = effect(() => {
    const text = this.alarm();
    if (text !== null) {
      void this.announcer.announce(text, 'polite');
    }
  });

  /** The person flipped one of the row's switches: the form holds the flip already. */
  protected async flip(name: SwitchName, on: boolean): Promise<void> {
    // Signal Forms gives a control a value only when it differs from the one it gave it last, and the switch
    // made the flip itself. A switch is put back once the flip is drawn, even if the answer comes first.
    const drawn = new Promise<void>((resolve) => {
      afterNextRender(() => resolve(), { injector: this.injector });
    });
    if (this.locked() || this.busy()) {
      // The switches take no flip now, so none should reach here; one that does is undone, and only that one:
      // a request that is out keeps its own flip until main answers it.
      await drawn;
      this.model.update((now) => ({ ...now, [name]: !on }));
      return;
    }
    const { id } = this.item();
    this.busy.set(true);
    let answer: ExtensionAnswer | 'refused';
    try {
      answer =
        name === 'on'
          ? await this.bridge.invoke('extensions:enable', { id, on })
          : await this.bridge.invoke('extensions:switch', { id, name, on });
    } catch {
      answer = 'refused';
    }
    await drawn;
    this.busy.set(false);
    if (answer === 'done') {
      // The slice brings main's new state, whichever of the two arrives first.
      if (name === 'on') {
        void this.announcer.announce(turnedWords(this.item().name, on), 'polite');
      }
      return;
    }
    // Nothing changed on main's side, so nothing else would put the switch back. Focus stays on it.
    this.model.set(this.held());
  }

  /** Starts an extension again that Oriel stopped. Its status says how that went. */
  protected restart(): void {
    if (this.locked()) {
      return;
    }
    void this.bridge.invoke('extensions:restart', { id: this.item().id }).catch(() => undefined);
  }

  /** Forgets every site the person chose for the extension. */
  protected forget(): void {
    if (this.locked()) {
      return;
    }
    void this.bridge
      .invoke('extensions:forget-sites', { id: this.item().id })
      .catch(() => undefined);
  }
}
