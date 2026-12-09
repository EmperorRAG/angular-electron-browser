import { TestKey } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { MatOption, MatSelect, type MatSelectChange } from '@angular/material/select';
import { MatSelectHarness } from '@angular/material/select/testing';
import { OriOpensToChoose } from './opens-to-choose';

const OPTIONS = ['Allow', 'Ask', 'Block'] as const;

/** A list whose value takes effect at once: every value it gives out is kept, in order. */
@Component({
  imports: [MatSelect, MatOption, OriOpensToChoose],
  template: `
    <mat-select
      oriOpensToChoose
      aria-label="Camera"
      [value]="value()"
      [disabled]="disabled()"
      (selectionChange)="take($event)"
    >
      @for (option of options; track option) {
        <mat-option [value]="option">{{ option }}</mat-option>
      }
    </mat-select>
  `,
})
class Guarded {
  readonly options = OPTIONS;
  readonly value = signal<string>('Block');
  readonly disabled = signal(false);
  readonly given: string[] = [];

  take(change: MatSelectChange): void {
    this.given.push(String(change.value));
    this.value.set(String(change.value));
  }
}

/** The same list as Material leaves it. */
@Component({
  imports: [MatSelect, MatOption],
  template: `
    <mat-select aria-label="Camera" [value]="value()" (selectionChange)="take($event)">
      @for (option of options; track option) {
        <mat-option [value]="option">{{ option }}</mat-option>
      }
    </mat-select>
  `,
})
class Unguarded {
  readonly options = OPTIONS;
  readonly value = signal<string>('Block');
  readonly given: string[] = [];

  take(change: MatSelectChange): void {
    this.given.push(String(change.value));
    this.value.set(String(change.value));
  }
}

interface Shown<T> {
  readonly fixture: ComponentFixture<T>;
  readonly list: MatSelectHarness;
  /** The key goes to the list, which has the focus, as a key press does. */
  readonly press: (...keys: (string | TestKey)[]) => Promise<void>;
  /** The key with Alt held. */
  readonly pressWithAlt: (key: TestKey) => Promise<void>;
  /** The option the open list marks, by its words. */
  readonly marked: () => string | undefined;
}

async function render<T>(component: new () => T): Promise<Shown<T>> {
  TestBed.configureTestingModule({
    providers: [{ provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } }],
  });
  const fixture = TestBed.createComponent(component);
  await fixture.whenStable();
  const list = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatSelectHarness);
  const host = await list.host();
  const element = (fixture.nativeElement as HTMLElement).querySelector('mat-select');
  return {
    fixture,
    list,
    press: async (...keys) => {
      await host.sendKeys(...keys);
      await fixture.whenStable();
    },
    pressWithAlt: async (key) => {
      await host.sendKeys({ alt: true }, key);
      await fixture.whenStable();
    },
    marked: () =>
      document
        .getElementById(element?.getAttribute('aria-activedescendant') ?? '')
        ?.textContent?.trim(),
  };
}

/** Longer than the pause after which Material takes typed letters as a word. */
const typed = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300));

describe('OriOpensToChoose', () => {
  it('is needed: left to itself, a closed Material list gives out every option an arrow key passes', async () => {
    const { fixture, list, press } = await render(Unguarded);

    await press(TestKey.UP_ARROW, TestKey.UP_ARROW);

    expect(await list.isOpen()).toBe(false);
    expect(fixture.componentInstance.given).toEqual(['Ask', 'Allow']);
  });

  it.each([
    ['Arrow up', TestKey.UP_ARROW],
    ['Arrow down', TestKey.DOWN_ARROW],
    ['Arrow left', TestKey.LEFT_ARROW],
    ['Arrow right', TestKey.RIGHT_ARROW],
    ['Home', TestKey.HOME],
    ['End', TestKey.END],
    ['Page up', TestKey.PAGE_UP],
    ['Page down', TestKey.PAGE_DOWN],
  ])('%s on the closed list opens it and changes nothing', async (_name, key) => {
    const { fixture, list, press, marked } = await render(Guarded);

    await press(key);

    expect(await list.isOpen()).toBe(true);
    expect(fixture.componentInstance.given).toEqual([]);
    expect(await list.getValueText()).toBe('Block');
    // The list opens with the value it has marked: the key opened it, and did not also move the mark.
    expect(marked()).toBe('Block');
  });

  it('keeps a key that opened the list from scrolling the page', async () => {
    const { fixture } = await render(Guarded);
    const element = (fixture.nativeElement as HTMLElement).querySelector('mat-select');
    const key = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      keyCode: 40,
      bubbles: true,
      cancelable: true,
    });

    element?.dispatchEvent(key);

    expect(key.defaultPrevented).toBe(true);
  });

  it('opens on a typed letter and marks the option it spells, without choosing it', async () => {
    const { fixture, list, press, marked } = await render(Guarded);

    await press('a');
    await typed();
    await fixture.whenStable();

    expect(await list.isOpen()).toBe(true);
    expect(marked()).toBe('Allow');
    expect(fixture.componentInstance.given).toEqual([]);
    expect(await list.getValueText()).toBe('Block');
  });

  it('chooses in the open list: the arrow keys move the mark, and Enter takes the marked option', async () => {
    const { fixture, list, press, marked } = await render(Guarded);

    await press(TestKey.UP_ARROW); // opens
    await press(TestKey.UP_ARROW, TestKey.UP_ARROW);
    expect(marked()).toBe('Allow');
    expect(fixture.componentInstance.given).toEqual([]);

    await press(TestKey.DOWN_ARROW);
    expect(marked()).toBe('Ask');
    await press(TestKey.ENTER);

    expect(fixture.componentInstance.given).toEqual(['Ask']);
    expect(await list.isOpen()).toBe(false);
    expect(await list.getValueText()).toBe('Ask');
  });

  it('changes nothing when the list is opened and closed again', async () => {
    const { fixture, list, press } = await render(Guarded);

    await press(TestKey.DOWN_ARROW);
    await press(TestKey.ESCAPE);

    expect(await list.isOpen()).toBe(false);
    expect(fixture.componentInstance.given).toEqual([]);
  });

  it('leaves Alt with an arrow key to Material, which opens the list', async () => {
    const { fixture, list, pressWithAlt } = await render(Guarded);

    await pressWithAlt(TestKey.DOWN_ARROW);

    expect(await list.isOpen()).toBe(true);
    expect(fixture.componentInstance.given).toEqual([]);
  });

  it('does not open a list that is turned off', async () => {
    const { fixture, list, press } = await render(Guarded);
    fixture.componentInstance.disabled.set(true);
    await fixture.whenStable();

    await press(TestKey.DOWN_ARROW);

    expect(await list.isOpen()).toBe(false);
    expect(fixture.componentInstance.given).toEqual([]);
  });
});
