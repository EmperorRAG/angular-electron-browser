import { TestBed } from '@angular/core/testing';
import type { ControlHolder, ControlState, InvokeChannel } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { PageLanding } from '../../focus/page-landing';
import { BrowserState } from '../../state/browser-state';
import { ControlBand } from './control-band';

const CLAUDE: ControlHolder = { extensionId: 'claude', name: 'Claude' };
const HELPER: ControlHolder = { extensionId: 'helper', name: 'Helper' };

/** The band over the mock's first tab (mock-1), with a second tab (mock-2) to switch to. */
async function render() {
  await TestBed.inject(BrowserState).load();
  const bridge = mockBridge();
  const other = await bridge.invoke('tab:new', { url: 'https://tides.example/', background: true });
  const fixture = TestBed.createComponent(ControlBand);
  await fixture.whenStable();
  const band = fixture.nativeElement as HTMLElement;

  return {
    bridge,
    band,
    other,
    stable: () => fixture.whenStable(),
    /** Says what main says of the window's control, as main publishes it. */
    async control(control: Partial<ControlState>) {
      bridge.set('window', {
        ...bridge.slice('window'),
        control: { tabs: {}, window: null, stopped: [], ...control },
      });
      await fixture.whenStable();
    },
    sentences: () =>
      [...band.querySelectorAll('.control-band__sentence')].map((each) => each.textContent?.trim()),
    buttons: () => [...band.querySelectorAll('button')] as HTMLButtonElement[],
    live: () => band.querySelector('[aria-live]') as HTMLElement | null,
    sent: (channel: InvokeChannel) =>
      bridge.calls.filter((call) => call.channel === channel).map((call) => call.arg),
  };
}

/** The next turn of the event loop: the mock answers a request one turn later, as over IPC. */
const turn = () => new Promise((resolve) => setTimeout(resolve));

describe('ControlBand', () => {
  it('takes no room and is no region while nothing is controlled, with its live region there and empty', async () => {
    const { band, live, buttons } = await render();
    expect(band.getAttribute('role')).toBeNull();
    expect(band.getAttribute('aria-label')).toBeNull();
    expect(band.hasAttribute('data-ori-pane')).toBe(false);
    expect(band.classList.contains('control-band--shown')).toBe(false);
    expect(buttons()).toEqual([]);
    expect(live()).not.toBeNull();
    expect(live()?.getAttribute('aria-live')).toBe('polite');
    expect(live()?.getAttribute('aria-atomic')).toBe('true');
    expect(live()?.textContent?.trim()).toBe('');
  });

  it('says that the tab on show is controlled, with Stop', async () => {
    const { band, control, sentences, buttons, live } = await render();
    await control({ tabs: { 'mock-1': { holder: CLAUDE, how: 'opened', acting: false } } });

    expect(band.getAttribute('role')).toBe('region');
    expect(band.getAttribute('aria-label')).toBe('Extension control');
    expect(band.getAttribute('data-ori-pane')).toBe('control');
    expect(sentences()).toEqual(['Claude is controlling this tab.']);
    expect(buttons().map((button) => button.textContent?.trim())).toEqual(['Stop']);
    expect(live()?.textContent?.trim()).toBe('Claude is controlling this tab.');
  });

  it('says that the person handed the tab over, with Take back', async () => {
    const { control, sentences, buttons } = await render();
    await control({ tabs: { 'mock-1': { holder: CLAUDE, how: 'handed', acting: true } } });
    expect(sentences()).toEqual(['You let Claude use this tab.']);
    expect(buttons().map((button) => button.textContent?.trim())).toEqual(['Take back']);
  });

  it('says that the window is controlled, with Stop', async () => {
    const { control, sentences, buttons } = await render();
    await control({ window: CLAUDE });
    expect(sentences()).toEqual(['Claude is controlling this window.']);
    expect(buttons().map((button) => button.textContent?.trim())).toEqual(['Stop']);
  });

  it('has two rows for the window and a tab of another extension, each Stop described by its row', async () => {
    const { control, sentences, buttons } = await render();
    await control({
      window: CLAUDE,
      tabs: { 'mock-1': { holder: HELPER, how: 'opened', acting: false } },
    });
    expect(sentences()).toEqual([
      'Claude is controlling this window.',
      'Helper is controlling this tab.',
    ]);
    const [first, second] = buttons();
    expect([first?.textContent?.trim(), second?.textContent?.trim()]).toEqual(['Stop', 'Stop']);
    const described = (button: HTMLButtonElement | undefined) =>
      document.getElementById(button?.getAttribute('aria-describedby') ?? '')?.textContent?.trim();
    expect(described(first)).toBe('Claude is controlling this window.');
    expect(described(second)).toBe('Helper is controlling this tab.');
  });

  it('has the window’s Stop and the handed tab’s Take back for one extension', async () => {
    const { control, sentences, buttons } = await render();
    await control({
      window: CLAUDE,
      tabs: { 'mock-1': { holder: CLAUDE, how: 'handed', acting: false } },
    });
    expect(sentences()).toEqual([
      'Claude is controlling this window.',
      'You let Claude use this tab.',
    ]);
    expect(buttons().map((button) => button.textContent?.trim())).toEqual(['Stop', 'Take back']);
  });

  it('sends Stop for the row’s extension, and Take back for the tab', async () => {
    const { control, buttons, sent, stable } = await render();
    await control({
      window: HELPER,
      tabs: { 'mock-1': { holder: CLAUDE, how: 'handed', acting: false } },
    });

    buttons()[1]?.click();
    expect(sent('control:take-back')).toEqual([{ tabId: 'mock-1' }]);
    buttons()[0]?.click();
    expect(sent('control:stop')).toEqual([{ extensionId: 'helper' }]);

    // Main's answer takes the rows away.
    await turn();
    await stable();
    expect(buttons()).toEqual([]);
  });

  it('shows a name with markup as text', async () => {
    const { band, control, sentences } = await render();
    await control({ window: { extensionId: 'odd', name: '<b>x</b>' } });
    expect(sentences()).toEqual(['<b>x</b> is controlling this window.']);
    expect(band.querySelector('b')).toBeNull();
  });

  it('sends the keyboard into a web page when the row whose button had it goes', async () => {
    const { bridge, control, buttons, sent, stable, other } = await render();
    await bridge.invoke('tab:activate', { id: other });
    await control({ tabs: { [other]: { holder: CLAUDE, how: 'opened', acting: false } } });
    buttons()[0]?.focus();
    expect(document.activeElement).toBe(buttons()[0]);

    await control({});
    await stable();

    expect(buttons()).toEqual([]);
    expect(sent('focus:page')).toEqual([undefined]);
  });

  it('has the page of Oriel’s that shows take the keyboard when the row whose button had it goes', async () => {
    const { control, buttons, sent, stable } = await render();
    await control({ tabs: { 'mock-1': { holder: CLAUDE, how: 'handed', acting: false } } });
    buttons()[0]?.focus();

    await control({});
    await stable();

    expect(buttons()).toEqual([]);
    expect(sent('focus:page')).toEqual([]);
    expect(TestBed.inject(PageLanding).owed()).toBe('mock-1');
  });

  it('leaves the keyboard where it is when the band did not have it', async () => {
    const { control, buttons, sent, stable } = await render();
    await control({ tabs: { 'mock-1': { holder: CLAUDE, how: 'opened', acting: false } } });
    const elsewhere = document.body.appendChild(document.createElement('button'));
    elsewhere.focus();

    await control({});
    await stable();

    expect(buttons()).toEqual([]);
    expect(sent('focus:page')).toEqual([]);
    expect(TestBed.inject(PageLanding).owed()).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it('keeps the keyboard on a row that stays', async () => {
    const { control, buttons, sent, stable } = await render();
    await control({
      window: CLAUDE,
      tabs: { 'mock-1': { holder: HELPER, how: 'opened', acting: false } },
    });
    const windowStop = buttons()[0];
    windowStop?.focus();

    await control({ window: CLAUDE });
    await stable();

    expect(buttons()).toEqual([windowStop]);
    expect(document.activeElement).toBe(windowStop);
    expect(sent('focus:page')).toEqual([]);
  });

  it('follows the tab on show', async () => {
    const { bridge, control, sentences, other, stable } = await render();
    await control({ tabs: { [other]: { holder: CLAUDE, how: 'opened', acting: false } } });
    expect(sentences()).toEqual([]);

    await bridge.invoke('tab:activate', { id: other });
    await stable();
    expect(sentences()).toEqual(['Claude is controlling this tab.']);

    await bridge.invoke('tab:activate', { id: 'mock-1' });
    await stable();
    expect(sentences()).toEqual([]);
  });
});
