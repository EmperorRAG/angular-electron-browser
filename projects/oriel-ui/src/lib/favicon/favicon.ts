import { computed, Directive, input, linkedSignal } from '@angular/core';
import { ORI_ICONS } from '../icons/icon-set';

/** Globe from Material Symbols, in the neutral-variant outline tone so it reads on light and dark chrome. */
export const ORI_FAVICON_FALLBACK = `data:image/svg+xml,${encodeURIComponent(
  ORI_ICONS['public'].replace('fill="currentColor"', 'fill="#6f7975"'),
)}`;

/**
 * Site icons for tabs, bookmarks and suggestions. Favicons are decorative next to their title, so the
 * image always gets `alt=""` (WCAG 1.1.1) — the title text carries the name. A missing or broken favicon
 * falls back to a globe; the fallback resets whenever the URL changes (`linkedSignal`).
 *
 * ```html
 * <img [oriFavicon]="tab.favicon" />
 * ```
 */
@Directive({
  selector: 'img[oriFavicon]',
  host: {
    class: 'ori-favicon',
    alt: '',
    width: '16',
    height: '16',
    decoding: 'async',
    draggable: 'false',
    referrerpolicy: 'no-referrer',
    '[src]': 'src()',
    '(error)': 'failed.set(true)',
  },
})
export class OriFavicon {
  readonly url = input<string | null | undefined>(null, { alias: 'oriFavicon' });

  protected readonly failed = linkedSignal({ source: this.url, computation: () => false });

  protected readonly src = computed(() => {
    const url = this.url();
    return url && !this.failed() ? url : ORI_FAVICON_FALLBACK;
  });
}
