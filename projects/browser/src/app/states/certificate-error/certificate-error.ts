import {
  AccordionContent,
  AccordionGroup,
  AccordionPanel,
  AccordionTrigger,
} from '@angular/aria/accordion';
import { Component, inject, input } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import type { TabContent, TabState } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { StateFrame } from '../state-frame/state-frame';

/**
 * What the page area shows when a site's certificate cannot be trusted: a warning with a safe way out, and,
 * for someone who knows the risk, a way on that takes two deliberate steps to reach.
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

  /** Back to where the person was: the page before this one, or, in a tab that has none, out of the tab. */
  protected goBack(): void {
    const { id, canGoBack } = this.tab();
    if (canGoBack) {
      void this.bridge.invoke('nav:back', { id });
    } else {
      void this.bridge.invoke('tab:close', { id });
    }
  }

  protected proceed(): void {
    void this.bridge.invoke('nav:proceed', { id: this.tab().id });
  }
}
