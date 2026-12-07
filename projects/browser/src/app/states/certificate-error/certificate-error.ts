import { Component, input } from '@angular/core';
import type { TabContent, TabState } from '@oriel/contract';

/** What the page area shows when a site's certificate cannot be trusted. */
@Component({
  selector: 'ori-certificate-error',
  template: `
    <h1 class="page-title">Your connection is not private</h1>
    <p class="page-lead">{{ error().host }} ({{ error().error }})</p>
  `,
})
export class CertificateError {
  readonly tab = input.required<TabState>();
  readonly error = input.required<Extract<TabContent, { kind: 'certificate' }>>();
}
