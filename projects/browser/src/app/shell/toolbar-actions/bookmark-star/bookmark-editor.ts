import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { form, FormField, FormRoot, maxLength, required, validate } from '@angular/forms/signals';
import { MatButton } from '@angular/material/button';
import { MatOption } from '@angular/material/core';
import { MatError, MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatSelect, MatSelectTrigger } from '@angular/material/select';
import { type BookmarkTree, findBookmark, MAX_TEXT_LENGTH } from '@oriel/contract';
import { OriAutoSelect } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../../bridge/bridge';
import { OpensToChoose } from '../../../shared/opens-to-choose';
import { BrowserState } from '../../../state/browser-state';
import { Notifier } from '../../../state/notifier';
import { ToolbarPopup } from '../popup/popup';

let nextId = 0;

/** A bookmark as it was when its editor opened. */
export interface EditedBookmark {
  readonly id: string;
  /** It was added a moment ago: the editor's heading says so. */
  readonly added: boolean;
  readonly title: string;
  /** The id of the folder it is in, or `''` for the bookmarks bar itself. */
  readonly folder: string;
}

interface Draft {
  name: string;
  folder: string;
}

interface FolderChoice {
  /** `''` is the bookmarks bar itself. */
  readonly id: string;
  readonly title: string;
  readonly depth: number;
  /** The folder it is in, for the folders that the indent alone would leave ambiguous to a screen reader. */
  readonly inside: string;
}

function foldersOf(tree: BookmarkTree, depth: number, inside: string): readonly FolderChoice[] {
  return tree.flatMap((node) =>
    node.children
      ? [
          { id: node.id, title: node.title, depth, inside },
          ...foldersOf(node.children, depth + 1, node.title),
        ]
      : [],
  );
}

/**
 * The popup behind the bookmark star: the bookmark's name and folder, "Remove" and "Done". The edits are kept
 * when the person chooses "Done" or presses Enter; Escape and a click outside close the popup without them.
 * "Remove" can be undone from the notice it leaves.
 */
@Component({
  selector: 'ori-bookmark-editor',
  imports: [
    FormField,
    FormRoot,
    MatButton,
    MatError,
    MatFormField,
    MatInput,
    MatLabel,
    MatOption,
    MatSelect,
    MatSelectTrigger,
    OpensToChoose,
    OriAutoSelect,
    ToolbarPopup,
  ],
  templateUrl: './bookmark-editor.html',
  styleUrl: './bookmark-editor.scss',
})
export class BookmarkEditor {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly notifier = inject(Notifier);
  private readonly announcer = inject(LiveAnnouncer);
  protected readonly titleId = `ori-bookmark-editor-title-${nextId++}`;

  readonly bookmark = input.required<EditedBookmark>();
  /** The editor is done: the edits were kept, or the bookmark was removed. */
  readonly finished = output<void>();

  protected readonly folders = computed<readonly FolderChoice[]>(() => [
    { id: '', title: 'Bookmarks bar', depth: 0, inside: '' },
    ...foldersOf(this.state.bookmarks(), 1, ''),
  ]);

  /** What the person has typed and chosen. It starts from the bookmark as it was when the editor opened. */
  private readonly draft = linkedSignal<Draft>(() => {
    const { title, folder } = this.bookmark();
    return { name: title, folder };
  });

  protected readonly editor = form(
    this.draft,
    (path) => {
      required(path.name, { message: 'Enter a name for this bookmark.' });
      validate(path.name, ({ value }) =>
        !value() || value().trim()
          ? undefined
          : { kind: 'blank', message: 'Enter a name for this bookmark.' },
      );
      // The main process takes a name only so long. Said here, not left to a refusal that names no reason.
      maxLength(path.name, MAX_TEXT_LENGTH, { message: 'Use a shorter name.' });
    },
    {
      submission: {
        action: async () => {
          if (await this.attempt(() => this.save(), 'The bookmark was not saved. Try again.')) {
            this.finished.emit();
          }
          return undefined;
        },
        // WCAG 3.3.1: take the person to the problem instead of leaving them at the button.
        onInvalid: (field) => field().errorSummary()[0]?.fieldTree().focusBoundControl(),
      },
    },
  );

  /** The folder as the closed select shows it: its name alone. */
  protected readonly folderTitle = computed(() => {
    const chosen = this.draft().folder;
    return this.folders().find((folder) => folder.id === chosen)?.title ?? '';
  });

  /** A request to the main process is on its way. */
  protected readonly busy = signal(false);
  /** What went wrong with the last request, or `''`. */
  protected readonly problem = signal('');

  protected async remove(): Promise<void> {
    const { id } = this.bookmark();
    const removed = await this.attempt(
      () => this.bridge.invoke('bookmarks:remove', { id }),
      'The bookmark was not removed. Try again.',
    );
    if (removed) {
      this.finished.emit();
      this.notifier.show({
        message: 'Bookmark removed',
        action: { label: 'Undo', run: () => void this.putBack(id) },
      });
    }
  }

  /**
   * "Undo" on the notice: asks for this bookmark back, by its id, and says how that went. The editor itself is
   * gone by then; the star filling in again is all there is to see, so the outcome is said as well.
   */
  private async putBack(id: string): Promise<void> {
    const restored = await this.bridge.invoke('bookmarks:undo-remove', { id }).catch(() => false);
    // Back already (another window's "Undo" was quicker) is back all the same.
    if (restored || findBookmark(this.state.bookmarks(), id)) {
      void this.announcer.announce('Bookmark put back');
    } else {
      this.notifier.show({ message: 'The bookmark was not put back. Bookmark the page again.' });
    }
  }

  private async save(): Promise<void> {
    const was = this.bookmark();
    const { name, folder } = this.draft();
    const title = name.trim();
    if (title !== was.title) {
      await this.bridge.invoke('bookmarks:update', { id: was.id, title });
    }
    if (folder !== was.folder) {
      const tree = this.state.bookmarks();
      const siblings = folder ? findBookmark(tree, folder)?.children : tree;
      // Last in its new folder. The index counts the folder's items without the bookmark, which is not there yet.
      await this.bridge.invoke('bookmarks:move', {
        id: was.id,
        parentId: folder || null,
        index: siblings?.length ?? 0,
      });
    }
  }

  /** Makes a request and says whether it was carried out. A request that fails leaves its problem on show. */
  private async attempt(request: () => Promise<void>, problem: string): Promise<boolean> {
    if (this.busy()) {
      return false;
    }
    this.busy.set(true);
    this.problem.set('');
    try {
      await request();
      return true;
    } catch {
      this.problem.set(problem);
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
