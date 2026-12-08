import { describe, expect, it } from 'vitest';
import {
  createFullscreenNotice,
  isEscapeDown,
  isPointerPress,
  isPress,
  NOTICE_GRACE_MS,
} from './fullscreen-notice';

describe('isPress', () => {
  it('takes a key going down, a button, a finger and a pen for a press', () => {
    for (const type of [
      'rawKeyDown',
      'keyDown',
      'mouseDown',
      'pointerDown',
      'touchStart',
      'gestureTapDown',
    ]) {
      expect(isPress({ type }), type).toBe(true);
      expect(isPress({ type, modifiers: ['shift', 'leftbuttondown'] }), type).toBe(true);
    }
  });

  it('takes nothing else for one', () => {
    for (const type of [
      'keyUp',
      'char',
      'mouseUp',
      'mouseMove',
      'mouseEnter',
      'mouseLeave',
      'mouseWheel',
      'pointerUp',
      'pointerMove',
      'touchMove',
      'touchEnd',
      'gestureScrollBegin',
      'gestureTap',
      'contextMenu',
      '',
    ]) {
      expect(isPress({ type }), type).toBe(false);
    }
  });

  it('does not take a key that repeats because it is held for a new press', () => {
    expect(isPress({ type: 'rawKeyDown', modifiers: ['isautorepeat'] })).toBe(false);
    expect(isPress({ type: 'keyDown', modifiers: ['control', 'isautorepeat'] })).toBe(false);
  });
});

describe('isPointerPress', () => {
  it('takes a button, a finger and a pen for a press with a pointer', () => {
    for (const type of ['mouseDown', 'pointerDown', 'touchStart', 'gestureTapDown']) {
      expect(isPointerPress({ type }), type).toBe(true);
      expect(isPointerPress({ type, modifiers: ['shift', 'leftbuttondown'] }), type).toBe(true);
    }
  });

  it('takes no key for one, and nothing that is no press', () => {
    for (const type of [
      'rawKeyDown',
      'keyDown',
      'keyUp',
      'char',
      'mouseUp',
      'mouseMove',
      'touchEnd',
      '',
    ]) {
      expect(isPointerPress({ type }), type).toBe(false);
    }
  });
});

describe('isEscapeDown', () => {
  it('knows Escape going down, with whatever else is held', () => {
    expect(isEscapeDown({ type: 'keyDown', key: 'Escape' })).toBe(true);
    expect(isEscapeDown({ type: 'keyDown', key: 'Escape', isComposing: false })).toBe(true);
  });

  it('takes no other key for it, and not Escape coming up', () => {
    expect(isEscapeDown({ type: 'keyUp', key: 'Escape' })).toBe(false);
    expect(isEscapeDown({ type: 'keyDown', key: 'Enter' })).toBe(false);
    expect(isEscapeDown({ type: 'keyDown', key: 'e' })).toBe(false);
    expect(isEscapeDown({ type: 'keyDown', key: 'F11' })).toBe(false);
  });

  it('leaves Escape to a text that is being composed', () => {
    expect(isEscapeDown({ type: 'keyDown', key: 'Escape', isComposing: true })).toBe(false);
  });
});

describe('the notice of a page that has the whole screen', () => {
  it('shows from the moment the page takes the screen', () => {
    const notice = createFullscreenNotice();
    expect(notice.showing).toBe(false);
    notice.enter(1000);
    expect(notice.showing).toBe(true);
  });

  it('goes at the next press', () => {
    const notice = createFullscreenNotice();
    notice.enter(1000);
    expect(notice.press(1000 + NOTICE_GRACE_MS)).toBe(true);
    expect(notice.showing).toBe(false);
    // Gone is gone: the next press takes nothing away.
    expect(notice.press(5000)).toBe(false);
  });

  it('stays through a press in the first half second', () => {
    const notice = createFullscreenNotice();
    notice.enter(1000);
    expect(notice.press(1000)).toBe(false);
    expect(notice.press(1000 + NOTICE_GRACE_MS - 1)).toBe(false);
    expect(notice.showing).toBe(true);
    expect(notice.press(1000 + NOTICE_GRACE_MS)).toBe(true);
  });

  it('stays for as long as nobody presses anything', () => {
    const notice = createFullscreenNotice();
    notice.enter(1000);
    // No clock takes it away: a day later the first press still finds it.
    expect(notice.showing).toBe(true);
    expect(notice.press(1000 + 24 * 60 * 60 * 1000)).toBe(true);
  });

  it('goes when the page gives the screen back', () => {
    const notice = createFullscreenNotice();
    notice.enter(1000);
    notice.leave();
    expect(notice.showing).toBe(false);
    expect(notice.press(9000)).toBe(false);
  });

  it('comes again, with its half second, each time a page takes the screen', () => {
    const notice = createFullscreenNotice();
    notice.enter(1000);
    expect(notice.press(2000)).toBe(true);
    notice.enter(3000);
    expect(notice.showing).toBe(true);
    expect(notice.press(3000 + NOTICE_GRACE_MS - 1)).toBe(false);
    expect(notice.press(3000 + NOTICE_GRACE_MS)).toBe(true);
  });

  it('takes no press for anything before a page has the screen', () => {
    const notice = createFullscreenNotice();
    expect(notice.press(1000)).toBe(false);
    expect(notice.showing).toBe(false);
  });
});
