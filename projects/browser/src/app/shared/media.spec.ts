import { MediaMatcher } from '@angular/cdk/layout';
import { TestBed } from '@angular/core/testing';
import { mediaMatches } from './media';

/** One media query list that holds or not as the test says. */
function fakeList(matches: boolean) {
  const list = Object.assign(new EventTarget(), { matches, media: '' });
  return {
    list,
    set(next: boolean): void {
      list.matches = next;
      list.dispatchEvent(new Event('change'));
    },
  };
}

function provide(list: EventTarget): string[] {
  const asked: string[] = [];
  TestBed.configureTestingModule({
    providers: [
      {
        provide: MediaMatcher,
        useValue: {
          matchMedia: (query: string) => {
            asked.push(query);
            return list;
          },
        },
      },
    ],
  });
  return asked;
}

describe('mediaMatches', () => {
  it('says whether the query holds, and follows it', () => {
    const media = fakeList(false);
    const asked = provide(media.list);
    const low = TestBed.runInInjectionContext(() => mediaMatches('(max-height: 96px)'));
    expect(asked).toEqual(['(max-height: 96px)']);
    expect(low()).toBe(false);

    media.set(true);
    expect(low()).toBe(true);
    media.set(false);
    expect(low()).toBe(false);
  });

  it('starts from a query that holds already', () => {
    const media = fakeList(true);
    provide(media.list);
    expect(TestBed.runInInjectionContext(() => mediaMatches('(min-width: 1px)'))()).toBe(true);
  });

  it('stops following when what asked is gone', () => {
    const media = fakeList(false);
    provide(media.list);
    const low = TestBed.runInInjectionContext(() => mediaMatches('(max-height: 96px)'));

    TestBed.resetTestingModule();
    media.set(true);
    expect(low()).toBe(false);
  });
});
