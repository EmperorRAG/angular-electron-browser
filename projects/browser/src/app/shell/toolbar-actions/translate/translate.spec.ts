import { LiveAnnouncer } from '@angular/cdk/a11y';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import {
  type LanguagePair,
  type LanguagesState,
  NO_TRANSLATION,
  type TabTranslation,
} from '@oriel/contract';
import { mockBridge } from '../../../../testing/mock';
import { Notifier } from '../../../state/notifier';
import type { ToolbarActions } from '../toolbar-actions';
import {
  action,
  actionNames,
  callsTo,
  NO_ANIMATIONS,
  overlay,
  overlayButton,
  PAGE,
  patchTab,
  pressEscape,
  renderActions,
  settle,
  showWebPage,
  TAB,
} from '../spec-helpers';

const NAME = 'Translate this page';

/** What the live announcer was asked to say, oldest first. */
const said: string[] = [];

const GERMAN: LanguagePair = {
  from: 'de',
  to: 'en',
  sizeBytes: 24_000_000,
  files: { kind: 'ready' },
  always: false,
};
const JAPANESE: LanguagePair = {
  from: 'ja',
  to: 'en',
  sizeBytes: 31_000_000,
  files: { kind: 'absent' },
  always: false,
};

/** The languages slice, with German changed by `german`. */
function languages(german: Partial<LanguagePair> = {}, canChange = true): LanguagesState {
  return { pairs: [{ ...GERMAN, ...german }, JAPANESE], readers: [], canChange };
}

/** The tab's translation in `phase`, of a German page. */
function translation(patch: Partial<TabTranslation>): TabTranslation {
  return { ...NO_TRANSLATION, from: 'de', ...patch };
}

/** Opens a web page in a new tab, which becomes the active one, with the translation `patch`. */
async function webTab(patch: Partial<TabTranslation>): Promise<string> {
  const bridge = mockBridge();
  const id = await bridge.invoke('tab:new', { url: 'https://example.org/' });
  bridge.patchTab(id, { translation: translation(patch) });
  return id;
}

/** The window is a private one. */
function makePrivate(): void {
  const bridge = mockBridge();
  bridge.set('window', { ...bridge.slice('window'), private: true });
}

/** A web page whose translation is `patch`, with the languages `langs`. */
async function renderPage(
  patch: Partial<TabTranslation>,
  langs: LanguagesState = languages(),
): Promise<ComponentFixture<ToolbarActions>> {
  const fixture = await renderActions();
  mockBridge().set('languages', langs);
  await showWebPage(fixture);
  await patchTab(fixture, { translation: translation(patch) });
  // The page was put in the tab, and its translation then: what a screen reader heard of that is no test's.
  said.length = 0;
  return fixture;
}

async function openPopup(fixture: ComponentFixture<ToolbarActions>): Promise<void> {
  const button = action(fixture, NAME);
  button.focus();
  button.click();
  await settle(fixture);
}

const dialog = (): HTMLElement | null => overlay('[role="dialog"]');

/** What the open popup says and offers, by role and by name, as a test of the whole app finds it. */
function popupContent() {
  const popup = dialog();
  if (!popup) {
    throw new Error('The popup is not open.');
  }
  const checkbox = popup.querySelector<HTMLInputElement>('input[type="checkbox"]');
  const progress = popup.querySelector('[role="progressbar"]');
  return {
    lines: [...popup.querySelectorAll('p')].map((line) => line.textContent?.trim()),
    buttons: [...popup.querySelectorAll('button')].map((button) => button.textContent?.trim()),
    checkbox: checkbox
      ? popup.querySelector(`label[for="${checkbox.id}"]`)?.textContent?.trim()
      : null,
    progress: progress?.getAttribute('aria-label') ?? null,
  };
}

function checkbox(): HTMLInputElement {
  const found = dialog()?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!found) {
    throw new Error('The popup has no checkbox.');
  }
  return found;
}

describe('TranslateAction', () => {
  beforeEach(() => {
    said.length = 0;
    TestBed.configureTestingModule({
      providers: [
        NO_ANIMATIONS,
        {
          provide: LiveAnnouncer,
          useValue: {
            announce: (message: string) => {
              said.push(message);
              return Promise.resolve();
            },
          },
        },
      ],
    });
  });

  describe('its button', () => {
    it('is not there while Oriel offers nothing', async () => {
      const fixture = await renderPage({ phase: 'none', from: null });
      expect(actionNames(fixture)).not.toContain(NAME);
    });

    for (const phase of ['offered', 'fetching', 'working', 'translated', 'failed'] as const) {
      it(`is there while the translation is ${phase}`, async () => {
        const fixture = await renderPage({ phase, problem: phase === 'failed' ? 'engine' : null });
        const button = action(fixture, NAME);
        expect(button.getAttribute('aria-haspopup')).toBe('dialog');
        expect(button.getAttribute('aria-expanded')).toBe('false');
        expect(button.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')).toBe(
          'translate',
        );
      });
    }

    it('sits between the zoom and the bookmark star', async () => {
      const fixture = await renderPage({ phase: 'offered' });
      await patchTab(fixture, { zoomPercent: 125 });
      expect(actionNames(fixture)).toEqual(['Zoom: 125%', NAME, 'Bookmark this tab', 'Oriel menu']);
    });

    it('opens a dialog named by its heading', async () => {
      const fixture = await renderPage({ phase: 'offered' });
      await openPopup(fixture);
      const popup = dialog();
      const heading = popup?.querySelector('h2');
      expect(heading?.textContent?.trim()).toBe(NAME);
      expect(popup?.getAttribute('aria-labelledby')).toBe(heading?.id);
      expect(popup?.getAttribute('aria-modal')).toBe('true');
      expect(action(fixture, NAME).getAttribute('aria-expanded')).toBe('true');
    });
  });

  describe('its popup, state by state', () => {
    it('offers to translate a page whose language is here', async () => {
      const fixture = await renderPage({ phase: 'offered' });
      await openPopup(fixture);
      expect(popupContent()).toEqual({
        lines: ['This page is in German.'],
        buttons: ['Translate'],
        checkbox: 'Always translate German',
        progress: null,
      });
      // Focus moved into the popup, onto what it is there for.
      expect(document.activeElement).toBe(overlayButton('Translate'));
    });

    it('offers to download a language that is not here first, and says its size', async () => {
      const fixture = await renderPage(
        { phase: 'offered' },
        languages({ files: { kind: 'absent' } }),
      );
      await openPopup(fixture);
      expect(popupContent()).toEqual({
        lines: ['This page is in German.'],
        buttons: ['Download German (24 MB) and translate'],
        checkbox: 'Always translate German',
        progress: null,
      });
    });

    it('offers a download again after one failed', async () => {
      const fixture = await renderPage(
        { phase: 'offered' },
        languages({ files: { kind: 'failed', reason: 'network' } }),
      );
      await openPopup(fixture);
      expect(popupContent().buttons).toEqual(['Download German (24 MB) and translate']);
    });

    it('offers nothing in a private window where the language is not here, and focuses its heading', async () => {
      makePrivate();
      const fixture = await renderPage(
        { phase: 'offered' },
        languages({ files: { kind: 'absent' } }, false),
      );
      await openPopup(fixture);
      expect(popupContent()).toEqual({
        lines: ['German is not on this computer. A private window downloads nothing.'],
        buttons: [],
        checkbox: null,
        progress: null,
      });
      expect(document.activeElement).toBe(dialog()?.querySelector('h2'));
    });

    it('translates in a private window with the files that are here, without the checkbox', async () => {
      makePrivate();
      const fixture = await renderPage({ phase: 'offered' }, languages({}, false));
      await openPopup(fixture);
      expect(popupContent()).toEqual({
        lines: ['This page is in German.'],
        buttons: ['Translate'],
        checkbox: null,
        progress: null,
      });
    });

    it('says why it downloads nothing in an ordinary window where Oriel cannot save files', async () => {
      const fixture = await renderPage(
        { phase: 'offered' },
        languages({ files: { kind: 'absent' } }, false),
      );
      await openPopup(fixture);
      expect(popupContent()).toEqual({
        lines: [
          'German is not on this computer. Oriel cannot save files now, so it downloads nothing.',
        ],
        buttons: [],
        checkbox: null,
        progress: null,
      });
    });

    it('offers no "Try again" for files that may not be fetched, and says why', async () => {
      const fixture = await renderPage(
        { phase: 'failed', problem: 'files' },
        languages({ files: { kind: 'absent' } }, false),
      );
      await openPopup(fixture);
      expect(popupContent()).toEqual({
        lines: [
          'German is not on this computer. Oriel cannot save files now, so it downloads nothing.',
        ],
        buttons: [],
        checkbox: null,
        progress: null,
      });

      makePrivate();
      await settle(fixture);
      expect(popupContent().lines).toEqual([
        'German is not on this computer. A private window downloads nothing.',
      ]);
      expect(document.activeElement).toBe(dialog()?.querySelector('h2'));
    });

    it('shows how far the download has got, while it fetches', async () => {
      const fixture = await renderPage(
        { phase: 'fetching' },
        languages({ files: { kind: 'downloading', receivedBytes: 6_000_000 } }),
      );
      await openPopup(fixture);
      expect(popupContent()).toEqual({
        lines: ['Downloading German…'],
        buttons: ['Cancel'],
        checkbox: null,
        progress: 'Downloading German',
      });
      const bar = dialog()?.querySelector('[role="progressbar"]');
      expect(bar?.getAttribute('aria-valuenow')).toBe('25');
      expect(bar?.getAttribute('aria-valuetext')).toBe('6 MB of 24 MB');
    });

    it('counts the blocks while it writes', async () => {
      const fixture = await renderPage({ phase: 'working', done: 12, total: 40 });
      await openPopup(fixture);
      expect(popupContent()).toEqual({
        lines: ['Translating… 12 of 40'],
        buttons: ['Show original'],
        checkbox: null,
        progress: null,
      });
    });

    it('says what it translated from', async () => {
      const fixture = await renderPage({ phase: 'translated', done: 40, total: 40 });
      await openPopup(fixture);
      expect(popupContent()).toEqual({
        lines: ['Translated from German.'],
        buttons: ['Show original'],
        checkbox: 'Always translate German',
        progress: null,
      });
    });

    it('says when only the first part is translated, and what the model read and changed', async () => {
      const fixture = await renderPage({
        phase: 'translated',
        partial: true,
        checked: 5,
        changed: 2,
      });
      await openPopup(fixture);
      expect(popupContent().lines).toEqual([
        'Translated from German.',
        'This page is longer than Oriel reads. Its first part is translated.',
        'The model read 5 sentences and changed 2.',
      ]);
      await patchTab(fixture, {
        translation: translation({ phase: 'translated', checked: 1, changed: 0 }),
      });
      expect(popupContent().lines).toEqual([
        'Translated from German.',
        'The model read 1 sentence and changed 0.',
      ]);
    });

    const failures = [
      ['files', ['German could not be downloaded.'], ['Try again']],
      ['engine', ['The translation stopped.'], ['Try again']],
      ['page', ['This page could not be translated.'], []],
      [
        'site',
        ['Translation stopped twice on this site. It stays off here until Oriel is started again.'],
        [],
      ],
    ] as const;
    for (const [problem, lines, buttons] of failures) {
      it(`says why it stopped: ${problem}`, async () => {
        const fixture = await renderPage({ phase: 'failed', problem });
        await openPopup(fixture);
        expect(popupContent()).toEqual({ lines, buttons, checkbox: null, progress: null });
      });
    }

    it('follows the translation while it is open, and keeps focus inside', async () => {
      const fixture = await renderPage({ phase: 'offered' });
      await openPopup(fixture);
      expect(document.activeElement).toBe(overlayButton('Translate'));

      // "Translate" goes with the state that had it; focus goes to what the new state offers.
      await patchTab(fixture, { translation: translation({ phase: 'working', total: 3 }) });
      expect(popupContent().lines).toEqual(['Translating… 0 of 3']);
      expect(document.activeElement).toBe(overlayButton('Show original'));

      await patchTab(fixture, { translation: translation({ phase: 'failed', problem: 'page' }) });
      expect(document.activeElement).toBe(dialog()?.querySelector('h2'));
    });

    it('closes on Escape and gives focus back to its button', async () => {
      const fixture = await renderPage({ phase: 'offered' });
      await openPopup(fixture);
      pressEscape();
      await settle(fixture);
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(action(fixture, NAME));
      expect(action(fixture, NAME).getAttribute('aria-expanded')).toBe('false');
    });

    it('closes when another tab becomes the active one', async () => {
      const fixture = await renderPage({ phase: 'offered' });
      const other = await webTab({ phase: 'offered' });
      await mockBridge().invoke('tab:activate', { id: TAB });
      await settle(fixture);
      await openPopup(fixture);

      await mockBridge().invoke('tab:activate', { id: other });
      await settle(fixture);
      expect(dialog()).toBeNull();
      expect(action(fixture, NAME).getAttribute('aria-expanded')).toBe('false');
    });
  });

  describe('what it asks the main process for', () => {
    async function press(patch: Partial<TabTranslation>, name: string, langs = languages()) {
      const fixture = await renderPage(patch, langs);
      await openPopup(fixture);
      overlayButton(name).click();
      await settle(fixture);
      return fixture;
    }

    it('"Translate" translates from the page\'s language', async () => {
      await press({ phase: 'offered' }, 'Translate');
      expect(callsTo('translation:translate')).toEqual([{ id: TAB, from: 'de' }]);
    });

    it('"Download German (24 MB) and translate" asks for a translation, which fetches first', async () => {
      await press(
        { phase: 'offered' },
        'Download German (24 MB) and translate',
        languages({ files: { kind: 'absent' } }),
      );
      expect(callsTo('translation:translate')).toEqual([{ id: TAB, from: 'de' }]);
    });

    it('"Try again" translates again', async () => {
      await press({ phase: 'failed', problem: 'engine' }, 'Try again');
      expect(callsTo('translation:translate')).toEqual([{ id: TAB, from: 'de' }]);
    });

    it('"Show original" puts the page back', async () => {
      await press({ phase: 'translated' }, 'Show original');
      expect(callsTo('translation:show-original')).toEqual([{ id: TAB }]);
    });

    it('"Cancel" stops the download', async () => {
      await press({ phase: 'fetching' }, 'Cancel');
      expect(callsTo('languages:cancel')).toEqual([{ from: 'de' }]);
    });

    it('"Translate from Japanese" translates from the language chosen', async () => {
      // Where Oriel offers nothing there is no button to click: the command opens the popup.
      const fixture = await renderPage({ phase: 'none', from: null });
      mockBridge().emit('command', { id: 'page.translate', from: 'ui' });
      await settle(fixture);
      overlayButton('Translate from Japanese').click();
      overlayButton('Translate from German').click();
      await settle(fixture);
      expect(callsTo('translation:translate')).toEqual([
        { id: TAB, from: 'ja' },
        { id: TAB, from: 'de' },
      ]);
    });
  });

  describe('the checkbox "Always translate German"', () => {
    it("shows main's choice, and asks for the new one", async () => {
      const fixture = await renderPage({ phase: 'offered' }, languages({ always: true }));
      await openPopup(fixture);
      expect(checkbox().checked).toBe(true);

      checkbox().click();
      await settle(fixture);
      expect(callsTo('languages:always')).toEqual([{ from: 'de', always: false }]);
    });

    it('follows main when it changes elsewhere', async () => {
      const fixture = await renderPage({ phase: 'translated' });
      await openPopup(fixture);
      expect(checkbox().checked).toBe(false);
      mockBridge().set('languages', languages({ always: true }));
      await settle(fixture);
      expect(checkbox().checked).toBe(true);
    });

    it("goes back to main's choice when main does not take the person's", async () => {
      const fixture = await renderPage({ phase: 'offered' });
      await openPopup(fixture);
      const bridge = mockBridge();
      const invoke = bridge.invoke.bind(bridge);
      vi.spyOn(bridge, 'invoke').mockImplementation(((channel: string, ...args: unknown[]) =>
        channel === 'languages:always'
          ? Promise.reject(new Error('refused'))
          : (invoke as (channel: string, ...rest: unknown[]) => Promise<unknown>)(
              channel,
              ...args,
            )) as typeof bridge.invoke);

      checkbox().click();
      await settle(fixture);
      await settle(fixture);
      expect(checkbox().checked).toBe(false);
      expect(TestBed.inject(Notifier).current()?.message).toBe(
        'Always translate German was not changed. Try again.',
      );
    });
  });

  describe('what a screen reader is told', () => {
    it('says once that the page was translated, and nothing of the progress', async () => {
      const fixture = await renderPage({ phase: 'offered' });
      await patchTab(fixture, { translation: translation({ phase: 'working', total: 40 }) });
      await patchTab(fixture, {
        translation: translation({ phase: 'working', done: 12, total: 40 }),
      });
      await patchTab(fixture, {
        translation: translation({ phase: 'working', done: 30, total: 40 }),
      });
      expect(said).toEqual([]);
      await patchTab(fixture, {
        translation: translation({ phase: 'translated', done: 40, total: 40 }),
      });
      await patchTab(fixture, {
        translation: translation({ phase: 'translated', done: 40, total: 40, checked: 2 }),
      });
      expect(said).toEqual(['Translated from German']);
    });

    it('says that the original shows again, from a translation and from one under way', async () => {
      const fixture = await renderPage({ phase: 'translated' });
      await patchTab(fixture, { translation: translation({ phase: 'offered' }) });
      await patchTab(fixture, { translation: translation({ phase: 'working' }) });
      await patchTab(fixture, { translation: NO_TRANSLATION });
      expect(said).toEqual(['Showing the original', 'Showing the original']);
    });

    it('says that the translation stopped', async () => {
      const fixture = await renderPage({ phase: 'working' });
      await patchTab(fixture, { translation: translation({ phase: 'failed', problem: 'engine' }) });
      expect(said).toEqual(['Translation stopped']);
    });

    it('says nothing when the person goes to another tab', async () => {
      const fixture = await renderPage({ phase: 'offered' });
      const translated = await webTab({ phase: 'translated' });
      const failed = await webTab({ phase: 'failed', problem: 'engine' });
      await settle(fixture);
      said.length = 0;
      for (const id of [translated, TAB, failed, translated, TAB]) {
        await mockBridge().invoke('tab:activate', { id });
        await settle(fixture);
      }
      expect(said).toEqual([]);
    });

    it('says nothing when the tab goes to another page', async () => {
      const fixture = await renderPage({ phase: 'translated' });
      await patchTab(fixture, { url: `${PAGE}/next`, translation: NO_TRANSLATION });
      expect(said).toEqual([]);
    });
  });

  describe('the command "Translate page…"', () => {
    it('opens the popup also where Oriel offers nothing, and offers every language', async () => {
      const fixture = await renderPage({ phase: 'none', from: null });
      expect(actionNames(fixture)).not.toContain(NAME);

      mockBridge().emit('command', { id: 'page.translate', from: 'ui' });
      await settle(fixture);
      expect(popupContent()).toEqual({
        lines: ['Oriel cannot tell which language this page is in.'],
        buttons: ['Translate from German', 'Translate from Japanese'],
        checkbox: null,
        progress: null,
      });
      expect(action(fixture, NAME).getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement).toBe(overlayButton('Translate from German'));

      // The button goes with the popup, and focus goes to the action beside it.
      pressEscape();
      await settle(fixture);
      expect(dialog()).toBeNull();
      expect(actionNames(fixture)).not.toContain(NAME);
      expect(document.activeElement).toBe(action(fixture, 'Bookmark this tab'));
    });

    it('offers, where nothing may be fetched, only the languages that are here', async () => {
      makePrivate();
      const fixture = await renderPage({ phase: 'none', from: null }, languages({}, false));
      mockBridge().emit('command', { id: 'page.translate', from: 'ui' });
      await settle(fixture);
      expect(popupContent()).toEqual({
        lines: ['Oriel cannot tell which language this page is in.'],
        buttons: ['Translate from German'],
        checkbox: null,
        progress: null,
      });
    });

    it('says why it offers nothing where no language is here and nothing may be fetched', async () => {
      const fixture = await renderPage(
        { phase: 'none', from: null },
        languages({ files: { kind: 'absent' } }, false),
      );
      mockBridge().emit('command', { id: 'page.translate', from: 'ui' });
      await settle(fixture);
      expect(popupContent()).toEqual({
        lines: [
          'Oriel cannot tell which language this page is in.',
          'None of the languages Oriel translates is on this computer. Oriel cannot save files now, so it downloads nothing.',
        ],
        buttons: [],
        checkbox: null,
        progress: null,
      });
      expect(document.activeElement).toBe(dialog()?.querySelector('h2'));

      makePrivate();
      await settle(fixture);
      expect(popupContent().lines).toEqual([
        'Oriel cannot tell which language this page is in.',
        'None of the languages Oriel translates is on this computer. A private window downloads nothing.',
      ]);
    });

    it('opens the popup from the button where Oriel offers to translate', async () => {
      const fixture = await renderPage({ phase: 'translated' });
      mockBridge().emit('command', { id: 'page.translate', from: 'ui' });
      await settle(fixture);
      expect(popupContent().lines).toEqual(['Translated from German.']);
      pressEscape();
      await settle(fixture);
      expect(document.activeElement).toBe(action(fixture, NAME));
    });

    it('is what "Translate page…" in the Oriel menu runs', async () => {
      const fixture = await renderPage({ phase: 'none', from: null });
      action(fixture, 'Oriel menu').click();
      await settle(fixture);
      const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (each) => each.textContent?.trim() === 'Translate page…',
      );
      item?.click();
      await settle(fixture);
      await settle(fixture);
      expect(callsTo('command:run')).toEqual([{ id: 'page.translate' }]);
      expect(popupContent().lines).toEqual(['Oriel cannot tell which language this page is in.']);
    });

    it('does nothing where no web page shows', async () => {
      const fixture = await renderActions();
      mockBridge().emit('command', { id: 'page.translate', from: 'ui' });
      await settle(fixture);
      expect(dialog()).toBeNull();
      expect(actionNames(fixture)).not.toContain(NAME);
    });
  });
});
