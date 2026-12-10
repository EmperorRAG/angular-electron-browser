/**
 * A picture's size by the rule of Claude's vision (standard: 1,568 pixels and 1,568 visual tokens; high on
 * request), and its scale. Pure.
 *
 * Lead commit: the signatures, with stand-ins (the review's choice: U4 has no brief yet). U4 writes it.
 */
import type { Size } from '../windows/layout';

/** The longest edge and the visual tokens a picture may have (`AUTOMATION_LIMITS.edge`, `.tokens` bound them). */
export interface PictureFit {
  readonly maxEdge: number;
  readonly maxTokens: number;
}

/** Python's `round`: an exact half goes to the even neighbour (JavaScript's `Math.round` sends it up). Lead commit: `Math.round`. */
export function roundHalfEven(value: number): number {
  return Math.round(value);
}

/** The size a picture of `size` is fitted to by the vision rule; the picture's scale is the ratio of the two. Lead commit: as given. */
export function fitSize(size: Size, fit: PictureFit): Size {
  void fit;
  return size;
}
