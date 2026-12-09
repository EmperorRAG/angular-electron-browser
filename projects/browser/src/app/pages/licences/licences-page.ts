import {
  AccordionContent,
  AccordionGroup,
  AccordionPanel,
  AccordionTrigger,
} from '@angular/aria/accordion';
import {
  Component,
  computed,
  type ElementRef,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import type { LicenceEntry, LicenceGroupId, TabState } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { PageHeading } from '../../shared/page-heading';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';

/** The heading of each group of the list. */
const GROUP_TITLES: Readonly<Record<LicenceGroupId, string>> = {
  oriel: 'Oriel',
  platform: 'Electron and Chromium',
  ui: 'The window’s interface',
  design: 'Fonts and icons',
  engine: 'The language model’s engine',
  model: 'The language model',
  translation: 'Translation',
};

/** What the page knows of one part's licence text. A part the person has not opened yet has none of these. */
type LicenceText =
  | { readonly kind: 'loading' }
  | { readonly kind: 'shown'; readonly text: string }
  /** The main process has no text by that id. */
  | { readonly kind: 'missing' }
  /** The request was refused. */
  | { readonly kind: 'failed' };

/** What an open part says of its text while the text itself is not there, in its status line. */
const TEXT_STATUS: Readonly<Record<LicenceText['kind'], string>> = {
  loading: 'Loading the licence…',
  shown: '',
  missing: 'Oriel has no text for this licence.',
  failed: 'The licence could not be loaded.',
};

/**
 * The Licences page (`oriel://licences`): everything Oriel is made of and ships with, each part under the
 * licence it comes with. The list and every text belong to the main process (`licences:list`,
 * `licences:text`); the page draws them as plain text. A part's text is asked for when the part is first
 * opened, and kept. Chromium's own credits are one long document that a tab of its own shows
 * (`licences:credits`): the page never learns where it is.
 */
@Component({
  selector: 'ori-licences-page',
  imports: [
    AccordionContent,
    AccordionGroup,
    AccordionPanel,
    AccordionTrigger,
    MatButton,
    MatIcon,
    PageHeading,
  ],
  templateUrl: './licences-page.html',
  styleUrl: './licences-page.scss',
})
export class LicencesPage {
  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names. The page has one view, so nothing reads it. */
  readonly path = input('/');

  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly notifier = inject(Notifier);
  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');

  protected readonly textStatus = TEXT_STATUS;

  /** This page's tab is the one on show. In a background tab the page is hidden and inert. */
  private readonly shown = computed(() => this.state.activeId() === this.tab().id);
  /** Whether the page has been on show yet. */
  private readonly seen = linkedSignal<boolean, boolean>({
    source: this.shown,
    computation: (shown, previous) => shown || previous?.value === true,
  });

  /** Asked for once, when the page is first on show. */
  protected readonly list = resource({
    params: () => (this.seen() ? true : undefined),
    loader: () => this.bridge.invoke('licences:list'),
  });

  /** The groups of the list, each with its heading, in the order the main process gives them. */
  protected readonly groups = computed(() =>
    this.list.hasValue()
      ? this.list.value().groups.map((group) => ({
          id: group.id,
          title: GROUP_TITLES[group.id],
          entries: group.entries,
        }))
      : [],
  );

  /** Chromium's credits are there to be opened. */
  protected readonly credits = computed(() => this.list.hasValue() && this.list.value().credits);

  /** What the page says in place of the list: while it is on its way, or why there is none. */
  protected readonly message = computed(() => {
    if (this.list.error()) {
      return 'The list of licences could not be loaded.';
    }
    if (!this.list.hasValue()) {
      return 'Loading licences…';
    }
    return this.list.value().groups.length
      ? ''
      : 'This copy of Oriel came without its list of licences.';
  });

  /** The texts of the parts opened so far, by the part's id. */
  protected readonly texts = signal<ReadonlyMap<string, LicenceText>>(new Map());

  /** A part's version and licence, as its row shows them under its name. */
  protected detail(entry: LicenceEntry): string {
    return entry.version ? `${entry.version}, ${entry.licence}` : entry.licence;
  }

  /** A part was opened or closed. The first time it opens, its text is asked for. */
  protected toggled(id: string, expanded: boolean): void {
    if (expanded && !this.texts().has(id)) {
      void this.readText(id);
    }
  }

  /**
   * Asks for a part's text again after it could not be loaded. The button goes away whatever the answer, so focus
   * waits on the part's own button, right above where the answer appears.
   */
  protected readTextAgain(id: string, trigger: AccordionTrigger): void {
    trigger.element.focus();
    void this.readText(id);
  }

  /**
   * Asks for the list again after it could not be loaded. The button goes away whatever the answer, so focus waits
   * on the page's title, right above where the answer appears.
   */
  protected readListAgain(): void {
    this.title().nativeElement.focus();
    this.list.reload();
  }

  /** Opens Chromium's credits in a tab of their own, next to this one. The main process knows where they are. */
  protected async openCredits(): Promise<void> {
    // A refusal says no more than `false` does: either way no tab shows them.
    const opened = await this.bridge.invoke('licences:credits').catch(() => false);
    if (!opened) {
      this.notifier.show({ message: 'Chromium’s credits could not be opened.' });
    }
  }

  private async readText(id: string): Promise<void> {
    this.keepText(id, { kind: 'loading' });
    try {
      const text = await this.bridge.invoke('licences:text', { id });
      this.keepText(id, text === null ? { kind: 'missing' } : { kind: 'shown', text });
    } catch {
      this.keepText(id, { kind: 'failed' });
    }
  }

  private keepText(id: string, text: LicenceText): void {
    this.texts.update((texts) => new Map(texts).set(id, text));
  }
}
