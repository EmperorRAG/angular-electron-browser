import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { Confirm, type ConfirmRequest } from './confirm';

/** Something in the window that has focus when the question is asked. */
@Component({ template: `<button id="opener" type="button">Remove</button>` })
class Opener {}

const REMOVE: ConfirmRequest = {
  title: 'Remove this folder?',
  message: 'The 4 bookmarks in it are removed too.',
  confirm: 'Remove',
  destructive: true,
};
const OPEN_ALL: ConfirmRequest = {
  title: 'Open all 12 bookmarks?',
  message: 'Each one opens in a tab of its own.',
  confirm: 'Open all',
};

type Shown = ComponentFixture<Opener>;

/** Lets the dialog open or close, and what follows from it be drawn, a few turns over. */
async function settle(fixture: Shown): Promise<void> {
  for (let turn = 0; turn < 3; turn++) {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
  }
}

/** Asks, with focus on the opener, and waits until the dialog is open. */
async function ask(request: ConfirmRequest) {
  // Material's dialog then opens and closes at once: there is no animation to wait out.
  TestBed.configureTestingModule({
    providers: [{ provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } }],
  });
  const fixture = TestBed.createComponent(Opener);
  await fixture.whenStable();
  const opener = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('#opener');
  opener?.focus();
  const answer = TestBed.inject(Confirm).ask(request);
  await settle(fixture);
  return { fixture, opener, answer };
}

function dialog(): HTMLElement {
  const open = document.querySelector<HTMLElement>('mat-dialog-container');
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

const textOf = (id: string | null): string =>
  document.getElementById(id ?? '')?.textContent?.trim() ?? '';

describe('Confirm', () => {
  it('asks in a modal alert dialog, named by the question and described by what will happen', async () => {
    const { fixture } = await ask(REMOVE);
    const open = dialog();

    expect(open.getAttribute('role')).toBe('alertdialog');
    expect(open.getAttribute('aria-modal')).toBe('true');
    expect(textOf(open.getAttribute('aria-labelledby'))).toBe('Remove this folder?');
    expect(document.getElementById(open.getAttribute('aria-labelledby') ?? '')?.tagName).toBe('H2');
    expect(textOf(open.getAttribute('aria-describedby'))).toBe(
      'The 4 bookmarks in it are removed too.',
    );
    expect([...open.querySelectorAll('button')].map((each) => each.textContent?.trim())).toEqual([
      'Cancel',
      'Remove',
    ]);
    expect((fixture.nativeElement as HTMLElement).getAttribute('aria-hidden')).toBe('true');
  });

  it('answers true for the button that goes ahead, and gives focus back', async () => {
    const { fixture, opener, answer } = await ask(REMOVE);

    button('Remove').click();
    await settle(fixture);

    await expect(answer).resolves.toBe(true);
    expect(document.querySelector('mat-dialog-container')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('answers false for "Cancel"', async () => {
    const { fixture, answer } = await ask(REMOVE);

    button('Cancel').click();
    await settle(fixture);

    await expect(answer).resolves.toBe(false);
  });

  it('answers false for Escape', async () => {
    const { fixture, answer } = await ask(REMOVE);

    // The CDK reads the key's code, which a real key press always carries.
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }),
    );
    await settle(fixture);

    await expect(answer).resolves.toBe(false);
    expect(document.querySelector('mat-dialog-container')).toBeNull();
  });

  it('answers false for a press outside the dialog', async () => {
    const { fixture, answer } = await ask(OPEN_ALL);

    document.querySelector<HTMLElement>('.cdk-overlay-backdrop')?.click();
    await settle(fixture);

    await expect(answer).resolves.toBe(false);
    expect(document.querySelector('mat-dialog-container')).toBeNull();
  });

  it('starts on "Cancel" when going ahead cannot be undone', async () => {
    await ask(REMOVE);

    expect(document.activeElement).toBe(button('Cancel'));
  });

  it('starts on the button that goes ahead otherwise', async () => {
    await ask(OPEN_ALL);

    expect(document.activeElement).toBe(button('Open all'));
  });

  it('gives each question a description of its own', async () => {
    const { fixture } = await ask(REMOVE);
    const first = dialog().getAttribute('aria-describedby');
    button('Cancel').click();
    await settle(fixture);

    void TestBed.inject(Confirm).ask(OPEN_ALL);
    await settle(fixture);

    expect(dialog().getAttribute('aria-describedby')).not.toBe(first);
    expect(textOf(dialog().getAttribute('aria-describedby'))).toBe(
      'Each one opens in a tab of its own.',
    );
  });
});
