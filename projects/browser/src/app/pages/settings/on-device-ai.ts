import {
  afterRenderEffect,
  Component,
  computed,
  DOCUMENT,
  ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { type FieldTree, FormField } from '@angular/forms/signals';
import { MatRadioButton, MatRadioGroup } from '@angular/material/radio';
import type { AiModel, AiState } from '@oriel/contract';
import { OriBytes } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { Confirm } from '../../shared/confirm';
import { listEntry, ListFocus } from '../../shared/list-focus';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { AiAddFile } from './ai-add-file';
import { AiModelEntry, describedBy } from './ai-model';
import {
  AI_ACTIONS,
  type AiActionId,
  type AiChannel,
  aiNews,
  aiPhase,
  type AiModelView,
  aiView,
  removeQuestion,
} from './ai-view';

let nextId = 0;

/**
 * The on-device AI section of the Settings page, under its switch. With the switch on: the model sites use, as
 * a choice among every model this computer can run, with "Chosen by Oriel" first; where each model's file
 * stands, and what can be done about it; and a way to add a model file of the person's own. With the switch
 * off: only the models that have something on this computer, so that it can be removed. Or a note, when no
 * model is listed: with the switch on it comes with the way to add a file, where a file can be added. The main
 * process owns all of it (`BrowserState.ai()`); this draws it and sends the person's requests. The choice is
 * the setting `aiModel`, which the page saves.
 *
 * A button that a change of state takes away (Download becomes Cancel, Cancel becomes Continue, Remove leaves
 * Download) takes focus with it, whether the person asked for the change or the download moved on by itself.
 * `ListFocus` gives focus to the button of the same model that took its place, or to the model's name when it
 * has no button left, or to a neighbour when the model leaves the list, or to `otherwise` when no model is
 * left. Choosing a model moves no focus.
 */
@Component({
  selector: 'ori-on-device-ai',
  imports: [AiAddFile, AiModelEntry, FormField, ListFocus, MatRadioButton, MatRadioGroup],
  providers: [OriBytes],
  templateUrl: './on-device-ai.html',
  styleUrl: './on-device-ai.scss',
})
export class OnDeviceAi {
  /** The switch above is on: sites may use a model. */
  readonly switchedOn = input.required<boolean>();
  /** The setting `aiModel`, as a field of the settings form: `''` while Oriel picks. */
  readonly choice = input.required<FieldTree<string>>();
  /** What takes focus when the last model leaves the section with the focus in it: the switch is off, say. */
  readonly otherwise = input<HTMLElement | null>(null);
  /** The person chose a model, or Oriel's pick. The field holds the choice already. */
  readonly chose = output<void>();

  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly confirm = inject(Confirm);
  private readonly notifier = inject(Notifier);
  private readonly bytes = inject(OriBytes);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly adder = viewChild(AiAddFile, { read: ElementRef });

  /** Starts every id in the section: ids are unique in the window, and several tabs can show Settings. */
  protected readonly id = `ori-on-device-ai-${nextId++}`;

  private readonly format = (bytes: number): string => this.bytes.transform(bytes);
  private readonly view = computed(() => aiView(this.state.ai(), this.switchedOn(), this.format));
  protected readonly note = computed(() => {
    const view = this.view();
    return view.kind === 'note' ? view.text : null;
  });
  /** The choice, while the switch is on. */
  protected readonly offer = computed(() => {
    const view = this.view();
    return view.kind === 'choice' ? view : null;
  });
  /** The models that can be removed, while the switch is off. */
  protected readonly list = computed(() => {
    const view = this.view();
    return view.kind === 'list' ? view.models : [];
  });
  /**
   * Whether the section offers to add a file of the person's own: under the choice, or under the note that no
   * model is offered. Never while the switch is off.
   */
  protected readonly adding = computed(() => {
    const view = this.view();
    return view.kind === 'list' ? 'no' : view.adding;
  });
  /** The models listed, by id, in their order: `ListFocus`'s entries. */
  protected readonly entries = computed(() => {
    const view = this.view();
    return view.kind === 'note' ? [] : view.models.map(({ model }) => model.id);
  });
  /** Why the main process did not save the choice, in its words. */
  protected readonly problem = computed(() => this.choice()().errors()[0]?.message ?? '');

  /** The slice, compared by where each model stands: a download that only moves on is the same moment. */
  private readonly moment = computed(() => this.state.ai(), {
    equal: (a, b) => aiPhase(a) === aiPhase(b),
  });
  /**
   * The words of the section's status region: empty when the page opens, then what changed last. The region is
   * there from the start, so that each change is announced, and only a change is. Each piece of news names its
   * model when the section lists more than one.
   */
  protected readonly announcement = linkedSignal<AiState, string>({
    source: this.moment,
    computation: (now, previous) =>
      previous ? aiNews(previous.source, now, untracked(this.entries).length > 1) : '',
  });

  /** A file the person has just added, by its id: its entry takes focus once it is drawn. */
  private readonly arriving = signal<string | null>(null);

  /**
   * Gives focus to the entry of a file that was added, from the button that added it. The entry may be drawn
   * before the answer comes, or after: this waits for it, unless the person moves on meanwhile.
   */
  private readonly welcome = afterRenderEffect(() => {
    const id = this.arriving();
    // Looks again whenever the list changes.
    this.entries();
    if (id === null) {
      return;
    }
    if (!this.waiting()) {
      this.arriving.set(null);
      return;
    }
    const name = listEntry(this.host, id)?.querySelector<HTMLElement>('[data-ori-name] input');
    if (!name) {
      return;
    }
    this.arriving.set(null);
    // A radio button that is not the chosen one, and has focus in the turn it is first drawn, gives it to the
    // chosen one at the end of that turn (Material's group keeps focus on the chosen one that way). Focus goes
    // to the new one after that turn.
    setTimeout(() => {
      if (name.isConnected && this.waiting()) {
        name.focus();
      }
    });
  });

  /** Focus is still where adding a file left it: on the button that added it, or nowhere. */
  private waiting(): boolean {
    const focused = this.document.activeElement;
    return (
      !focused ||
      focused === this.document.body ||
      (this.adder()?.nativeElement.contains(focused) ?? false)
    );
  }

  /** Starts the ids of a model's row. */
  protected prefixOf(view: AiModelView): string {
    return `${this.id}-${view.model.id}`;
  }

  /** What describes a model's radio button: where it stands, what it is. */
  protected describedBy(view: AiModelView): string {
    return describedBy(this.prefixOf(view), view);
  }

  protected added(id: string): void {
    this.arriving.set(id);
  }

  protected act(id: AiActionId, view: AiModelView): void {
    if (id === 'remove') {
      void this.remove(view);
      return;
    }
    const { channel, refused } = AI_ACTIONS[id];
    void this.request(channel, view.model, refused);
  }

  /** Remove deletes a file that takes a long time to fetch again: it asks first. */
  private async remove(view: AiModelView): Promise<void> {
    const sure = await this.confirm.ask(removeQuestion(view, this.state.ai(), this.format));
    if (sure) {
      await this.request('ai:remove', view.model, `${view.model.name} was not removed. Try again.`);
    }
  }

  /**
   * Asks the main process for a change to a model. How it goes is in the `ai` slice; a refusal is said in a
   * notice.
   */
  private async request(channel: AiChannel, model: AiModel, refused: string): Promise<void> {
    try {
      await this.bridge.invoke(channel, { id: model.id });
    } catch {
      this.notifier.show({ message: refused });
    }
  }
}
