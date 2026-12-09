import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { AiModel, AiStatus, InvokeChannel } from '@oriel/contract';
import { leaveAsChromium } from '../../../testing/leaving-focus';
import { mockBridge } from '../../../testing/mock';
import { MOCK_MODEL, mockAi } from '../../mock/mock-bridge';
import { Confirm, type ConfirmRequest } from '../../shared/confirm';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { OnDeviceAi } from './on-device-ai';

type Section = ComponentFixture<OnDeviceAi>;

/** 1.2 GB of the model's 5.2 GB. */
const SOME = 1_200_000_000;
const SHIPPED: AiModel = { ...MOCK_MODEL, origin: 'shipped', source: null };

/** Stands in for the confirm dialog: keeps what was asked and answers as the test says. */
class FakeConfirm {
  readonly asked: ConfirmRequest[] = [];
  answer = true;

  ask(request: ConfirmRequest): Promise<boolean> {
    this.asked.push(request);
    return Promise.resolve(this.answer);
  }
}

/** The bridge answers a moment later, as IPC does: lets the answer arrive, then lets the page draw it. */
async function settled(fixture: Section): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
}

/** The main process says where the model stands. */
const publish = (status: AiStatus, model: AiModel | null = MOCK_MODEL): void =>
  mockBridge().set('ai', mockAi(status, model));

async function render(
  status: AiStatus,
  options: { model?: AiModel | null; switchedOn?: boolean; otherwise?: HTMLElement } = {},
): Promise<Section> {
  publish(status, options.model === undefined ? MOCK_MODEL : options.model);
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(OnDeviceAi);
  fixture.componentRef.setInput('switchedOn', options.switchedOn ?? true);
  fixture.componentRef.setInput('otherwise', options.otherwise ?? null);
  await settled(fixture);
  return fixture;
}

const host = (fixture: Section): HTMLElement => fixture.nativeElement as HTMLElement;

/** The words of an element, with its spaces as a screen reader hears them. */
const words = (element: Element | null | undefined): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** The text of the elements an ARIA attribute points at. */
function referenced(element: Element, attribute: 'aria-labelledby' | 'aria-describedby'): string {
  return (element.getAttribute(attribute) ?? '')
    .split(' ')
    .map((id) => words(document.getElementById(id)))
    .filter(Boolean)
    .join(' ');
}

const buttons = (fixture: Section): HTMLButtonElement[] => [
  ...host(fixture).querySelectorAll('button'),
];
const labels = (fixture: Section): string[] => buttons(fixture).map((each) => words(each));

function button(fixture: Section, label: string): HTMLButtonElement {
  const found = buttons(fixture).find((each) => words(each) === label);
  if (!found) {
    throw new Error(`No button "${label}" among ${JSON.stringify(labels(fixture))}`);
  }
  return found;
}

const statusLine = (fixture: Section): string =>
  words(host(fixture).querySelector('.model__status'));
const modelName = (fixture: Section): HTMLElement | null => host(fixture).querySelector('h3');
const progressBar = (fixture: Section): HTMLElement | null =>
  host(fixture).querySelector('[role="progressbar"]');
const region = (fixture: Section): HTMLElement | null =>
  host(fixture).querySelector('[role="status"]');

const sent = (): InvokeChannel[] =>
  mockBridge()
    .calls.map((call) => call.channel)
    .filter((channel) => channel.startsWith('ai:'));

/** Makes the main process refuse one kind of request, as it does when something goes wrong on its side. */
function refuse(channel: InvokeChannel): void {
  const bridge = mockBridge();
  const answer = bridge.invoke.bind(bridge);
  vi.spyOn(bridge, 'invoke').mockImplementation((asked, ...arg) =>
    asked === channel ? Promise.reject(new Error('It did not work')) : answer(asked, ...arg),
  );
}

const notice = (): string | undefined => TestBed.inject(Notifier).current()?.message;

/** What the focused element is, as a screen reader names it. */
function focused(): string {
  const active = document.activeElement;
  if (!active || active === document.body) {
    return 'nothing';
  }
  return active.hasAttribute('aria-labelledby')
    ? referenced(active, 'aria-labelledby')
    : words(active);
}

describe('OnDeviceAi', () => {
  let confirm: FakeConfirm;

  beforeEach(() => {
    confirm = new FakeConfirm();
    TestBed.configureTestingModule({ providers: [{ provide: Confirm, useValue: confirm }] });
  });

  describe('when no model can run here', () => {
    it('says that the computer has too little memory, and nothing else', async () => {
      const fixture = await render({ kind: 'absent' }, { model: null });

      expect(words(host(fixture).querySelector('.note'))).toBe(
        'This computer has too little memory to run an AI model.',
      );
      expect(modelName(fixture)).toBeNull();
      expect(buttons(fixture)).toEqual([]);
    });

    it('says that on-device AI cannot run, and nothing else', async () => {
      const fixture = await render({ kind: 'unusable' });

      expect(words(host(fixture).querySelector('.note'))).toBe(
        'On-device AI cannot run on this computer.',
      );
      expect(modelName(fixture)).toBeNull();
      expect(buttons(fixture)).toEqual([]);
    });

    it('says so with the switch off as well', async () => {
      const fixture = await render({ kind: 'unusable' }, { switchedOn: false });

      expect(words(host(fixture).querySelector('.note'))).toBe(
        'On-device AI cannot run on this computer.',
      );
    });
  });

  describe('the model', () => {
    it('shows its name, then its publisher, licence and size', async () => {
      const fixture = await render({ kind: 'absent' });

      expect(words(modelName(fixture))).toBe('Gemma 4 E4B');
      const facts = [...host(fixture).querySelectorAll('dl > div')].map((each) => [
        words(each.querySelector('dt')),
        words(each.querySelector('dd')),
      ]);
      expect(facts).toEqual([
        ['Publisher', 'Google'],
        ['Licence', 'Apache License 2.0'],
        ['Size', '5.2 GB'],
      ]);
      // The names of the facts are for a screen reader; the eye sees the facts alone.
      for (const term of host(fixture).querySelectorAll('dt')) {
        expect(term.classList).toContain('visually-hidden');
      }
    });

    it('is the model in use, where this computer is offered several', async () => {
      const small: AiModel = { ...MOCK_MODEL, id: 'gemma-4-e2b', name: 'Gemma 4 E2B' };
      mockBridge().set('ai', {
        ...mockAi({ kind: 'absent' }),
        models: [
          { model: MOCK_MODEL, status: { kind: 'absent' } },
          { model: small, status: { kind: 'ready' } },
        ],
        picked: MOCK_MODEL.id,
        chosen: small.id,
        active: small.id,
      });
      await TestBed.inject(BrowserState).load();
      const fixture = TestBed.createComponent(OnDeviceAi);
      fixture.componentRef.setInput('switchedOn', true);
      await settled(fixture);

      expect(words(modelName(fixture))).toBe('Gemma 4 E2B');
      expect(statusLine(fixture)).toBe('Ready');

      button(fixture, 'Remove').click();
      await settled(fixture);
      expect(mockBridge().calls.at(-1)).toEqual({ channel: 'ai:remove', arg: { id: small.id } });
    });

    it('is the first model this computer is offered, while none is in use', async () => {
      mockBridge().set('ai', { ...mockAi({ kind: 'absent' }), picked: null, active: null });
      await TestBed.inject(BrowserState).load();
      const fixture = TestBed.createComponent(OnDeviceAi);
      fixture.componentRef.setInput('switchedOn', true);
      await settled(fixture);

      expect(words(modelName(fixture))).toBe('Gemma 4 E4B');
      expect(labels(fixture)).toEqual(['Download']);

      // A request names the model on show, in use or not.
      button(fixture, 'Download').click();
      await settled(fixture);
      expect(mockBridge().calls.at(-1)).toEqual({
        channel: 'ai:download',
        arg: { id: MOCK_MODEL.id },
      });
    });

    it('is a group named by the model', async () => {
      const fixture = await render({ kind: 'absent' });

      const group = host(fixture).querySelector('[role="group"]');
      expect(group && referenced(group, 'aria-labelledby')).toBe('Gemma 4 E4B');
    });

    it('is hidden while the switch is off and nothing of its file is on the disk', async () => {
      const fixture = await render({ kind: 'absent' }, { switchedOn: false });

      expect(modelName(fixture)).toBeNull();
      expect(buttons(fixture)).toEqual([]);
      expect(words(host(fixture))).toBe('');
    });

    it('shows when the switch is turned on, and goes when it is turned off', async () => {
      const fixture = await render({ kind: 'absent' }, { switchedOn: false });

      fixture.componentRef.setInput('switchedOn', true);
      await settled(fixture);
      expect(labels(fixture)).toEqual(['Download']);

      fixture.componentRef.setInput('switchedOn', false);
      await settled(fixture);
      expect(modelName(fixture)).toBeNull();
    });

    it.each<[string, AiStatus]>([
      ['downloading', { kind: 'downloading', receivedBytes: SOME }],
      ['partial', { kind: 'partial', receivedBytes: SOME }],
      ['failed', { kind: 'failed', reason: 'network', receivedBytes: SOME }],
      ['failed with nothing kept', { kind: 'failed', reason: 'mismatch', receivedBytes: 0 }],
      ['checking', { kind: 'checking' }],
      ['ready', { kind: 'ready' }],
      ['stopped', { kind: 'stopped' }],
    ])('shows with the switch off while it is %s, so that it can be removed', async (_, status) => {
      const fixture = await render(status, { switchedOn: false });

      expect(words(modelName(fixture))).toBe('Gemma 4 E4B');
    });
  });

  describe('each status', () => {
    const rows: readonly {
      readonly name: string;
      readonly status: AiStatus;
      readonly line: string;
      /** Each button, and what it asks the main process for. */
      readonly actions: readonly (readonly [label: string, channel: InvokeChannel])[];
    }[] = [
      {
        name: 'absent',
        status: { kind: 'absent' },
        line: 'Not downloaded. The file comes from huggingface.co.',
        actions: [['Download', 'ai:download']],
      },
      {
        name: 'waiting, nothing kept',
        status: { kind: 'waiting', receivedBytes: 0 },
        line: 'Waiting for another download to finish.',
        actions: [['Cancel', 'ai:cancel']],
      },
      {
        name: 'waiting, something kept',
        status: { kind: 'waiting', receivedBytes: SOME },
        line: 'Waiting for another download to finish. 1.2 GB of 5.2 GB is on this computer.',
        actions: [['Cancel', 'ai:cancel']],
      },
      {
        name: 'downloading',
        status: { kind: 'downloading', receivedBytes: SOME },
        line: '1.2 GB of 5.2 GB',
        actions: [['Cancel', 'ai:cancel']],
      },
      {
        name: 'copying',
        status: { kind: 'copying', receivedBytes: SOME },
        line: '1.2 GB of 5.2 GB',
        actions: [],
      },
      {
        name: 'partial',
        status: { kind: 'partial', receivedBytes: SOME },
        line: 'Download stopped. 1.2 GB of 5.2 GB is on this computer.',
        actions: [
          ['Continue', 'ai:download'],
          ['Remove', 'ai:remove'],
        ],
      },
      {
        name: 'failed: network, something kept',
        status: { kind: 'failed', reason: 'network', receivedBytes: SOME },
        line: 'Download failed. The connection was lost. 1.2 GB of 5.2 GB is on this computer.',
        actions: [
          ['Try again', 'ai:download'],
          ['Remove', 'ai:remove'],
        ],
      },
      {
        name: 'failed: network, nothing kept',
        status: { kind: 'failed', reason: 'network', receivedBytes: 0 },
        line: 'Download failed. The connection was lost.',
        actions: [['Try again', 'ai:download']],
      },
      {
        name: 'failed: space, something kept',
        status: { kind: 'failed', reason: 'space', receivedBytes: SOME },
        line: 'Download failed. The disk has too little free space for the file. 1.2 GB of 5.2 GB is on this computer.',
        actions: [
          ['Try again', 'ai:download'],
          ['Remove', 'ai:remove'],
        ],
      },
      {
        name: 'failed: space, nothing kept',
        status: { kind: 'failed', reason: 'space', receivedBytes: 0 },
        line: 'Download failed. The disk has too little free space for the file.',
        actions: [['Try again', 'ai:download']],
      },
      {
        name: 'failed: disk, something kept',
        status: { kind: 'failed', reason: 'disk', receivedBytes: SOME },
        line: 'Download failed. The file could not be saved. 1.2 GB of 5.2 GB is on this computer.',
        actions: [
          ['Try again', 'ai:download'],
          ['Remove', 'ai:remove'],
        ],
      },
      {
        name: 'failed: disk, nothing kept',
        status: { kind: 'failed', reason: 'disk', receivedBytes: 0 },
        line: 'Download failed. The file could not be saved.',
        actions: [['Try again', 'ai:download']],
      },
      {
        name: 'failed: gone',
        status: { kind: 'failed', reason: 'gone', receivedBytes: 0 },
        line: 'Download failed. huggingface.co no longer offers this file.',
        actions: [['Try again', 'ai:download']],
      },
      {
        name: 'failed: mismatch',
        status: { kind: 'failed', reason: 'mismatch', receivedBytes: 0 },
        line: 'Download failed. The file that arrived was not the right one, so it was deleted.',
        actions: [['Try again', 'ai:download']],
      },
      {
        name: 'checking',
        status: { kind: 'checking' },
        line: 'Checking the file',
        actions: [],
      },
      {
        name: 'ready',
        status: { kind: 'ready' },
        line: 'Ready',
        actions: [['Remove', 'ai:remove']],
      },
      {
        name: 'stopped',
        status: { kind: 'stopped' },
        line: 'The model stopped working.',
        actions: [
          ['Try again', 'ai:restart'],
          ['Remove', 'ai:remove'],
        ],
      },
    ];

    it.each(rows)('$name: its line and its buttons', async ({ status, line, actions }) => {
      const fixture = await render(status);

      expect(statusLine(fixture)).toBe(line);
      expect(labels(fixture)).toEqual(actions.map(([label]) => label));
    });

    it.each(rows.flatMap((row) => row.actions.map((action) => ({ ...row, action }))))(
      '$name: $action.0 asks for $action.1',
      async ({ status, action: [label, channel] }) => {
        const fixture = await render(status);

        button(fixture, label).click();
        await settled(fixture);

        expect(sent()).toEqual([channel]);
        // Each request names the model it is about.
        expect(mockBridge().calls.at(-1)).toEqual({ channel, arg: { id: MOCK_MODEL.id } });
      },
    );

    it('names each button by its words and then the model, and describes it by the status line', async () => {
      const fixture = await render({ kind: 'partial', receivedBytes: SOME });

      expect(buttons(fixture).map((each) => referenced(each, 'aria-labelledby'))).toEqual([
        'Continue Gemma 4 E4B',
        'Remove Gemma 4 E4B',
      ]);
      expect(buttons(fixture).map((each) => referenced(each, 'aria-describedby'))).toEqual([
        'Download stopped. 1.2 GB of 5.2 GB is on this computer.',
        'Download stopped. 1.2 GB of 5.2 GB is on this computer.',
      ]);
    });

    it('marks a failure with an icon as well as words', async () => {
      const fixture = await render({ kind: 'failed', reason: 'disk', receivedBytes: 0 });

      const icon = host(fixture).querySelector('.model__status mat-icon');
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
      expect(host(fixture).querySelector('.model__status--problem')).not.toBeNull();
    });
  });

  describe('progress', () => {
    it('shows a download as a named bar with how far it is in words', async () => {
      const fixture = await render({ kind: 'downloading', receivedBytes: SOME });
      const bar = progressBar(fixture);

      expect(bar?.getAttribute('aria-label')).toBe('Downloading Gemma 4 E4B');
      expect(bar?.getAttribute('aria-valuetext')).toBe('1.2 GB of 5.2 GB');
      expect(bar?.getAttribute('aria-valuenow')).toBe('23');
    });

    it('follows the download, and says nothing of it as it goes', async () => {
      const fixture = await render({ kind: 'downloading', receivedBytes: SOME });
      const said = words(region(fixture));

      publish({ kind: 'downloading', receivedBytes: 2_600_000_000 });
      await settled(fixture);

      expect(progressBar(fixture)?.getAttribute('aria-valuetext')).toBe('2.6 GB of 5.2 GB');
      expect(statusLine(fixture)).toBe('2.6 GB of 5.2 GB');
      expect(words(region(fixture))).toBe(said);
      // Neither the bar nor the line is in a live region.
      expect(progressBar(fixture)?.closest('[aria-live], [role="status"]')).toBeNull();
      expect(
        host(fixture).querySelector('.model__status')?.closest('[aria-live], [role="status"]'),
      ).toBeNull();
    });

    it('shows a check as a bar that does not say how far it is', async () => {
      const fixture = await render({ kind: 'checking' });
      const bar = progressBar(fixture);

      expect(bar?.getAttribute('aria-label')).toBe('Checking Gemma 4 E4B');
      expect(bar?.hasAttribute('aria-valuenow')).toBe(false);
      expect(bar?.hasAttribute('aria-valuetext')).toBe(false);
    });

    it('shows no bar when nothing is under way', async () => {
      for (const status of [
        { kind: 'absent' },
        { kind: 'partial', receivedBytes: SOME },
        { kind: 'ready' },
      ] as const) {
        const fixture = await render(status);
        expect(progressBar(fixture), status.kind).toBeNull();
        fixture.destroy();
      }
    });
  });

  describe('a model that came with Oriel', () => {
    it('says so when it is ready, and cannot be removed', async () => {
      const fixture = await render({ kind: 'ready' }, { model: SHIPPED });

      expect(statusLine(fixture)).toBe('Ready. This model came with Oriel.');
      expect(labels(fixture)).toEqual([]);
    });

    it('can be started again after it stopped, and cannot be removed', async () => {
      const fixture = await render({ kind: 'stopped' }, { model: SHIPPED });

      expect(labels(fixture)).toEqual(['Try again']);
    });

    it('shows with the switch off', async () => {
      const fixture = await render({ kind: 'ready' }, { model: SHIPPED, switchedOn: false });

      expect(words(modelName(fixture))).toBe('Gemma 4 E4B');
    });
  });

  describe('removing', () => {
    it('asks first, with the size of the file', async () => {
      const fixture = await render({ kind: 'ready' });

      button(fixture, 'Remove').click();
      await settled(fixture);

      expect(confirm.asked).toEqual([
        {
          title: 'Remove Gemma 4 E4B?',
          message:
            'This deletes the model’s file (5.2 GB) from this computer. Sites cannot use on-device AI until it is downloaded again.',
          confirm: 'Remove',
          destructive: true,
        },
      ]);
      expect(sent()).toEqual(['ai:remove']);
      expect(statusLine(fixture)).toBe('Not downloaded. The file comes from huggingface.co.');
    });

    it('names what is on the disk of a download that did not finish', async () => {
      const fixture = await render({ kind: 'partial', receivedBytes: SOME });

      button(fixture, 'Remove').click();
      await settled(fixture);

      expect(confirm.asked[0]?.message).toBe(
        'This deletes the model’s file (1.2 GB) from this computer. Sites cannot use on-device AI until it is downloaded again.',
      );
    });

    it('removes nothing when the answer is no', async () => {
      confirm.answer = false;
      const fixture = await render({ kind: 'ready' });

      button(fixture, 'Remove').click();
      await settled(fixture);

      expect(confirm.asked).toHaveLength(1);
      expect(sent()).toEqual([]);
      expect(statusLine(fixture)).toBe('Ready');
    });
  });

  describe('a refused request', () => {
    it.each<[string, AiStatus, string, InvokeChannel, string]>([
      [
        'Download',
        { kind: 'absent' },
        'Download',
        'ai:download',
        'The download did not start. Try again.',
      ],
      [
        'Continue',
        { kind: 'partial', receivedBytes: SOME },
        'Continue',
        'ai:download',
        'The download did not start. Try again.',
      ],
      [
        'Try again after a failure',
        { kind: 'failed', reason: 'network', receivedBytes: 0 },
        'Try again',
        'ai:download',
        'The download did not start. Try again.',
      ],
      [
        'Cancel',
        { kind: 'downloading', receivedBytes: SOME },
        'Cancel',
        'ai:cancel',
        'The download did not stop. Try again.',
      ],
      [
        'Try again after the model stopped',
        { kind: 'stopped' },
        'Try again',
        'ai:restart',
        'The model did not start again. Try again.',
      ],
      [
        'Remove',
        { kind: 'ready' },
        'Remove',
        'ai:remove',
        'Gemma 4 E4B was not removed. Try again.',
      ],
    ])('%s: says so, and leaves the model as it was', async (_, status, label, channel, words) => {
      const fixture = await render(status);
      const line = statusLine(fixture);
      refuse(channel);

      button(fixture, label).click();
      await settled(fixture);

      expect(notice()).toBe(words);
      expect(statusLine(fixture)).toBe(line);
    });
  });

  describe('announcements', () => {
    it('has its status region from the start, saying nothing', async () => {
      const fixture = await render({ kind: 'ready' });

      expect(region(fixture)).not.toBeNull();
      expect(words(region(fixture))).toBe('');
    });

    it('says once that a download started, stopped, went on, finished and is ready', async () => {
      const fixture = await render({ kind: 'absent' });
      const said: string[] = [];
      const step = async (status: AiStatus): Promise<void> => {
        publish(status);
        await settled(fixture);
        said.push(words(region(fixture)));
      };

      await step({ kind: 'downloading', receivedBytes: 0 });
      await step({ kind: 'downloading', receivedBytes: SOME });
      await step({ kind: 'partial', receivedBytes: SOME });
      await step({ kind: 'downloading', receivedBytes: SOME });
      await step({ kind: 'checking' });
      await step({ kind: 'ready' });

      expect(said).toEqual([
        'Download started',
        'Download started',
        'Download stopped',
        'Download continued',
        'Download finished. Checking the file',
        'Gemma 4 E4B is ready',
      ]);
      // The region is the same element throughout: its words change, so each change is announced.
      expect(host(fixture).querySelectorAll('[role="status"]')).toHaveLength(1);
    });

    it.each<[string, AiStatus, string]>([
      [
        'network',
        { kind: 'failed', reason: 'network', receivedBytes: SOME },
        'Download failed. The connection was lost.',
      ],
      [
        'space',
        { kind: 'failed', reason: 'space', receivedBytes: SOME },
        'Download failed. The disk has too little free space for the file.',
      ],
      [
        'disk',
        { kind: 'failed', reason: 'disk', receivedBytes: 0 },
        'Download failed. The file could not be saved.',
      ],
      [
        'gone',
        { kind: 'failed', reason: 'gone', receivedBytes: 0 },
        'Download failed. huggingface.co no longer offers this file.',
      ],
      [
        'mismatch',
        { kind: 'failed', reason: 'mismatch', receivedBytes: 0 },
        'Download failed. The file that arrived was not the right one, so it was deleted.',
      ],
    ])('says why a download failed (%s), without the byte counts', async (_, status, said) => {
      const fixture = await render({ kind: 'downloading', receivedBytes: SOME });

      publish(status);
      await settled(fixture);

      expect(words(region(fixture))).toBe(said);
    });

    it('says that a download waits its turn, that it then starts, and that a waiting one was stopped', async () => {
      const fixture = await render({ kind: 'partial', receivedBytes: SOME });

      publish({ kind: 'waiting', receivedBytes: SOME });
      await settled(fixture);
      expect(words(region(fixture))).toBe('Waiting for another download to finish');

      publish({ kind: 'downloading', receivedBytes: SOME });
      await settled(fixture);
      expect(words(region(fixture))).toBe('Download continued');

      publish({ kind: 'waiting', receivedBytes: 0 });
      await settled(fixture);
      publish({ kind: 'absent' });
      await settled(fixture);
      expect(words(region(fixture))).toBe('Download stopped');
    });

    it('says that a file is being copied', async () => {
      const fixture = await render({ kind: 'absent' });

      publish({ kind: 'copying', receivedBytes: 0 });
      await settled(fixture);

      expect(words(region(fixture))).toBe('Copying the file');
    });

    it('says nothing when another model takes the place of the one on show', async () => {
      const fixture = await render({ kind: 'downloading', receivedBytes: SOME });

      publish({ kind: 'ready' }, { ...MOCK_MODEL, id: 'gemma-4-e2b', name: 'Gemma 4 E2B' });
      await settled(fixture);

      expect(words(modelName(fixture))).toBe('Gemma 4 E2B');
      expect(words(region(fixture))).toBe('');
    });

    it('says that the model was removed, and that it stopped working', async () => {
      const fixture = await render({ kind: 'ready' });

      publish({ kind: 'stopped' });
      await settled(fixture);
      expect(words(region(fixture))).toBe('The model stopped working.');

      publish({ kind: 'absent' });
      await settled(fixture);
      expect(words(region(fixture))).toBe('Gemma 4 E4B removed from this computer');
    });

    it('still says that the model was removed when the switch is off and the model leaves', async () => {
      const fixture = await render({ kind: 'ready' }, { switchedOn: false });

      button(fixture, 'Remove').click();
      await settled(fixture);

      expect(modelName(fixture)).toBeNull();
      expect(words(region(fixture))).toBe('Gemma 4 E4B removed from this computer');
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
      const fixture = await render({ kind: 'absent' });

      button(fixture, 'Download').focus();
      button(fixture, 'Download').click();
      await settled(fixture);

      expect(focused()).toBe('Cancel Gemma 4 E4B');
    });

    it('goes from Cancel to Continue', async () => {
      const fixture = await render({ kind: 'downloading', receivedBytes: SOME });

      button(fixture, 'Cancel').focus();
      button(fixture, 'Cancel').click();
      await settled(fixture);

      expect(focused()).toBe('Continue Gemma 4 E4B');
    });

    it('goes from a confirmed Remove to Download', async () => {
      const fixture = await render({ kind: 'partial', receivedBytes: SOME });

      button(fixture, 'Remove').focus();
      button(fixture, 'Remove').click();
      await settled(fixture);

      expect(focused()).toBe('Download Gemma 4 E4B');
    });

    it('goes from Cancel to Try again when the download fails by itself', async () => {
      const fixture = await render({ kind: 'downloading', receivedBytes: SOME });
      button(fixture, 'Cancel').focus();

      publish({ kind: 'failed', reason: 'network', receivedBytes: SOME });
      await settled(fixture);

      expect(focused()).toBe('Try again Gemma 4 E4B');
    });

    it('waits on the model’s name while no button is left, and stays there when one comes back', async () => {
      const fixture = await render({ kind: 'downloading', receivedBytes: SOME });
      button(fixture, 'Cancel').focus();

      publish({ kind: 'checking' });
      await settled(fixture);
      expect(document.activeElement).toBe(modelName(fixture));
      expect(modelName(fixture)?.getAttribute('tabindex')).toBe('-1');

      publish({ kind: 'ready' });
      await settled(fixture);
      expect(document.activeElement).toBe(modelName(fixture));
    });

    it('goes to what the page gives when the model leaves with it', async () => {
      const heading = document.createElement('h2');
      heading.tabIndex = -1;
      heading.textContent = 'On-device AI';
      document.body.append(heading);
      try {
        const fixture = await render({ kind: 'ready' }, { switchedOn: false, otherwise: heading });

        button(fixture, 'Remove').focus();
        button(fixture, 'Remove').click();
        await settled(fixture);

        expect(modelName(fixture)).toBeNull();
        expect(document.activeElement).toBe(heading);
      } finally {
        heading.remove();
      }
    });

    it('stays where it is when the person has gone elsewhere', async () => {
      const fixture = await render({ kind: 'downloading', receivedBytes: SOME });
      const elsewhere = document.createElement('button');
      document.body.append(elsewhere);
      try {
        button(fixture, 'Cancel').focus();
        elsewhere.focus();

        publish({ kind: 'partial', receivedBytes: SOME });
        await settled(fixture);

        expect(document.activeElement).toBe(elsewhere);
      } finally {
        elsewhere.remove();
      }
    });
  });
});
