import {
  AccordionContent,
  AccordionGroup,
  AccordionPanel,
  AccordionTrigger,
} from '@angular/aria/accordion';
import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { NEW_TAB_URL, type TabContent, type TabState } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { StateFrame } from '../state-frame/state-frame';

/**
 * What the page area shows when a site's certificate cannot be trusted: a warning with a safe way out, and,
 * for someone who knows the risk, a way on that takes two deliberate steps to reach. The way on is there only
 * for a problem that may be passed; a certificate that was revoked, say, is never one.
 */
@Component({
  selector: 'ori-certificate-error',
  imports: [
    AccordionContent,
    AccordionGroup,
    AccordionPanel,
    AccordionTrigger,
    MatButton,
    MatIcon,
    StateFrame,
  ],
  templateUrl: './certificate-error.html',
  styleUrl: './certificate-error.scss',
})
export class CertificateError {
  private readonly bridge = inject(ORIEL_BRIDGE);

  readonly tab = input.required<TabState>();
  readonly error = input.required<Extract<TabContent, { kind: 'certificate' }>>();

  /** Which failure the warning is about. The state arrives anew with every change of any tab; this stays. */
  private readonly failure = computed(() => `${this.error().failedUrl}\n${this.error().error}`);

  /**
   * Whether "Advanced" is open. One warning serves a tab for as long as it shows one, so a tab that is sent
   * from one site with a bad certificate to another starts closed again: the way on that the person opened
   * for the first site is not standing open for the second.
   */
  protected readonly expanded = linkedSignal({ source: this.failure, computation: () => false });

  /** Back to where the person was: the page before this one, or, in a tab that has none, the new tab page. */
  protected goBack(): void {
    const { id, canGoBack } = this.tab();
    void (canGoBack
      ? this.bridge.invoke('nav:back', { id })
      : this.bridge.invoke('nav:go', { id, url: NEW_TAB_URL }));
  }

  /** Says which address the person chose to go on to: the main process does nothing if the warning has changed. */
  protected proceed(): void {
    void this.bridge.invoke('nav:proceed', {
      id: this.tab().id,
      failedUrl: this.error().failedUrl,
    });
  }
}
