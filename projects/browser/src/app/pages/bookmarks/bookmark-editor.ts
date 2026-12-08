import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  afterRenderEffect,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { form, FormField, FormRoot, maxLength, required, validate } from '@angular/forms/signals';
import { MatButton } from '@angular/material/button';
import { MatOption } from '@angular/material/core';
import {
  MAT_DIALOG_DATA,
  MatDialogActions,
  MatDialogContent,
  MatDialogRef,
  MatDialogTitle,
} from '@angular/material/dialog';
import { MatError, MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatSelect } from '@angular/material/select';
import { findBookmark, isWebAddress, MAX_TEXT_LENGTH, type OriBookmark } from '@oriel/contract';
import { OriAutoSelect } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { OpensToChoose } from '../../shared/opens-to-choose';
import { BrowserState } from '../../state/browser-state';
import { destinations, folderLabel } from './bookmark-view';

/** What the dialog is opened for: a new bookmark or folder and where it would go, or one to change. */
export type BookmarkEditorData =
  | { readonly kind: 'add-bookmark'; readonly parentId: string | null }
  | { readonly kind: 'add-folder'; readonly parentId: string | null }
  | { readonly kind: 'edit'; readonly node: OriBookmark };

/** What the dialog closes with once the main process has saved. Closing without saving gives `undefined`. */
export interface BookmarkEditorResult {
  /** The bookmark or folder that was added or changed. */
  readonly id: string;
  /** For one that was added, the folder it went into: `null` is the bookmarks bar itself. */
  readonly parentId?: string | null;
}

interface Words {
  readonly title: string;
  readonly confirm: string;
  /** Shown when the main process refuses: what happened, and what to do. */
  readonly refused: string;
  /** Shown when what is being changed has been removed meanwhile. Empty for what is only being added. */
  readonly gone: string;
}

const ADD_BOOKMARK: Words = {
  title: 'Add bookmark',
  confirm: 'Add',
  refused: 'The bookmark was not added. Choose another folder, or try again.',
  gone: '',
};
const ADD_FOLDER: Words = {
  title: 'Add folder',
  confirm: 'Add',
  refused: 'The folder was not added. Choose another folder, or try again.',
  gone: '',
};
const EDIT_BOOKMARK: Words = {
  title: 'Edit bookmark',
  confirm: 'Save',
  refused: 'The bookmark was not saved. Try again.',
  gone: 'This bookmark has been removed, so it cannot be saved. Cancel, then add it again.',
};
const RENAME_FOLDER: Words = {
  title: 'Rename folder',
  confirm: 'Rename',
  refused: 'The folder was not renamed. Try again.',
  gone: 'This folder has been removed, so it cannot be renamed. Cancel, then add it again.',
};

/** The bookmarks bar in the folder field. A real folder's id is never empty. */
const BAR = '';

/**
 * Adds a bookmark or a folder, edits a bookmark, or renames a folder. Open it with `MatDialog` and
 * `BookmarkEditorData`. It saves through the bridge itself, so that a refusal can be shown while what was typed
 * is still there, and closes with a `BookmarkEditorResult` only once the main process has answered.
 */
@Component({
  selector: 'ori-bookmark-editor',
  imports: [
    FormField,
    FormRoot,
    MatDialogTitle,
    MatDialogContent,
    MatDialogActions,
    MatButton,
    MatFormField,
    MatLabel,
    MatError,
    MatInput,
    MatSelect,
    OpensToChoose,
    MatOption,
    MatIcon,
    OriAutoSelect,
  ],
  templateUrl: './bookmark-editor.html',
  styleUrl: './bookmark-editor.scss',
})
export class BookmarkEditor {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly dialogRef =
    inject<MatDialogRef<BookmarkEditor, BookmarkEditorResult>>(MatDialogRef);
  private readonly data = inject<BookmarkEditorData>(MAT_DIALOG_DATA);
  private readonly announcer = inject(LiveAnnouncer);

  /** A folder has no address. */
  protected readonly hasAddress =
    this.data.kind === 'add-bookmark' ||
    (this.data.kind === 'edit' && this.data.node.children === undefined);
  protected readonly words = this.wordsFor(this.data);

  /**
   * Where the new bookmark or folder may go, as the tree is now. Empty when something is being changed: moving
   * is its own action. A new folder is one level tall, so the deepest folders are not offered to it.
   */
  protected readonly folders = computed(() =>
    this.data.kind === 'edit'
      ? []
      : destinations(this.state.bookmarks(), this.data.kind === 'add-folder' ? 1 : 0).map(
          (folder) => ({ value: folder.id ?? BAR, label: folderLabel(folder.path) }),
        ),
  );

  protected readonly model = signal({
    name: this.data.kind === 'edit' ? this.data.node.title : '',
    address: this.data.kind === 'edit' ? (this.data.node.url ?? '') : '',
    folder: this.data.kind === 'edit' ? BAR : (this.data.parentId ?? BAR),
  });
  /** Why the main process refused the last try, in words. Empty when it has not. */
  private readonly refused = signal('');

  /**
   * What is being changed, as the tree has it now. The tree can change while the dialog is open (another window
   * removes the bookmark, say), and the dialog must not go by what was true when it opened.
   */
  private readonly live = computed(() =>
    this.data.kind === 'edit' ? findBookmark(this.state.bookmarks(), this.data.node.id) : undefined,
  );
  /** What is being changed is no longer there: said at once, since nothing typed from now on can be saved. */
  private readonly gone = computed(() =>
    this.data.kind === 'edit' && !this.live() ? this.words.gone : '',
  );
  /** What stands in the way of saving, in words, or `''`. */
  protected readonly problem = computed(() => this.gone() || this.refused());

  /**
   * The address a bookmark had when the dialog opened. Left as it is, it is taken as it is: the star bookmarks
   * pages whose address this field would not accept from the keyboard (a file's, a very long one), and they
   * must still be open to a new name.
   */
  private readonly keptAddress = this.data.kind === 'edit' ? (this.data.node.url ?? '') : null;

  private readonly content = viewChild.required(MatDialogContent, {
    read: ElementRef<HTMLElement>,
  });
  /**
   * The refusal shows at the end of the content, which a small window may have scrolled out of sight: the
   * content scrolls to its end, so the refusal is seen as well as heard.
   */
  private readonly showRefusal = afterRenderEffect(() => {
    if (this.problem()) {
      const content = this.content().nativeElement;
      content.scrollTop = content.scrollHeight;
    }
  });

  protected readonly editor = form(
    this.model,
    (path) => {
      required(path.name, { message: 'Enter a name.' });
      validate(path.name, ({ value }) =>
        value() !== '' && value().trim() === ''
          ? { kind: 'blank', message: 'Enter a name.' }
          : undefined,
      );
      maxLength(path.name, MAX_TEXT_LENGTH, { message: 'Use a shorter name.' });

      required(path.address, { message: 'Enter an address.', when: () => this.hasAddress });
      validate(path.address, ({ value }) => {
        const address = value().trim();
        return !this.hasAddress ||
          address === '' ||
          address === this.keptAddress ||
          isWebAddress(address)
          ? undefined
          : { kind: 'webAddress', message: 'Use a full address that starts with https://' };
      });

      // The tree can change while the dialog is open: the chosen folder may have been removed meanwhile.
      validate(path.folder, ({ value }) =>
        this.data.kind === 'edit' || this.folders().some((folder) => folder.value === value())
          ? undefined
          : { kind: 'folderGone', message: 'That folder is no longer there. Choose another.' },
      );
    },
    {
      submission: {
        action: async () => {
          this.refused.set('');
          const gone = this.gone();
          if (gone) {
            // It is on show already, and was said when it appeared: a press of the button gets an answer too.
            void this.announcer.announce(gone, 'assertive');
            return undefined;
          }
          try {
            this.dialogRef.close(await this.save());
          } catch {
            // Not a validation error: the same values may well be accepted on a second try. (When the
            // refusal was for a bookmark removed a moment ago, `gone` says so in its place.)
            this.refused.set(this.words.refused);
          }
          return undefined;
        },
        // WCAG 3.3.1: take the person to the first problem instead of leaving them at the button.
        onInvalid: (field) => field().errorSummary()[0]?.fieldTree().focusBoundControl(),
      },
    },
  );

  protected cancel(): void {
    this.dialogRef.close(undefined);
  }

  private wordsFor(data: BookmarkEditorData): Words {
    if (data.kind === 'add-bookmark') {
      return ADD_BOOKMARK;
    }
    if (data.kind === 'add-folder') {
      return ADD_FOLDER;
    }
    return data.node.children === undefined ? EDIT_BOOKMARK : RENAME_FOLDER;
  }

  /** Asks the main process for the change. Rejects when it refuses; `undefined` when there was nothing to save. */
  private async save(): Promise<BookmarkEditorResult | undefined> {
    const { name, address, folder } = this.model();
    const title = name.trim();
    const entered = address.trim();
    // The address is sent the way a tab reports it, so the star in the address bar finds the bookmark. One
    // that was left as it was is not read again: see `keptAddress`.
    const url = !this.hasAddress || entered === this.keptAddress ? entered : new URL(entered).href;
    const parentId = folder === BAR ? null : folder;
    const parent = parentId === null ? {} : { parentId };
    const { data } = this;
    switch (data.kind) {
      case 'add-bookmark':
        return {
          id: await this.bridge.invoke('bookmarks:add', { title, url, ...parent }),
          parentId,
        };
      case 'add-folder':
        return {
          id: await this.bridge.invoke('bookmarks:add-folder', { title, ...parent }),
          parentId,
        };
      case 'edit': {
        // Against what it is now, not what it was when the dialog opened: what the dialog shows is what is
        // kept, also when another window has changed the bookmark meanwhile.
        const node = this.live() ?? data.node;
        const change = {
          ...(title === node.title ? {} : { title }),
          ...(!this.hasAddress || url === node.url ? {} : { url }),
        };
        if (!Object.keys(change).length) {
          return undefined;
        }
        await this.bridge.invoke('bookmarks:update', { id: node.id, ...change });
        return { id: node.id };
      }
    }
  }
}
