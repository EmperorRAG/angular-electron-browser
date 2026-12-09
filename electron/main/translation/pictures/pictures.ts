/** A stand-in until the pictures service is built. It offers nothing, so that main can be wired to it. */
import { NO_PICTURES, type PictureReader } from '@oriel/contract';

import { createStore } from '../../store';
import type { Pictures } from './types';

export function createPictures(): Pictures {
  return {
    stateOf: () => NO_PICTURES,
    pageGone: () => undefined,
    onChange: () => () => undefined,
    translate: () => undefined,
    showOriginal: () => undefined,
    readers: createStore<readonly PictureReader[]>([]),
    writable: false,
    download: () => undefined,
    cancel: () => undefined,
    remove: () => undefined,
    close: () => undefined,
  };
}
