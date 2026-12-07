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
import { form, FormField, FormRoot, validate } from '@angular/forms/signals';
import { MatButton } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogActions,
  MatDialogContent,
  MatDialogRef,
  MatDialogTitle,
} from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatRadioButton, MatRadioGroup } from '@angular/material/radio';
import { findBookmark, type OriBookmark, placeOfBookmark } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { BrowserState } from '../../state/browser-state';
import { childrenOf, destinations, folderLabel, heightOfBookmark } from './bookmark-view';
import { shortTitle } from './page-text';

/** The bookmark or folder to move. */
export interface BookmarkMoveData {
  readonly node: OriBookmark;
}

/** What the dialog closes with once the main process has moved it. Closing without a move gives `undefined`. */
export interface BookmarkMoveResult {
  /** The folder it went into: `null` is the bookmarks bar itself. */
  readonly parentId: string | null;
  /** That folder's name for people. */
  readonly label: string;
}

/** The bookmarks bar among the choices. A real folder's id is never empty. */
const BAR = '';

let dialogs = 0;

/**
 * "Move to…": the bookmarks bar and every folder a bookmark or a folder may go into, as one set of radio
 * buttons. A folder is never offered itself or anything inside it, nor a place that would nest deeper than the
 * main process allows. Open it with `MatDialog` and `BookmarkMoveData`; it sends `bookmarks:move` itself.
 */
@Component({
  selector: 'ori-bookmark-move',
  imports: [
    FormField,
    FormRoot,
    MatDialogTitle,
    MatDialogContent,
    MatDialogActions,
    MatButton,
    MatRadioGroup,
    MatRadioButton,
    MatIcon,
  ],
  templateUrl: './bookmark-move.html',
  styleUrl: './bookmark-move.scss',
})
export class BookmarkMove {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly dialogRef = inject<MatDialogRef<BookmarkMove, BookmarkMoveResult>>(MatDialogRef);
  private readonly node = inject<BookmarkMoveData>(MAT_DIALOG_DATA).node;
  private readonly announcer = inject(LiveAnnouncer);

  protected readonly title = shortTitle(this.node.title);
  protected readonly labelId = `ori-bookmark-move-${++dialogs}`;

  /** Where it may go, as the tree is now. */
  protected readonly places = computed(() => {
    const tree = this.state.bookmarks();
    const height = heightOfBookmark(findBookmark(tree, this.node.id) ?? this.node);
    return destinations(tree, height, this.node.id).map((folder) => ({
      value: folder.id ?? BAR,
      label: folderLabel(folder.path),
    }));
  });

  /**
   * Where it is now, or `undefined` once it has been removed. The tree can change while the dialog is open
   * (another window moves or removes the bookmark), and the dialog must not go by where it was when it opened.
   */
  private readonly place = computed(() => placeOfBookmark(this.state.bookmarks(), this.node.id));
  /** The choice starts on the folder it is in when the dialog opens. */
  protected readonly model = signal({ folder: this.place()?.parentId ?? BAR });
  /** Why the main process refused the last try, in words. Empty when it has not. */
  private readonly refused = signal('');
  /** It is no longer there: said at once, since no choice made from now on can be carried out. */
  private readonly gone = computed(() =>
    this.place()
      ? ''
      : `“${this.title}” has been removed, so it cannot be moved. Cancel, then add it again.`,
  );
  /** What stands in the way of the move, in words, or `''`. */
  protected readonly problem = computed(() => this.gone() || this.refused());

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

  protected readonly mover = form(
    this.model,
    (path) => {
      // The tree can change while the dialog is open: the chosen folder may have been removed meanwhile.
      validate(path.folder, ({ value }) =>
        this.places().some((place) => place.value === value())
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
            this.dialogRef.close(await this.move());
          } catch {
            this.refused.set(`“${this.title}” was not moved. Choose another folder, or try again.`);
          }
          return undefined;
        },
        onInvalid: (field) => field().errorSummary()[0]?.fieldTree().focusBoundControl(),
      },
    },
  );

  protected cancel(): void {
    this.dialogRef.close(undefined);
  }

  /** Asks the main process for the move, to the end of the chosen folder. Staying put asks for nothing. */
  private async move(): Promise<BookmarkMoveResult | undefined> {
    const { folder } = this.model();
    const parentId = folder === BAR ? null : folder;
    // Where it is now: another window may have moved it since the dialog opened, and then the folder that
    // is chosen here, the one it was in, is a move to ask for.
    if (parentId === (this.place()?.parentId ?? null)) {
      return undefined;
    }
    const label = this.places().find((place) => place.value === folder)?.label ?? '';
    const index = childrenOf(this.state.bookmarks(), parentId)?.length ?? 0;
    await this.bridge.invoke('bookmarks:move', { id: this.node.id, parentId, index });
    return { parentId, label };
  }
}
