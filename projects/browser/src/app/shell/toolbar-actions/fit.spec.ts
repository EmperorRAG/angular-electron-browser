import { type ActionsWanted, fitActions } from './fit';

const NONE: ActionsWanted = {
  question: false,
  popups: false,
  zoom: false,
  translate: false,
  star: false,
  downloads: false,
  private: false,
};
const UNPINNED = { zoom: false, translate: false, downloads: false };

/**
 * What the address bar and the actions share in the narrowest window, 480px wide: the rest goes to the three
 * navigation buttons and to the toolbar's padding and gaps.
 */
const NARROW = 320;

describe('fitActions', () => {
  it('shows everything that applies while the room is not known', () => {
    const wanted = {
      ...NONE,
      zoom: true,
      translate: true,
      star: true,
      downloads: true,
      private: true,
    };
    expect(fitActions(wanted, null, UNPINNED)).toEqual({
      zoom: true,
      translate: true,
      downloads: true,
      privateWord: true,
    });
  });

  it('never shows what does not apply', () => {
    expect(fitActions(NONE, 2000, UNPINNED)).toEqual({
      zoom: false,
      translate: false,
      downloads: false,
      privateWord: false,
    });
  });

  it('keeps the zoom, the star and the downloads in the narrowest window', () => {
    const wanted = { ...NONE, zoom: true, star: true, downloads: true };
    expect(fitActions(wanted, NARROW, UNPINNED)).toEqual({
      zoom: true,
      translate: false,
      downloads: true,
      privateWord: false,
    });
  });

  it('drops the word "Private" first', () => {
    const wanted = { ...NONE, star: true, downloads: true, private: true };
    expect(fitActions(wanted, NARROW, UNPINNED)).toEqual({
      zoom: false,
      translate: false,
      downloads: true,
      privateWord: false,
    });
    expect(fitActions(wanted, NARROW + 60, UNPINNED).privateWord).toBe(true);
  });

  it('drops the Downloads button next, and the zoom button last', () => {
    const crowded = { ...NONE, popups: true, zoom: true, star: true, downloads: true };
    expect(fitActions(crowded, NARROW, UNPINNED)).toEqual({
      zoom: true,
      translate: false,
      downloads: false,
      privateWord: false,
    });
    const full = { ...crowded, question: true };
    expect(fitActions(full, NARROW, UNPINNED)).toEqual({
      zoom: false,
      translate: false,
      downloads: false,
      privateWord: false,
    });
  });

  it('keeps an action whose popup is open, and lets the other one make room', () => {
    const full = { ...NONE, question: true, popups: true, zoom: true, star: true, downloads: true };
    expect(fitActions(full, NARROW, { zoom: false, translate: false, downloads: true })).toEqual({
      zoom: false,
      translate: false,
      downloads: true,
      privateWord: false,
    });
    expect(fitActions(full, NARROW, { zoom: true, translate: false, downloads: false })).toEqual({
      zoom: true,
      translate: false,
      downloads: false,
      privateWord: false,
    });
  });

  it('drops the Translate button after the zoom button, and keeps it while its popup is open', () => {
    const crowded = {
      ...NONE,
      popups: true,
      zoom: true,
      translate: true,
      star: true,
      downloads: true,
    };
    expect(fitActions(crowded, NARROW, UNPINNED)).toEqual({
      zoom: false,
      translate: true,
      downloads: false,
      privateWord: false,
    });
    const full = { ...crowded, question: true };
    expect(fitActions(full, NARROW, UNPINNED)).toEqual({
      zoom: false,
      translate: false,
      downloads: false,
      privateWord: false,
    });
    expect(fitActions(full, NARROW, { ...UNPINNED, translate: true }).translate).toBe(true);
  });
});
