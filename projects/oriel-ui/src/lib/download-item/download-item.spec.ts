import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { OriDownload, OriDownloadState } from '../models';
import { provideOriel } from '../provide-oriel';
import { OriDownloadItem } from './download-item';

const RUNNING: OriDownload = {
  id: 'd1',
  fileName: 'tide-tables.pdf',
  url: 'https://tides.example/tide-tables.pdf',
  state: 'in-progress',
  receivedBytes: 400_000,
  totalBytes: 1_000_000,
};

@Component({
  imports: [OriDownloadItem],
  template: `
    <div role="list" aria-label="Downloads">
      <ori-download-item
        [download]="download()"
        [announce]="announce()"
        (pause)="heard.push('pause ' + $event)"
        (resume)="heard.push('resume ' + $event)"
        (cancel)="heard.push('cancel ' + $event)"
        (retry)="heard.push('retry ' + $event)"
        (showInFolder)="heard.push('showInFolder ' + $event)"
        (openFile)="heard.push('openFile ' + $event)"
      />
    </div>
    <button type="button">Elsewhere</button>
  `,
})
class Host {
  readonly download = signal<OriDownload>(RUNNING);
  readonly announce = signal(true);
  readonly heard: string[] = [];
}

interface Rendered {
  readonly fixture: ComponentFixture<Host>;
  /** Changes the download, as a list does when its state arrives. */
  readonly change: (patch: Partial<OriDownload>) => Promise<void>;
  readonly primary: () => HTMLButtonElement;
  readonly cancel: () => HTMLButtonElement | null;
  readonly elsewhere: () => HTMLButtonElement;
  /** What the row's status region says. */
  readonly said: () => string;
}

async function render(download: OriDownload = RUNNING, announce = true): Promise<Rendered> {
  TestBed.configureTestingModule({ providers: [provideOriel()] });
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.download.set(download);
  fixture.componentInstance.announce.set(announce);
  await fixture.whenStable();
  // TestBed puts the host in the document, so focus works as it does on a page.
  const host = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    change: async (patch) => {
      fixture.componentInstance.download.update((now) => ({ ...now, ...patch }));
      await fixture.whenStable();
    },
    primary: () => host.querySelector<HTMLButtonElement>('.ori-download-item__primary')!,
    cancel: () => host.querySelector<HTMLButtonElement>('.ori-download-item__cancel'),
    elsewhere: () => host.querySelector<HTMLButtonElement>(':scope > button')!,
    said: () => host.querySelector('[role=status]')?.textContent?.trim() ?? '',
  };
}

describe('OriDownloadItem', () => {
  describe('the primary button', () => {
    it('is one element in every state, named for what it does there', async () => {
      const { change, primary } = await render();
      const first = primary();
      const steps: readonly (readonly [OriDownloadState, string])[] = [
        ['in-progress', 'Pause tide-tables.pdf'],
        ['paused', 'Resume tide-tables.pdf'],
        ['complete', 'Show tide-tables.pdf in folder'],
        ['failed', 'Retry tide-tables.pdf'],
        ['cancelled', 'Retry tide-tables.pdf'],
      ];

      for (const [state, name] of steps) {
        await change({ state });
        expect(primary()).toBe(first);
        expect(primary().getAttribute('aria-label')).toBe(name);
      }
    });

    it('emits what fits the state it is in', async () => {
      const { fixture, change, primary } = await render();

      primary().click();
      await change({ state: 'paused' });
      primary().click();
      await change({ state: 'complete', receivedBytes: 1_000_000 });
      primary().click();
      await change({ state: 'failed', error: 'The disk is full.' });
      primary().click();

      expect(fixture.componentInstance.heard).toEqual([
        'pause d1',
        'resume d1',
        'showInFolder d1',
        'retry d1',
      ]);
    });

    it('keeps focus through every change of state', async () => {
      const { change, primary } = await render();
      primary().focus();

      for (const state of ['paused', 'in-progress', 'complete'] as const) {
        await change({ state });
        expect(document.activeElement).toBe(primary());
      }
    });
  });

  describe('Cancel', () => {
    it('shows while the download runs or is paused, and not once it has ended', async () => {
      const { change, cancel } = await render();
      expect(cancel()?.getAttribute('aria-label')).toBe('Cancel tide-tables.pdf');

      await change({ state: 'paused' });
      expect(cancel()).not.toBeNull();

      await change({ state: 'complete' });
      expect(cancel()).toBeNull();
    });

    it('gives focus to the primary button when it leaves with focus on it', async () => {
      const { fixture, change, primary, cancel } = await render();
      cancel()?.focus();
      cancel()?.click();
      expect(fixture.componentInstance.heard).toEqual(['cancel d1']);

      await change({ state: 'cancelled' });

      expect(cancel()).toBeNull();
      expect(document.activeElement).toBe(primary());
      expect(primary().getAttribute('aria-label')).toBe('Retry tide-tables.pdf');
    });

    it('gives focus to the primary button when the download ends by itself', async () => {
      const { change, primary, cancel } = await render();
      cancel()?.focus();

      await change({ state: 'complete', receivedBytes: 1_000_000 });

      expect(document.activeElement).toBe(primary());
      expect(primary().getAttribute('aria-label')).toBe('Show tide-tables.pdf in folder');
    });

    it('takes no focus when it leaves without it', async () => {
      const { change, elsewhere } = await render();
      elsewhere().focus();

      await change({ state: 'complete', receivedBytes: 1_000_000 });

      expect(document.activeElement).toBe(elsewhere());
    });
  });

  describe('what the row says', () => {
    it('says nothing when it is drawn with its download already finished or failed', async () => {
      for (const download of [
        { ...RUNNING, state: 'complete', receivedBytes: 1_000_000 },
        { ...RUNNING, state: 'failed', error: 'The disk is full.' },
      ] satisfies OriDownload[]) {
        TestBed.resetTestingModule();
        const { said } = await render(download);
        expect(said()).toBe('');
      }
    });

    it('says a finish it sees happen, once, and no progress before it', async () => {
      const { change, said } = await render();

      await change({ receivedBytes: 700_000 });
      expect(said()).toBe('');

      await change({ state: 'complete', receivedBytes: 1_000_000 });
      expect(said()).toBe('Download complete: tide-tables.pdf');
    });

    it('says a failure it sees happen, with the reason', async () => {
      const { change, said } = await render();

      await change({ state: 'failed', error: 'The disk is full.' });

      expect(said()).toBe('Download failed: tide-tables.pdf. The disk is full.');
    });

    it('says nothing when it is not to announce', async () => {
      const { fixture, change, said } = await render(RUNNING, false);

      await change({ state: 'complete', receivedBytes: 1_000_000 });
      expect(said()).toBe('');

      // Allowed to speak again, it does not say what it saw while it was not.
      fixture.componentInstance.announce.set(true);
      await fixture.whenStable();
      expect(said()).toBe('');
    });

    it('keeps the status region from the start, so that a change of its words is said', async () => {
      const { change, fixture } = await render();
      const region = (fixture.nativeElement as HTMLElement).querySelector('[role=status]');

      await change({ state: 'complete', receivedBytes: 1_000_000 });

      expect((fixture.nativeElement as HTMLElement).querySelector('[role=status]')).toBe(region);
    });
  });
});
