import { LiveAnnouncer } from '@angular/cdk/a11y';
import { TestBed } from '@angular/core/testing';
import type { DownloadState } from '@oriel/contract';
import { leaveAsChromium } from '../../../../testing/leaving-focus';
import { mockBridge } from '../../../../testing/mock';
import { DownloadsOnShow } from '../../../state/downloads-on-show';
import {
  action,
  actionNames,
  callsTo,
  overlay,
  overlayButton,
  patchTab,
  pressEscape,
  renderActions,
  settle,
  showWebPage,
  TAB,
} from '../spec-helpers';

/** A download called `<id>.zip`. It is finished unless `patch` says otherwise. */
function download(id: string, patch: Partial<DownloadState> = {}): DownloadState {
  return {
    id,
    fileName: `${id}.zip`,
    url: `https://example.com/${id}.zip`,
    state: 'complete',
    receivedBytes: 100,
    totalBytes: 100,
    startedAt: 0,
    bytesPerSecond: 0,
    risky: false,
    ...patch,
  };
}

const running = (id: string, receivedBytes: number, totalBytes = 100): DownloadState =>
  download(id, { state: 'in-progress', receivedBytes, totalBytes });

async function renderWith(items: readonly DownloadState[]) {
  const fixture = await renderActions();
  mockBridge().set('downloads', { items });
  await settle(fixture);
  return fixture;
}

const rings = (host: HTMLElement): HTMLElement[] => [
  ...host.querySelectorAll<HTMLElement>('mat-progress-spinner'),
];
const listed = (): (string | undefined)[] =>
  [...document.querySelectorAll('.cdk-overlay-container [role="listitem"]')].map((item) =>
    item.querySelector('.ori-download-item__name')?.textContent?.trim(),
  );

describe('DownloadsAction', () => {
  it('is there only while there are downloads, and its name says how many are in progress', async () => {
    const fixture = await renderWith([]);
    expect(actionNames(fixture)).toEqual(['Oriel menu']);

    mockBridge().set('downloads', { items: [download('a')] });
    await settle(fixture);
    const button = action(fixture, 'Downloads');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(rings(fixture.nativeElement)).toEqual([]);

    mockBridge().set('downloads', {
      items: [running('b', 10), running('c', 20), download('a')],
    });
    await settle(fixture);
    expect(actionNames(fixture)).toEqual(['Downloads, 2 in progress', 'Oriel menu']);
  });

  it('shows how far the running downloads are together, on a ring beside the button', async () => {
    const fixture = await renderWith([running('b', 10), running('c', 90), download('a', {})]);
    const [ring, ...others] = rings(fixture.nativeElement);

    expect(others).toEqual([]);
    expect(ring?.getAttribute('mode')).toBe('determinate');
    expect(ring?.getAttribute('aria-valuenow')).toBe('50');
    // The button's name says the same, so the ring is hidden from assistive technology, and is no child of it.
    expect(ring?.getAttribute('aria-hidden')).toBe('true');
    expect(ring?.closest('button')).toBeNull();
  });

  it('turns the ring when a running download has no known size, and keeps a still one for less motion', async () => {
    const fixture = await renderWith([running('b', 10, 0), running('c', 50)]);
    const found = rings(fixture.nativeElement);

    expect(found.map((ring) => ring.getAttribute('mode'))).toEqual([
      'indeterminate',
      'determinate',
    ]);
    expect(found[0]?.classList).toContain('downloads__ring--turning');
    expect(found[1]?.classList).toContain('downloads__ring--still');
  });

  it('opens a popup with the five newest downloads, newest first', async () => {
    const items = ['f', 'e', 'd', 'c', 'b', 'a'].map((id) => download(id));
    const fixture = await renderWith(items);
    const button = action(fixture, 'Downloads');

    button.click();
    await settle(fixture);

    expect(button.getAttribute('aria-expanded')).toBe('true');
    const dialog = overlay('[role="dialog"]');
    const title = overlay('[role="dialog"] h2');
    expect(title?.textContent?.trim()).toBe('Downloads');
    expect(dialog?.getAttribute('aria-labelledby')).toBe(title?.id);
    expect(overlay('[role="list"]')?.getAttribute('aria-labelledby')).toBe(title?.id);
    expect(listed()).toEqual(['f.zip', 'e.zip', 'd.zip', 'c.zip', 'b.zip']);
  });

  it('sends what is done to a download to the main process', async () => {
    const fixture = await renderWith([
      running('run', 10),
      download('held', { state: 'paused', receivedBytes: 10 }),
      download('lost', { state: 'failed', error: 'The connection was lost.' }),
      download('done'),
    ]);
    action(fixture, 'Downloads, 1 in progress').click();
    await settle(fixture);

    overlayButton('Cancel run.zip').click();
    overlayButton('Resume held.zip').click();
    overlayButton('Retry lost.zip').click();
    overlayButton('done.zip').click();
    overlayButton('Show done.zip in folder').click();
    await settle(fixture);
    overlayButton('Pause held.zip').click();
    await settle(fixture);

    expect(callsTo('downloads:cancel')).toEqual([{ id: 'run' }]);
    expect(callsTo('downloads:resume')).toEqual([{ id: 'held' }]);
    expect(callsTo('downloads:retry')).toEqual([{ id: 'lost' }]);
    expect(callsTo('downloads:open')).toEqual([{ id: 'done' }]);
    expect(callsTo('downloads:show')).toEqual([{ id: 'done' }]);
    expect(callsTo('downloads:pause')).toEqual([{ id: 'held' }]);
    expect(overlay('[role="dialog"]')).not.toBeNull();
  });

  it('shows all downloads on their page and closes, giving focus back to its button', async () => {
    const fixture = await renderWith([download('a')]);
    const button = action(fixture, 'Downloads');
    button.focus();
    button.click();
    await settle(fixture);

    overlayButton('Show all downloads').click();
    await settle(fixture);

    expect(callsTo('command:run')).toEqual([{ id: 'open.downloads' }]);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('closes on Escape and on a click outside, and gives focus back to its button', async () => {
    const fixture = await renderWith([download('a')]);
    const button = action(fixture, 'Downloads');
    button.focus();
    button.click();
    await settle(fixture);

    pressEscape();
    await settle(fixture);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(button);

    button.click();
    await settle(fixture);
    overlay('.cdk-overlay-backdrop')?.click();
    await settle(fixture);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('keeps its button while the popup is open and the list empties, then passes focus on', async () => {
    const fixture = await renderWith([download('a')]);
    const button = action(fixture, 'Downloads');
    button.focus();
    button.click();
    await settle(fixture);

    mockBridge().set('downloads', { items: [] });
    await settle(fixture);
    expect(overlay('[role="dialog"]')?.textContent).toContain('No downloads');
    expect(actionNames(fixture)).toEqual(['Downloads', 'Oriel menu']);

    pressEscape();
    await settle(fixture);
    expect(actionNames(fixture)).toEqual(['Oriel menu']);
    expect(document.activeElement).toBe(action(fixture, 'Oriel menu'));
  });
});

describe('DownloadsAction, when the list changes under the keyboard', () => {
  // As in the browser the popup runs in: a button that leaves the page is told that it has lost focus.
  let asBefore = (): void => undefined;
  beforeEach(() => {
    asBefore = leaveAsChromium();
  });
  afterEach(() => asBefore());

  /** The popup, open on these downloads. */
  async function opened(items: readonly DownloadState[]) {
    const fixture = await renderWith(items);
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      'button[aria-haspopup=dialog]',
    );
    button?.focus();
    button?.click();
    await settle(fixture);
    return fixture;
  }
  /** The main process sends the list again. */
  async function listNow(
    fixture: Awaited<ReturnType<typeof renderWith>>,
    items: readonly DownloadState[],
  ): Promise<void> {
    mockBridge().set('downloads', { items });
    await settle(fixture);
  }
  const focused = (): string | null | undefined =>
    document.activeElement?.getAttribute('aria-label') ??
    document.activeElement?.textContent?.trim();

  it('goes to the button that takes the place of the one that was pressed', async () => {
    const fixture = await opened([running('run', 10), download('done')]);

    const pause = overlayButton('Pause run.zip');
    pause.focus();
    pause.click();
    await settle(fixture);
    expect(focused()).toBe('Resume run.zip');

    overlayButton('Resume run.zip').click();
    await settle(fixture);
    expect(focused()).toBe('Pause run.zip');

    const cancel = overlayButton('Cancel run.zip');
    cancel.focus();
    cancel.click();
    await settle(fixture);
    expect(focused()).toBe('Retry run.zip');
  });

  it('stays with a download that finishes while one of its buttons has focus', async () => {
    const fixture = await opened([running('run', 10), download('done')]);
    overlayButton('Cancel run.zip').focus();

    await listNow(fixture, [download('run'), download('done')]);

    // Not the file's name, which comes first and opens the file.
    expect(focused()).toBe('Show run.zip in folder');
  });

  it('goes to the next download when the one with focus leaves the list, or to the one before', async () => {
    const fixture = await opened([download('c'), download('b'), download('a')]);
    overlayButton('Show b.zip in folder').focus();

    await listNow(fixture, [download('c'), download('a')]);
    expect(focused()).toBe('Show a.zip in folder');

    await listNow(fixture, [download('c')]);
    expect(focused()).toBe('Show c.zip in folder');
  });

  it('goes to the one before when a new download pushes the last off the list', async () => {
    const five = ['e', 'd', 'c', 'b', 'a'].map((id) => download(id));
    const fixture = await opened(five);
    overlayButton('Show a.zip in folder').focus();

    await listNow(fixture, [running('f', 10), ...five]);

    expect(listed()).toEqual(['f.zip', 'e.zip', 'd.zip', 'c.zip', 'b.zip']);
    expect(focused()).toBe('Show b.zip in folder');
  });

  it('goes to "Show all downloads" when the list empties', async () => {
    const fixture = await opened([download('a')]);
    overlayButton('Show a.zip in folder').focus();

    await listNow(fixture, []);

    expect(focused()).toBe('Show all downloads');
  });

  it('leaves focus on a download that did not change', async () => {
    const fixture = await opened([running('run', 10), download('done')]);
    const show = overlayButton('Show done.zip in folder');
    show.focus();

    await listNow(fixture, [download('run'), download('done')]);

    expect(document.activeElement).toBe(show);
  });
});

describe('Download news', () => {
  let said: string[];

  beforeEach(() => {
    said = [];
    TestBed.configureTestingModule({
      providers: [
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

  it('is not told by the toolbar: the notice tells it, or the rows of a list on show', async () => {
    const fixture = await renderWith([running('a', 10), running('b', 10)]);

    mockBridge().set('downloads', {
      items: [download('a'), download('b', { state: 'failed', error: 'The connection was lost.' })],
    });
    await settle(fixture);

    expect(said).toEqual([]);
  });

  it('tells the window while the popup lists the downloads, and when it no longer does', async () => {
    const fixture = await renderWith([running('a', 10)]);
    const onShow = TestBed.inject(DownloadsOnShow);
    expect(onShow.listed()).toBe(false);

    action(fixture, 'Downloads, 1 in progress').click();
    await settle(fixture);
    expect(onShow.listed()).toBe(true);

    pressEscape();
    await settle(fixture);
    expect(onShow.listed()).toBe(false);
  });

  /** What the popup's row for `<id>.zip` says in its status region. */
  const rowSays = (id: string): string | undefined =>
    [...document.querySelectorAll('.cdk-overlay-container [role="listitem"]')]
      .find(
        (item) =>
          item.querySelector('.ori-download-item__name')?.textContent?.trim() === `${id}.zip`,
      )
      ?.querySelector('[role="status"]')
      ?.textContent?.trim();

  it('is said by the popup’s row that sees a download finish', async () => {
    const fixture = await renderWith([running('a', 10), download('b')]);
    action(fixture, 'Downloads, 1 in progress').click();
    await settle(fixture);
    // A row drawn with its download already finished says nothing.
    expect(rowSays('b')).toBe('');

    mockBridge().set('downloads', { items: [download('a'), download('b')] });
    await settle(fixture);

    expect(rowSays('a')).toBe('Download complete: a.zip');
  });

  it('is left to the Downloads page’s rows when the popup is open over that page', async () => {
    const fixture = await renderWith([running('a', 10)]);
    await patchTab(fixture, { content: { kind: 'internal', page: 'downloads', path: '/' } });
    action(fixture, 'Downloads, 1 in progress').click();
    await settle(fixture);

    mockBridge().set('downloads', { items: [download('a')] });
    await settle(fixture);

    expect(rowSays('a')).toBe('');
  });
});
