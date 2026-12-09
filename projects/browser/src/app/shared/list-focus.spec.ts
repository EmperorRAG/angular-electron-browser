import { afterEveryRender, Component, computed, DOCUMENT, inject, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { leaveAsChromium } from '../../testing/leaving-focus';
import { listControl, listEntry, ListFocus } from './list-focus';

interface Row {
  readonly id: string;
  /** Still arriving: it draws "Pause" and "Cancel". Otherwise "Show in folder". */
  readonly busy: boolean;
}

const row = (id: string, busy = true): Row => ({ id, busy });

/** A flat list, as the downloads are: each entry swaps its buttons with its state. */
@Component({
  imports: [ListFocus],
  template: `
    <input id="search" #search />
    <button id="elsewhere">Elsewhere</button>
    <div [oriListFocus]="ids()" listControl=".action" [listOtherwise]="named() ? search : null">
      <button id="clear">Clear</button>
      @for (row of rows(); track row.id) {
        <div [attr.data-ori-entry]="row.id">
          <button [id]="row.id + '-name'">{{ row.id }}</button>
          @if (row.busy) {
            <button class="action" [id]="row.id + '-pause'">Pause</button>
            <button [id]="row.id + '-cancel'">Cancel</button>
          } @else {
            <button class="action" [id]="row.id + '-show'">Show in folder</button>
          }
          <span data-ori-part="select"><input type="checkbox" [id]="row.id + '-select'" /></span>
          <button data-ori-part="remove" [id]="row.id + '-remove'">Remove</button>
        </div>
      }
    </div>
  `,
})
class Flat {
  private readonly document = inject(DOCUMENT);
  readonly rows = signal<readonly Row[]>([row('a'), row('b'), row('c'), row('d')]);
  readonly ids = computed(() => this.rows().map((each) => each.id));
  readonly named = signal(true);

  /** Where the page itself sends focus when it is next drawn, as it does after a change it asked for. */
  wish: string | null = null;
  private readonly wishing = afterEveryRender(() => {
    if (this.wish) {
      this.document.getElementById(this.wish)?.focus();
      this.wish = null;
    }
  });
}

interface Folder {
  readonly id: string;
  readonly items: readonly string[];
}

/** A list that is not flat, as the bookmarks are: it says itself which entries are next to one. */
@Component({
  imports: [ListFocus],
  template: `
    <ul [oriListFocus]="neighbours()">
      @for (folder of folders(); track folder.id) {
        <li [attr.data-ori-entry]="folder.id">
          <button data-ori-part="primary" [id]="folder.id + '-open'">{{ folder.id }}</button>
          <button data-ori-part="more" [id]="folder.id + '-more'">More</button>
          <ul>
            @for (item of folder.items; track item) {
              <li [attr.data-ori-entry]="item">
                <a href="#" data-ori-part="primary" [id]="item + '-link'">{{ item }}</a>
                <button data-ori-part="more" [id]="item + '-more'">More</button>
                <button data-ori-part="extra" [id]="item + '-extra'">Extra</button>
              </li>
            }
          </ul>
        </li>
      }
    </ul>
  `,
})
class Tree {
  readonly folders = signal<readonly Folder[]>([
    { id: 'f', items: ['x', 'y'] },
    { id: 'g', items: ['z'] },
  ]);
  /** For an item: the item before it, then its folder. Not what a flat list tries, which starts after it. */
  readonly neighbours = computed(() => {
    const folders = this.folders();
    return (id: string): readonly string[] => {
      const folder = folders.find((each) => each.items.includes(id));
      if (!folder) {
        return [];
      }
      const before = folder.items[folder.items.indexOf(id) - 1];
      return before === undefined ? [folder.id] : [before, folder.id];
    };
  });
}

/** A list whose entries can be left without a button, as the models of the Settings page are while checked. */
@Component({
  imports: [ListFocus],
  template: `
    <div [oriListFocus]="ids()" [listName]="named() ? '[data-name]' : null">
      @for (row of rows(); track row.id) {
        <div [attr.data-ori-entry]="row.id">
          <!-- The name holds what takes focus, as a radio button's element holds its input. -->
          <span data-name><input type="radio" name="rows" [id]="row.id + '-name'" /></span>
          @if (row.busy) {
            <button [id]="row.id + '-cancel'">Cancel</button>
          }
        </div>
      }
    </div>
  `,
})
class Named {
  readonly rows = signal<readonly Row[]>([row('a'), row('b')]);
  readonly ids = computed(() => this.rows().map((each) => each.id));
  readonly named = signal(true);
}

const at = (id: string): HTMLElement => {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Nothing on the page has the id “${id}”.`);
  }
  return element;
};
/** The id of what has focus, or `body` when nothing has. */
const focused = (): string =>
  document.activeElement === document.body ? 'body' : (document.activeElement?.id ?? '');

describe.each([
  ['a control that leaves is told that it has lost focus, as in Chromium', true],
  ['a control that leaves is told nothing, as in the specification', false],
])('ListFocus, where %s', (_, chromium) => {
  let asBefore = (): void => undefined;

  beforeEach(() => {
    asBefore = chromium ? leaveAsChromium() : () => undefined;
  });
  afterEach(() => asBefore());

  describe('in a flat list', () => {
    let fixture: ComponentFixture<Flat>;
    let list: Flat;

    beforeEach(async () => {
      fixture = TestBed.createComponent(Flat);
      list = fixture.componentInstance;
      await fixture.whenStable();
    });

    /** Draws the list with other rows. */
    async function show(rows: readonly Row[]): Promise<void> {
      list.rows.set(rows);
      await fixture.whenStable();
    }
    const without = (...ids: string[]): readonly Row[] =>
      list.rows().filter((each) => !ids.includes(each.id));
    const finished = (id: string): readonly Row[] =>
      list.rows().map((each) => (each.id === id ? row(id, false) : each));

    it('puts focus on the first control of an entry that has drawn other controls', async () => {
      at('a-pause').focus();
      await show(finished('a'));
      expect(focused()).toBe('a-show');
    });

    it('does so from any control of the entry that has gone', async () => {
      at('b-cancel').focus();
      await show(finished('b'));
      expect(focused()).toBe('b-show');
    });

    it('goes on to the same kind of control in the entry after one that has left', async () => {
      at('b-remove').focus();
      await show(without('b'));
      expect(focused()).toBe('c-remove');
    });

    it('goes back to the entry before the last one', async () => {
      at('d-remove').focus();
      await show(without('d'));
      expect(focused()).toBe('c-remove');
    });

    it('goes to the nearest entry that is still there when several leave at once', async () => {
      at('b-remove').focus();
      await show(without('b', 'c'));
      expect(focused()).toBe('d-remove');

      await show([row('a'), row('b'), row('c'), row('d')]);
      at('c-remove').focus();
      await show(without('b', 'c', 'd'));
      expect(focused()).toBe('a-remove');
    });

    it('knows the entries that have come since focus arrived', async () => {
      at('c-remove').focus();
      await show([row('a'), row('b'), row('c'), row('e'), row('d')]);
      await show(without('c'));
      expect(focused()).toBe('e-remove');
    });

    it('takes the first control of the next entry when it has none of the kind that had focus', async () => {
      at('a-cancel').focus();
      await show(without('a'));
      expect(focused()).toBe('b-pause');
    });

    it('finds what takes focus inside a control that does not take it itself', async () => {
      at('a-select').focus();
      await show(without('a'));
      expect(focused()).toBe('b-select');
    });

    it('goes where the list says when no entry is left', async () => {
      at('c-remove').focus();
      await show([]);
      expect(focused()).toBe('search');
    });

    it('leaves focus nowhere when no entry is left and the list names nothing', async () => {
      list.named.set(false);
      await fixture.whenStable();
      at('c-remove').focus();
      await show([]);
      expect(focused()).toBe('body');
    });

    it('follows focus through the list', async () => {
      at('a-pause').focus();
      at('c-cancel').focus();
      await show(finished('a'));
      expect(focused()).toBe('c-cancel');

      await show(without('c'));
      expect(focused()).toBe('d-pause');
    });

    it('keeps focus on a control that is drawn in another place', async () => {
      // Told that it lost focus, with nothing taking it: what Chromium says to a control that is moved.
      let told = 0;
      for (const id of ['a-remove', 'b-remove']) {
        at(id).addEventListener('focusout', (event) => {
          told += event.relatedTarget === null ? 1 : 0;
        });
      }
      await show([row('a'), row('b')]);

      // Of two entries that change places, the one that comes forward is taken out and put back.
      at('b-remove').focus();
      await show([row('b'), row('a')]);
      expect(focused()).toBe('b-remove');

      at('a-remove').focus();
      await show([row('a'), row('b')]);
      expect(focused()).toBe('a-remove');

      expect(told).toBe(chromium ? 2 : 0);
    });

    it('keeps focus when something other than a drawing takes the control off the page', async () => {
      at('a-cancel').focus();
      at('a-cancel').remove();
      await Promise.resolve();
      // Whatever is drawn next finds the control gone.
      await show(finished('b'));
      expect(focused()).toBe('a-pause');
    });

    it('leaves focus alone when the person has gone elsewhere', async () => {
      at('a-pause').focus();
      at('elsewhere').focus();
      at('elsewhere').blur();
      await show(finished('a'));
      expect(focused()).toBe('body');
    });

    it('leaves focus alone on a control of the list that belongs to no entry', async () => {
      at('a-pause').focus();
      at('clear').focus();
      at('clear').blur();
      await show(finished('a'));
      expect(focused()).toBe('body');
    });

    it('leaves focus alone when the person has let go of the control', async () => {
      at('a-pause').focus();
      at('a-pause').blur();
      // The list is drawn again with the control still in it, and then without it.
      await show(finished('b'));
      expect(focused()).toBe('body');

      await show(finished('a'));
      expect(focused()).toBe('body');
    });

    it('leaves focus where the page has put it for a change of its own', async () => {
      at('b-remove').focus();
      list.wish = 'a-name';
      await show(without('b'));
      expect(focused()).toBe('a-name');
    });

    it('leaves it there as well when that is outside the list', async () => {
      at('b-remove').focus();
      list.wish = 'elsewhere';
      await show(without('b'));
      expect(focused()).toBe('elsewhere');
    });

    it('keeps up when no focus is heard of, as in a window that is not the active one', async () => {
      const unheard = (event: Event): void => event.stopPropagation();
      document.addEventListener('focusin', unheard, true);
      try {
        at('a-pause').focus();
        expect(focused()).toBe('a-pause');
      } finally {
        document.removeEventListener('focusin', unheard, true);
      }
      // Nothing was heard of that focus, so nothing is kept for it.
      await show(finished('a'));
      expect(focused()).toBe('body');

      at('b-pause').focus();
      document.addEventListener('focusin', unheard, true);
      try {
        await show(finished('b'));
        expect(focused()).toBe('b-show');
        // The focus it gave was not heard of either, and is kept all the same.
        await show(without('b'));
        expect(focused()).toBe('c-pause');
      } finally {
        document.removeEventListener('focusin', unheard, true);
      }
    });
  });

  describe('in a list that says where an entry’s name is', () => {
    let fixture: ComponentFixture<Named>;
    let list: Named;

    beforeEach(async () => {
      fixture = TestBed.createComponent(Named);
      list = fixture.componentInstance;
      await fixture.whenStable();
    });

    async function show(rows: readonly Row[]): Promise<void> {
      list.rows.set(rows);
      await fixture.whenStable();
    }

    it('puts focus on the name of an entry that has no control left, and leaves it there', async () => {
      at('b-cancel').focus();
      await show([row('a'), row('b', false)]);
      expect(focused()).toBe('b-name');

      await show([row('a'), row('b')]);
      expect(focused()).toBe('b-name');
    });

    it('goes to the next entry when the list does not say where a name is', async () => {
      list.named.set(false);
      await fixture.whenStable();
      at('b-cancel').focus();
      await show([row('a'), row('b', false)]);
      expect(focused()).toBe('a-cancel');
    });

    it('takes the name of a neighbour that has no control either', async () => {
      at('b-cancel').focus();
      await show([row('a', false)]);
      expect(focused()).toBe('a-name');
    });
  });

  describe('in a list that is not flat', () => {
    let fixture: ComponentFixture<Tree>;
    let tree: Tree;

    beforeEach(async () => {
      fixture = TestBed.createComponent(Tree);
      tree = fixture.componentInstance;
      await fixture.whenStable();
    });

    async function show(folders: readonly Folder[]): Promise<void> {
      tree.folders.set(folders);
      await fixture.whenStable();
    }

    it('asks the list as it was which entries to try', async () => {
      at('y-more').focus();
      await show([
        { id: 'f', items: ['x'] },
        { id: 'g', items: ['z'] },
      ]);
      // The list as it is now no longer knows where "y" was.
      expect(focused()).toBe('x-more');
    });

    it('goes on to the next of them when the first has left too', async () => {
      at('y-more').focus();
      await show([
        { id: 'f', items: [] },
        { id: 'g', items: ['z'] },
      ]);
      expect(focused()).toBe('f-more');
    });

    it('takes an entry’s own first control, not a control of an entry inside it', async () => {
      at('x-extra').focus();
      await show([
        { id: 'f', items: ['y'] },
        { id: 'g', items: ['z'] },
      ]);
      // "x" was the first: its folder is tried, which has no such control of its own. "y" has one, inside it.
      expect(focused()).toBe('f-open');
    });

    it('finds an entry that is drawn again somewhere else', async () => {
      at('y-more').focus();
      await show([
        { id: 'f', items: ['x'] },
        { id: 'g', items: ['z', 'y'] },
      ]);
      expect(focused()).toBe('y-more');
    });
  });
});

describe('listEntry and listControl', () => {
  let root: HTMLElement;

  beforeEach(() => {
    root = document.createElement('div');
    root.innerHTML = `
      <ul>
        <li data-ori-entry="folder">
          <ul>
            <li data-ori-entry="inside"><button data-ori-part="more" id="inside-more"></button></li>
          </ul>
          <button data-ori-part="more" id="folder-more"></button>
        </li>
        <li data-ori-entry='"quoted"'><a href="#" data-ori-part="primary" id="quoted-link"></a></li>
      </ul>
    `;
  });

  it('finds an entry by its id, whatever the id holds', () => {
    expect(listEntry(root, 'inside')?.querySelector('button')?.id).toBe('inside-more');
    expect(listEntry(root, '"quoted"')?.querySelector('a')?.id).toBe('quoted-link');
    expect(listEntry(root, 'missing')).toBeNull();
  });

  it('finds the control of a kind that is the entry’s own', () => {
    const folder = listEntry(root, 'folder') as HTMLElement;
    expect(listControl(folder, 'more')?.id).toBe('folder-more');
    expect(listControl(folder, 'primary')).toBeNull();
  });
});
