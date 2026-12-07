import { describe, expect, it } from 'vitest';
import { createKeyboard } from './keyboard';

function setUp(windowFocused = true) {
  const window = { focused: windowFocused };
  /** Where the keyboard was sent, oldest first: a page's name, or `ui`. */
  const sent: string[] = [];
  const keyboard = createKeyboard<string>({
    windowFocused: () => window.focused,
    focusPage: (page) => sent.push(page),
    focusUi: () => sent.push('ui'),
  });
  return { keyboard, sent, window };
}

describe('keyboard', () => {
  it('leaves the keyboard alone while the page that has it is on show', () => {
    const { keyboard, sent } = setUp();
    keyboard.shown('a');
    keyboard.pageFocused('a');
    keyboard.shown('a');
    expect(sent).toEqual([]);
  });

  it('gives the keyboard to the window UI when the page that had it is put away for something the UI draws', () => {
    const { keyboard, sent } = setUp();
    keyboard.shown('a');
    keyboard.pageFocused('a');

    // The load failed, the page crashed, or the tab went to one of Oriel's own pages.
    keyboard.shown(null);

    expect(sent).toEqual(['ui']);
  });

  it('gives the keyboard to the page that takes the place of the one that had it', () => {
    const { keyboard, sent } = setUp();
    keyboard.shown('a');
    keyboard.pageFocused('a');

    // Another tab became active, or the tab that had the keyboard closed.
    keyboard.shown('b');

    expect(sent).toEqual(['b']);
  });

  it('moves nothing when the window UI has the keyboard', () => {
    const { keyboard, sent } = setUp();
    keyboard.shown('a');
    keyboard.pageFocused('a');
    // The person goes to the address bar, then another tab is shown, then a failed page.
    keyboard.uiFocused();
    keyboard.shown('b');
    keyboard.shown(null);
    expect(sent).toEqual([]);
  });

  it('moves nothing before any view has had the keyboard', () => {
    const { keyboard, sent } = setUp();
    keyboard.shown('a');
    keyboard.shown(null);
    keyboard.shown('b');
    expect(sent).toEqual([]);
  });

  it('hands the keyboard on once, also when the view never says that it has it', () => {
    const { keyboard, sent } = setUp();
    keyboard.shown('a');
    keyboard.pageFocused('a');
    keyboard.shown('b');
    // "b" is shown again and again (every change of a tab runs through here) without having reported focus.
    keyboard.shown('b');
    keyboard.shown('b');
    expect(sent).toEqual(['b']);

    keyboard.shown(null);
    keyboard.shown(null);
    expect(sent).toEqual(['b', 'ui']);
  });

  it('follows the person back into a page after the window UI had the keyboard', () => {
    const { keyboard, sent } = setUp();
    keyboard.shown('a');
    keyboard.pageFocused('a');
    keyboard.shown(null);
    keyboard.uiFocused();
    // The tab loads a page again, and the person clicks in it.
    keyboard.shown('a');
    keyboard.pageFocused('a');
    keyboard.shown(null);
    expect(sent).toEqual(['ui', 'ui']);
  });

  describe('in a window behind others', () => {
    it('holds the keyboard back, and hands it on when the window comes forward', () => {
      const { keyboard, sent, window } = setUp();
      keyboard.shown('a');
      keyboard.pageFocused('a');
      window.focused = false;

      // The page fails while the person is in another window: nothing is focused, which could bring this
      // window forward.
      keyboard.shown(null);
      expect(sent).toEqual([]);

      window.focused = true;
      keyboard.settle();
      expect(sent).toEqual(['ui']);
      // Once.
      keyboard.settle();
      expect(sent).toEqual(['ui']);
    });

    it('hands on to what is on show when the window comes forward, not to what was on show in between', () => {
      const { keyboard, sent, window } = setUp();
      keyboard.shown('a');
      keyboard.pageFocused('a');
      window.focused = false;
      keyboard.shown(null);
      keyboard.shown('b');

      window.focused = true;
      keyboard.settle();
      expect(sent).toEqual(['b']);
    });

    it('has nothing to hand on when the page that had the keyboard is on show again', () => {
      const { keyboard, sent, window } = setUp();
      keyboard.shown('a');
      keyboard.pageFocused('a');
      window.focused = false;
      keyboard.shown(null);
      keyboard.shown('a');

      window.focused = true;
      keyboard.settle();
      expect(sent).toEqual([]);
    });
  });
});
