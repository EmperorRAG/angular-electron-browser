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
  risky: false,
};
const INSTALLER: DownloadState = {
  ...FINISHED,
  id: 'd2',
  fileName: 'orchard-notes-setup.dmg',
  url: 'https://notes.example/download/orchard-notes-setup.dmg',
  risky: true,
};

/** Stands in for the confirmation dialog: records what was asked and answers as told. */
function answerWith(goAhead: boolean): ConfirmRequest[] {
  const asked: ConfirmRequest[] = [];
  const confirm: Pick<Confirm, 'ask'> = {
    ask: (request) => {
      asked.push(request);
      return Promise.resolve(goAhead);
    },
  };
  TestBed.overrideProvider(Confirm, { useValue: confirm });
  return asked;
}

const opened = (): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === 'downloads:open')
    .map((call) => call.arg);
/** The answer to the question comes a turn later, as a person's does. */
const answered = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

describe('DownloadActions', () => {
  it('opens an ordinary file at once, without asking', () => {
    const asked = answerWith(true);

    TestBed.inject(DownloadActions).open(FINISHED);

    expect(opened()).toEqual([{ id: 'd1' }]);
    expect(asked).toEqual([]);
  });

  it('asks before opening a file that can run programs, and opens it on "Open"', async () => {
    const asked = answerWith(true);

    TestBed.inject(DownloadActions).open(INSTALLER);

    expect(opened()).toEqual([]);
    expect(asked).toEqual([
      {
        title: 'Open orchard-notes-setup.dmg?',
        message:
          'Files of this kind can run programs on your computer, so open it only if you trust where it came from.',
        confirm: 'Open',
        destructive: true,
      },
    ]);

    await answered();
    expect(opened()).toEqual([{ id: 'd2' }]);
  });

  it('opens nothing when the answer is no', async () => {
    const asked = answerWith(false);

    TestBed.inject(DownloadActions).open(INSTALLER);
    await answered();

    expect(asked).toHaveLength(1);
    expect(opened()).toEqual([]);
  });
});
