/**
 * Which view a press at a point of the window reaches (plan A.7), from the page area's own account. Pure.
 *
 * The point is in the window's DIP, and every rectangle is half-open: `x <= px < x + width`. `null`: the point is
 * outside the window. `wait`: the window is between two pictures (a page covers it for a UI that owes its picture,
 * or the UI owes one), and a press now would land on what is about to change.
 */
import type { Rect } from '../windows/layout';
import type { AreaAccount } from '../windows/page-area';

function inside(rect: Rect, p: { x: number; y: number }): boolean {
  return p.x >= rect.x && p.x < rect.x + rect.width && p.y >= rect.y && p.y < rect.y + rect.height;
}

export function viewAt(a: AreaAccount, p: { x: number; y: number }): 'ui' | 'page' | 'wait' | null {
  // Written so that a point that is not a number is outside too.
  if (!(p.x >= 0 && p.x < a.size.width && p.y >= 0 && p.y < a.size.height)) {
    return null;
  }
  if (a.top === 'cover' || a.owed) {
    return 'wait';
  }
  if (a.notice) {
    // The UI's view is the notice, above the page that has the whole screen; every press beside it is the page's.
    return inside(a.ui, p) ? 'ui' : 'page';
  }
  if (a.top === 'ui') {
    // The UI's view fills the window and is on top: a press over the page lands on its backdrop, and closes what
    // is open as a person's would. A transparent pixel of a view still takes input.
    return 'ui';
  }
  return a.page !== null && inside(a.page, p) ? 'page' : 'ui';
}
