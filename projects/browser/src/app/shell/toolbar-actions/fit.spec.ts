import { type ActionsWanted, fitActions } from './fit';

const NONE: ActionsWanted = {
  question: false,
  popups: false,
  zoom: false,
  star: false,
  downloads: false,
  private: false,
};
const UNPINNED = { zoom: false, downloads: false };

/**
 * What the address bar and the actions share in the narrowest window, 480px wide: the rest goes to the three
 * navigation buttons and to the toolbar's padding and gaps.
 */
const NARROW = 320;

describe('fitActions', () => {
  it('shows everything that applies while the room is not known', () => {
    const wanted = { ...NONE, zoom: true, star: true, downloads: true, private: true };
    expect(fitActions(wanted, null, UNPINNED)).toEqual({
      zoom: true,
      downloads: true,
      privateWord: true,
    });
  });

  it('never shows what does not apply', () => {
    expect(fitActions(NONE, 2000, UNPINNED)).toEqual({
      zoom: false,
      downloads: false,
      privateWord: false,
    });
  });

  it('keeps the zoom, the star and the downloads in the narrowest window', () => {
    const wanted = { ...NONE, zoom: true, star: true, downloads: true };
    expect(fitActions(wanted, NARROW, UNPINNED)).toEqual({
      zoom: true,
      downloads: true,
      privateWord: false,
    });
  });

  it('drops the word "Private" first', () => {
    const wanted = { ...NONE, star: true, downloads: true, private: true };
    expect(fitActions(wanted, NARROW, UNPINNED)).toEqual({
      zoom: false,
      downloads: true,
      privateWord: false,
    });
    expect(fitActions(wanted, NARROW + 60, UNPINNED).privateWord).toBe(true);
  });

  it('drops the Downloads button next, and the zoom button last', () => {
    const crowded = { ...NONE, popups: true, zoom: true, star: true, downloads: true };
    expect(fitActions(crowded, NARROW, UNPINNED)).toEqual({
      zoom: true,
      downloads: false,
      privateWord: false,
    });
    const full = { ...crowded, question: true };
    expect(fitActions(full, NARROW, UNPINNED)).toEqual({
      zoom: false,
      downloads: false,
      privateWord: false,
    });
  });

  it('keeps an action whose popup is open, and lets the other one make room', () => {
    const full = { ...NONE, question: true, popups: true, zoom: true, star: true, downloads: true };
    expect(fitActions(full, NARROW, { zoom: false, downloads: true })).toEqual({
      zoom: false,
      downloads: true,
      privateWord: false,
    });
    expect(fitActions(full, NARROW, { zoom: true, downloads: false })).toEqual({
      zoom: true,
      downloads: false,
      privateWord: false,
    });
  });
});
