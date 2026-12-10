import { TestBed } from '@angular/core/testing';
import { ACTION_LIMITS, type ActionView } from '@oriel/contract';
import { ActionViewPart } from './action-view';

async function render(view: ActionView, labelledBy = 'heading-1') {
  const fixture = TestBed.createComponent(ActionViewPart);
  fixture.componentRef.setInput('view', view);
  fixture.componentRef.setInput('labelledBy', labelledBy);
  const pressed: string[] = [];
  fixture.componentInstance.pressed.subscribe((command) => pressed.push(command));
  await fixture.whenStable();
  const host: HTMLElement = fixture.nativeElement;
  return { fixture, host, pressed };
}

const lines = (host: HTMLElement): HTMLParagraphElement[] => [...host.querySelectorAll('p')];
const buttons = (host: HTMLElement): HTMLButtonElement[] => [...host.querySelectorAll('button')];

describe('ActionViewPart', () => {
  it('draws each line as a paragraph of text in its tone, the warning with a hidden sign', async () => {
    const { host } = await render({
      lines: [
        { text: 'Ready', tone: 'normal' },
        { text: 'Last run an hour ago', tone: 'muted' },
        { text: 'Two pages failed', tone: 'warning' },
      ],
      buttons: [],
      badge: null,
    });

    const [normal, muted, warning] = lines(host);
    expect(lines(host).map((line) => line.textContent?.trim())).toEqual([
      'Ready',
      'Last run an hour ago',
      'Two pages failed',
    ]);
    expect(normal?.className).toBe('action-view__line');
    expect(normal?.querySelector('mat-icon')).toBeNull();
    expect(muted?.classList).toContain('action-view__line--muted');
    expect(muted?.querySelector('mat-icon')).toBeNull();
    expect(warning?.classList).toContain('action-view__line--warning');
    const sign = warning?.querySelector('mat-icon');
    expect(sign?.getAttribute('data-mat-icon-name')).toBe('warning');
    expect(sign?.getAttribute('aria-hidden')).toBe('true');
    // The sign comes before the words.
    expect(warning?.firstElementChild).toBe(sign);
  });

  it('draws each button under its manifest title, described by the heading, and emits its command', async () => {
    const { host, pressed } = await render({
      lines: [],
      buttons: [
        { command: 'open', label: 'Open the notes' },
        { command: 'clear', label: 'Clear' },
      ],
      badge: '3',
    });

    const drawn = buttons(host);
    expect(drawn.map((button) => button.textContent?.trim())).toEqual(['Open the notes', 'Clear']);
    expect(drawn.map((button) => button.getAttribute('aria-describedby'))).toEqual([
      'heading-1',
      'heading-1',
    ]);
    expect(drawn.every((button) => button.type === 'button')).toBe(true);
    drawn[1]?.click();
    drawn[0]?.click();
    expect(pressed).toEqual(['clear', 'open']);
    // The badge is the action's to draw beside the heading, not the view's.
    expect(host.textContent).not.toContain('3');
  });

  it('draws no more lines, buttons and characters than the limits', async () => {
    const { host } = await render({
      lines: Array.from({ length: ACTION_LIMITS.lines + 3 }, (_, at) => ({
        text: at === 0 ? 'x'.repeat(ACTION_LIMITS.line + 50) : `Line ${at}`,
        tone: 'normal' as const,
      })),
      buttons: Array.from({ length: ACTION_LIMITS.buttons + 2 }, (_, at) => ({
        command: `c${at}`,
        label: at === 0 ? 'y'.repeat(ACTION_LIMITS.title + 10) : `Button ${at}`,
      })),
      badge: null,
    });

    expect(lines(host)).toHaveLength(ACTION_LIMITS.lines);
    expect(lines(host)[0]?.textContent?.trim()).toHaveLength(ACTION_LIMITS.line);
    expect(buttons(host)).toHaveLength(ACTION_LIMITS.buttons);
    expect(buttons(host)[0]?.textContent?.trim()).toHaveLength(ACTION_LIMITS.title);
  });

  it('keeps what an extension wrote as text: markup shows as its characters', async () => {
    const { host } = await render({
      lines: [{ text: '<b>x</b><img src=x onerror="alert(1)">', tone: 'normal' }],
      buttons: [{ command: 'open', label: '<i>Open</i>' }],
      badge: null,
    });

    const [line] = lines(host);
    expect(line?.textContent?.trim()).toBe('<b>x</b><img src=x onerror="alert(1)">');
    expect(host.querySelector('b, i, img')).toBeNull();
    expect(buttons(host)[0]?.textContent?.trim()).toBe('<i>Open</i>');
  });

  it('draws nothing for an empty view, and no description without a heading', async () => {
    const { host } = await render({ lines: [], buttons: [], badge: null });
    expect(host.children).toHaveLength(0);

    const named = await render(
      { lines: [], buttons: [{ command: 'open', label: 'Open' }], badge: null },
      '',
    );
    expect(buttons(named.host)[0]?.hasAttribute('aria-describedby')).toBe(false);
  });
});
