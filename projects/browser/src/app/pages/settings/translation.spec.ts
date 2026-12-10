import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { FormField } from '@angular/forms/signals';
import { By } from '@angular/platform-browser';
import type {
  InvokeChannel,
  LanguageFiles,
  LanguagePair,
  LanguagesState,
  PictureReader,
} from '@oriel/contract';
import { leaveAsChromium } from '../../../testing/leaving-focus';
import { mockBridge } from '../../../testing/mock';
import { Confirm, type ConfirmRequest } from '../../shared/confirm';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { TranslationLanguages } from './translation';

type Section = ComponentFixture<TranslationLanguages>;

/** German's files: 24 MB. Japanese's: 46 MB. */
const SIZES: Readonly<Record<string, number>> = { de: 24_000_000, ja: 46_000_000 };
/** 40% of German's files. */
const SOME = 9_700_000;

/** Stands in for the confirm dialog: keeps what was asked and answers as the test says. */
class FakeConfirm {
  readonly asked: ConfirmRequest[] = [];
  answer = true;

  ask(request: ConfirmRequest): Promise<boolean> {
    this.asked.push(request);
    return Promise.resolve(this.answer);
  }
}

const pair = (from: string, files: LanguageFiles, always = false): LanguagePair => ({
  from,
  to: 'en',
  sizeBytes: SIZES[from] ?? 0,
  files,
  always,
});

/** The slice: German's files where `german` says, Japanese's where `japanese` says. */
function languages(
  german: LanguageFiles,
  japanese: LanguageFiles = { kind: 'absent' },
  changes: { readonly canChange?: boolean; readonly always?: readonly string[] } = {},
): LanguagesState {
  const always = new Set(changes.always ?? []);
  return {
    pairs: [pair('de', german, always.has('de')), pair('ja', japanese, always.has('ja'))],
    readers: [],
    canChange: changes.canChange ?? true,
  };
}

/** The bridge answers a moment later, as IPC does: lets the answer arrive, then lets the page draw it. */
async function settled(fixture: Section): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
}

/** The main process says where the languages stand. */
const publish = (state: LanguagesState): void => mockBridge().set('languages', state);

/** The window is a private one, or not. */
const privateWindow = (isPrivate: boolean): void =>
  mockBridge().set('window', { ...mockBridge().slice('window'), private: isPrivate });

async function render(
  state: LanguagesState,
  otherwise: HTMLElement | null = null,
): Promise<Section> {
  publish(state);
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(TranslationLanguages);
  fixture.componentRef.setInput('otherwise', otherwise);
  await settled(fixture);
  return fixture;
}

const host = (fixture: Section): HTMLElement => fixture.nativeElement as HTMLElement;

/** The words of an element, with its spaces as a screen reader hears them. */
const words = (element: Element | null | undefined): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** The words of an element, with a pause between its blocks, as a screen reader hears them. */
function heard(element: Element | null): string {
  if (!element) {
    return '';
  }
  const texts: string[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    texts.push(node.textContent ?? '');
  }
  return texts.join(' ').replace(/\s+/g, ' ').trim();
}

/** The text of the elements an ARIA attribute points at. */
function referenced(element: Element, attribute: 'aria-labelledby' | 'aria-describedby'): string {
  return (element.getAttribute(attribute) ?? '')
    .split(' ')
    .map((id) => heard(document.getElementById(id)))
    .filter(Boolean)
    .join(' ');
}

/** The list, by its name. */
function list(fixture: Section): HTMLElement {
  const found = [...host(fixture).querySelectorAll<HTMLElement>('ul')].find(
    (each) => referenced(each, 'aria-labelledby') === 'Languages',
  );
  if (!found) {
    throw new Error('No list named "Languages"');
  }
  return found;
}

/** The list's rows, by the language each names. */
const rowNames = (fixture: Section): string[] =>
  [...list(fixture).querySelectorAll(':scope > li')].map((each) => words(each.querySelector('h3')));

function row(fixture: Section, name: string): HTMLElement {
  const found = [...list(fixture).querySelectorAll<HTMLElement>(':scope > li')].find(
    (each) => words(each.querySelector('h3')) === name,
  );
  if (!found) {
    throw new Error(`No row for "${name}" among ${JSON.stringify(rowNames(fixture))}`);
  }
  return found;
}

/** A button's name: its own label where it has one, or else its words. */
const nameOf = (button: HTMLElement): string => button.getAttribute('aria-label') ?? words(button);
const buttons = (fixture: Section): HTMLButtonElement[] => [
  ...host(fixture).querySelectorAll('button'),
];
const buttonNames = (fixture: Section): string[] => buttons(fixture).map(nameOf);
function button(fixture: Section, name: string): HTMLButtonElement {
  const found = buttons(fixture).find((each) => nameOf(each) === name);
  if (!found) {
    throw new Error(`No button "${name}" among ${JSON.stringify(buttonNames(fixture))}`);
  }
  return found;
}

const checkboxes = (fixture: Section): HTMLInputElement[] => [
  ...host(fixture).querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
];
/** A checkbox's name: the words of its label. */
const checkboxName = (input: HTMLInputElement): string => words(input.labels?.[0]);
function checkbox(fixture: Section, name: string): HTMLInputElement {
  const found = checkboxes(fixture).find((each) => checkboxName(each) === name);
  if (!found) {
    throw new Error(
      `No checkbox "${name}" among ${JSON.stringify(checkboxes(fixture).map(checkboxName))}`,
    );
  }
  return found;
}

/** What a row says of its language: its size and where its files stand, as a screen reader hears them. */
const facts = (fixture: Section, name: string): string =>
  heard(row(fixture, name).querySelector('dl'));
const stateOf = (fixture: Section, name: string): string =>
  words(row(fixture, name).querySelector('.language__state'));
const reasonOf = (fixture: Section, name: string): string =>
  words(row(fixture, name).querySelector('.language__reason'));
const region = (fixture: Section): HTMLElement | null =>
  host(fixture).querySelector('[role="status"]');

/** What the section asked of the main process, oldest first. */
const sent = (): { channel: InvokeChannel; arg: unknown }[] =>
  mockBridge().calls.filter((call) => call.channel.startsWith('languages:'));

/** What the picture readers' list is for, under its name. */
const HINT =
  'Oriel reads text in pictures with models on this computer. It needs the language’s own files as well.';

/** Japanese's picture reader: 160.5 MB. */
const READER_SIZE = 160_458_632;
/** 40% of Japanese's picture reader. */
const SOME_OF_IT = 64_183_453;

/** The slice as `state` has it, with Japanese's picture reader where `files` says. */
const withReader = (state: LanguagesState, files: LanguageFiles): LanguagesState => ({
  ...state,
  readers: [{ from: 'ja', sizeBytes: READER_SIZE, files } satisfies PictureReader],
});

/** The list of picture readers, by its name, or `null` where there is none. */
const readersList = (fixture: Section): HTMLElement | null =>
  [...host(fixture).querySelectorAll<HTMLElement>('ul')].find(
    (each) => referenced(each, 'aria-labelledby') === 'Text in pictures',
  ) ?? null;

/** The picture reader's row of a language, by its heading: the language's name, said as a picture reader's. */
function readerRow(fixture: Section, name: string): HTMLElement {
  const found = [
    ...(readersList(fixture)?.querySelectorAll<HTMLElement>(':scope > li') ?? []),
  ].find((each) => words(each.querySelector('h3')) === `${name}, picture reader`);
  if (!found) {
    throw new Error(`No picture reader for "${name}"`);
  }
  return found;
}

const readerFacts = (fixture: Section, name: string): string =>
  heard(readerRow(fixture, name).querySelector('dl'));
const readerState = (fixture: Section, name: string): string =>
  words(readerRow(fixture, name).querySelector('.language__state'));
const readerReason = (fixture: Section, name: string): string =>
  words(readerRow(fixture, name).querySelector('.language__reason'));
/** The picture readers' status region: the second, after the languages'. */
const readersRegion = (fixture: Section): HTMLElement | null =>
  host(fixture).querySelectorAll<HTMLElement>('[role="status"]')[1] ?? null;

/** What the section asked of the main process about picture readers, oldest first. */
const sentForReaders = (): { channel: InvokeChannel; arg: unknown }[] =>
  mockBridge().calls.filter((call) => call.channel.startsWith('readers:'));

/** Makes the main process refuse one kind of request, as it does when something goes wrong on its side. */
function refuse(channel: InvokeChannel): void {
  const bridge = mockBridge();
  const answer = bridge.invoke.bind(bridge);
  vi.spyOn(bridge, 'invoke').mockImplementation((asked, ...arg) =>
    asked === channel ? Promise.reject(new Error('It did not work')) : answer(asked, ...arg),
  );
}

/** Makes the main process answer one kind of request and change nothing. */
function ignore(channel: InvokeChannel): void {
  const bridge = mockBridge();
  const answer = bridge.invoke.bind(bridge);
  vi.spyOn(bridge, 'invoke').mockImplementation((asked, ...arg) =>
    asked === channel ? Promise.resolve(undefined as never) : answer(asked, ...arg),
  );
}

const notice = (): string | undefined => TestBed.inject(Notifier).current()?.message;

/** What the focused element is, as a screen reader names it. */
function focused(): string {
  const active = document.activeElement;
  if (!active || active === document.body) {
    return 'nothing';
  }
  if (active instanceof HTMLInputElement && active.type === 'checkbox') {
    return `checkbox ${checkboxName(active)}`;
  }
  return active instanceof HTMLElement ? nameOf(active) : 'nothing';
}

describe('TranslationLanguages', () => {
  let confirm: FakeConfirm;

  beforeEach(() => {
    confirm = new FakeConfirm();
    TestBed.configureTestingModule({ providers: [{ provide: Confirm, useValue: confirm }] });
  });

  describe('what it shows', () => {
    it('lists every language by its name, with its size and where its files stand', async () => {
      const fixture = await render(languages({ kind: 'absent' }));

      expect(rowNames(fixture)).toEqual(['German', 'Japanese']);
      expect(facts(fixture, 'German')).toBe('Size 24 MB State Not downloaded');
      expect(facts(fixture, 'Japanese')).toBe('Size 46 MB State Not downloaded');
      expect(buttonNames(fixture)).toEqual(['Download German', 'Download Japanese']);
      expect(buttons(fixture).map(words)).toEqual(['Download', 'Download']);
      expect(checkboxes(fixture).map(checkboxName)).toEqual([
        'Always translate German',
        'Always translate Japanese',
      ]);
      expect(checkboxes(fixture).map((each) => each.checked)).toEqual([false, false]);
      expect(host(fixture).textContent).not.toContain('private window');
    });

    it('says how far a download has got, in whole per cent, and offers to cancel it', async () => {
      const fixture = await render(languages({ kind: 'downloading', receivedBytes: SOME }));

      expect(stateOf(fixture, 'German')).toBe('Downloading, 40%');
      expect(words(button(fixture, 'Cancel download of German'))).toBe('Cancel');
      expect(row(fixture, 'German').querySelectorAll('button')).toHaveLength(1);
    });

    it('says that the files are on this computer, and offers to remove them', async () => {
      const fixture = await render(languages({ kind: 'ready' }));

      expect(stateOf(fixture, 'German')).toBe('On this computer');
      expect(words(button(fixture, 'Remove German'))).toBe('Remove');
      expect(reasonOf(fixture, 'German')).toBe('');
    });

    it('says that a download failed, and why, and offers to download again', async () => {
      const cases = [
        ['network', 'The connection was lost.'],
        ['refused', 'The server would not give the files.'],
        ['gone', 'The server no longer offers the files.'],
        ['mismatch', 'The files that arrived were not the right ones, so they were deleted.'],
        ['space', 'The disk has too little free space for the files.'],
        ['disk', 'The files could not be saved.'],
      ] as const;
      const fixture = await render(languages({ kind: 'failed', reason: 'network' }));
      for (const [reason, why] of cases) {
        publish(languages({ kind: 'failed', reason }));
        await settled(fixture);

        expect(stateOf(fixture, 'German'), reason).toBe('Download failed');
        expect(reasonOf(fixture, 'German'), reason).toBe(why);
        expect(referenced(button(fixture, 'Download German'), 'aria-describedby'), reason).toBe(
          `Download failed ${why}`,
        );
      }
    });

    it('describes each button by where its language’s files stand', async () => {
      const fixture = await render(languages({ kind: 'ready' }));

      expect(referenced(button(fixture, 'Remove German'), 'aria-describedby')).toBe(
        'On this computer',
      );
      expect(referenced(button(fixture, 'Download Japanese'), 'aria-describedby')).toBe(
        'Not downloaded',
      );
    });

    it('shows "Always translate" as the main process holds it', async () => {
      const fixture = await render(
        languages({ kind: 'ready' }, { kind: 'absent' }, { always: ['de'] }),
      );

      expect(checkbox(fixture, 'Always translate German').checked).toBe(true);
      expect(checkbox(fixture, 'Always translate Japanese').checked).toBe(false);

      publish(languages({ kind: 'ready' }, { kind: 'absent' }, { always: ['ja'] }));
      await settled(fixture);

      expect(checkbox(fixture, 'Always translate German').checked).toBe(false);
      expect(checkbox(fixture, 'Always translate Japanese').checked).toBe(true);
    });
  });

  describe('in a private window', () => {
    it('says that languages cannot be changed, offers no button and no checkbox to change', async () => {
      privateWindow(true);
      const fixture = await render(
        languages(
          { kind: 'ready' },
          { kind: 'failed', reason: 'network' },
          { canChange: false, always: ['de'] },
        ),
      );

      expect(words(host(fixture).querySelector('.languages__note'))).toBe(
        'Languages cannot be changed from a private window.',
      );
      expect(buttons(fixture)).toEqual([]);
      expect(rowNames(fixture)).toEqual(['German', 'Japanese']);
      expect(stateOf(fixture, 'German')).toBe('On this computer');
      expect(stateOf(fixture, 'Japanese')).toBe('Download failed');
      expect(
        checkboxes(fixture).map((each) => [checkboxName(each), each.checked, each.disabled]),
      ).toEqual([
        ['Always translate German', true, true],
        ['Always translate Japanese', false, true],
      ]);

      checkbox(fixture, 'Always translate Japanese').click();
      await settled(fixture);

      expect(sent()).toEqual([]);
      expect(checkboxes(fixture).map((each) => each.checked)).toEqual([true, false]);
    });
  });

  describe('in a window that may not change languages for another reason', () => {
    it('says why, and not that the window is private', async () => {
      privateWindow(false);
      const fixture = await render(
        languages({ kind: 'absent' }, { kind: 'absent' }, { canChange: false, always: ['ja'] }),
      );

      expect(words(host(fixture).querySelector('.languages__note'))).toBe(
        'Languages cannot be changed now. Oriel cannot save files on this computer.',
      );
      expect(host(fixture).textContent).not.toContain('private window');
      expect(buttons(fixture)).toEqual([]);
      expect(checkboxes(fixture).map((each) => [each.checked, each.disabled])).toEqual([
        [false, true],
        [true, true],
      ]);
    });

    it('says nothing of it in a window that may change languages', async () => {
      privateWindow(false);
      const fixture = await render(languages({ kind: 'absent' }));

      expect(host(fixture).querySelector('.languages__note')).toBeNull();
    });
  });

  describe('requests', () => {
    it('downloads a language’s files', async () => {
      const fixture = await render(languages({ kind: 'absent' }));

      button(fixture, 'Download German').click();
      await settled(fixture);

      expect(sent()).toEqual([{ channel: 'languages:download', arg: { from: 'de' } }]);
    });

    it('downloads again after a download failed', async () => {
      const fixture = await render(
        languages({ kind: 'absent' }, { kind: 'failed', reason: 'disk' }),
      );

      button(fixture, 'Download Japanese').click();
      await settled(fixture);

      expect(sent()).toEqual([{ channel: 'languages:download', arg: { from: 'ja' } }]);
    });

    it('cancels a download', async () => {
      const fixture = await render(languages({ kind: 'downloading', receivedBytes: SOME }));

      button(fixture, 'Cancel download of German').click();
      await settled(fixture);

      expect(sent()).toEqual([{ channel: 'languages:cancel', arg: { from: 'de' } }]);
    });

    it('asks before it removes a language’s files, and then removes them', async () => {
      const fixture = await render(languages({ kind: 'ready' }));

      button(fixture, 'Remove German').click();
      await settled(fixture);

      expect(confirm.asked).toEqual([
        {
          title: 'Remove German?',
          message:
            'This deletes the files for translating from German (24 MB) from this computer. You can download them again.',
          confirm: 'Remove',
          destructive: true,
        },
      ]);
      expect(sent()).toEqual([{ channel: 'languages:remove', arg: { from: 'de' } }]);
    });

    it('removes nothing when the person cancels the question', async () => {
      confirm.answer = false;
      const fixture = await render(languages({ kind: 'ready' }));

      button(fixture, 'Remove German').click();
      await settled(fixture);

      expect(confirm.asked).toHaveLength(1);
      expect(sent()).toEqual([]);
      expect(stateOf(fixture, 'German')).toBe('On this computer');
    });

    it('says so in a notice when the main process refuses', async () => {
      const cases = [
        [
          'languages:download',
          { kind: 'absent' },
          'Download German',
          'The download did not start. Try again.',
        ],
        [
          'languages:cancel',
          { kind: 'downloading', receivedBytes: SOME },
          'Cancel download of German',
          'The download did not stop. Try again.',
        ],
        [
          'languages:remove',
          { kind: 'ready' },
          'Remove German',
          'German was not removed. Try again.',
        ],
      ] as const;
      for (const [channel, files, name, words] of cases) {
        TestBed.inject(Notifier).dismiss();
        vi.restoreAllMocks();
        refuse(channel);
        const fixture = await render(languages(files));

        button(fixture, name).click();
        await settled(fixture);

        expect(notice(), channel).toBe(words);
        fixture.destroy();
      }
    });

    it('marks a language "Always translate", and takes it back', async () => {
      const fixture = await render(languages({ kind: 'ready' }));

      checkbox(fixture, 'Always translate German').click();
      await settled(fixture);
      checkbox(fixture, 'Always translate German').click();
      await settled(fixture);

      expect(sent()).toEqual([
        { channel: 'languages:always', arg: { from: 'de', always: true } },
        { channel: 'languages:always', arg: { from: 'de', always: false } },
      ]);
    });

    it('marks "Always translate" for a language whose files are not here yet', async () => {
      const fixture = await render(languages({ kind: 'absent' }));

      checkbox(fixture, 'Always translate Japanese').click();
      await settled(fixture);

      expect(sent()).toEqual([{ channel: 'languages:always', arg: { from: 'ja', always: true } }]);
    });
  });

  describe('"Always translate" converges on the main process', () => {
    it('is a field of a form in every row, as every control of the page is', async () => {
      const fixture = await render(languages({ kind: 'ready' }));

      const boxes = fixture.debugElement.queryAll(By.css('mat-checkbox'));
      expect(boxes).toHaveLength(2);
      for (const box of boxes) {
        expect(box.injector.get(FormField, null)).not.toBeNull();
      }
    });

    it('shows the click at once, and keeps it once the main process holds it', async () => {
      const fixture = await render(languages({ kind: 'ready' }));
      const always = checkbox(fixture, 'Always translate German');

      always.click();
      expect(always.checked).toBe(true);
      await settled(fixture);

      expect(always.checked).toBe(true);
      publish(languages({ kind: 'ready' }, { kind: 'absent' }, { always: ['de'] }));
      await settled(fixture);
      expect(always.checked).toBe(true);
    });

    it('goes back to what the main process holds when it refuses, and says so', async () => {
      refuse('languages:always');
      const fixture = await render(languages({ kind: 'ready' }));
      const always = checkbox(fixture, 'Always translate German');

      always.click();
      await settled(fixture);

      expect(always.checked).toBe(false);
      expect(notice()).toBe('“Always translate German” was not changed. Try again.');
    });

    it('shows what the main process holds once it has answered without a change', async () => {
      ignore('languages:always');
      const fixture = await render(languages({ kind: 'ready' }));
      const always = checkbox(fixture, 'Always translate German');

      always.click();
      await settled(fixture);

      expect(always.checked).toBe(false);
      expect(notice()).toBeUndefined();
    });
  });

  describe('what is said', () => {
    it('says nothing when the page opens, nor while a download moves on', async () => {
      const fixture = await render(languages({ kind: 'downloading', receivedBytes: 1 }));
      expect(words(region(fixture))).toBe('');

      publish(languages({ kind: 'downloading', receivedBytes: SOME }));
      await settled(fixture);

      expect(words(region(fixture))).toBe('');
    });

    it('says once when a download starts, fails or finishes, and when files are removed', async () => {
      const fixture = await render(languages({ kind: 'absent' }));

      publish(languages({ kind: 'downloading', receivedBytes: 0 }));
      await settled(fixture);
      expect(words(region(fixture))).toBe('Downloading German');

      publish(languages({ kind: 'failed', reason: 'network' }));
      await settled(fixture);
      expect(words(region(fixture))).toBe('Download of German failed. The connection was lost.');

      publish(languages({ kind: 'downloading', receivedBytes: 0 }));
      await settled(fixture);
      publish(languages({ kind: 'ready' }));
      await settled(fixture);
      expect(words(region(fixture))).toBe('German is on this computer');

      publish(languages({ kind: 'absent' }));
      await settled(fixture);
      expect(words(region(fixture))).toBe('German removed from this computer');
    });
  });

  // As in the browser the page runs in: a button that leaves the page is told that it has lost focus.
  describe('focus', () => {
    let asBefore = (): void => undefined;
    beforeEach(() => {
      asBefore = leaveAsChromium();
    });
    afterEach(() => asBefore());

    it('goes from Download to Cancel', async () => {
      // The mock's download ends on the next turn; this one goes on until the test says.
      ignore('languages:download');
      const fixture = await render(languages({ kind: 'absent' }));

      button(fixture, 'Download German').focus();
      button(fixture, 'Download German').click();
      publish(languages({ kind: 'downloading', receivedBytes: 0 }));
      await settled(fixture);

      expect(focused()).toBe('Cancel download of German');
    });

    it('goes from Cancel to Download', async () => {
      const fixture = await render(languages({ kind: 'downloading', receivedBytes: SOME }));

      button(fixture, 'Cancel download of German').focus();
      button(fixture, 'Cancel download of German').click();
      publish(languages({ kind: 'absent' }));
      await settled(fixture);

      expect(focused()).toBe('Download German');
    });

    it('goes from Cancel to Remove when the download finishes by itself', async () => {
      const fixture = await render(languages({ kind: 'downloading', receivedBytes: SOME }));
      button(fixture, 'Cancel download of German').focus();

      publish(languages({ kind: 'ready' }));
      await settled(fixture);

      expect(focused()).toBe('Remove German');
    });

    it('goes from Cancel to Download when the download fails by itself', async () => {
      const fixture = await render(languages({ kind: 'downloading', receivedBytes: SOME }));
      button(fixture, 'Cancel download of German').focus();

      publish(languages({ kind: 'failed', reason: 'space' }));
      await settled(fixture);

      expect(focused()).toBe('Download German');
    });

    it('goes from a confirmed Remove to Download', async () => {
      const fixture = await render(languages({ kind: 'ready' }));

      button(fixture, 'Remove German').focus();
      button(fixture, 'Remove German').click();
      await settled(fixture);
      publish(languages({ kind: 'absent' }));
      await settled(fixture);

      expect(sent()).toEqual([{ channel: 'languages:remove', arg: { from: 'de' } }]);
      expect(focused()).toBe('Download German');
    });

    it('stays with its language when the other one changes too', async () => {
      const fixture = await render(
        languages({ kind: 'downloading', receivedBytes: SOME }, { kind: 'ready' }),
      );
      button(fixture, 'Cancel download of German').focus();

      publish(languages({ kind: 'ready' }, { kind: 'absent' }));
      await settled(fixture);

      expect(focused()).toBe('Remove German');
    });

    it('stays on the checkbox the person changed', async () => {
      const fixture = await render(languages({ kind: 'ready' }));
      const always = checkbox(fixture, 'Always translate German');
      always.focus();

      always.click();
      publish(languages({ kind: 'ready' }, { kind: 'absent' }, { always: ['de'] }));
      await settled(fixture);

      expect(focused()).toBe('checkbox Always translate German');
    });

    it('waits on the language’s name when its row has no button left', async () => {
      const fixture = await render(languages({ kind: 'downloading', receivedBytes: SOME }));
      button(fixture, 'Cancel download of German').focus();

      publish(
        languages(
          { kind: 'downloading', receivedBytes: SOME },
          { kind: 'absent' },
          { canChange: false },
        ),
      );
      await settled(fixture);

      const name = row(fixture, 'German').querySelector('h3');
      expect(document.activeElement).toBe(name);
      expect(name?.getAttribute('tabindex')).toBe('-1');
    });

    it('goes to what the page gives when the last language leaves with it', async () => {
      const heading = document.createElement('h2');
      heading.tabIndex = -1;
      heading.textContent = 'Translation';
      document.body.append(heading);
      try {
        const fixture = await render(languages({ kind: 'ready' }), heading);
        button(fixture, 'Download Japanese').focus();

        publish({ pairs: [], readers: [], canChange: true });
        await settled(fixture);

        expect(rowNames(fixture)).toEqual([]);
        expect(document.activeElement).toBe(heading);
      } finally {
        heading.remove();
      }
    });

    it('stays where it is when the person has gone elsewhere', async () => {
      const fixture = await render(languages({ kind: 'downloading', receivedBytes: SOME }));
      const elsewhere = document.createElement('button');
      document.body.append(elsewhere);
      try {
        button(fixture, 'Cancel download of German').focus();
        elsewhere.focus();

        publish(languages({ kind: 'ready' }));
        await settled(fixture);

        expect(document.activeElement).toBe(elsewhere);
      } finally {
        elsewhere.remove();
      }
    });
  });

  describe('text in pictures', () => {
    it('lists each picture reader after the languages, named and described', async () => {
      const fixture = await render(withReader(languages({ kind: 'absent' }), { kind: 'absent' }));
      const pictures = readersList(fixture);

      expect(pictures).not.toBeNull();
      expect(referenced(pictures as HTMLElement, 'aria-describedby')).toBe(HINT);
      expect(
        list(fixture).compareDocumentPosition(pictures as HTMLElement) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(readerFacts(fixture, 'Japanese')).toBe('Size 160.5 MB State Not downloaded');
      const download = button(fixture, 'Download the picture reader for Japanese');
      expect(words(download)).toBe('Download');
      expect(readerRow(fixture, 'Japanese').contains(download)).toBe(true);
      expect(referenced(download, 'aria-describedby')).toBe('Not downloaded');
      expect(readerRow(fixture, 'Japanese').querySelector('mat-checkbox')).toBeNull();
      expect(checkboxes(fixture).map(checkboxName)).toEqual([
        'Always translate German',
        'Always translate Japanese',
      ]);
    });

    it('names each reader’s row as a picture reader, apart from its language’s row', async () => {
      const fixture = await render(withReader(languages({ kind: 'absent' }), { kind: 'absent' }));
      const headings = [...host(fixture).querySelectorAll('h3')];
      const name = readerRow(fixture, 'Japanese').querySelector('h3');

      expect(headings.map(words)).toEqual(['German', 'Japanese', 'Japanese, picture reader']);
      expect(words(name?.querySelector('.visually-hidden'))).toBe(', picture reader');
      expect(name?.firstChild?.textContent?.trim()).toBe('Japanese');
    });

    it('is not there where no picture reader is offered', async () => {
      const fixture = await render(languages({ kind: 'absent' }));

      expect(readersList(fixture)).toBeNull();
      expect(host(fixture).textContent).not.toContain('Text in pictures');
      expect(buttonNames(fixture)).toEqual(['Download German', 'Download Japanese']);
    });

    it('says where the reader’s files stand, apart from the language’s, with the button that fits', async () => {
      const fixture = await render(
        withReader(languages({ kind: 'absent' }, { kind: 'ready' }), {
          kind: 'downloading',
          receivedBytes: SOME_OF_IT,
        }),
      );

      expect(stateOf(fixture, 'Japanese')).toBe('On this computer');
      expect(readerState(fixture, 'Japanese')).toBe('Downloading, 40%');
      expect(words(button(fixture, 'Cancel download of the picture reader for Japanese'))).toBe(
        'Cancel',
      );
      expect(readerRow(fixture, 'Japanese').querySelectorAll('button')).toHaveLength(1);

      publish(withReader(languages({ kind: 'absent' }), { kind: 'ready' }));
      await settled(fixture);

      expect(readerState(fixture, 'Japanese')).toBe('On this computer');
      expect(words(button(fixture, 'Remove the picture reader for Japanese'))).toBe('Remove');
      expect(readerReason(fixture, 'Japanese')).toBe('');
    });

    it('says that a download failed, and why, and offers to download again', async () => {
      const cases = [
        ['network', 'The connection was lost.'],
        ['refused', 'The server would not give the files.'],
        ['gone', 'The server no longer offers the files.'],
        ['mismatch', 'The files that arrived were not the right ones, so they were deleted.'],
        ['space', 'The disk has too little free space for the files.'],
        ['disk', 'The files could not be saved.'],
      ] as const;
      const fixture = await render(withReader(languages({ kind: 'absent' }), { kind: 'absent' }));
      for (const [reason, why] of cases) {
        publish(withReader(languages({ kind: 'absent' }), { kind: 'failed', reason }));
        await settled(fixture);

        expect(readerState(fixture, 'Japanese'), reason).toBe('Download failed');
        expect(readerReason(fixture, 'Japanese'), reason).toBe(why);
        expect(
          referenced(
            button(fixture, 'Download the picture reader for Japanese'),
            'aria-describedby',
          ),
          reason,
        ).toBe(`Download failed ${why}`);
      }
      expect(stateOf(fixture, 'Japanese')).toBe('Not downloaded');
      expect(reasonOf(fixture, 'Japanese')).toBe('');
    });

    it('gives every id once, though the language and its reader share a code', async () => {
      const fixture = await render(
        withReader(languages({ kind: 'absent' }, { kind: 'failed', reason: 'disk' }), {
          kind: 'failed',
          reason: 'disk',
        }),
      );
      const ids = [...host(fixture).querySelectorAll('[id]')].map((each) => each.id);

      expect(new Set(ids).size).toBe(ids.length);
    });

    it('says once in a private window what the languages say, also of the readers, and offers no button', async () => {
      privateWindow(true);
      const fixture = await render(
        withReader(languages({ kind: 'ready' }, { kind: 'absent' }, { canChange: false }), {
          kind: 'ready',
        }),
      );

      expect(
        [...host(fixture).querySelectorAll('.languages__note')].map((each) => words(each)),
      ).toEqual(['Languages cannot be changed from a private window.']);
      expect(referenced(readersList(fixture) as HTMLElement, 'aria-describedby')).toBe(
        `${HINT} Languages cannot be changed from a private window.`,
      );
      expect(buttons(fixture)).toEqual([]);
      expect(readerState(fixture, 'Japanese')).toBe('On this computer');
    });

    it('says once where nothing can be saved what the languages say, also of the readers, and offers no button', async () => {
      privateWindow(false);
      const fixture = await render(
        withReader(languages({ kind: 'absent' }, { kind: 'absent' }, { canChange: false }), {
          kind: 'absent',
        }),
      );

      expect(
        [...host(fixture).querySelectorAll('.languages__note')].map((each) => words(each)),
      ).toEqual(['Languages cannot be changed now. Oriel cannot save files on this computer.']);
      expect(referenced(readersList(fixture) as HTMLElement, 'aria-describedby')).toBe(
        `${HINT} Languages cannot be changed now. Oriel cannot save files on this computer.`,
      );
      expect(host(fixture).textContent).not.toContain('private window');
      expect(buttons(fixture)).toEqual([]);
    });

    describe('requests', () => {
      it('downloads the picture reader, and asks nothing of the language', async () => {
        const fixture = await render(
          withReader(languages({ kind: 'absent' }), { kind: 'failed', reason: 'network' }),
        );

        button(fixture, 'Download the picture reader for Japanese').click();
        await settled(fixture);

        expect(sentForReaders()).toEqual([{ channel: 'readers:download', arg: { from: 'ja' } }]);
        expect(sent()).toEqual([]);
      });

      it('cancels its download', async () => {
        const fixture = await render(
          withReader(languages({ kind: 'absent' }), {
            kind: 'downloading',
            receivedBytes: SOME_OF_IT,
          }),
        );

        button(fixture, 'Cancel download of the picture reader for Japanese').click();
        await settled(fixture);

        expect(sentForReaders()).toEqual([{ channel: 'readers:cancel', arg: { from: 'ja' } }]);
      });

      it('asks before it removes the reader’s files, and then removes them', async () => {
        const fixture = await render(withReader(languages({ kind: 'ready' }), { kind: 'ready' }));

        button(fixture, 'Remove the picture reader for Japanese').click();
        await settled(fixture);

        expect(confirm.asked).toEqual([
          {
            title: 'Remove the picture reader for Japanese?',
            message:
              'This deletes the files for reading Japanese text in pictures (160.5 MB) from this computer. You can download them again.',
            confirm: 'Remove',
            destructive: true,
          },
        ]);
        expect(sentForReaders()).toEqual([{ channel: 'readers:remove', arg: { from: 'ja' } }]);
        expect(sent()).toEqual([]);
      });

      it('removes nothing when the person cancels the question', async () => {
        confirm.answer = false;
        const fixture = await render(withReader(languages({ kind: 'ready' }), { kind: 'ready' }));

        button(fixture, 'Remove the picture reader for Japanese').click();
        await settled(fixture);

        expect(confirm.asked).toHaveLength(1);
        expect(sentForReaders()).toEqual([]);
      });

      it('says so in a notice when the main process refuses', async () => {
        const cases = [
          [
            'readers:download',
            { kind: 'absent' },
            'Download the picture reader for Japanese',
            'The download did not start. Try again.',
          ],
          [
            'readers:cancel',
            { kind: 'downloading', receivedBytes: SOME_OF_IT },
            'Cancel download of the picture reader for Japanese',
            'The download did not stop. Try again.',
          ],
          [
            'readers:remove',
            { kind: 'ready' },
            'Remove the picture reader for Japanese',
            'The picture reader for Japanese was not removed. Try again.',
          ],
        ] as const;
        for (const [channel, files, name, words] of cases) {
          TestBed.inject(Notifier).dismiss();
          vi.restoreAllMocks();
          refuse(channel);
          const fixture = await render(withReader(languages({ kind: 'absent' }), files));

          button(fixture, name).click();
          await settled(fixture);

          expect(notice(), channel).toBe(words);
          fixture.destroy();
        }
      });
    });

    describe('what is said', () => {
      it('says nothing when the page opens, nor while a download moves on', async () => {
        const fixture = await render(
          withReader(languages({ kind: 'absent' }), { kind: 'downloading', receivedBytes: 1 }),
        );
        expect(words(readersRegion(fixture))).toBe('');

        publish(
          withReader(languages({ kind: 'absent' }), {
            kind: 'downloading',
            receivedBytes: SOME_OF_IT,
          }),
        );
        await settled(fixture);

        expect(words(readersRegion(fixture))).toBe('');
      });

      it('says once when a download starts, fails or finishes, and when the files are removed', async () => {
        const at = (files: LanguageFiles): LanguagesState =>
          withReader(languages({ kind: 'absent' }), files);
        const fixture = await render(at({ kind: 'absent' }));

        publish(at({ kind: 'downloading', receivedBytes: 0 }));
        await settled(fixture);
        expect(words(readersRegion(fixture))).toBe('Downloading the picture reader for Japanese');

        publish(at({ kind: 'failed', reason: 'space' }));
        await settled(fixture);
        expect(words(readersRegion(fixture))).toBe(
          'Download of the picture reader for Japanese failed. The disk has too little free space for the files.',
        );

        publish(at({ kind: 'downloading', receivedBytes: 0 }));
        await settled(fixture);
        publish(at({ kind: 'ready' }));
        await settled(fixture);
        expect(words(readersRegion(fixture))).toBe(
          'The picture reader for Japanese is on this computer',
        );

        publish(at({ kind: 'absent' }));
        await settled(fixture);
        expect(words(readersRegion(fixture))).toBe(
          'The picture reader for Japanese was removed from this computer',
        );
        expect(words(region(fixture))).toBe('');
      });

      it('leaves the languages’ news to the languages’ region', async () => {
        const fixture = await render(withReader(languages({ kind: 'absent' }), { kind: 'absent' }));

        publish(
          withReader(languages({ kind: 'downloading', receivedBytes: 0 }), { kind: 'absent' }),
        );
        await settled(fixture);

        expect(words(region(fixture))).toBe('Downloading German');
        expect(words(readersRegion(fixture))).toBe('');
      });

      it('is there from the start, also where no picture reader is listed', async () => {
        const fixture = await render(languages({ kind: 'absent' }));

        expect(readersRegion(fixture)).not.toBeNull();
      });
    });

    // As in the browser the page runs in: a button that leaves the page is told that it has lost focus.
    describe('focus', () => {
      let asBefore = (): void => undefined;
      beforeEach(() => {
        asBefore = leaveAsChromium();
      });
      afterEach(() => asBefore());

      it('goes from Download to the reader’s Cancel, not the language’s', async () => {
        const fixture = await render(
          withReader(languages({ kind: 'absent' }, { kind: 'downloading', receivedBytes: 0 }), {
            kind: 'absent',
          }),
        );

        button(fixture, 'Download the picture reader for Japanese').focus();
        button(fixture, 'Download the picture reader for Japanese').click();
        publish(
          withReader(languages({ kind: 'absent' }, { kind: 'downloading', receivedBytes: 0 }), {
            kind: 'downloading',
            receivedBytes: 0,
          }),
        );
        await settled(fixture);

        expect(focused()).toBe('Cancel download of the picture reader for Japanese');
      });

      it('goes from Cancel to Remove when the download finishes by itself', async () => {
        const fixture = await render(
          withReader(languages({ kind: 'absent' }), {
            kind: 'downloading',
            receivedBytes: SOME_OF_IT,
          }),
        );
        button(fixture, 'Cancel download of the picture reader for Japanese').focus();

        publish(withReader(languages({ kind: 'absent' }), { kind: 'ready' }));
        await settled(fixture);

        expect(focused()).toBe('Remove the picture reader for Japanese');
      });

      it('goes from a confirmed Remove to Download', async () => {
        const fixture = await render(withReader(languages({ kind: 'absent' }), { kind: 'ready' }));

        button(fixture, 'Remove the picture reader for Japanese').focus();
        button(fixture, 'Remove the picture reader for Japanese').click();
        await settled(fixture);
        publish(withReader(languages({ kind: 'absent' }), { kind: 'absent' }));
        await settled(fixture);

        expect(focused()).toBe('Download the picture reader for Japanese');
      });

      it('stays on the reader’s button when the language’s files change', async () => {
        const fixture = await render(
          withReader(languages({ kind: 'absent' }, { kind: 'downloading', receivedBytes: 0 }), {
            kind: 'downloading',
            receivedBytes: SOME_OF_IT,
          }),
        );
        const cancel = button(fixture, 'Cancel download of the picture reader for Japanese');
        cancel.focus();

        publish(
          withReader(languages({ kind: 'absent' }, { kind: 'ready' }), {
            kind: 'downloading',
            receivedBytes: SOME_OF_IT,
          }),
        );
        await settled(fixture);

        expect(document.activeElement).toBe(cancel);
      });

      it('waits on the reader’s name when its row has no button left', async () => {
        const fixture = await render(
          withReader(languages({ kind: 'absent' }), {
            kind: 'downloading',
            receivedBytes: SOME_OF_IT,
          }),
        );
        button(fixture, 'Cancel download of the picture reader for Japanese').focus();

        publish(
          withReader(languages({ kind: 'absent' }, { kind: 'absent' }, { canChange: false }), {
            kind: 'downloading',
            receivedBytes: SOME_OF_IT,
          }),
        );
        await settled(fixture);

        const name = readerRow(fixture, 'Japanese').querySelector('h3');
        expect(document.activeElement).toBe(name);
        expect(name?.getAttribute('tabindex')).toBe('-1');
      });

      it('goes to what the page gives when the last reader leaves with it', async () => {
        const heading = document.createElement('h2');
        heading.tabIndex = -1;
        heading.textContent = 'Translation';
        document.body.append(heading);
        try {
          const fixture = await render(
            withReader(languages({ kind: 'absent' }), { kind: 'ready' }),
            heading,
          );
          button(fixture, 'Remove the picture reader for Japanese').focus();

          publish(languages({ kind: 'absent' }));
          await settled(fixture);

          expect(readersList(fixture)).toBeNull();
          expect(document.activeElement).toBe(heading);
        } finally {
          heading.remove();
        }
      });
    });
  });
});
