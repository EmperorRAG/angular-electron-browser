import { afterRenderEffect, Component, computed, DOCUMENT, inject } from '@angular/core';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { mediaMatches } from '../../shared/media';
import { BrowserState } from '../../state/browser-state';
import { screenHolder } from './notice-text';
import { NOTICE_VIEWPORT } from './notice-viewport';

/**
 * The time a frame is given to reach the screen when no other frame follows it: that of two frames on a screen
 * of 60 a second.
 */
export const FRAME_SETTLE_MS = 34;

/**
 * The notice that a page has the whole screen: whose page it is, and that Escape gives the screen back.
 *
 * While it shows, it is all the window UI draws. The main process makes the UI's view as small as the notice
 * and lays it above the page, so that the page keeps every key and every press beside the notice; the styles
 * of the shell (`app.scss`) and of this component go by the height of that view (`_viewport.scss`).
 *
 * The component also answers the main process each time the UI has drawn itself for a size its view was given
 * (`WindowState.viewChange`, `layout:drawn`): as the notice, and as the window's own parts again. The main
 * process changes that size where nobody sees the UI, behind the page, and brings it into sight on the answer:
 * a view goes on showing the picture of its old size until a new one is drawn.
 *
 * A status message, so a screen reader says it without the keyboard leaving the page. The element that holds it
 * is there from the start, and the words come into it when the notice does: that is the change a screen reader
 * waits for.
 */
@Component({
  selector: 'ori-fullscreen-notice',
  template: `
    <div class="notice" role="status">
      @if (holder(); as who) {
        <p class="notice__who">
          <span class="notice__site"
            ><bdi>{{ who }}</bdi></span
          ><span class="notice__rest"> has the whole screen.</span>
        </p>
        <p>Press <kbd>Esc</kbd> to leave.</p>
      }
    </div>
  `,
  styleUrl: './fullscreen-notice.scss',
})
export class FullscreenNotice {
  private readonly state = inject(BrowserState);
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly view = inject(DOCUMENT).defaultView;

  /** The UI's view is as low as the notice: nothing but the notice is drawn. */
  private readonly low = mediaMatches(NOTICE_VIEWPORT);
  private readonly notice = computed(() => this.state.window().fullscreenNotice);

  /** Whose page has the screen, as the notice names them. `null` while the UI is not the notice. */
  protected readonly holder = computed(() => {
    const notice = this.notice();
    return notice && this.low() ? screenHolder(notice.origin) : null;
  });

  /**
   * The change of the view's size that the UI is drawn for, when the size of its view and what the main
   * process has said agree. `null` in between: the view is on its way from one size to the other, or the news
   * of the notice is.
   */
  private readonly drawnFor = computed(() => {
    const window = this.state.window();
    return this.low() === (window.fullscreenNotice !== null) ? window.viewChange : null;
  });

  private readonly answering = this.answerWhenDrawn();

  /**
   * Answers each change of the view's size once, when the UI has drawn itself for it. The first answer is for
   * the size the UI starts with: a UI that was loaded again answers what the main process may still wait for.
   */
  private answerWhenDrawn(): unknown {
    let answered: number | null = null;
    return afterRenderEffect(() => {
      const change = this.drawnFor();
      if (change === null || change === answered) {
        return;
      }
      this.whenDrawn(() => {
        if (this.drawnFor() === change && answered !== change) {
          answered = change;
          void this.bridge.invoke('layout:drawn', { change });
        }
      });
    });
  }

  /**
   * Calls `then` when what was rendered just now has had the time to reach the screen: the next frame draws it,
   * and a frame later it is there.
   *
   * The answer is given from behind a page that covers this view, and Chromium does not go on drawing what
   * nobody sees: a view that is covered gets a few frames at the usual pace and then about one a second. So no
   * more frames are asked for than are needed. The first is: it is the one that draws. The second is waited
   * for as a frame or as the time of two, whichever comes first.
   */
  private whenDrawn(then: () => void): void {
    const view = this.view;
    if (!view) {
      then();
      return;
    }
    view.requestAnimationFrame(() => {
      const waits = { frame: 0, timer: 0, over: false };
      const settled = (): void => {
        if (!waits.over) {
          waits.over = true;
          view.cancelAnimationFrame(waits.frame);
          view.clearTimeout(waits.timer);
          then();
        }
      };
      waits.frame = view.requestAnimationFrame(settled);
      waits.timer = view.setTimeout(settled, FRAME_SETTLE_MS);
    });
  }
}
