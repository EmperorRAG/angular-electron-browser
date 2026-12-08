import { Component, computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { OriAutoSelect } from './auto-select';

const FULL = 'https://tides.example/za/hout-bay';
const SHORT = 'tides.example/za/hout-bay';

/** Like the omnibox: the short address at rest, the whole one while the field has focus. */
@Component({
  imports: [OriAutoSelect],
  template: `
    <input
      oriAutoSelect
      [value]="shown()"
      (focus)="editing.set(true)"
      (blur)="editing.set(false)"
      (input)="typed($event)"
    />
    <button type="button">Elsewhere</button>
  `,
})
class Host {
  readonly text = signal(FULL);
  readonly editing = signal(false);
  readonly shown = computed(() => (this.editing() ? this.text() : SHORT));

  typed(event: Event): void {
    this.text.set((event.target as HTMLInputElement).value);
  }
}

/** What a key does to a field: keydown, beforeinput, the text in place of the selection, input. */
function type(field: HTMLInputElement, key: string): void {
  field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  field.dispatchEvent(
    new InputEvent('beforeinput', { data: key, inputType: 'insertText', bubbles: true }),
  );
  field.setRangeText(key, field.selectionStart ?? 0, field.selectionEnd ?? 0, 'end');
  field.dispatchEvent(
    new InputEvent('input', { data: key, inputType: 'insertText', bubbles: true }),
  );
}

describe('OriAutoSelect', () => {
  let fixture: ComponentFixture<Host>;
  let field: HTMLInputElement;

  beforeEach(async () => {
    fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    field = (fixture.nativeElement as HTMLElement).querySelector('input')!;
  });

  afterEach(() => fixture.destroy());

  it('selects the text at once, and the value swapped in on focus after the render', async () => {
    expect(field.value).toBe(SHORT);
    field.focus();
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, SHORT.length]);

    await fixture.whenStable();
    expect(field.value).toBe(FULL);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, FULL.length]);
  });

  it('lets a key typed before the render replace the text, and does not select it after', async () => {
    field.focus();
    type(field, 't');

    await fixture.whenStable();
    expect(field.value).toBe('t');
    expect([field.selectionStart, field.selectionEnd]).toEqual([1, 1]);
  });

  it('does not select after a key that types nothing: the caret stays where the key put it', async () => {
    field.focus();
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
    );
    const select = vi.spyOn(field, 'select');

    await fixture.whenStable();
    expect(field.value).toBe(FULL);
    expect(select).not.toHaveBeenCalled();
  });

  it('does not select after text that came without a key, as a paste from a menu does', async () => {
    field.focus();
    field.dispatchEvent(
      new InputEvent('beforeinput', { data: 'reef', inputType: 'insertFromPaste', bubbles: true }),
    );
    field.setRangeText('reef', field.selectionStart ?? 0, field.selectionEnd ?? 0, 'end');
    field.dispatchEvent(
      new InputEvent('input', { data: 'reef', inputType: 'insertFromPaste', bubbles: true }),
    );

    await fixture.whenStable();
    expect(field.value).toBe('reef');
    expect([field.selectionStart, field.selectionEnd]).toEqual([4, 4]);
  });

  it('does not select once focus has left the field', async () => {
    field.focus();
    const select = vi.spyOn(field, 'select');
    (fixture.nativeElement as HTMLElement).querySelector('button')!.focus();
    expect(document.activeElement).not.toBe(field);

    await fixture.whenStable();
    expect(select).not.toHaveBeenCalled();
  });

  it('keeps the selection on the first mouse-up after focus, and lets later clicks place the caret', () => {
    field.focus();
    const first = new MouseEvent('mouseup', { bubbles: true, cancelable: true });
    field.dispatchEvent(first);
    expect(first.defaultPrevented).toBe(true);

    const second = new MouseEvent('mouseup', { bubbles: true, cancelable: true });
    field.dispatchEvent(second);
    expect(second.defaultPrevented).toBe(false);
  });
});
