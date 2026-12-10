import {
  type ActionView,
  type ControlState,
  type ExtensionItem,
  type ExtensionsState,
  NO_CONTROL,
} from '@oriel/contract';
import { type ExtensionSection, extensionsRows, type RowsInput } from './extensions-rows';

const VIEW: ActionView = {
  lines: [{ text: 'Ready', tone: 'normal' }],
  buttons: [{ command: 'open', label: 'Open' }],
  badge: '2',
};

/** Claude, as built in: it holds `automation` and has no action of its own. */
function claude(patch: Partial<ExtensionItem> = {}): ExtensionItem {
  return {
    id: 'claude',
    name: 'Claude',
    version: '1.0.0',
    author: 'Oriel',
    description: 'Lets programs use Oriel.',
    origin: 'built-in',
    permissions: ['automation', 'interface', 'endpoint'],
    enabled: true,
    switches: [],
    sites: 0,
    status: { kind: 'idle' },
    action: null,
    ...patch,
  };
}

/** An extension with an action and no `automation`. */
function notes(patch: Partial<ExtensionItem> = {}): ExtensionItem {
  return claude({
    id: 'notes',
    name: 'Notes',
    permissions: ['interface'],
    action: { title: 'Notes', icon: 'description', view: VIEW },
    ...patch,
  });
}

const CLAUDE = { extensionId: 'claude', name: 'Claude' };
const NOTES = { extensionId: 'notes', name: 'Notes' };
const GONE = { extensionId: 'gone', name: 'Gone' };

function holding(holder = CLAUDE, how: 'opened' | 'handed' = 'opened') {
  return { holder, how, acting: false };
}

const WEB = { id: 't1', web: true };

function rowsOf({
  items = [claude()],
  locked = null,
  control = NO_CONTROL,
  isPrivate = false,
  tab = WEB,
}: {
  items?: readonly ExtensionItem[];
  locked?: ExtensionsState['locked'];
  control?: ControlState;
  isPrivate?: boolean;
  tab?: RowsInput['tab'];
} = {}) {
  return extensionsRows({ extensions: { items, locked }, control, private: isPrivate, tab });
}

function only(sections: readonly ExtensionSection[]): ExtensionSection {
  expect(sections).toHaveLength(1);
  return sections[0] as ExtensionSection;
}

describe('extensionsRows', () => {
  describe('shown', () => {
    it('is never shown in a private window, whatever applies', () => {
      const rows = rowsOf({
        items: [claude(), notes()],
        isPrivate: true,
        locked: 'private',
        control: { tabs: { t1: holding() }, window: CLAUDE, stopped: [NOTES] },
      });
      expect(rows).toEqual({ shown: false, inUse: false, name: 'Extensions', sections: [] });
    });

    it('is not shown while nothing is on', () => {
      expect(rowsOf({ items: [] }).shown).toBe(false);
      expect(rowsOf({ items: [claude({ enabled: false }), notes({ enabled: false })] }).shown).toBe(
        false,
      );
    });

    it('is shown for an extension that is on and has an action', () => {
      const rows = rowsOf({ items: [notes()] });
      expect(rows.shown).toBe(true);
      expect(rows.sections.map((section) => section.id)).toEqual(['notes']);
    });

    it('is shown for an extension that is on and holds automation, without an action', () => {
      expect(rowsOf({ items: [claude()] }).shown).toBe(true);
    });

    it('is not shown for an extension that is off, even with an action', () => {
      const rows = rowsOf({ items: [notes({ enabled: false })] });
      expect(rows.shown).toBe(false);
      expect(rows.sections).toEqual([]);
    });

    it('is not shown for an extension that is on with neither an action nor automation', () => {
      expect(rowsOf({ items: [notes({ action: null })] }).shown).toBe(false);
    });

    it('is shown while the window has a tab under control, even with the extension off', () => {
      const rows = rowsOf({
        items: [claude({ enabled: false })],
        control: { ...NO_CONTROL, tabs: { t2: holding() } },
      });
      expect(rows.shown).toBe(true);
      expect(rows.inUse).toBe(true);
    });

    it('is shown while an extension controls the window', () => {
      const rows = rowsOf({ items: [], control: { ...NO_CONTROL, window: CLAUDE } });
      expect(rows.shown).toBe(true);
      expect(rows.inUse).toBe(true);
    });

    it('is shown while the window has a stopped holder, which is not in use', () => {
      const rows = rowsOf({ items: [], control: { ...NO_CONTROL, stopped: [CLAUDE] } });
      expect(rows.shown).toBe(true);
      expect(rows.inUse).toBe(false);
    });
  });

  describe('the sections', () => {
    it('follows the slice, and adds a holder whose item is gone under its own name', () => {
      const rows = rowsOf({
        items: [notes(), claude(), notes({ id: 'off', name: 'Off', enabled: false })],
        control: { tabs: { t9: holding(GONE) }, window: null, stopped: [] },
      });
      expect(rows.sections.map((section) => [section.id, section.name])).toEqual([
        ['notes', 'Notes'],
        ['claude', 'Claude'],
        ['gone', 'Gone'],
      ]);
      const gone = rows.sections[2];
      expect(gone).toMatchObject({ view: null, badge: null, using: 1, handOver: false });
    });

    it('gives a section its view and its badge', () => {
      const section = only(rowsOf({ items: [notes()] }).sections);
      expect(section.view).toEqual(VIEW);
      expect(section.badge).toBe('2');
      expect(section.handOver).toBe(false);
    });

    it('draws no box for a view with no lines and no buttons, and keeps its badge', () => {
      // Main publishes this view for an extension whose host has set none: Claude's, until a program connects.
      const empty: ActionView = { lines: [], buttons: [], badge: null };
      const claudeOn = only(
        rowsOf({ items: [claude({ action: { title: 'Claude', icon: 'neurology', view: empty } })] })
          .sections,
      );
      expect(claudeOn).toMatchObject({ view: null, badge: null, handOver: true });
      const badged = only(
        rowsOf({
          items: [notes({ action: { title: 'N', icon: 'star', view: { ...empty, badge: '3' } } })],
        }).sections,
      );
      expect(badged).toMatchObject({ view: null, badge: '3' });
      const linesOnly = { lines: VIEW.lines, buttons: [], badge: null };
      expect(
        only(
          rowsOf({ items: [notes({ action: { title: 'N', icon: 'star', view: linesOnly } })] })
            .sections,
        ).view,
      ).toEqual(linesOnly);
      const buttonsOnly = { lines: [], buttons: VIEW.buttons, badge: null };
      expect(
        only(
          rowsOf({ items: [notes({ action: { title: 'N', icon: 'star', view: buttonsOnly } })] })
            .sections,
        ).view,
      ).toEqual(buttonsOnly);
    });

    it('holds the badge to four characters, and an empty one is none', () => {
      const long = { ...VIEW, badge: '12345' };
      expect(
        only(
          rowsOf({ items: [notes({ action: { title: 'N', icon: 'star', view: long } })] }).sections,
        ).badge,
      ).toBe('1234');
      const empty = { ...VIEW, badge: '' };
      expect(
        only(
          rowsOf({ items: [notes({ action: { title: 'N', icon: 'star', view: empty } })] })
            .sections,
        ).badge,
      ).toBeNull();
    });

    it('shows no view of an extension that is off, only its control rows', () => {
      const section = only(
        rowsOf({
          items: [notes({ enabled: false })],
          control: { ...NO_CONTROL, window: NOTES },
        }).sections,
      );
      expect(section).toMatchObject({ view: null, window: true });
    });
  });

  describe('handing over the tab on show', () => {
    it('is offered on a web page that no extension holds', () => {
      expect(only(rowsOf().sections).handOver).toBe(true);
    });

    it('is not offered on a page of Oriel’s own, or without a tab', () => {
      expect(only(rowsOf({ tab: { id: 't1', web: false } }).sections).handOver).toBe(false);
      expect(only(rowsOf({ tab: null }).sections).handOver).toBe(false);
    });

    it('is not offered for a tab an extension already holds, by itself or by another', () => {
      expect(
        only(rowsOf({ control: { ...NO_CONTROL, tabs: { t1: holding() } } }).sections).handOver,
      ).toBe(false);
      const rows = rowsOf({
        items: [claude(), claude({ id: 'other', name: 'Other' })],
        control: { ...NO_CONTROL, tabs: { t1: holding(CLAUDE, 'handed') } },
      });
      expect(rows.sections.map((section) => section.handOver)).toEqual([false, false]);
    });

    it('is offered for the tab on show while another tab is held', () => {
      const section = only(
        rowsOf({ control: { ...NO_CONTROL, tabs: { t2: holding() } } }).sections,
      );
      expect(section).toMatchObject({ handOver: true, using: 1 });
    });

    it('is not offered to an extension without automation', () => {
      const rows = rowsOf({ items: [notes()] });
      expect(only(rows.sections).handOver).toBe(false);
    });

    it('is not offered, nor its view shown, while a loaded extension’s copy is damaged', () => {
      const section = only(
        rowsOf({
          items: [
            claude({
              origin: 'folder',
              status: { kind: 'damaged' },
              action: { title: 'Claude', icon: 'neurology', view: VIEW },
            }),
          ],
        }).sections,
      );
      expect(section).toMatchObject({ damaged: true, handOver: false, view: null, badge: null });
      expect(only(rowsOf().sections).damaged).toBe(false);
    });

    it('is not offered while the extension is stopped', () => {
      const section = only(rowsOf({ control: { ...NO_CONTROL, stopped: [CLAUDE] } }).sections);
      expect(section).toMatchObject({ stopped: true, handOver: false });
    });

    it('is not offered in a window an extension controls', () => {
      const section = only(
        rowsOf({ locked: 'controlled', control: { ...NO_CONTROL, window: CLAUDE } }).sections,
      );
      expect(section.handOver).toBe(false);
    });

    it('is not offered while either slice says an extension controls the window, the other not yet', () => {
      // The window's control has caught up and the extensions slice not yet.
      const early = rowsOf({
        items: [claude(), notes()],
        locked: null,
        control: { ...NO_CONTROL, window: NOTES },
      });
      expect(early.sections.some((section) => section.handOver)).toBe(false);
      // The extensions slice has caught up and the window's control not yet.
      const late = only(rowsOf({ locked: 'controlled' }).sections);
      expect(late.handOver).toBe(false);
    });
  });

  describe('control', () => {
    it('counts the tabs it holds in this window', () => {
      const one = only(rowsOf({ control: { ...NO_CONTROL, tabs: { t1: holding() } } }).sections);
      expect(one).toMatchObject({ using: 1, window: false, stopped: false });
      const two = rowsOf({
        items: [claude(), notes()],
        control: {
          ...NO_CONTROL,
          tabs: { t1: holding(), t2: holding(CLAUDE, 'handed'), t3: holding(NOTES) },
        },
      });
      expect(two.sections.map((section) => section.using)).toEqual([2, 1]);
    });

    it('says which extension controls the window', () => {
      const rows = rowsOf({
        items: [claude(), notes()],
        control: { ...NO_CONTROL, window: NOTES },
      });
      expect(rows.sections.map((section) => section.window)).toEqual([false, true]);
    });

    it('offers to let a stopped extension continue, with none of the other rows', () => {
      const section = only(rowsOf({ control: { ...NO_CONTROL, stopped: [CLAUDE] } }).sections);
      expect(section).toMatchObject({
        stopped: true,
        canContinue: true,
        using: 0,
        window: false,
        handOver: false,
      });
    });

    it('does not offer to let it continue in a window an extension controls', () => {
      const rows = rowsOf({
        items: [claude(), notes()],
        locked: 'controlled',
        control: { tabs: {}, window: NOTES, stopped: [CLAUDE] },
      });
      expect(rows.sections[0]).toMatchObject({ stopped: true, canContinue: false });
      expect(rows.sections.some((section) => section.handOver || section.canContinue)).toBe(false);
    });

    it('does not offer to let it continue while either slice says an extension controls the window', () => {
      const early = rowsOf({
        items: [claude(), notes()],
        locked: null,
        control: { tabs: {}, window: NOTES, stopped: [CLAUDE] },
      });
      expect(early.sections[0]).toMatchObject({ stopped: true, canContinue: false });
      const late = only(
        rowsOf({ locked: 'controlled', control: { ...NO_CONTROL, stopped: [CLAUDE] } }).sections,
      );
      expect(late).toMatchObject({ stopped: true, canContinue: false });
    });
  });

  describe('the button’s name', () => {
    it('is "Extensions" while nothing of the window is under control', () => {
      expect(rowsOf().name).toBe('Extensions');
      expect(rowsOf({ control: { ...NO_CONTROL, stopped: [CLAUDE] } }).name).toBe('Extensions');
    });

    it('says how many tabs an extension is using, one tab or more', () => {
      expect(rowsOf({ control: { ...NO_CONTROL, tabs: { t1: holding() } } }).name).toBe(
        'Extensions, \u2068Claude\u2069 is using 1 tab',
      );
      expect(
        rowsOf({ control: { ...NO_CONTROL, tabs: { t1: holding(), t2: holding() } } }).name,
      ).toBe('Extensions, \u2068Claude\u2069 is using 2 tabs');
    });

    it('says which extension controls the window', () => {
      expect(rowsOf({ control: { ...NO_CONTROL, window: CLAUDE } }).name).toBe(
        'Extensions, \u2068Claude\u2069 is controlling this window',
      );
    });

    it('sets each name apart, so that a right-to-left name cannot reorder the words around it', () => {
      const name = 'מחברת';
      const rows = rowsOf({
        items: [claude({ name })],
        control: { ...NO_CONTROL, tabs: { t1: holding({ extensionId: 'claude', name }) } },
      });
      expect(rows.name).toBe(`Extensions, \u2068${name}\u2069 is using 1 tab`);
    });

    it('joins several extensions, and both of one, with commas', () => {
      const rows = rowsOf({
        items: [claude(), notes()],
        control: { tabs: { t1: holding(), t2: holding() }, window: NOTES, stopped: [] },
      });
      expect(rows.name).toBe(
        'Extensions, \u2068Claude\u2069 is using 2 tabs, \u2068Notes\u2069 is controlling this window',
      );
      const both = rowsOf({
        control: { tabs: { t1: holding() }, window: CLAUDE, stopped: [] },
      });
      expect(both.name).toBe(
        'Extensions, \u2068Claude\u2069 is using 1 tab, \u2068Claude\u2069 is controlling this window',
      );
    });
  });
});
