import { Dir } from '@angular/cdk/bidi';
import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { PermissionChoiceValue } from '../../shared/permission-choices';
import { PermissionChoice } from './permission-choice';

/** The choice for one permission, where a new value takes effect at once: every value it gives out is kept. */
@Component({
  imports: [Dir, PermissionChoice],
  template: `
    <div [dir]="direction()">
      <ori-permission-choice label="Camera" [value]="value()" (valueChange)="take($event)" />
    </div>
  `,
})
class Row {
  readonly direction = signal<'ltr' | 'rtl'>('ltr');
  readonly value = signal<PermissionChoiceValue>('block');
  readonly given: PermissionChoiceValue[] = [];

  take(value: PermissionChoiceValue): void {
    this.given.push(value);
    this.value.set(value);
  }
}

type Shown = ComponentFixture<Row>;

const KEY_CODES = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 } as const;
type Arrow = keyof typeof KEY_CODES;

async function render(
  value: PermissionChoiceValue,
  direction: 'ltr' | 'rtl' = 'ltr',
): Promise<Shown> {
  const fixture = TestBed.createComponent(Row);
  fixture.componentInstance.value.set(value);
  fixture.componentInstance.direction.set(direction);
  await fixture.whenStable();
  return fixture;
}

const radios = (fixture: Shown): HTMLElement[] => [
  ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('[role="radio"]'),
];

const chosen = (fixture: Shown): string | undefined =>
  radios(fixture)
    .find((radio) => radio.getAttribute('aria-checked') === 'true')
    ?.textContent?.trim();

/** Presses arrow keys one after another, each on the choice that has the focus, as a keyboard does. */
async function press(
  fixture: Shown,
  keys: readonly Arrow[],
  held: KeyboardEventInit = {},
): Promise<KeyboardEvent[]> {
  const events: KeyboardEvent[] = [];
  if (!radios(fixture).includes(document.activeElement as HTMLElement)) {
    radios(fixture)
      .find((radio) => radio.getAttribute('aria-checked') === 'true')
      ?.focus();
  }
  for (const key of keys) {
    const event = new KeyboardEvent('keydown', {
      key,
      keyCode: KEY_CODES[key],
      bubbles: true,
      cancelable: true,
      ...held,
    });
    document.activeElement?.dispatchEvent(event);
    events.push(event);
    await fixture.whenStable();
  }
  return events;
}

describe('PermissionChoice', () => {
  it('is a radio group named by its permission, with "Ask" between the two answers', async () => {
    const fixture = await render('block');
    const group = (fixture.nativeElement as HTMLElement).querySelector('[role="radiogroup"]');

    expect(group?.getAttribute('aria-label')).toBe('Camera');
    expect(radios(fixture).map((radio) => radio.textContent?.trim())).toEqual([
      'Allow',
      'Ask',
      'Block',
    ]);
    expect(chosen(fixture)).toBe('Block');
  });

  it('gives out the choice that is clicked', async () => {
    const fixture = await render('block');

    radios(fixture)[0]?.click();
    await fixture.whenStable();

    expect(fixture.componentInstance.given).toEqual(['allow']);
  });

  it.each([
    ['Arrow right', 'ArrowRight'],
    ['Arrow down', 'ArrowDown'],
  ] as const)('stays on "Block" when %s would go round to "Allow"', async (_name, key) => {
    const fixture = await render('block');

    const [event] = await press(fixture, [key, key, key]);

    expect(fixture.componentInstance.given).toEqual([]);
    expect(chosen(fixture)).toBe('Block');
    // The key is spent: what is behind the choices does not scroll.
    expect(event?.defaultPrevented).toBe(true);
  });

  it.each([
    ['Arrow left', 'ArrowLeft'],
    ['Arrow up', 'ArrowUp'],
  ] as const)('stays on "Allow" when %s would go round to "Block"', async (_name, key) => {
    const fixture = await render('allow');

    await press(fixture, [key, key]);

    expect(fixture.componentInstance.given).toEqual([]);
    expect(chosen(fixture)).toBe('Allow');
  });

  it('goes from "Block" to "Ask" without passing "Allow"', async () => {
    const fixture = await render('block');

    await press(fixture, ['ArrowLeft']);

    expect(fixture.componentInstance.given).toEqual(['ask']);
    expect(document.activeElement?.textContent?.trim()).toBe('Ask');
  });

  it('goes from "Allow" to "Block" by way of "Ask", and no further', async () => {
    const fixture = await render('allow');

    await press(fixture, ['ArrowRight', 'ArrowRight', 'ArrowRight']);

    expect(fixture.componentInstance.given).toEqual(['ask', 'block']);
    expect(chosen(fixture)).toBe('Block');
  });

  it('allows only when a key lands on "Allow"', async () => {
    const fixture = await render('block');

    await press(fixture, ['ArrowUp', 'ArrowUp', 'ArrowUp']);

    expect(fixture.componentInstance.given).toEqual(['ask', 'allow']);
  });

  it('keeps its ends where text runs from right to left', async () => {
    const fixture = await render('block', 'rtl');

    // "Block" is the last choice: there the left arrow is the one that goes on, and it has nowhere to go.
    await press(fixture, ['ArrowLeft', 'ArrowLeft']);
    expect(fixture.componentInstance.given).toEqual([]);

    await press(fixture, ['ArrowRight', 'ArrowRight', 'ArrowRight']);
    expect(fixture.componentInstance.given).toEqual(['ask', 'allow']);
    expect(chosen(fixture)).toBe('Allow');
  });

  it('leaves an arrow key held with a modifier alone, as Material does', async () => {
    const fixture = await render('block');

    const [event] = await press(fixture, ['ArrowRight'], { shiftKey: true });

    expect(event?.defaultPrevented).toBe(false);
    expect(fixture.componentInstance.given).toEqual([]);
  });
});
