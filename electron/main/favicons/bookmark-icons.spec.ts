import type { BookmarksState } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import { withBookmarkIcons } from './bookmark-icons';

const ICONS: Readonly<Record<string, string>> = {
  'https://tides.example/': 'oriel://chrome/_favicon/tides',
  'https://radio.example/live': 'oriel://chrome/_favicon/radio',
};
const iconOf = (url: string): string | null => ICONS[url] ?? null;

describe('withBookmarkIcons', () => {
  it('gives each bookmark the icon of its site, in folders too, and leaves the rest as it was', () => {
    const state: BookmarksState = {
      items: [
        { id: 'a', title: 'Tides', url: 'https://tides.example/' },
        {
          id: 'f',
          title: 'Listening',
          children: [
            { id: 'b', title: 'Radio', url: 'https://radio.example/live' },
            { id: 'c', title: 'Unknown', url: 'https://unknown.example/' },
          ],
        },
        { id: 'd', title: 'Own icon', url: 'https://tides.example/', favicon: 'data:image/png,x' },
      ],
    };

    expect(withBookmarkIcons(state, iconOf)).toEqual({
      items: [
        {
          id: 'a',
          title: 'Tides',
          url: 'https://tides.example/',
          favicon: 'oriel://chrome/_favicon/tides',
        },
        {
          id: 'f',
          title: 'Listening',
          children: [
            {
              id: 'b',
              title: 'Radio',
              url: 'https://radio.example/live',
              favicon: 'oriel://chrome/_favicon/radio',
            },
            { id: 'c', title: 'Unknown', url: 'https://unknown.example/', favicon: null },
          ],
        },
        { id: 'd', title: 'Own icon', url: 'https://tides.example/', favicon: 'data:image/png,x' },
      ],
    });
  });

  it('does not change the state it is given', () => {
    const state: BookmarksState = {
      items: [{ id: 'a', title: 'Tides', url: 'https://tides.example/' }],
    };
    withBookmarkIcons(state, iconOf);
    expect(state.items[0]).toEqual({ id: 'a', title: 'Tides', url: 'https://tides.example/' });
  });
});
