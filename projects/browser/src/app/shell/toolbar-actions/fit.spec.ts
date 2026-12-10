import { type ActionsWanted, fitActions } from './fit';

const NONE: ActionsWanted = {
  question: false,
  popups: false,
  zoom: false,
  translate: false,
  star: false,
  downloads: false,
  extensions: false,
  private: false,
};
const UNPINNED = { zoom: false, translate: false, downloads: false, extensions: false };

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
      extensions: false,
      privateWord: true,
    });
  });

  it('never shows what does not apply', () => {
    expect(fitActions(NONE, 2000, UNPINNED)).toEqual({
      zoom: false,
      translate: false,
      downloads: false,
      extensions: false,
      privateWord: false,
    });
  });

  it('keeps the zoom, the star and the downloads in the narrowest window', () => {
    const wanted = { ...NONE, zoom: true, star: true, downloads: true };
    expect(fitActions(wanted, NARROW, UNPINNED)).toEqual({
      zoom: true,
      translate: false,
      downloads: true,
      extensions: false,
      privateWord: false,
    });
  });

  it('drops the word "Private" first', () => {
    const wanted = { ...NONE, star: true, downloads: true, private: true };
    expect(fitActions(wanted, NARROW, UNPINNED)).toEqual({
      zoom: false,
      translate: false,
      downloads: true,
      extensions: false,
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
      extensions: false,
      privateWord: false,
    });
    const full = { ...crowded, question: true };
    expect(fitActions(full, NARROW, UNPINNED)).toEqual({
      zoom: false,
      translate: false,
      downloads: false,
      extensions: false,
      privateWord: false,
    });
  });

  it('keeps an action whose popup is open, and lets the other one make room', () => {
    const full = { ...NONE, question: true, popups: true, zoom: true, star: true, downloads: true };
    expect(
      fitActions(full, NARROW, {
        zoom: false,
        translate: false,
        downloads: true,
        extensions: false,
      }),
    ).toEqual({
      zoom: false,
      translate: false,
      downloads: true,
      extensions: false,
      privateWord: false,
    });
    expect(
      fitActions(full, NARROW, {
        zoom: true,
        translate: false,
        downloads: false,
        extensions: false,
      }),
    ).toEqual({
      zoom: true,
      translate: false,
      downloads: false,
      extensions: false,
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
      extensions: false,
      privateWord: false,
    });
    const full = { ...crowded, question: true };
    expect(fitActions(full, NARROW, UNPINNED)).toEqual({
      zoom: false,
      translate: false,
      downloads: false,
      extensions: false,
      privateWord: false,
    });
    expect(fitActions(full, NARROW, { ...UNPINNED, translate: true }).translate).toBe(true);
  });

  it('counts the Extensions button, and shows it while the room is not known', () => {
    const wanted = { ...NONE, zoom: true, star: true, downloads: true, extensions: true };
    expect(fitActions(wanted, null, UNPINNED).extensions).toBe(true);
    // The zoom, the star and the downloads fit in the narrowest window; with the Extensions button they do not.
    expect(fitActions(wanted, NARROW, UNPINNED)).toEqual({
      zoom: true,
      translate: false,
      downloads: false,
      extensions: true,
      privateWord: false,
    });
  });

  it('drops the Extensions button after the zoom button and before the Translate button', () => {
    const crowded = {
      ...NONE,
      zoom: true,
      translate: true,
      star: true,
      downloads: true,
      extensions: true,
    };
    expect(fitActions(crowded, NARROW, UNPINNED)).toEqual({
      zoom: false,
      translate: true,
      downloads: false,
      extensions: true,
      privateWord: false,
    });
    const fuller = { ...crowded, popups: true };
    expect(fitActions(fuller, NARROW, UNPINNED)).toEqual({
      zoom: false,
      translate: true,
      downloads: false,
      extensions: false,
      privateWord: false,
    });
    const full = { ...fuller, question: true };
    expect(fitActions(full, NARROW, UNPINNED)).toEqual({
      zoom: false,
      translate: false,
      downloads: false,
      extensions: false,
      privateWord: false,
    });
  });

  it('keeps the Extensions button while its popup is open, and lets the Translate button make room', () => {
    const fuller = {
      ...NONE,
      popups: true,
      zoom: true,
      translate: true,
      star: true,
      downloads: true,
      extensions: true,
    };
    expect(fitActions(fuller, NARROW, { ...UNPINNED, extensions: true })).toEqual({
      zoom: false,
      translate: false,
      downloads: false,
      extensions: true,
      privateWord: false,
    });
  });
});
