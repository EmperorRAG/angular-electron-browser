import { TestBed } from '@angular/core/testing';
import type { DownloadState } from '@oriel/contract';
import { mockBridge } from '../../testing/mock';
import { Confirm, type ConfirmRequest } from './confirm';
import { DownloadActions } from './download-actions';

const FINISHED: DownloadState = {
  id: 'd1',
  fileName: 'harbour-radio-schedule.csv',
  url: 'https://radio.example/schedule.csv',
  state: 'complete',
  receivedBytes: 48_213,
  totalBytes: 48_213,
  startedAt: 0,
  bytesPerSecond: 0,
};
const INSTALLER: DownloadState = {
  ...FINISHED,
  id: 'd2',
  fileName: 'orchard-notes-setup.dmg',
  url: 'https://notes.example/download/orchard-notes-setup.dmg',
};

/** Stands in for the window UI's confirmation dialog, and records what it was asked. */
function watchConfirm(): ConfirmRequest[] {
  const asked: ConfirmRequest[] = [];
  const confirm: Pick<Confirm, 'ask'> = {
    ask: (request) => {
      asked.push(request);
      return Promise.resolve(true);
    },
  };
  TestBed.overrideProvider(Confirm, { useValue: confirm });
  return asked;
}

const opened = (): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === 'downloads:open')
    .map((call) => call.arg);

describe('DownloadActions', () => {
  it('asks the main process to open a file, at once and by the download’s id', () => {
    TestBed.inject(DownloadActions).open(FINISHED);

    expect(opened()).toEqual([{ id: 'd1' }]);
  });

  it('puts no question of its own before a file that can run programs: the main process asks', async () => {
    const asked = watchConfirm();

    TestBed.inject(DownloadActions).open(INSTALLER);
    await new Promise((resolve) => setTimeout(resolve));

    expect(opened()).toEqual([{ id: 'd2' }]);
    expect(asked).toEqual([]);
    expect(document.querySelector('mat-dialog-container')).toBeNull();
  });
});
