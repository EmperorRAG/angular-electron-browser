// jsdom leaves out a few browser APIs the shell uses. They do nothing here: specs test behaviour, not layout.
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

/**
 * No media query holds here but the one that always does, and none ever changes. A spec that needs one to hold
 * gives the CDK's `MediaMatcher` a stand-in of its own.
 */
function matchMediaStub(query: string): MediaQueryList {
  const list = new EventTarget();
  return Object.assign(list, {
    matches: query === 'all' || query === '',
    media: query,
    onchange: null,
    addListener(): void {},
    removeListener(): void {},
  }) as MediaQueryList;
}

Object.assign(globalThis, {
  ResizeObserver: globalThis.ResizeObserver ?? ResizeObserverStub,
  matchMedia: globalThis.matchMedia ?? matchMediaStub,
});

// Every element has a box here, as far as anyone asks.
Element.prototype.checkVisibility ??= () => true;
