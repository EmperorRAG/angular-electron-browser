/**
 * Pictures of a tab and of a window: the window composed from the page area's own account (`AreaAccount`),
 * cropped and fitted. Pure: Electron's `nativeImage` comes in behind `ImageKit`.
 *
 * Lead commit: the signatures, with stand-ins (the review's choice: U4 has no brief yet). U4 writes it.
 */
import type { Rect, Size } from '../windows/layout';
import type { AreaAccount, Picture } from './doors';

/** Main's own picture tools behind a plain shape (`nativeImage`): the wiring makes one, a spec fakes it. */
export interface ImageKit {
  resize(picture: Picture, size: Size): Picture;
  jpeg(picture: Picture, quality: number): Uint8Array;
  png(picture: Picture): Uint8Array;
}

/**
 * The window as a person sees it, from its two views' pictures in the account's stack order, at the window's
 * DIP; the page's rectangle grey when `pageGrey`. `null`: the account is not settled (`cover` or `owed`).
 * Lead commit: `null`.
 */
export function composeWindow(
  account: AreaAccount,
  ui: Picture,
  page: Picture | null,
  pageGrey: boolean,
): Picture | null {
  void account;
  void ui;
  void page;
  void pageGrey;
  return null;
}

/** A region of a picture, in the picture's DIP; `null` when it lies outside. Lead commit: `null`. */
export function cropPicture(picture: Picture, region: Rect): Picture | null {
  void picture;
  void region;
  return null;
}
