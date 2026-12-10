import {
  DEFAULT_SETTINGS,
  NO_CONTROL,
  SLICE_NAMES,
  type SliceName,
  type Slices,
  type Snapshot,
  type StateEvent,
} from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import { createPublisher } from './publisher';

/** A window as it starts. */
const INITIAL: Slices = {
  window: {
    platform: 'linux',
    private: false,
    focused: true,
    fullscreen: false,
    pageFullscreen: false,
    fullscreenNotice: null,
    viewChange: 0,
    titleBar: { start: 0, end: 0 },
    backdrop: 'transparent',
    control: NO_CONTROL,
  },
  tabs: { tabs: [], activeId: null, canReopenClosed: false },
  bookmarks: { items: [] },
  downloads: { items: [] },
  prompts: { prompts: [] },
  settings: DEFAULT_SETTINGS,
  sitePermissions: { sites: [] },
  ai: { models: [], chosen: null, picked: null, active: null, canAdd: false },
  languages: { pairs: [], readers: [], canChange: false },
  extensions: { items: [], locked: null },
};

/** Another value for every slice. */
const CHANGED: Slices = {
  window: { ...INITIAL.window, focused: false, fullscreen: true },
  tabs: { tabs: [], activeId: null, canReopenClosed: true },
  bookmarks: { items: [{ id: 'b1', title: 'Tide times', url: 'https://tides.example/' }] },
  downloads: { items: [] },
  prompts: {
    prompts: [
      {
        kind: 'external',
        id: 'p1',
        tabId: 'tab-1',
        origin: 'https://radio.example',
        scheme: 'mailto',
        url: 'mailto:crew@radio.example',
      },
    ],
  },
  settings: { ...DEFAULT_SETTINGS, restoreTabs: !DEFAULT_SETTINGS.restoreTabs },
  sitePermissions: { sites: [{ origin: 'https://meet.example', grants: { camera: 'allow' } }] },
  ai: { models: [], chosen: null, picked: null, active: null, canAdd: true },
  languages: {
    pairs: [
      { from: 'de', to: 'en', sizeBytes: 24_000_000, files: { kind: 'absent' }, always: false },
    ],
    readers: [{ from: 'ja', sizeBytes: 160_458_632, files: { kind: 'absent' } }],
    canChange: true,
  },
  extensions: { items: [], locked: 'private' },
};

function setUp(initial: Slices = { ...INITIAL }) {
  const sent: StateEvent[] = [];
  const publisher = createPublisher(initial, (event) => sent.push(event));
  const revision = (slice: SliceName): number => publisher.snapshot()[slice].rev;
  return { publisher, sent, revision };
}

describe('createPublisher', () => {
  it('starts every slice at revision 1 with its initial value, and sends nothing', () => {
    const { publisher, sent } = setUp();
    const snapshot = publisher.snapshot();

    expect(Object.keys(snapshot).sort()).toEqual([...SLICE_NAMES].sort());
    for (const slice of SLICE_NAMES) {
      expect(snapshot[slice].rev, slice).toBe(1);
      expect(snapshot[slice].value, slice).toBe(INITIAL[slice]);
      expect(publisher.get(slice), slice).toBe(INITIAL[slice]);
    }
    expect(sent).toEqual([]);
  });

  it.each(SLICE_NAMES)(
    'set(%j) replaces that slice, raises its revision by one and no other’s, and sends one event',
    (slice) => {
      const { publisher, sent } = setUp();
      publisher.set(slice, CHANGED[slice]);

      expect(sent).toHaveLength(1);
      expect(sent[0]).toEqual({ slice, rev: 2, value: CHANGED[slice] });
      expect(sent[0]?.value).toBe(CHANGED[slice]);

      const snapshot = publisher.snapshot();
      for (const other of SLICE_NAMES) {
        const expected =
          other === slice ? { rev: 2, value: CHANGED[other] } : { rev: 1, value: INITIAL[other] };
        expect(snapshot[other], other).toEqual(expected);
        expect(snapshot[other].value, other).toBe(expected.value);
        expect(publisher.get(other), other).toBe(expected.value);
      }
    },
  );

  it('counts each slice’s revisions on its own', () => {
    const { publisher, sent, revision } = setUp();
    publisher.set('tabs', CHANGED.tabs);
    publisher.set('window', CHANGED.window);
    publisher.set('tabs', INITIAL.tabs);
    publisher.set('tabs', CHANGED.tabs);

    expect(sent.map(({ slice, rev }) => [slice, rev])).toEqual([
      ['tabs', 2],
      ['window', 2],
      ['tabs', 3],
      ['tabs', 4],
    ]);
    expect(revision('tabs')).toBe(4);
    expect(revision('window')).toBe(2);
    for (const slice of SLICE_NAMES.filter((name) => name !== 'tabs' && name !== 'window')) {
      expect(revision(slice), slice).toBe(1);
    }
  });

  it('raises the revision and sends again when the same value is set again', () => {
    const { publisher, sent, revision } = setUp();
    publisher.set('settings', INITIAL.settings);
    publisher.set('settings', INITIAL.settings);
    publisher.set('settings', { ...INITIAL.settings });

    expect(sent).toEqual([
      { slice: 'settings', rev: 2, value: INITIAL.settings },
      { slice: 'settings', rev: 3, value: INITIAL.settings },
      { slice: 'settings', rev: 4, value: INITIAL.settings },
    ]);
    expect(revision('settings')).toBe(4);
  });

  it('only ever raises a revision, whatever is set in whatever order', () => {
    const { publisher, sent } = setUp();
    let seed = 7;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    const last = new Map<SliceName, number>(SLICE_NAMES.map((slice) => [slice, 1]));
    for (let step = 0; step < 500; step += 1) {
      const slice = SLICE_NAMES[next() % SLICE_NAMES.length] as SliceName;
      publisher.set(slice, (next() % 2 === 0 ? INITIAL : CHANGED)[slice]);
      const event = sent.at(-1);
      expect(event?.slice).toBe(slice);
      expect(event?.rev).toBe((last.get(slice) ?? 0) + 1);
      last.set(slice, event?.rev ?? 0);
    }
    expect(sent).toHaveLength(500);
    for (const slice of SLICE_NAMES) {
      expect(publisher.snapshot()[slice].rev, slice).toBe(last.get(slice));
    }
  });

  it('gives from get and snapshot() the value and revision it sent last', () => {
    const { publisher, sent } = setUp();
    publisher.set('prompts', CHANGED.prompts);
    publisher.set('ai', CHANGED.ai);
    publisher.set('prompts', INITIAL.prompts);
    publisher.set('bookmarks', CHANGED.bookmarks);
    publisher.set('ai', INITIAL.ai);

    const snapshot = publisher.snapshot();
    for (const slice of SLICE_NAMES) {
      const lastSent = sent.filter((event) => event.slice === slice).at(-1);
      if (lastSent) {
        expect(snapshot[slice], slice).toEqual({ rev: lastSent.rev, value: lastSent.value });
        expect(snapshot[slice].value, slice).toBe(lastSent.value);
        expect(publisher.get(slice), slice).toBe(lastSent.value);
      } else {
        expect(snapshot[slice], slice).toEqual({ rev: 1, value: INITIAL[slice] });
      }
    }
    expect(publisher.get('prompts')).toBe(INITIAL.prompts);
    expect(publisher.get('ai')).toBe(INITIAL.ai);
  });

  it('has the new value and revision in place by the time the event goes out', () => {
    const seen: Snapshot[] = [];
    const publisher = createPublisher({ ...INITIAL }, () => seen.push(publisher.snapshot()));
    publisher.set('window', CHANGED.window);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.window).toEqual({ rev: 2, value: CHANGED.window });
  });

  it('gives a snapshot that later changes leave as it was', () => {
    const { publisher } = setUp();
    const before = publisher.snapshot();
    publisher.set('tabs', CHANGED.tabs);
    const after = publisher.snapshot();

    expect(after.tabs).toEqual({ rev: 2, value: CHANGED.tabs });
    expect(before.tabs).toEqual({ rev: 1, value: INITIAL.tabs });
    expect(after).not.toBe(before);
  });

  it('leaves the object it was given as `initial` as it was', () => {
    const initial: Slices = { ...INITIAL };
    const { publisher } = setUp(initial);
    for (const slice of SLICE_NAMES) {
      publisher.set(slice, CHANGED[slice]);
    }

    expect(Object.keys(initial)).toEqual(Object.keys(INITIAL));
    for (const slice of SLICE_NAMES) {
      expect(initial[slice], slice).toBe(INITIAL[slice]);
    }
  });
});
