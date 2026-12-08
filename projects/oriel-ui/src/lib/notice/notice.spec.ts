import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { MatSnackBar, MatSnackBarDismiss, MatSnackBarRef } from '@angular/material/snack-bar';
import { OriNoticeData } from '../models';
import { provideOriel } from '../provide-oriel';
import { OriNotice } from './notice';

/** The page the notice shows over, with somewhere to have focus before it. */
@Component({ template: '<button type="button">Elsewhere</button>' })
class Page {}

interface Shown {
  readonly fixture: ComponentFixture<Page>;
  readonly ref: MatSnackBarRef<OriNotice>;
  /** How the notice was dismissed, once it has been. */
  readonly dismissed: MatSnackBarDismiss[];
  readonly actions: number[];
  readonly settle: () => Promise<void>;
  readonly label: () => string | null;
  readonly buttons: () => HTMLButtonElement[];
  readonly button: (name: string) => HTMLButtonElement;
  readonly elsewhere: () => HTMLButtonElement;
}

async function show(data: OriNoticeData): Promise<Shown> {
  // The snack bar's entrance and exit wait for animation events, and jsdom sends none.
  TestBed.configureTestingModule({
    providers: [provideOriel(), { provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } }],
  });
  const fixture = TestBed.createComponent(Page);
  const ref = TestBed.inject(MatSnackBar).openFromComponent<OriNotice, OriNoticeData>(OriNotice, { data });
  const dismissed: MatSnackBarDismiss[] = [];
  const actions: number[] = [];
  ref.afterDismissed().subscribe((how) => dismissed.push(how));
  ref.onAction().subscribe(() => actions.push(1));
  const settle = async () => {
    await fixture.whenStable();
    await new Promise<void>((resolve) => setTimeout(resolve));
    await fixture.whenStable();
  };
  await settle();
  const notice = () => document.querySelector<HTMLElement>('ori-notice');
  const buttons = () => [...(notice()?.querySelectorAll('button') ?? [])];
  return {
    fixture,
    ref,
    dismissed,
    actions,
    settle,
    label: () => notice()?.querySelector('[matSnackBarLabel]')?.textContent?.trim() ?? null,
    buttons,
    button: (name) => buttons().find((each) => each.textContent?.trim() === name)!,
    elsewhere: () => (fixture.nativeElement as HTMLElement).querySelector('button')!,
  };
}

const UNDO: OriNoticeData = { message: 'Closed “Tide times, Hout Bay”', action: 'Undo' };

describe('OriNotice', () => {
  afterEach(() => TestBed.inject(MatSnackBar).dismiss());

  it('says its message in Material’s snack bar, which announces it politely', async () => {
    const { label } = await show({ message: 'Pop-up blocked' });

    expect(label()).toBe('Pop-up blocked');
    expect(document.querySelector('mat-snack-bar-container [aria-live="polite"]')).not.toBeNull();
  });

  it('has "Dismiss" in words, and its action before it when it has one', async () => {
    const plain = await show({ message: 'Pop-up blocked' });
    const names = () => plain.buttons().map((each) => each.textContent?.trim());
    expect(names()).toEqual(['Dismiss']);
    // Words, not an icon: there is no tooltip to read a name from.
    expect(plain.button('Dismiss').hasAttribute('aria-label')).toBe(false);
    TestBed.inject(MatSnackBar).dismiss();
    await plain.settle();

    TestBed.resetTestingModule();
    const withAction = await show(UNDO);
    expect(withAction.buttons().map((each) => each.textContent?.trim())).toEqual(['Undo', 'Dismiss']);
    expect(withAction.buttons().every((each) => each.type === 'button')).toBe(true);
  });

  it('is dismissed with its action when the action is taken', async () => {
    const { button, dismissed, actions, settle } = await show(UNDO);

    button('Undo').click();
    await settle();

    expect(actions).toEqual([1]);
    expect(dismissed).toEqual([{ dismissedByAction: true }]);
    expect(document.querySelector('ori-notice')).toBeNull();
  });

  it('is dismissed without its action on "Dismiss"', async () => {
    const { button, dismissed, actions, settle } = await show(UNDO);

    button('Dismiss').click();
    await settle();

    expect(actions).toEqual([]);
    expect(dismissed).toEqual([{ dismissedByAction: false }]);
    expect(document.querySelector('ori-notice')).toBeNull();
  });

  it('is dismissed without its action on Escape while focus is in it', async () => {
    const { button, dismissed, actions, settle } = await show(UNDO);
    button('Undo').focus();

    button('Undo').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();

    expect(actions).toEqual([]);
    expect(dismissed).toEqual([{ dismissedByAction: false }]);
  });

  describe('focus that is in it as the person deals with it', () => {
    it('goes back to where it came from on "Dismiss"', async () => {
      const { button, elsewhere, settle } = await show(UNDO);
      elsewhere().focus();
      button('Dismiss').focus();

      button('Dismiss').click();
      // Before the notice leaves, not after: focus is never on a button that is going.
      expect(document.activeElement).toBe(elsewhere());
      await settle();
      expect(document.activeElement).toBe(elsewhere());
    });

    it('goes back before the action is heard of, so what the action focuses keeps it', async () => {
      const { ref, button, elsewhere } = await show(UNDO);
      const seen: (Element | null)[] = [];
      ref.onAction().subscribe(() => seen.push(document.activeElement));
      elsewhere().focus();
      button('Undo').focus();

      button('Undo').click();

      expect(seen).toEqual([elsewhere()]);
    });

    it('goes back on Escape', async () => {
      const { button, elsewhere } = await show(UNDO);
      elsewhere().focus();
      button('Dismiss').focus();

      button('Dismiss').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

      expect(document.activeElement).toBe(elsewhere());
    });

    it('is let go when where it came from has gone', async () => {
      const { button, elsewhere } = await show(UNDO);
      elsewhere().focus();
      button('Dismiss').focus();
      elsewhere().remove();

      button('Dismiss').click();

      expect(document.activeElement).toBe(document.body);
    });

    it('is left alone when it is not in the notice', async () => {
      const { button, elsewhere } = await show(UNDO);
      elsewhere().focus();

      button('Dismiss').click();

      expect(document.activeElement).toBe(elsewhere());
    });
  });
});
