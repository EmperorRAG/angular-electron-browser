import { describe, expect, it, vi } from 'vitest';
import { createKeyboard } from './keyboard';

function setUp(windowFocused = true) {
  const window = { focused: windowFocused };
  /** Where the keyboard was sent, oldest first: a page's name, or `ui`. */
  const sent: string[] = [];
  /** What waits for the moment to be over. */
  let waiting: (() => void)[] = [];
  const keyboard = createKeyboard<string>({
    windowFocused: () => window.focused,
    focusPage: (page) => sent.push(page),
    focusUi: () => sent.push('ui'),
    afterThisMoment: (done) => waiting.push(done),
  });
  /** The system has said all it had to say: whatever happens next is something else. */
  const momentOver = (): void => {
    const due = waiting;
    waiting = [];
    due.forEach((done) => done());
  };
  return { keyboard, sent, window, momentOver };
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
    const { keyboard, sent, momentOver } = setUp();
    keyboard.shown('a');
    keyboard.pageFocused('a');
    // The person goes to the address bar, then another tab is shown, then a failed page.
    keyboard.uiFocused();
    momentOver();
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

  describe('where the system gives the keyboard to the window UI as the view that has it is destroyed', () => {
    it('hands the keyboard on to the page behind the one that closed', () => {
      const { keyboard, sent, momentOver } = setUp();
      keyboard.shown('a');
      keyboard.pageFocused('a');

      // Windows and Linux, as the tab of "a" closes: the window UI has the keyboard, then "a" is gone.
      keyboard.uiFocused();
      keyboard.shown('b');
      momentOver();

      expect(sent).toEqual(['b']);
    });

    it('tells the window UI that it has the keyboard when it draws what is behind the page that closed', () => {
      const { keyboard, sent, momentOver } = setUp();
      keyboard.shown('a');
      keyboard.pageFocused('a');

      keyboard.uiFocused();
      keyboard.shown(null);
      momentOver();

      expect(sent).toEqual(['ui']);
    });

    it('hands the keyboard on once', () => {
      const { keyboard, sent, momentOver } = setUp();
      keyboard.shown('a');
      keyboard.pageFocused('a');
      keyboard.uiFocused();
      keyboard.shown('b');
      keyboard.shown('b');
      momentOver();
      keyboard.shown('b');
      expect(sent).toEqual(['b']);
    });

    it('still hands it on when the page is shown once more before it is gone', () => {
      const { keyboard, sent } = setUp();
      keyboard.shown('a');
      keyboard.pageFocused('a');
      keyboard.uiFocused();
      // Something else about the tabs changed in the same moment.
      keyboard.shown('a');
      expect(sent).toEqual([]);
      keyboard.shown('b');
      expect(sent).toEqual(['b']);
    });

    it('hands it on from a page the person went back into, as from any other', () => {
      const { keyboard, sent } = setUp();
      keyboard.shown('a');
      keyboard.pageFocused('a');
      // Into the window UI and back into the page, all within a moment. Then the page fails.
      keyboard.uiFocused();
      keyboard.pageFocused('a');
      keyboard.shown(null);
      expect(sent).toEqual(['ui']);
    });

    it('holds the keyboard back in a window behind others, and hands it on when the window comes forward', () => {
      const { keyboard, sent, window, momentOver } = setUp();
      keyboard.shown('a');
      keyboard.pageFocused('a');
      window.focused = false;

      keyboard.uiFocused();
      keyboard.shown('b');
      momentOver();
      expect(sent).toEqual([]);

      window.focused = true;
      keyboard.settle();
      expect(sent).toEqual(['b']);
    });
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

  describe('who holds it (held)', () => {
    it('follows the focus as it moves: a page focused, the UI focused, a page shown, the window unfocused', () => {
      const { keyboard, window } = setUp();
      expect(keyboard.held()).toBeNull();

      keyboard.shown('a');
      keyboard.pageFocused('a');
      expect(keyboard.held()).toBe('a');

      keyboard.uiFocused();
      expect(keyboard.held()).toBeNull();

      keyboard.pageFocused('a');
      // Another tab is shown: the keyboard follows it.
      keyboard.shown('b');
      expect(keyboard.held()).toBe('b');

      // The window goes behind others and a failed page takes the place of the page: the keyboard is held
      // back, and Oriel's bookkeeping still says the page that had it.
      window.focused = false;
      keyboard.shown(null);
      expect(keyboard.held()).toBe('b');
      window.focused = true;
      keyboard.settle();
      expect(keyboard.held()).toBeNull();
    });

    it('says the page the browser put the keyboard in', () => {
      const { keyboard, sent } = setUp();
      keyboard.shown('a');
      keyboard.focus('a');
      expect(sent).toEqual(['a']);
      expect(keyboard.held()).toBe('a');
    });
  });

  describe('focus while the window is behind others (AM-6)', () => {
    it('calls no focus at all, and settle() hands it on', () => {
      const window = { focused: false };
      const focusPage = vi.fn();
      const focusUi = vi.fn();
      const keyboard = createKeyboard<string>({
        windowFocused: () => window.focused,
        focusPage,
        focusUi,
        afterThisMoment: (done) => done(),
      });
      keyboard.shown('a');
      keyboard.focus('a');
      keyboard.pageFocused('a');
      keyboard.shown('b');
      keyboard.focus('b');
      keyboard.shown(null);
      keyboard.shown('b');
      keyboard.settle();
      expect(focusPage).not.toHaveBeenCalled();
      expect(focusUi).not.toHaveBeenCalled();

      window.focused = true;
      keyboard.settle();
      expect(focusPage).toHaveBeenCalledTimes(1);
      expect(focusPage).toHaveBeenCalledWith('b');
      expect(focusUi).not.toHaveBeenCalled();
      expect(keyboard.held()).toBe('b');
      // Once.
      keyboard.settle();
      expect(focusPage).toHaveBeenCalledTimes(1);
    });

    it('hands the held-back page the keyboard even when the system gave it to the window UI as the window came forward', () => {
      const { keyboard, sent, window } = setUp(false);
      keyboard.shown('a');
      keyboard.focus('a');
      expect(sent).toEqual([]);
      window.focused = true;
      keyboard.uiFocused();
      keyboard.settle();
      expect(sent).toEqual(['a']);
      expect(keyboard.held()).toBe('a');
    });

    it('drops the held-back page for a later wish of the window UI’s, said while the window is behind', () => {
      const { keyboard, sent, window } = setUp(false);
      keyboard.shown('a');
      keyboard.pageFocused('a');
      keyboard.focus('a');
      // A command wants the UI's keyboard (the window's `sendCommand`, through `keyboardWantsUi`).
      keyboard.wantUi();
      expect(keyboard.held()).toBeNull();
      window.focused = true;
      keyboard.settle();
      expect(sent).toEqual([]);
      expect(keyboard.held()).toBeNull();
      // A page wished after that wins again.
      window.focused = false;
      keyboard.focus('a');
      window.focused = true;
      keyboard.settle();
      expect(sent).toEqual(['a']);
    });

    it('keeps the held-back page when the system gives the window UI the keyboard while the window is behind', () => {
      const { keyboard, sent, window } = setUp(false);
      keyboard.shown('a');
      keyboard.focus('a');
      // Another tab's view is destroyed (Windows, Linux): the system hands the window UI the keyboard. That is no
      // wish of anyone's, and the page's wish stands.
      keyboard.uiFocused();
      window.focused = true;
      keyboard.settle();
      expect(sent).toEqual(['a']);
      expect(keyboard.held()).toBe('a');
    });

    it('takes a command’s wish for the window UI as no hand-over from the page that had the keyboard', () => {
      const { keyboard, sent, window } = setUp(false);
      keyboard.shown('a');
      keyboard.pageFocused('a');
      keyboard.wantUi();
      // Another tab comes on show within the same moment: the page that had the keyboard is not given it back.
      keyboard.shown('b');
      expect(keyboard.held()).toBeNull();
      window.focused = true;
      keyboard.settle();
      expect(sent).toEqual([]);
    });

    it('gives a held-back page nothing once another is on show, and hands on to that one', () => {
      const { keyboard, sent, window } = setUp(false);
      keyboard.shown('a');
      keyboard.focus('a');
      keyboard.shown(null);
      window.focused = true;
      keyboard.settle();
      expect(sent).toEqual(['ui']);
    });
  });
});
