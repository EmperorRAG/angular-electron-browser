import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type FieldTree, form } from '@angular/forms/signals';
import {
  AI_MAX_ADDED,
  type AiAddRefusal,
  type AiAddResult,
  type AiModel,
  type AiModelState,
  type AiState,
  type AiStatus,
  type InvokeChannel,
} from '@oriel/contract';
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
/** A second model this computer is offered, smaller than the first. */
const SMALL: AiModel = {
  ...MOCK_MODEL,
  id: 'gemma-4-e2b',
  name: 'Gemma 4 E2B',
  sizeBytes: 3_100_000_000,
};
/** A model that a person should know more of before choosing it. */
const NOTED: AiModel = {
  ...MOCK_MODEL,
  id: 'gemma-4-e4b-heretic',
  name: 'E4B Heretic',
  publisher: 'igorls',
  note: 'A changed copy of Google’s Gemma 4 E4B. The tool Heretic took out its refusals, so it answers what the original declines. Made by igorls, not by Google or by Oriel.',
};
/** A file the person added, as the main process lists it. */
const OWN: AiModel = {
  id: 'own-0000a1b2',
  name: 'tinyllama.gguf',
  publisher: '',
  licence: '',
  sizeBytes: 668_800_000,
  origin: 'added',
  source: null,
  note: null,
};

/** A computer that is offered none of Oriel's models. `canAdd`: a file of the person's own can be added. */
const noneOffered = (canAdd: boolean): AiState => ({
  ...mockAi({ kind: 'absent' }, null),
  canAdd,
});
/** What the section says there while the switch is on and a file can be added. */
const NONE_OFFERED =
  'This computer has too little memory for the models Oriel offers. You can add a model file of your own.';
/** What the button that adds a file says of itself once as many were added as Oriel keeps. */
const FULL = 'No more model files can be added. To add another, remove one that you added.';
/** What the line of a file the person added says once Oriel's copy of it cannot be used. */
const COPY_GONE =
  'Oriel’s copy of this file is gone or was changed. To use the model again, remove it and add the file again.';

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

/**
 * As `settled`, and then as long again: the entry of a file that was added takes focus one turn after it is
 * drawn, once Material's radio group has had its say about focus.
 */
async function welcomed(fixture: Section): Promise<void> {
  await settled(fixture);
  await settled(fixture);
}

/** The main process says where the one model of this computer stands. */
const publish = (status: AiStatus, model: AiModel | null = MOCK_MODEL): void =>
  mockBridge().set('ai', mockAi(status, model));

/** The `ai` slice of a computer that is offered several models: Oriel picks the first, nobody chose. */
function several(...models: readonly (readonly [AiModel, AiStatus])[]): AiState {
  const first = models[0]?.[0].id ?? null;
  return {
    models: models.map(([model, status]): AiModelState => ({ model, status })),
    chosen: null,
    picked: first,
    active: first,
    canAdd: false,
  };
}

/** The main process changes where one model stands, and leaves the rest of the slice as it was. */
function move(id: string, status: AiStatus): void {
  const ai = mockBridge().slice('ai');
  mockBridge().set('ai', {
    ...ai,
    models: ai.models.map((each) => (each.model.id === id ? { ...each, status } : each)),
  });
}

/** The setting `aiModel` as the section's form field has it, and how often the person chose. */
let choice: FieldTree<string>;
let chosen = 0;

interface Options {
  readonly switchedOn?: boolean;
  readonly otherwise?: HTMLElement;
  /** The setting `aiModel`: `''` while Oriel picks. */
  readonly aiModel?: string;
}

async function renderState(ai: AiState, options: Options = {}): Promise<Section> {
  mockBridge().set('ai', ai);
  await TestBed.inject(BrowserState).load();
  const model = signal({ aiModel: options.aiModel ?? ai.chosen ?? '' });
  choice = TestBed.runInInjectionContext(() => form(model)).aiModel;
  chosen = 0;
  const fixture = TestBed.createComponent(OnDeviceAi);
  fixture.componentRef.setInput('switchedOn', options.switchedOn ?? true);
  fixture.componentRef.setInput('choice', choice);
  fixture.componentRef.setInput('otherwise', options.otherwise ?? null);
  fixture.componentInstance.chose.subscribe(() => (chosen += 1));
  await settled(fixture);
  return fixture;
}

/** The section with the one model this computer is offered, where `status` says. */
function render(
  status: AiStatus,
  options: Options & { readonly model?: AiModel | null } = {},
): Promise<Section> {
  return renderState(
    mockAi(status, options.model === undefined ? MOCK_MODEL : options.model),
    options,
  );
}

const host = (fixture: Section): HTMLElement => fixture.nativeElement as HTMLElement;

/** The words of an element, with its spaces as a screen reader hears them. */
const words = (element: Element | null | undefined): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/**
 * The words of an element as a name or a description: a screen reader hears a pause between its blocks (the
 * terms and details of a list, say), where `textContent` runs them together.
 */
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

const buttons = (fixture: Section): HTMLButtonElement[] => [
  ...host(fixture).querySelectorAll('button'),
];
const labels = (fixture: Section): string[] => buttons(fixture).map((each) => words(each));

/** A button by its accessible name: its words, then its model's name ("Download Gemma 4 E4B"). */
function button(fixture: Section, name: string): HTMLButtonElement {
  const named = (each: HTMLButtonElement): string =>
    each.hasAttribute('aria-labelledby') ? referenced(each, 'aria-labelledby') : words(each);
  const found =
    buttons(fixture).find((each) => named(each) === name) ??
    buttons(fixture).find((each) => words(each) === name);
  if (!found) {
    throw new Error(`No button "${name}" among ${JSON.stringify(buttons(fixture).map(named))}`);
  }
  return found;
}

const radios = (fixture: Section): HTMLInputElement[] => [
  ...host(fixture).querySelectorAll<HTMLInputElement>('input[type="radio"]'),
];
/** A radio button's name: the words of its label. */
const radioName = (input: HTMLInputElement): string => words(input.labels?.[0]);
function radio(fixture: Section, name: string): HTMLInputElement {
  const found = radios(fixture).find((each) => radioName(each) === name);
  if (!found) {
    throw new Error(
      `No radio button "${name}" among ${JSON.stringify(radios(fixture).map(radioName))}`,
    );
  }
  return found;
}
const checked = (fixture: Section): string[] =>
  radios(fixture)
    .filter((each) => each.checked)
    .map(radioName);

/** A model's row, by its id. */
const row = (fixture: Section, id: string): HTMLElement | null =>
  host(fixture).querySelector(`ori-ai-model[data-ori-entry="${id}"]`);
const rowIds = (fixture: Section): string[] =>
  [...host(fixture).querySelectorAll('ori-ai-model')].map(
    (each) => each.getAttribute('data-ori-entry') ?? '',
  );

const statusLine = (fixture: Section, id = MOCK_MODEL.id): string =>
  words(row(fixture, id)?.querySelector('.entry__status'));
const headings = (fixture: Section): HTMLElement[] => [...host(fixture).querySelectorAll('h3')];
const modelName = (fixture: Section): HTMLElement | null => host(fixture).querySelector('h3');
const progressBar = (fixture: Section): HTMLElement | null =>
  host(fixture).querySelector('[role="progressbar"]');
const region = (fixture: Section): HTMLElement | null =>
  host(fixture).querySelector('[role="status"]');
const addButton = (fixture: Section): HTMLButtonElement | undefined =>
  buttons(fixture).find((each) => words(each) === 'Add a model file…');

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

/**
 * Holds back the main process's answer to `ai:add-file` until the test gives it, as the main process does
 * while its dialogs are open. The rest is answered as ever.
 */
function holdAddFile(): (result: AiAddResult) => void {
  const bridge = mockBridge();
  const answer = bridge.invoke.bind(bridge);
  let give: (result: AiAddResult) => void = () => undefined;
  const held = new Promise<AiAddResult>((resolve) => (give = resolve));
  vi.spyOn(bridge, 'invoke').mockImplementation((asked, ...arg) =>
    asked === 'ai:add-file' ? held : answer(asked, ...arg),
  );
  return (result) => give(result);
}

const notice = (): string | undefined => TestBed.inject(Notifier).current()?.message;

/** What the focused element is, as a screen reader names it. */
function focused(): string {
  const active = document.activeElement;
  if (!active || active === document.body) {
    return 'nothing';
  }
  if (active instanceof HTMLInputElement && active.type === 'radio') {
    return `radio ${radioName(active)}`;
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
    it('says that the computer has too little memory, and nothing else, where no file can be added either', async () => {
      const fixture = await renderState(noneOffered(false));

      expect(words(host(fixture).querySelector('.note'))).toBe(
        'This computer has too little memory to run an AI model.',
      );
      expect(radios(fixture)).toEqual([]);
      expect(buttons(fixture)).toEqual([]);
    });

    it('says that Oriel’s own models need more memory, and offers to add a file, where one can be added', async () => {
      const fixture = await renderState(noneOffered(true));

      expect(words(host(fixture).querySelector('.note'))).toBe(NONE_OFFERED);
      expect(radios(fixture)).toEqual([]);
      expect(labels(fixture)).toEqual(['Add a model file…']);
    });

    it('offers no file to add there while the switch is off, and does not say that one can be', async () => {
      const fixture = await renderState(noneOffered(true), { switchedOn: false });

      expect(words(host(fixture).querySelector('.note'))).toBe(
        'This computer has too little memory for the models Oriel offers.',
      );
      expect(buttons(fixture)).toEqual([]);
    });

    it('says that on-device AI cannot run, and nothing else', async () => {
      const fixture = await renderState({
        ...several([MOCK_MODEL, { kind: 'unusable' }], [SMALL, { kind: 'unusable' }]),
        canAdd: true,
      });

      expect(words(host(fixture).querySelector('.note'))).toBe(
        'On-device AI cannot run on this computer.',
      );
      expect(radios(fixture)).toEqual([]);
      expect(buttons(fixture)).toEqual([]);
    });

    it('says so with the switch off as well', async () => {
      const fixture = await render({ kind: 'unusable' }, { switchedOn: false });

      expect(words(host(fixture).querySelector('.note'))).toBe(
        'On-device AI cannot run on this computer.',
      );
    });
  });

  describe('the choice of model', () => {
    it('is a radio group named "Model": "Chosen by Oriel" first, then every model in its order', async () => {
      const fixture = await renderState(
        several(
          [MOCK_MODEL, { kind: 'ready' }],
          [SMALL, { kind: 'absent' }],
          [OWN, { kind: 'ready' }],
        ),
      );

      const group = host(fixture).querySelector('[role="radiogroup"]');
      expect(group && referenced(group, 'aria-labelledby')).toBe('Model');
      expect(words(host(fixture).querySelector('.choice__label'))).toBe('Model');
      expect(radios(fixture).map(radioName)).toEqual([
        'Chosen by Oriel',
        'Gemma 4 E4B',
        'Gemma 4 E2B',
        'tinyllama.gguf',
      ]);
      // One group of radio buttons, which the arrow keys go through.
      expect(new Set(radios(fixture).map((each) => each.name)).size).toBe(1);
    });

    it('starts at "Chosen by Oriel", which says which model Oriel picks here', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'ready' }]),
      );

      expect(checked(fixture)).toEqual(['Chosen by Oriel']);
      expect(referenced(radio(fixture, 'Chosen by Oriel'), 'aria-describedby')).toBe(
        'Oriel picks Gemma 4 E4B for this computer.',
      );
    });

    it('says when there is no model Oriel picks by itself', async () => {
      const fixture = await renderState({
        ...several([MOCK_MODEL, { kind: 'ready' }]),
        picked: null,
        active: null,
      });

      expect(referenced(radio(fixture, 'Chosen by Oriel'), 'aria-describedby')).toBe(
        'Oriel picks no model by itself on this computer. Choose one for sites to use.',
      );
    });

    it('has the model the setting names checked', async () => {
      const fixture = await renderState({
        ...several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'ready' }]),
        chosen: SMALL.id,
        active: SMALL.id,
      });

      expect(checked(fixture)).toEqual(['Gemma 4 E2B']);
    });

    it('takes the person’s choice into the setting, and says that they chose', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'absent' }]),
      );

      radio(fixture, 'Gemma 4 E2B').click();
      await settled(fixture);
      expect(choice().value()).toBe(SMALL.id);
      expect(chosen).toBe(1);
      expect(checked(fixture)).toEqual(['Gemma 4 E2B']);

      radio(fixture, 'Chosen by Oriel').click();
      await settled(fixture);
      expect(choice().value()).toBe('');
      expect(chosen).toBe(2);
      // The section only chooses: the page saves.
      expect(sent()).toEqual([]);
    });

    it('lets any model be chosen, whatever is on the disk of it', async () => {
      const statuses: readonly AiStatus[] = [
        { kind: 'absent' },
        { kind: 'waiting', receivedBytes: 0 },
        { kind: 'downloading', receivedBytes: SOME },
        { kind: 'partial', receivedBytes: SOME },
        { kind: 'failed', reason: 'network', receivedBytes: 0 },
        { kind: 'checking' },
        { kind: 'stopped' },
      ];
      for (const status of statuses) {
        const fixture = await renderState(
          several([MOCK_MODEL, { kind: 'ready' }], [SMALL, status]),
        );
        const small = radio(fixture, 'Gemma 4 E2B');
        expect(small.disabled, status.kind).toBe(false);
        expect(small.getAttribute('aria-disabled'), status.kind).not.toBe('true');
        fixture.destroy();
      }
    });

    it('follows the setting when it changes elsewhere', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'ready' }]),
      );

      choice().value.set(SMALL.id);
      await settled(fixture);

      expect(checked(fixture)).toEqual(['Gemma 4 E2B']);
      expect(chosen).toBe(0);
    });

    it('is not offered while the switch is off', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'ready' }]),
        { switchedOn: false },
      );

      expect(radios(fixture)).toEqual([]);
      expect(host(fixture).querySelector('[role="radiogroup"]')).toBeNull();
    });
  });

  describe('each model', () => {
    it('shows its name, then its publisher, licence and size', async () => {
      const fixture = await render({ kind: 'absent' });

      expect(radioName(radio(fixture, 'Gemma 4 E4B'))).toBe('Gemma 4 E4B');
      const facts = [...(row(fixture, MOCK_MODEL.id)?.querySelectorAll('dl > div') ?? [])].map(
        (each) => [words(each.querySelector('dt')), words(each.querySelector('dd'))],
      );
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

    it('says of a file the person added that it is one, with its size and nothing it says of itself', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [OWN, { kind: 'ready' }]),
      );

      const facts = [...(row(fixture, OWN.id)?.querySelectorAll('dl > div') ?? [])].map((each) => [
        words(each.querySelector('dt')),
        words(each.querySelector('dd')),
      ]);
      expect(facts).toEqual([
        ['Source', 'A file you added'],
        ['Size', '668.8 MB'],
      ]);
    });

    it('shows its note as it is', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [NOTED, { kind: 'absent' }]),
      );

      expect(words(row(fixture, NOTED.id)?.querySelector('.entry__note'))).toBe(NOTED.note);
      expect(row(fixture, MOCK_MODEL.id)?.querySelector('.entry__note')).toBeNull();
    });

    it('is described, to the person who chooses, by where it stands, what it is and its note', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [NOTED, { kind: 'absent' }]),
      );

      expect(referenced(radio(fixture, 'Gemma 4 E4B'), 'aria-describedby')).toBe(
        'In use Ready Publisher Google Licence Apache License 2.0 Size 5.2 GB',
      );
      expect(referenced(radio(fixture, 'E4B Heretic'), 'aria-describedby')).toBe(
        `Not downloaded. The file comes from huggingface.co. Publisher igorls Licence Apache License 2.0 Size 5.2 GB ${NOTED.note}`,
      );
    });

    it('says in words which model is in use: Oriel’s pick, while the person has chosen none', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'ready' }]),
      );

      expect(words(row(fixture, MOCK_MODEL.id)?.querySelector('.entry__use'))).toBe('In use');
      expect(row(fixture, SMALL.id)?.querySelector('.entry__use')).toBeNull();
    });

    it('says in words which model is in use: the one the person chose', async () => {
      const fixture = await renderState({
        ...several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'ready' }]),
        chosen: SMALL.id,
        active: SMALL.id,
      });

      expect(row(fixture, MOCK_MODEL.id)?.querySelector('.entry__use')).toBeNull();
      expect(words(row(fixture, SMALL.id)?.querySelector('.entry__use'))).toBe('In use');
    });

    it.each<[string, AiStatus]>([
      ['nothing of it is on the disk', { kind: 'absent' }],
      ['it is downloading', { kind: 'downloading', receivedBytes: SOME }],
      ['its file is checked', { kind: 'checking' }],
      ['it stopped working', { kind: 'stopped' }],
    ])(
      'says that sites cannot use on-device AI while the model in use is not ready: %s',
      async (_, status) => {
        const fixture = await renderState({
          ...several([MOCK_MODEL, { kind: 'ready' }], [SMALL, status]),
          chosen: SMALL.id,
          active: SMALL.id,
        });

        const small = row(fixture, SMALL.id);
        expect(words(small?.querySelector('.entry__waiting'))).toBe(
          'Sites cannot use on-device AI until this model is ready.',
        );
        expect(small?.querySelector('.entry__use')).toBeNull();
        expect(referenced(radio(fixture, 'Gemma 4 E2B'), 'aria-describedby')).toMatch(
          /^Sites cannot use on-device AI until this model is ready\. /,
        );
        // The model that is not in use says nothing of sites.
        expect(row(fixture, MOCK_MODEL.id)?.querySelector('.entry__waiting')).toBeNull();
      },
    );

    it('says nothing of sites while the switch is off', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'partial', receivedBytes: SOME }]),
        { switchedOn: false },
      );

      expect(host(fixture).querySelector('.entry__use, .entry__waiting')).toBeNull();
    });

    it('says of a model that cannot run here that it cannot, and offers nothing for it', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'unusable' }]),
      );

      expect(statusLine(fixture, SMALL.id)).toBe('This model cannot run on this computer.');
      expect(row(fixture, SMALL.id)?.querySelectorAll('button')).toHaveLength(0);
    });

    it('names each button by its words and then its model, and describes it by the status line', async () => {
      const fixture = await renderState(
        several(
          [MOCK_MODEL, { kind: 'partial', receivedBytes: SOME }],
          [SMALL, { kind: 'absent' }],
        ),
      );

      expect(buttons(fixture).map((each) => referenced(each, 'aria-labelledby'))).toEqual([
        'Continue Gemma 4 E4B',
        'Remove Gemma 4 E4B',
        'Download Gemma 4 E2B',
      ]);
      expect(buttons(fixture).map((each) => referenced(each, 'aria-describedby'))).toEqual([
        'Download stopped. 1.2 GB of 5.2 GB is on this computer.',
        'Download stopped. 1.2 GB of 5.2 GB is on this computer.',
        'Not downloaded. The file comes from huggingface.co.',
      ]);
    });

    it('sends each request with the id of the model it is about', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'absent' }]),
      );

      button(fixture, 'Download Gemma 4 E2B').click();
      await settled(fixture);

      expect(mockBridge().calls.at(-1)).toEqual({ channel: 'ai:download', arg: { id: SMALL.id } });
      expect(statusLine(fixture, SMALL.id)).toBe('0 bytes of 3.1 GB');
      expect(statusLine(fixture)).toBe('Ready');
    });
  });

  describe('with the switch off', () => {
    it('lists only the models that have something on this computer, each a group named by its heading', async () => {
      const fixture = await renderState(
        several(
          [MOCK_MODEL, { kind: 'partial', receivedBytes: SOME }],
          [SMALL, { kind: 'absent' }],
          [OWN, { kind: 'ready' }],
        ),
        { switchedOn: false },
      );

      expect(rowIds(fixture)).toEqual([MOCK_MODEL.id, OWN.id]);
      expect(headings(fixture).map(words)).toEqual(['Gemma 4 E4B', 'tinyllama.gguf']);
      const groups = [...host(fixture).querySelectorAll('[role="group"]')];
      expect(groups.map((each) => referenced(each, 'aria-labelledby'))).toEqual([
        'Gemma 4 E4B',
        'tinyllama.gguf',
      ]);
      expect(labels(fixture)).toEqual(['Continue', 'Remove', 'Remove']);
    });

    it('shows nothing while nothing of any model is on the disk', async () => {
      const fixture = await renderState(
        { ...several([MOCK_MODEL, { kind: 'absent' }], [SMALL, { kind: 'absent' }]), canAdd: true },
        { switchedOn: false },
      );

      expect(rowIds(fixture)).toEqual([]);
      expect(buttons(fixture)).toEqual([]);
      expect(words(host(fixture))).toBe('');
    });

    it('shows the choice when the switch is turned on, and takes it away when it is turned off', async () => {
      const fixture = await render({ kind: 'absent' }, { switchedOn: false });

      fixture.componentRef.setInput('switchedOn', true);
      await settled(fixture);
      expect(checked(fixture)).toEqual(['Chosen by Oriel']);
      expect(labels(fixture)).toEqual(['Download']);

      fixture.componentRef.setInput('switchedOn', false);
      await settled(fixture);
      expect(radios(fixture)).toEqual([]);
      expect(rowIds(fixture)).toEqual([]);
    });

    it.each<[string, AiStatus]>([
      ['downloading', { kind: 'downloading', receivedBytes: SOME }],
      ['partial', { kind: 'partial', receivedBytes: SOME }],
      ['failed', { kind: 'failed', reason: 'network', receivedBytes: SOME }],
      ['failed with nothing kept', { kind: 'failed', reason: 'mismatch', receivedBytes: 0 }],
      ['checking', { kind: 'checking' }],
      ['ready', { kind: 'ready' }],
      ['stopped', { kind: 'stopped' }],
    ])('lists a model that is %s, so that it can be removed', async (_, status) => {
      const fixture = await render(status, { switchedOn: false });

      expect(words(modelName(fixture))).toBe('Gemma 4 E4B');
    });
  });

  describe('each status of a model that is fetched', () => {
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
        name: 'failed: refused',
        status: { kind: 'failed', reason: 'refused', receivedBytes: 0 },
        line: 'Download failed. The server would not give the file.',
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

    it('marks a failure with an icon as well as words', async () => {
      const fixture = await render({ kind: 'failed', reason: 'disk', receivedBytes: 0 });

      const icon = host(fixture).querySelector('.entry__status mat-icon');
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
      expect(host(fixture).querySelector('.entry__status--problem')).not.toBeNull();
    });
  });

  describe('each status of a file the person added', () => {
    const rows: readonly {
      readonly name: string;
      readonly status: AiStatus;
      readonly line: string;
      readonly problem: boolean;
      readonly actions: readonly (readonly [label: string, channel: InvokeChannel])[];
    }[] = [
      {
        name: 'copying',
        status: { kind: 'copying', receivedBytes: 200_000_000 },
        line: '200 MB of 668.8 MB',
        problem: false,
        actions: [['Cancel', 'ai:cancel']],
      },
      {
        name: 'checking',
        status: { kind: 'checking' },
        line: 'Checking the file',
        problem: false,
        actions: [],
      },
      {
        name: 'ready',
        status: { kind: 'ready' },
        line: 'Ready',
        problem: false,
        actions: [['Remove', 'ai:remove']],
      },
      {
        name: 'stopped',
        status: { kind: 'stopped' },
        line: 'The model stopped working.',
        problem: true,
        actions: [
          ['Try again', 'ai:restart'],
          ['Remove', 'ai:remove'],
        ],
      },
      {
        name: 'failed: space',
        status: { kind: 'failed', reason: 'space', receivedBytes: 200_000_000 },
        line: 'Copy failed. The disk has too little free space for the copy. To try again, remove it and add the file again.',
        problem: true,
        actions: [['Remove', 'ai:remove']],
      },
      {
        name: 'failed: disk',
        status: { kind: 'failed', reason: 'disk', receivedBytes: 0 },
        line: 'Copy failed. The file could not be copied. To try again, remove it and add the file again.',
        problem: true,
        actions: [['Remove', 'ai:remove']],
      },
      {
        name: 'failed: mismatch',
        status: { kind: 'failed', reason: 'mismatch', receivedBytes: 0 },
        line: 'Copy failed. The copy did not match the file you picked. To try again, remove it and add the file again.',
        problem: true,
        actions: [['Remove', 'ai:remove']],
      },
      {
        // The copy was deleted, or was no longer the file that was added and so was deleted.
        name: 'absent',
        status: { kind: 'absent' },
        line: COPY_GONE,
        problem: true,
        actions: [['Remove', 'ai:remove']],
      },
      // Only a fetched file stands in one of the next three. Said of a file the person added, its copy cannot
      // be used either.
      {
        name: 'a state of a download: waiting',
        status: { kind: 'waiting', receivedBytes: 0 },
        line: COPY_GONE,
        problem: true,
        actions: [['Remove', 'ai:remove']],
      },
      {
        name: 'a state of a download: downloading',
        status: { kind: 'downloading', receivedBytes: 200_000_000 },
        line: COPY_GONE,
        problem: true,
        actions: [['Remove', 'ai:remove']],
      },
      {
        name: 'a state of a download: partial',
        status: { kind: 'partial', receivedBytes: 200_000_000 },
        line: COPY_GONE,
        problem: true,
        actions: [['Remove', 'ai:remove']],
      },
    ];

    const renderOwn = (status: AiStatus): Promise<Section> =>
      renderState(several([MOCK_MODEL, { kind: 'ready' }], [OWN, status]));
    const ownLabels = (fixture: Section): string[] =>
      [...(row(fixture, OWN.id)?.querySelectorAll('button') ?? [])].map(words);

    it.each(rows)('$name: its line and its buttons', async ({ status, line, problem, actions }) => {
      const fixture = await renderOwn(status);

      expect(statusLine(fixture, OWN.id)).toBe(line);
      expect(ownLabels(fixture)).toEqual(actions.map(([label]) => label));
      expect(row(fixture, OWN.id)?.querySelector('.entry__status--problem') !== null).toBe(problem);
    });

    it.each(rows.flatMap((row) => row.actions.map((action) => ({ ...row, action }))))(
      '$name: $action.0 asks for $action.1',
      async ({ status, action: [label, channel] }) => {
        const fixture = await renderOwn(status);

        button(fixture, `${label} ${OWN.name}`).click();
        await settled(fixture);

        expect(mockBridge().calls.filter((call) => call.channel.startsWith('ai:'))).toEqual([
          { channel, arg: { id: OWN.id } },
        ]);
      },
    );

    it('shows a copy as a named bar with how far it is in words', async () => {
      const fixture = await renderOwn({ kind: 'copying', receivedBytes: 200_000_000 });
      const bar = row(fixture, OWN.id)?.querySelector('[role="progressbar"]');

      expect(bar?.getAttribute('aria-label')).toBe('Copying tinyllama.gguf');
      expect(bar?.getAttribute('aria-valuetext')).toBe('200 MB of 668.8 MB');
      expect(bar?.getAttribute('aria-valuenow')).toBe('30');
    });

    it('leaves the list when its copy is stopped', async () => {
      const fixture = await renderState({
        ...several([MOCK_MODEL, { kind: 'ready' }]),
        canAdd: true,
      });
      mockBridge().answerAddFile({ kind: 'added', name: OWN.name, sizeBytes: OWN.sizeBytes });
      const { id } = (await mockBridge().invoke('ai:add-file')) as { id: string };
      await settled(fixture);
      expect(rowIds(fixture)).toEqual([MOCK_MODEL.id, id]);

      button(fixture, `Cancel ${OWN.name}`).click();
      await settled(fixture);

      expect(rowIds(fixture)).toEqual([MOCK_MODEL.id]);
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
        host(fixture).querySelector('.entry__status')?.closest('[aria-live], [role="status"]'),
      ).toBeNull();
    });

    it('says nothing of a copy as it goes', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [OWN, { kind: 'copying', receivedBytes: 0 }]),
      );
      const said = words(region(fixture));

      move(OWN.id, { kind: 'copying', receivedBytes: 300_000_000 });
      await settled(fixture);

      expect(statusLine(fixture, OWN.id)).toBe('300 MB of 668.8 MB');
      expect(words(region(fixture))).toBe(said);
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

    it('is listed with the switch off', async () => {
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

    it('says nothing of sites for a model that is not in use', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'ready' }]),
      );

      button(fixture, 'Remove Gemma 4 E2B').click();
      await settled(fixture);

      expect(confirm.asked[0]?.message).toBe(
        'This deletes the model’s file (3.1 GB) from this computer.',
      );
    });

    it('says that the choice goes back to Oriel when the model is the chosen one, and it does', async () => {
      mockBridge().set('settings', { ...mockBridge().slice('settings'), aiModel: SMALL.id });
      const fixture = await renderState({
        ...several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'ready' }]),
        chosen: SMALL.id,
        active: SMALL.id,
      });

      button(fixture, 'Remove Gemma 4 E2B').click();
      await settled(fixture);

      expect(confirm.asked[0]?.message).toBe(
        'This deletes the model’s file (3.1 GB) from this computer. Your choice of model goes back to “Chosen by Oriel”.',
      );
      expect(mockBridge().slice('settings').aiModel).toBe('');
      expect(words(row(fixture, MOCK_MODEL.id)?.querySelector('.entry__use'))).toBe('In use');
    });

    it('says of a file the person added that only Oriel’s copy is deleted, and the file leaves the list', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [OWN, { kind: 'ready' }]),
      );

      button(fixture, `Remove ${OWN.name}`).click();
      await settled(fixture);

      expect(confirm.asked).toEqual([
        {
          title: 'Remove tinyllama.gguf?',
          message:
            'This deletes Oriel’s copy of the model (668.8 MB) from this computer. The file you added it from stays as it is.',
          confirm: 'Remove',
          destructive: true,
        },
      ]);
      expect(rowIds(fixture)).toEqual([MOCK_MODEL.id]);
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
    it.each<[string, AiState, string, InvokeChannel, string]>([
      [
        'Download',
        mockAi({ kind: 'absent' }),
        'Download',
        'ai:download',
        'The download did not start. Try again.',
      ],
      [
        'Continue',
        mockAi({ kind: 'partial', receivedBytes: SOME }),
        'Continue',
        'ai:download',
        'The download did not start. Try again.',
      ],
      [
        'Try again after a failure',
        mockAi({ kind: 'failed', reason: 'network', receivedBytes: 0 }),
        'Try again',
        'ai:download',
        'The download did not start. Try again.',
      ],
      [
        'Cancel',
        mockAi({ kind: 'downloading', receivedBytes: SOME }),
        'Cancel',
        'ai:cancel',
        'The download did not stop. Try again.',
      ],
      [
        'Cancel of a copy',
        several([MOCK_MODEL, { kind: 'ready' }], [OWN, { kind: 'copying', receivedBytes: 0 }]),
        'Cancel',
        'ai:cancel',
        'The copy did not stop. Try again.',
      ],
      [
        'Try again after the model stopped',
        mockAi({ kind: 'stopped' }),
        'Try again',
        'ai:restart',
        'The model did not start again. Try again.',
      ],
      [
        'Remove',
        mockAi({ kind: 'ready' }),
        'Remove',
        'ai:remove',
        'Gemma 4 E4B was not removed. Try again.',
      ],
    ])('%s: says so, and leaves the model as it was', async (_, ai, label, channel, said) => {
      const fixture = await renderState(ai);
      const lines = [...host(fixture).querySelectorAll('.entry__status')].map(words);
      refuse(channel);

      button(fixture, label).click();
      await settled(fixture);

      expect(notice()).toBe(said);
      expect([...host(fixture).querySelectorAll('.entry__status')].map(words)).toEqual(lines);
    });
  });

  describe('adding a model file', () => {
    /** A computer where a file can be added, offered the one model. */
    const addable = (): AiState => ({ ...mockAi({ kind: 'ready' }), canAdd: true });

    it('offers it while the switch is on and the main process can add one', async () => {
      const fixture = await renderState(addable());

      expect(addButton(fixture)).toBeDefined();
    });

    it('does not offer it where no file can be added, or while the switch is off', async () => {
      const none = await renderState(mockAi({ kind: 'ready' }));
      expect(addButton(none)).toBeUndefined();
      none.destroy();

      const off = await renderState(addable(), { switchedOn: false });
      expect(addButton(off)).toBeUndefined();
    });

    it('is busy, and keeps focus, until the main process answers', async () => {
      const fixture = await renderState(addable());
      const answer = holdAddFile();
      const add = addButton(fixture) as HTMLButtonElement;
      add.focus();

      add.click();
      await settled(fixture);
      expect(add.getAttribute('aria-disabled')).toBe('true');
      expect(add.hasAttribute('disabled')).toBe(false);
      expect(document.activeElement).toBe(add);

      // A second press while the dialogs are open asks for nothing more.
      add.click();
      await settled(fixture);
      const asked = vi.mocked(mockBridge().invoke).mock.calls.map(([channel]) => channel);
      expect(asked.filter((channel) => channel === 'ai:add-file')).toHaveLength(1);

      answer({ kind: 'cancelled' });
      await settled(fixture);
      expect(add.getAttribute('aria-disabled')).not.toBe('true');
    });

    it('says nothing when the person closes the dialog, and focus stays on the button', async () => {
      const fixture = await renderState(addable());
      const add = addButton(fixture) as HTMLButtonElement;
      const said = words(region(fixture));
      add.focus();

      add.click();
      await settled(fixture);

      expect(mockBridge().calls.at(-1)?.channel).toBe('ai:add-file');
      expect(document.activeElement).toBe(add);
      expect(words(region(fixture))).toBe(said);
      expect(words(host(fixture).querySelector('.add__refused'))).toBe('');
      expect(rowIds(fixture)).toEqual([MOCK_MODEL.id]);
    });

    it('lists the file that was added, puts focus on it and says that it is being copied', async () => {
      const fixture = await renderState(addable());
      mockBridge().answerAddFile({ kind: 'added', name: OWN.name, sizeBytes: OWN.sizeBytes });
      const add = addButton(fixture) as HTMLButtonElement;
      add.focus();

      add.click();
      await welcomed(fixture);

      const [, id] = rowIds(fixture);
      expect(id).toMatch(/^own-/);
      expect(document.activeElement).toBe(radio(fixture, OWN.name));
      expect(focused()).toBe(`radio ${OWN.name}`);
      expect(words(region(fixture))).toBe('Copying tinyllama.gguf');
      expect(statusLine(fixture, id)).toBe('0 bytes of 668.8 MB');
      // Focus does not choose it.
      expect(checked(fixture)).toEqual(['Chosen by Oriel']);
      expect(chosen).toBe(0);
    });

    it('puts focus on the file once it is listed, when the answer comes first', async () => {
      const fixture = await renderState(addable());
      const answer = holdAddFile();
      const add = addButton(fixture) as HTMLButtonElement;
      add.focus();
      add.click();
      await settled(fixture);

      answer({ kind: 'added', id: OWN.id });
      await settled(fixture);
      expect(document.activeElement).toBe(add);

      mockBridge().set('ai', {
        ...mockBridge().slice('ai'),
        models: [
          ...mockBridge().slice('ai').models,
          { model: OWN, status: { kind: 'copying', receivedBytes: 0 } },
        ],
      });
      await welcomed(fixture);
      expect(document.activeElement).toBe(radio(fixture, OWN.name));
    });

    it('leaves focus where the person put it while the file was on its way', async () => {
      const elsewhere = document.createElement('button');
      document.body.append(elsewhere);
      try {
        const fixture = await renderState(addable());
        const answer = holdAddFile();
        const add = addButton(fixture) as HTMLButtonElement;
        add.focus();
        add.click();
        await settled(fixture);
        answer({ kind: 'added', id: OWN.id });
        await settled(fixture);

        elsewhere.focus();
        mockBridge().set('ai', {
          ...mockBridge().slice('ai'),
          models: [
            ...mockBridge().slice('ai').models,
            { model: OWN, status: { kind: 'copying', receivedBytes: 0 } },
          ],
        });
        await welcomed(fixture);

        expect(document.activeElement).toBe(elsewhere);
      } finally {
        elsewhere.remove();
      }
    });

    it.each<[AiAddRefusal, string]>([
      ['busy', 'Another model file is being added. Try again when it is done.'],
      ['unreadable', 'The file was not added. It could not be read.'],
      [
        'not-a-model',
        'The file was not added. It is not a model file that Oriel can read, or it is damaged.',
      ],
      [
        'split',
        'The file was not added. It is one part of a model that was split into several files.',
      ],
      [
        'not-chat',
        'The file was not added. It is not a model to talk with, but a part of another model or a model for another task.',
      ],
      ['unknown', 'The file was not added. Oriel cannot run this kind of model.'],
      ['too-large', 'The file was not added. The model needs more memory than this computer has.'],
      [
        'space',
        'The file was not added. The disk has too little free space for Oriel’s copy of it.',
      ],
    ])('says by the button why a file was not added: %s', async (reason, said) => {
      const fixture = await renderState(addable());
      mockBridge().answerAddFile({ kind: 'refused', reason });
      const add = addButton(fixture) as HTMLButtonElement;
      add.focus();

      add.click();
      await settled(fixture);

      const refused = host(fixture).querySelector('.add__refused');
      expect(words(refused)).toBe(said);
      // Heard as it appears, and again whenever the button is reached; never a notice that goes away.
      expect(refused?.getAttribute('aria-live')).toBe('polite');
      expect(referenced(add, 'aria-describedby')).toBe(said);
      expect(notice()).toBeUndefined();
      expect(document.activeElement).toBe(add);
      expect(rowIds(fixture)).toEqual([MOCK_MODEL.id]);
    });

    it('keeps the words of a refusal until the next try', async () => {
      const fixture = await renderState(addable());
      mockBridge().answerAddFile({ kind: 'refused', reason: 'split' });
      const add = addButton(fixture) as HTMLButtonElement;
      add.click();
      await settled(fixture);
      const refused = (): string => words(host(fixture).querySelector('.add__refused'));
      expect(refused()).toMatch(/^The file was not added/);

      move(MOCK_MODEL.id, { kind: 'stopped' });
      await settled(fixture);
      expect(refused()).toMatch(/^The file was not added/);

      const answer = holdAddFile();
      add.click();
      await settled(fixture);
      expect(refused()).toBe('');
      expect(add.hasAttribute('aria-describedby')).toBe(false);

      answer({ kind: 'cancelled' });
      await settled(fixture);
      expect(refused()).toBe('');
    });

    it('says so by the button when the main process does not answer', async () => {
      const fixture = await renderState(addable());
      refuse('ai:add-file');

      (addButton(fixture) as HTMLButtonElement).click();
      await settled(fixture);

      expect(words(host(fixture).querySelector('.add__refused'))).toBe(
        'The file was not added. Try again.',
      );
    });

    it('has the place for its words in the page from the start, saying nothing', async () => {
      const fixture = await renderState(addable());

      const refused = host(fixture).querySelector('.add__refused');
      expect(refused).not.toBeNull();
      expect(words(refused)).toBe('');
    });

    describe('on a computer that is offered no model', () => {
      it('lists the first file as a choice, keeps its button and puts focus on the file', async () => {
        const fixture = await renderState(noneOffered(true));
        mockBridge().answerAddFile({ kind: 'added', name: OWN.name, sizeBytes: OWN.sizeBytes });
        const add = addButton(fixture) as HTMLButtonElement;
        add.focus();

        add.click();
        await welcomed(fixture);

        expect(host(fixture).querySelector('.note')).toBeNull();
        expect(radios(fixture).map(radioName)).toEqual(['Chosen by Oriel', OWN.name]);
        // Oriel never picks a file of the person's own, and has nothing else to pick here.
        expect(words(host(fixture).querySelector('.oriel__line'))).toBe(
          'Oriel picks no model by itself on this computer. Choose one for sites to use.',
        );
        // The very button that was pressed: one drawn anew would have dropped the focus the file takes from it.
        expect(addButton(fixture)).toBe(add);
        expect(focused()).toBe(`radio ${OWN.name}`);
        expect(words(region(fixture))).toBe('Copying the file');
      });

      it('says again that no model is offered when the last file leaves, with the same button', async () => {
        const fixture = await renderState({
          models: [{ model: OWN, status: { kind: 'ready' } }],
          chosen: null,
          picked: null,
          active: null,
          canAdd: true,
        });
        const add = addButton(fixture);
        expect(add).toBeDefined();
        expect(host(fixture).querySelector('.note')).toBeNull();

        button(fixture, `Remove ${OWN.name}`).click();
        await settled(fixture);

        expect(rowIds(fixture)).toEqual([]);
        expect(radios(fixture)).toEqual([]);
        expect(words(host(fixture).querySelector('.note'))).toBe(NONE_OFFERED);
        expect(addButton(fixture)).toBe(add);
      });
    });

    describe('once as many files were added as Oriel keeps', () => {
      /** The one model this computer is offered and a file the person added, where no more can be. */
      const full = (): AiState => ({
        ...several([MOCK_MODEL, { kind: 'ready' }], [OWN, { kind: 'ready' }]),
        canAdd: false,
      });

      it('keeps the button, unavailable, says why under it, and asks for nothing', async () => {
        const fixture = await renderState(full());
        const add = addButton(fixture) as HTMLButtonElement;

        expect(add.getAttribute('aria-disabled')).toBe('true');
        // Still a stop of the Tab key: the reason is heard there.
        expect(add.hasAttribute('disabled')).toBe(false);
        expect(words(host(fixture).querySelector('.add__full'))).toBe(FULL);
        expect(referenced(add, 'aria-describedby')).toBe(FULL);

        add.click();
        await settled(fixture);
        expect(sent()).toEqual([]);
        expect(add.getAttribute('aria-disabled')).toBe('true');
      });

      it('says nothing of it where the person added none, or while the switch is off', async () => {
        const none = await renderState(mockAi({ kind: 'ready' }));
        expect(addButton(none)).toBeUndefined();
        expect(host(none).querySelector('.add__full')).toBeNull();
        none.destroy();

        const off = await renderState(full(), { switchedOn: false });
        expect(addButton(off)).toBeUndefined();
        expect(host(off).querySelector('.add__full')).toBeNull();
      });

      it('offers a file again when one of them leaves', async () => {
        const fixture = await renderState(full());
        const add = addButton(fixture) as HTMLButtonElement;

        mockBridge().set('ai', { ...several([MOCK_MODEL, { kind: 'ready' }]), canAdd: true });
        await settled(fixture);

        expect(addButton(fixture)).toBe(add);
        expect(add.getAttribute('aria-disabled')).not.toBe('true');
        expect(host(fixture).querySelector('.add__full')).toBeNull();
        expect(add.hasAttribute('aria-describedby')).toBe(false);
      });

      it('says why beside the words of a file that was refused before', async () => {
        const fixture = await renderState({ ...full(), canAdd: true });
        mockBridge().answerAddFile({ kind: 'refused', reason: 'split' });
        const add = addButton(fixture) as HTMLButtonElement;
        add.click();
        await settled(fixture);

        // Another window added the file that fills the list.
        mockBridge().set('ai', full());
        await settled(fixture);

        expect(referenced(add, 'aria-describedby')).toBe(
          `${FULL} The file was not added. It is one part of a model that was split into several files.`,
        );
      });

      it('keeps the button when a file fills the list, and puts focus on that file', async () => {
        const others = Array.from(
          { length: AI_MAX_ADDED - 1 },
          (_, at): readonly [AiModel, AiStatus] => [
            { ...OWN, id: `own-0000a1b${at}`, name: `model ${at + 1}.gguf` },
            { kind: 'ready' },
          ],
        );
        const fixture = await renderState({
          ...several([MOCK_MODEL, { kind: 'ready' }], ...others),
          canAdd: true,
        });
        mockBridge().answerAddFile({ kind: 'added', name: 'last.gguf', sizeBytes: OWN.sizeBytes });
        const add = addButton(fixture) as HTMLButtonElement;
        add.focus();

        add.click();
        await welcomed(fixture);

        expect(rowIds(fixture)).toHaveLength(AI_MAX_ADDED + 1);
        // A button that left the page here would take the focus with it, and the news of the file with that.
        expect(addButton(fixture)).toBe(add);
        expect(add.getAttribute('aria-disabled')).toBe('true');
        expect(words(host(fixture).querySelector('.add__full'))).toBe(FULL);
        expect(focused()).toBe('radio last.gguf');
        expect(words(region(fixture))).toBe('Copying last.gguf');
      });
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

    it('names the model of each piece of news where more than one is listed', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'absent' }]),
      );
      const said: string[] = [];
      const step = async (status: AiStatus): Promise<void> => {
        move(SMALL.id, status);
        await settled(fixture);
        said.push(words(region(fixture)));
      };

      await step({ kind: 'waiting', receivedBytes: 0 });
      await step({ kind: 'downloading', receivedBytes: 0 });
      await step({ kind: 'partial', receivedBytes: SOME });
      await step({ kind: 'downloading', receivedBytes: SOME });
      await step({ kind: 'failed', reason: 'network', receivedBytes: SOME });
      await step({ kind: 'downloading', receivedBytes: SOME });
      await step({ kind: 'checking' });
      await step({ kind: 'ready' });
      await step({ kind: 'stopped' });
      await step({ kind: 'absent' });

      expect(said).toEqual([
        'Gemma 4 E2B is waiting for another download to finish',
        'Download of Gemma 4 E2B started',
        'Download of Gemma 4 E2B stopped',
        'Download of Gemma 4 E2B continued',
        'Download of Gemma 4 E2B failed. The connection was lost.',
        'Download of Gemma 4 E2B continued',
        'Download of Gemma 4 E2B finished. Checking the file',
        'Gemma 4 E2B is ready',
        'Gemma 4 E2B stopped working.',
        'Gemma 4 E2B removed from this computer',
      ]);
    });

    it('says each change, as sentences, when several models change at once', async () => {
      const fixture = await renderState(
        several(
          [MOCK_MODEL, { kind: 'downloading', receivedBytes: SOME }],
          [SMALL, { kind: 'waiting', receivedBytes: 0 }],
        ),
      );

      mockBridge().set(
        'ai',
        several(
          [MOCK_MODEL, { kind: 'partial', receivedBytes: SOME }],
          [SMALL, { kind: 'downloading', receivedBytes: 0 }],
        ),
      );
      await settled(fixture);

      expect(words(region(fixture))).toBe(
        'Download of Gemma 4 E4B stopped. Download of Gemma 4 E2B started.',
      );
    });

    it('says how the copy of a file the person added goes, and when it leaves', async () => {
      const fixture = await renderState(several([MOCK_MODEL, { kind: 'ready' }]));
      const said: string[] = [];
      const show = async (ai: AiState): Promise<void> => {
        mockBridge().set('ai', ai);
        await settled(fixture);
        said.push(words(region(fixture)));
      };
      const withOwn = (status: AiStatus): AiState =>
        several([MOCK_MODEL, { kind: 'ready' }], [OWN, status]);

      await show(withOwn({ kind: 'copying', receivedBytes: 0 }));
      await show(withOwn({ kind: 'checking' }));
      await show(withOwn({ kind: 'ready' }));
      await show(several([MOCK_MODEL, { kind: 'ready' }]));
      await show(withOwn({ kind: 'copying', receivedBytes: 0 }));
      await show(withOwn({ kind: 'failed', reason: 'space', receivedBytes: 0 }));
      await show(withOwn({ kind: 'copying', receivedBytes: 0 }));
      await show(several([MOCK_MODEL, { kind: 'ready' }]));

      expect(said).toEqual([
        'Copying tinyllama.gguf',
        'Copy of tinyllama.gguf finished. Checking the file',
        'tinyllama.gguf is ready',
        'tinyllama.gguf removed from this computer',
        'Copying tinyllama.gguf',
        'Copy of tinyllama.gguf failed. The disk has too little free space for the copy.',
        'Copying tinyllama.gguf',
        'Copying tinyllama.gguf stopped',
      ]);
    });

    it('says that Oriel’s copy of a file the person added is gone, and nothing of a file that could not run', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [OWN, { kind: 'ready' }]),
      );

      move(OWN.id, { kind: 'absent' });
      await settled(fixture);
      expect(words(region(fixture))).toBe('Oriel’s copy of tinyllama.gguf is gone or was changed');
      expect(statusLine(fixture, OWN.id)).toBe(COPY_GONE);

      // What runs the models could not run, and can again: that the copy is gone is no news of this moment.
      move(OWN.id, { kind: 'unusable' });
      await settled(fixture);
      const said = words(region(fixture));
      move(OWN.id, { kind: 'absent' });
      await settled(fixture);
      expect(words(region(fixture))).toBe(said);
    });

    it('says nothing of a model that Oriel no longer offers', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'absent' }]),
      );

      mockBridge().set('ai', several([MOCK_MODEL, { kind: 'ready' }]));
      await settled(fixture);

      expect(rowIds(fixture)).toEqual([MOCK_MODEL.id]);
      expect(words(region(fixture))).toBe('');
    });

    it('says that a file is being copied, without its name where it is the only model listed', async () => {
      const fixture = await render({ kind: 'absent' });

      publish({ kind: 'copying', receivedBytes: 0 });
      await settled(fixture);

      expect(words(region(fixture))).toBe('Copying the file');
    });

    it('says nothing when the person chooses a model, or when the model in use changes', async () => {
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'ready' }]),
      );

      radio(fixture, 'Gemma 4 E2B').click();
      await settled(fixture);
      mockBridge().set('ai', { ...mockBridge().slice('ai'), chosen: SMALL.id, active: SMALL.id });
      await settled(fixture);

      expect(words(region(fixture))).toBe('');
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

    it('stays with its model when another model has buttons', async () => {
      const fixture = await renderState(
        several(
          [MOCK_MODEL, { kind: 'downloading', receivedBytes: SOME }],
          [SMALL, { kind: 'absent' }],
        ),
      );
      button(fixture, 'Cancel Gemma 4 E4B').focus();

      move(MOCK_MODEL.id, { kind: 'checking' });
      await settled(fixture);

      expect(focused()).toBe('radio Gemma 4 E4B');
    });

    it('waits on the model’s radio button while no button is left, and stays there when one comes back', async () => {
      const fixture = await render({ kind: 'downloading', receivedBytes: SOME });
      button(fixture, 'Cancel').focus();

      publish({ kind: 'checking' });
      await settled(fixture);
      expect(document.activeElement).toBe(radio(fixture, 'Gemma 4 E4B'));
      // Waiting there chooses nothing.
      expect(checked(fixture)).toEqual(['Chosen by Oriel']);

      publish({ kind: 'ready' });
      await settled(fixture);
      expect(document.activeElement).toBe(radio(fixture, 'Gemma 4 E4B'));
    });

    it('waits on the model’s heading with the switch off', async () => {
      const fixture = await render(
        { kind: 'downloading', receivedBytes: SOME },
        { switchedOn: false },
      );
      button(fixture, 'Cancel').focus();

      publish({ kind: 'checking' });
      await settled(fixture);
      expect(document.activeElement).toBe(modelName(fixture));
      expect(modelName(fixture)?.getAttribute('tabindex')).toBe('-1');

      publish({ kind: 'ready' });
      await settled(fixture);
      expect(document.activeElement).toBe(modelName(fixture));
    });

    it('goes to the model before when a file the person added leaves the list', async () => {
      const fixture = await renderState(
        several(
          [MOCK_MODEL, { kind: 'ready' }],
          [SMALL, { kind: 'partial', receivedBytes: SOME }],
          [OWN, { kind: 'ready' }],
        ),
      );

      button(fixture, `Remove ${OWN.name}`).focus();
      button(fixture, `Remove ${OWN.name}`).click();
      await settled(fixture);

      expect(rowIds(fixture)).toEqual([MOCK_MODEL.id, SMALL.id]);
      expect(focused()).toBe('Remove Gemma 4 E2B');
    });

    it('goes to the next model when one leaves from the middle of the list', async () => {
      const second: AiModel = { ...OWN, id: 'own-0000c3d4', name: 'phi.gguf' };
      const fixture = await renderState(
        several(
          [MOCK_MODEL, { kind: 'ready' }],
          [OWN, { kind: 'copying', receivedBytes: 0 }],
          [second, { kind: 'copying', receivedBytes: 0 }],
        ),
      );

      button(fixture, `Cancel ${OWN.name}`).focus();
      button(fixture, `Cancel ${OWN.name}`).click();
      await settled(fixture);

      expect(focused()).toBe('Cancel phi.gguf');
    });

    it('goes to what the page gives when the last model leaves with it', async () => {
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

    it('goes to what the page gives when the last file the person added leaves a computer that is offered no model', async () => {
      const heading = document.createElement('h2');
      heading.tabIndex = -1;
      heading.textContent = 'On-device AI';
      document.body.append(heading);
      try {
        const fixture = await renderState(
          {
            models: [{ model: OWN, status: { kind: 'ready' } }],
            chosen: null,
            picked: null,
            active: null,
            canAdd: true,
          },
          { otherwise: heading },
        );

        button(fixture, `Remove ${OWN.name}`).focus();
        button(fixture, `Remove ${OWN.name}`).click();
        await settled(fixture);

        expect(words(host(fixture).querySelector('.note'))).toBe(NONE_OFFERED);
        expect(document.activeElement).toBe(heading);
      } finally {
        heading.remove();
      }
    });

    it('stays on the radio button the person chose, whatever the choice changes', async () => {
      mockBridge().set('settings', { ...mockBridge().slice('settings'), onDeviceAi: true });
      const fixture = await renderState(
        several([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'absent' }]),
      );
      const small = radio(fixture, 'Gemma 4 E2B');
      small.focus();

      small.click();
      await settled(fixture);
      // The page saves the choice, and the main process makes the model the one in use.
      await mockBridge().invoke('settings:set', { aiModel: SMALL.id });
      await settled(fixture);

      expect(words(row(fixture, SMALL.id)?.querySelector('.entry__waiting'))).toBe(
        'Sites cannot use on-device AI until this model is ready.',
      );
      expect(document.activeElement).toBe(small);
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
