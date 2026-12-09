import { afterEveryRender, Directive, DOCUMENT, ElementRef, inject, input } from '@angular/core';

/** The attribute that marks an entry of a list, with the entry's id. */
const ENTRY = 'data-ori-entry';
/** The attribute that says which of an entry's controls one is, where an entry has several kinds. */
const PART = 'data-ori-part';
/** What takes focus inside a control that does not take it itself, as a checkbox's own element does not. */
const FOCUSABLE = 'input, button, a[href], [tabindex]';

/** The entries to try for one that has left, nearest first. */
type Neighbours = (id: string) => readonly string[];

/** The control that has focus, and where it stands. */
interface Kept {
  readonly element: HTMLElement;
  /** The id of the entry it belongs to. */
  readonly entry: string;
  /** Which of its entry's controls it is, if the entry says. */
  readonly part: string | null;
  /** The list as it was when the control was last seen on the page: what stood next to its entry. */
  around: Neighbours;
}

/**
 * Keeps focus in a list whose entries change under the person. An entry whose state changes may draw other
 * buttons, and an entry that is removed in another window leaves this one: the control that had focus is gone,
 * and focus with it. A screen reader is then back at the top of the window, and the keyboard is nowhere.
 *
 * After every drawing of the window this looks for the control that had focus. When it has gone and nothing
 * else has focus, focus goes to its entry's control of the same kind, or to the first control of that entry
 * (`listControl`), or, when the entry has no control left, to its name if the list says where that is
 * (`listName`). When the entry has gone too, it goes to the nearest entry that is still there, and when there
 * is none, to `listOtherwise`. A control that was only drawn in another place takes focus again.
 *
 * Focus that is somewhere is left there: the person has moved on, or the page has put it where it wants it
 * after a change of its own.
 *
 * ```html
 * <div [oriListFocus]="ids()" listControl=".item__actions button" [listOtherwise]="searchField">
 *   @for (item of items(); track item.id) {
 *     <li [attr.data-ori-entry]="item.id">
 *       …
 *       <button data-ori-part="remove">Remove</button>
 *     </li>
 *   }
 * </div>
 * ```
 *
 * Put it on an element that outlives the list, so that it is still there when the last entry goes.
 */
@Directive({
  selector: '[oriListFocus]',
  host: {
    '(focusin)': 'took($event)',
    '(focusout)': 'left($event)',
  },
})
export class ListFocus {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);

  /**
   * The ids of the entries in the order they are shown: focus goes from an entry that has left to the nearest
   * one after it, or else to the nearest before it. A list that is not flat gives a function instead, which
   * names the entries to try for one of them, nearest first.
   */
  readonly entries = input.required<readonly string[] | Neighbours>({ alias: 'oriListFocus' });
  /** Which control of an entry takes focus when the one that had it has no counterpart there. */
  readonly control = input('button, a[href]', { alias: 'listControl' });
  /**
   * What of an entry takes focus when the entry has none of its controls left (`listControl`): a selector for
   * its name, say, which is then a target of focus itself (`tabindex="-1"`) or holds one. Focus waits there
   * until the person moves it. Without it, focus goes on to the next entry.
   */
  readonly name = input<string | null>(null, { alias: 'listName' });
  /** What takes focus when no entry is left to take it. */
  readonly otherwise = input<HTMLElement | null | undefined>(null, { alias: 'listOtherwise' });

  private kept: Kept | null = null;

  // In the last phase, so that the page has had its say for a change it asked for.
  private readonly watching = afterEveryRender({ read: () => this.look() });

  protected took(event: FocusEvent): void {
    const target = event.target;
    this.kept = target instanceof HTMLElement ? this.keep(target) : null;
  }

  protected left(event: FocusEvent): void {
    const kept = this.kept;
    if (!kept) {
      return;
    }
    const next = event.relatedTarget;
    if (next instanceof Node) {
      // Within the list, `took` hears where. Anywhere else, the person has gone on.
      if (!this.host.contains(next)) {
        this.kept = null;
      }
      return;
    }
    // Nothing takes focus. Chromium says exactly this of a control that a drawing is taking off the page, while
    // it is still on it, and of one the person has let go of. What is left when this turn is over tells them
    // apart: a control that is still on the page and without focus was let go of.
    queueMicrotask(() => {
      if (
        this.kept === kept &&
        kept.element.isConnected &&
        this.document.activeElement !== kept.element
      ) {
        this.kept = null;
      }
    });
  }

  private look(): void {
    const kept = this.kept;
    if (!kept) {
      return;
    }
    const focused = this.document.activeElement;
    const free = !focused || focused === this.document.body;
    if (kept.element.isConnected) {
      if (focused === kept.element) {
        kept.around = this.neighbours();
      } else if (!free || !this.take(kept.element)) {
        // Drawn in another place it lost focus on the way, and has it again. Otherwise it has been left.
        this.kept = null;
      }
      return;
    }
    this.kept = null;
    if (free) {
      this.replace(kept);
    }
  }

  /** Puts focus where the control that has gone would be now, or as near to it as there is something. */
  private replace(gone: Kept): void {
    const entries = new Map<string, HTMLElement>();
    for (const entry of this.host.querySelectorAll<HTMLElement>(`[${ENTRY}]`)) {
      entries.set(entry.getAttribute(ENTRY) ?? '', entry);
    }
    for (const id of [gone.entry, ...gone.around(gone.entry)]) {
      const entry = entries.get(id);
      if (entry && this.controls(entry, gone.part).some((control) => this.take(control))) {
        return;
      }
    }
    const otherwise = this.otherwise();
    if (otherwise) {
      this.take(otherwise);
    }
  }

  /**
   * What of an entry to try, in order: the control of the same kind, then the entry's first control, then its
   * name.
   */
  private controls(entry: HTMLElement, part: string | null): readonly HTMLElement[] {
    const same = part === null ? null : listControl(entry, part);
    const first = own(entry, this.control());
    const name = this.name();
    const named = name === null ? null : own(entry, name);
    return [same, first, named].filter((each): each is HTMLElement => each !== null);
  }

  private take(control: HTMLElement): boolean {
    for (const each of [control, control.querySelector<HTMLElement>(FOCUSABLE)]) {
      each?.focus();
      if (each && this.document.activeElement === each) {
        // Noted here as well as in `took`: a window that is not the active one hears of no focus.
        this.kept = this.keep(each);
        return true;
      }
    }
    return false;
  }

  private keep(element: HTMLElement): Kept | null {
    const entry = element.closest<HTMLElement>(`[${ENTRY}]`);
    const id = entry?.getAttribute(ENTRY);
    if (!entry || !id || !this.host.contains(entry)) {
      return null;
    }
    const marked = element.closest<HTMLElement>(`[${PART}]`);
    const part = marked && entry.contains(marked) ? marked.getAttribute(PART) : null;
    return { element, entry: id, part, around: this.neighbours() };
  }

  private neighbours(): Neighbours {
    const entries = this.entries();
    return typeof entries === 'function' ? entries : (id) => around(entries, id);
  }
}

/** The entries to try for one of a flat list that has left: those after it, nearest first, then those before it. */
function around(ids: readonly string[], id: string): readonly string[] {
  const at = ids.indexOf(id);
  return at < 0 ? [] : [...ids.slice(at + 1), ...ids.slice(0, at).reverse()];
}

/** The first element under an entry that matches and belongs to it, not to an entry inside it. */
function own(
  entry: HTMLElement,
  selector: string,
  matches: (element: HTMLElement) => boolean = () => true,
): HTMLElement | null {
  for (const element of entry.querySelectorAll<HTMLElement>(selector)) {
    if (element.closest(`[${ENTRY}]`) === entry && matches(element)) {
      return element;
    }
  }
  return null;
}

/** The entry with `id` among those under `root` (`data-ori-entry`), if it is on the page. */
export function listEntry(root: HTMLElement, id: string): HTMLElement | null {
  for (const entry of root.querySelectorAll<HTMLElement>(`[${ENTRY}]`)) {
    if (entry.getAttribute(ENTRY) === id) {
      return entry;
    }
  }
  return null;
}

/** The control of an entry that is marked as `part` (`data-ori-part`), if the entry has one. */
export function listControl(entry: HTMLElement, part: string): HTMLElement | null {
  return own(entry, `[${PART}]`, (control) => control.getAttribute(PART) === part);
}
