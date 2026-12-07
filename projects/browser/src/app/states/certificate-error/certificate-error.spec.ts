import { TestBed } from '@angular/core/testing';
import { NEW_TAB_URL, type TabContent } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { BrowserState } from '../../state/browser-state';
import { CertificateError } from './certificate-error';

const ADDRESS = 'https://tides.example/za/hout-bay';
const CONTENT: Extract<TabContent, { kind: 'certificate' }> = {
  kind: 'certificate',
  error: 'ERR_CERT_AUTHORITY_INVALID',
  host: 'tides.example',
  failedUrl: ADDRESS,
  passable: true,
};
/** A certificate that was revoked: a problem nobody may pass. */
const REVOKED: typeof CONTENT = { ...CONTENT, error: 'ERR_CERT_REVOKED', passable: false };

describe('CertificateError', () => {
  /** Shows the warning in tab `mock-1`. `canGoBack` says whether the tab has a page to go back to. */
  async function render(canGoBack = false, content = CONTENT) {
    const state = TestBed.inject(BrowserState);
    await state.load();
    mockBridge().patchTab('mock-1', { url: ADDRESS, title: ADDRESS, content, canGoBack });
    const fixture = TestBed.createComponent(CertificateError);
    fixture.componentRef.setInput('tab', state.tabs()[0]);
    fixture.componentRef.setInput('error', content);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const button = (name: string) =>
      [...element.querySelectorAll('button')].find((each) => each.textContent?.includes(name));
    return { fixture, element, button };
  }

  it('warns, and says what is at risk and for which site', async () => {
    const { element } = await render();

    expect(element.querySelectorAll('h1')).toHaveLength(1);
    expect(element.querySelector('h1')?.textContent).toBe('Your connection is not private');
    expect(element.querySelector('.page-lead')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'This site’s certificate could not be verified, so someone may be able to see or change what you send to tides.example.',
    );
    expect(document.activeElement).toBe(element.querySelector('h1'));
  });

  it('goes back when the tab has a page to go back to', async () => {
    const { button } = await render(true);

    button('Go back')?.click();

    expect(mockBridge().calls.at(-1)).toEqual({ channel: 'nav:back', arg: { id: 'mock-1' } });
  });

  it('goes to the new tab page when there is nothing to go back to, and keeps the tab', async () => {
    const { button } = await render(false);

    button('Go back')?.click();

    expect(mockBridge().calls.at(-1)).toEqual({
      channel: 'nav:go',
      arg: { id: 'mock-1', url: NEW_TAB_URL },
    });
  });

  it('keeps the way on behind “Advanced”, a disclosure', async () => {
    const { fixture, element, button } = await render();
    const advanced = button('Advanced') as HTMLButtonElement;
    const region = element.querySelector('[role="region"]') as HTMLElement;

    expect(advanced.getAttribute('aria-expanded')).toBe('false');
    expect(advanced.getAttribute('aria-controls')).toBe(region.id);
    expect(region.getAttribute('aria-labelledby')).toBe(advanced.id);
    expect(button('Continue to')).toBeUndefined();

    advanced.click();
    await fixture.whenStable();

    expect(advanced.getAttribute('aria-expanded')).toBe('true');
    expect(region.textContent).toContain('Error code: ERR_CERT_AUTHORITY_INVALID');
    expect(button('Continue to')?.textContent?.trim()).toBe('Continue to tides.example (unsafe)');

    expect(region.textContent?.replace(/\s+/g, ' ')).toContain(
      'If you continue, Oriel will accept this certificate for tides.example until you quit.',
    );

    button('Continue to')?.click();

    // The address goes with the choice: the main process passes the warning it was made about, and no other.
    expect(mockBridge().calls.at(-1)).toEqual({
      channel: 'nav:proceed',
      arg: { id: 'mock-1', failedUrl: ADDRESS },
    });
  });

  it('offers no way on past a problem that nobody may pass, and says so', async () => {
    const { fixture, element, button } = await render(false, REVOKED);

    (button('Advanced') as HTMLButtonElement).click();
    await fixture.whenStable();
    const region = element.querySelector('[role="region"]') as HTMLElement;

    expect(region.textContent).toContain('Error code: ERR_CERT_REVOKED');
    expect(region.textContent?.replace(/\s+/g, ' ')).toContain(
      'You cannot continue to tides.example: Oriel lets nobody pass this kind of problem with a certificate. It may not last, so try again later.',
    );
    expect(button('Continue to')).toBeUndefined();
    expect(region.querySelectorAll('button')).toHaveLength(0);
  });

  it('closes “Advanced” again when the tab is sent on to another site with a bad certificate', async () => {
    const { fixture, button } = await render();
    const advanced = button('Advanced') as HTMLButtonElement;
    advanced.click();
    await fixture.whenStable();
    expect(button('Continue to')).toBeDefined();

    // The same warning, told again as it is with every change of any tab: what the person opened stays open.
    fixture.componentRef.setInput('error', { ...CONTENT });
    await fixture.whenStable();
    expect(advanced.getAttribute('aria-expanded')).toBe('true');

    fixture.componentRef.setInput('error', {
      ...CONTENT,
      host: 'bank.example',
      failedUrl: 'https://bank.example/',
    });
    await fixture.whenStable();

    expect(advanced.getAttribute('aria-expanded')).toBe('false');
    expect(button('Continue to')).toBeUndefined();

    // Another problem with the same address is another warning too.
    advanced.click();
    await fixture.whenStable();
    fixture.componentRef.setInput('error', {
      ...CONTENT,
      host: 'bank.example',
      failedUrl: 'https://bank.example/',
      error: 'ERR_CERT_DATE_INVALID',
    });
    await fixture.whenStable();

    expect(advanced.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens and closes “Advanced” from the keyboard', async () => {
    const { fixture, button } = await render();
    const advanced = button('Advanced') as HTMLButtonElement;

    for (const [key, expanded] of [
      ['Enter', 'true'],
      [' ', 'false'],
    ]) {
      advanced.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      await fixture.whenStable();
      expect(advanced.getAttribute('aria-expanded')).toBe(expanded);
    }
    expect(button('Continue to')).toBeUndefined();
  });
});
