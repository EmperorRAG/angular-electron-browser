import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  viewChild,
} from '@angular/core';
import type { TabState } from '@oriel/contract';
import { ListFocus } from '../../shared/list-focus';
import { PageHeading } from '../../shared/page-heading';
import { BrowserState } from '../../state/browser-state';
import { ExtensionRow } from './extension-row';
import { INTRO, LOCKED } from './extensions-view';
import { LoadExtension } from './load-extension';
import { RemoveExtension } from './remove-extension';

let nextId = 0;

/**
 * The Extensions page (`oriel://extensions`): the extensions Oriel has, which are on, what each may do, and the
 * switches and sites the person gave each. Everything on it belongs to the main process (the `extensions` slice),
 * and every grant is a question main asks in a box of the system's: the page draws no question of its own.
 *
 * In a private window, and in a window an extension controls, the page says why it changes nothing, and every
 * control stays in the keyboard's path, disabled and described by those words.
 *
 * A button that a change of state takes away ("Start again", "Forget them") leaves focus on its extension's
 * name (`ListFocus`). An extension loaded from a folder takes focus to its row's name; one removed leaves it on
 * the next row's name, or on "Load from folder…" when no row is left.
 */
@Component({
  selector: 'ori-extensions-page',
  imports: [ExtensionRow, ListFocus, LoadExtension, PageHeading, RemoveExtension],
  templateUrl: './extensions-page.html',
  styleUrl: './extensions-page.scss',
})
export class ExtensionsPage {
  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names. The page has one view, so nothing reads it. */
  readonly path = input('/');

  private readonly state = inject(BrowserState);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly load = viewChild.required<LoadExtension, ElementRef<HTMLElement>>(
    LoadExtension,
    {
      read: ElementRef,
    },
  );

  /** The id of the words of why this window changes nothing: several tabs can show the page. */
  protected readonly lockedId = `ori-extensions-locked-${nextId++}`;
  protected readonly intro = INTRO;

  /** Why this window may change no extension, as the slice says it. */
  protected readonly locked = computed(() => this.state.extensions().locked);
  /** "Load from folder…" itself: where focus goes when the last row is removed. */
  protected readonly loadButton = computed(
    () => this.load().nativeElement.querySelector<HTMLElement>('button') ?? null,
  );

  protected readonly items = computed(() => this.state.extensions().items);
  /** The extensions' ids in the slice's order: `ListFocus`'s entries. */
  protected readonly ids = computed(() => this.items().map((item) => item.id));
  /** Why this window may change no extension, in words, or `null` where it may. */
  protected readonly lockedWords = computed(() => {
    const locked = this.locked();
    return locked === null ? null : LOCKED[locked];
  });

  /** Main loaded an extension and the slice lists it: focus goes to its row's name, once the row is drawn. */
  protected focusRow(id: string): void {
    afterNextRender(
      {
        read: () => {
          const row = Array.from(this.host.querySelectorAll<HTMLElement>('[data-ori-entry]')).find(
            (each) => each.dataset['oriEntry'] === id,
          );
          row?.querySelector<HTMLElement>('h2')?.focus();
        },
      },
      { injector: this.injector },
    );
  }
}
