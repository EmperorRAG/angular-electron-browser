import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { mockBridge } from '../../../testing/mock';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { createMockBridge, type MockBridge } from '../../mock/mock-bridge';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { Dialogs } from './dialogs';

/** The window, as far as these dialogs need it: something that has focus when the command comes. */
@Component({
  imports: [Dialogs],
  template: `
    <button id="opener" type="button">Oriel menu</button>
    <ori-dialogs />
  `,
})
class Shell {}

type Shown = ComponentFixture<Shell>;

/** Lets the mock main process answer, and the UI draw what follows from the answer, a few turns over. */
async function settle(fixture: Shown): Promise<void> {
  for (let turn = 0; turn < 3; turn++) {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
  }
}

async function render(): Promise<Shown> {
  // Material's dialog then opens and closes at once: there is no animation to wait out.
  TestBed.configureTestingModule({
    providers: [{ provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } }],
  });
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(Shell);
  await fixture.whenStable();
  return fixture;
}

/** The command, as its shortcut and the menu send it. */
async function clearBrowsingData(fixture: Shown): Promise<void> {
  await mockBridge().invoke('command:run', { id: 'data.clear' });
  await settle(fixture);
}

const dialogs = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>('mat-dialog-container'),
];

function dialog(): HTMLElement {
  const [open] = dialogs();
  if (!open) {
    throw new Error('No dialog is open');
  }
  return open;
}

function button(name: string): HTMLButtonElement {
  const found = [...dialog().querySelectorAll('button')].find(
    (each) => each.textContent?.trim() === name,
  );
  if (!found) {
    throw new Error(`The dialog has no button named ${name}`);
  }
  return found;
}

function checkbox(name: string): HTMLInputElement {
  const found = [...dialog().querySelectorAll('mat-checkbox')].find(
    (each) => each.textContent?.trim() === name,
  );
  const input = found?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!input) {
    throw new Error(`The dialog has no checkbox named ${name}`);
  }
  return input;
}

const cleared = (): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === 'data:clear')
    .map((call) => call.arg);

describe('Dialogs', () => {
  describe('Clear browsing data', () => {
    it('opens on its command as a modal dialog named by its title, and takes focus', async () => {
      const fixture = await render();
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('#opener')?.focus();

      await clearBrowsingData(fixture);

      const open = dialog();
      const title = document.getElementById(open.getAttribute('aria-labelledby') ?? '');
      expect(open.getAttribute('role')).toBe('dialog');
      expect(title?.textContent?.trim()).toBe('Clear browsing data');
      // Modal: the rest of the window is out of reach of assistive technology, and a backdrop covers it.
      expect((fixture.nativeElement as HTMLElement).getAttribute('aria-hidden')).toBe('true');
      expect(document.querySelector('.cdk-overlay-backdrop')).not.toBeNull();
      expect(open.contains(document.activeElement)).toBe(true);
    });

    it('does not open a second time while it is open', async () => {
      const fixture = await render();

      await clearBrowsingData(fixture);
      await clearBrowsingData(fixture);

      expect(dialogs()).toHaveLength(1);
    });

    it('clears what was chosen, says so and gives focus back', async () => {
      const fixture = await render();
      const opener = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('#opener');
      opener?.focus();
      await clearBrowsingData(fixture);

      checkbox('Download history').click();
      checkbox('Cached images and files').click();
      await fixture.whenStable();
      button('Clear data').click();
      await settle(fixture);

      expect(cleared()).toEqual([
        { range: 'hour', history: true, cookies: true, cache: false, downloads: true },
      ]);
      expect(TestBed.inject(Notifier).current()).toEqual({ message: 'Browsing data cleared' });
      expect(dialogs()).toHaveLength(0);
      expect(document.activeElement).toBe(opener);
    });

    it('clears nothing on "Cancel"', async () => {
      const fixture = await render();
      await clearBrowsingData(fixture);

      button('Cancel').click();
      await settle(fixture);

      expect(dialogs()).toHaveLength(0);
      expect(cleared()).toEqual([]);
      expect(TestBed.inject(Notifier).current()).toBeNull();
    });

    it('clears nothing on Escape', async () => {
      const fixture = await render();
      await clearBrowsingData(fixture);

      // The CDK reads the key's code, which a real key press always carries.
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }),
      );
      await settle(fixture);

      expect(dialogs()).toHaveLength(0);
      expect(cleared()).toEqual([]);
      expect(TestBed.inject(Notifier).current()).toBeNull();
    });

    it('opens again after it was closed', async () => {
      const fixture = await render();
      await clearBrowsingData(fixture);
      button('Cancel').click();
      await settle(fixture);

      await clearBrowsingData(fixture);

      expect(dialogs()).toHaveLength(1);
    });

    describe('when the main process could not clear', () => {
      /** The mock, except that clearing fails as it would on a disk that cannot be written to. */
      function refuseToClear(): () => number {
        const mock = createMockBridge();
        let attempts = 0;
        const refusing: MockBridge = {
          ...mock,
          invoke: (channel, ...args) => {
            if (channel === 'data:clear') {
              attempts++;
              return Promise.reject(new Error('The disk cannot be written to.'));
            }
            return mock.invoke(channel, ...args);
          },
        };
        TestBed.overrideProvider(ORIEL_BRIDGE, { useValue: refusing });
        return () => attempts;
      }

      it('says so, without saying which kind when several were asked for, and tries again when asked', async () => {
        const attempts = refuseToClear();
        const fixture = await render();
        await clearBrowsingData(fixture);

        button('Clear data').click();
        await settle(fixture);

        const notifier = TestBed.inject(Notifier);
        expect(attempts()).toBe(1);
        expect(notifier.current()?.message).toBe('Some browsing data could not be cleared');
        expect(notifier.current()?.action?.label).toBe('Try again');

        notifier.current()?.action?.run();
        await settle(fixture);
        expect(attempts()).toBe(2);
      });

      it('names the kind when only one was asked for', async () => {
        refuseToClear();
        const fixture = await render();
        await clearBrowsingData(fixture);

        checkbox('Cookies and site data').click();
        checkbox('Cached images and files').click();
        await fixture.whenStable();
        button('Clear data').click();
        await settle(fixture);

        expect(TestBed.inject(Notifier).current()?.message).toBe(
          'Browsing history could not be cleared',
        );
      });
    });
  });
});
