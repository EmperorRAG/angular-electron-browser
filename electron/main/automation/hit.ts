/**
 * Which view is on top at a point of the window (plan A.7), from the page area's own account. Pure.
 *
 * Lead commit: a stand-in that finds no view. U2 writes it.
 */
import type { AreaAccount } from '../windows/page-area';

export function viewAt(a: AreaAccount, p: { x: number; y: number }): 'ui' | 'page' | 'wait' | null {
  void a;
  void p;
  return null;
}
