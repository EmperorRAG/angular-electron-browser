import { describe, expect, it } from 'vitest';
import { type Asker, type Challenge, mayAskToSignIn } from './sign-in-rules';

const PAGE = 'https://tides.example/reports';
const shows = (url = PAGE, goingTo: string | null = null): Asker => ({ url, goingTo });
const part = (url: string): Challenge => ({ url, navigation: false, proxy: false });
const load = (url: string): Challenge => ({ url, navigation: true, proxy: false });

describe('mayAskToSignIn', () => {
  describe('a proxy', () => {
    it('may always ask, whatever the request is for', () => {
      const proxy = { url: 'https://elsewhere.example/pixel.png', navigation: false, proxy: true };
      expect(mayAskToSignIn(proxy, shows())).toBe(true);
      expect(mayAskToSignIn({ ...proxy, url: 'not an address' }, shows('oriel://newtab/'))).toBe(
        true,
      );
    });
  });

  describe('the page the tab is going to', () => {
    it('may ask, from any page and from Oriel’s own', () => {
      const staff = 'https://staff.example/';
      expect(mayAskToSignIn(load(staff), shows(PAGE, staff))).toBe(true);
      expect(mayAskToSignIn(load(staff), shows('oriel://newtab/', staff))).toBe(true);
    });

    it('is the same page whatever part of it the address points at', () => {
      expect(
        mayAskToSignIn(load('https://staff.example/'), shows(PAGE, 'https://staff.example/#rota')),
      ).toBe(true);
    });

    it('is not a frame that goes to another server at the same time', () => {
      expect(
        mayAskToSignIn(load('https://ads.example/frame'), shows(PAGE, 'https://staff.example/')),
      ).toBe(false);
    });

    it('is not a part of a page, even at the address the tab is going to', () => {
      const staff = 'https://staff.example/';
      expect(mayAskToSignIn(part(staff), shows(PAGE, staff))).toBe(false);
    });

    it('is nothing while the tab is going nowhere', () => {
      for (const goingTo of [null, undefined]) {
        expect(
          mayAskToSignIn(load('https://staff.example/'), { url: PAGE, goingTo } as Asker),
        ).toBe(false);
      }
      expect(mayAskToSignIn(load('https://staff.example/'), { url: PAGE })).toBe(false);
    });
  });

  describe('the server of the page on show', () => {
    it('may ask for a part of the page and for a frame', () => {
      expect(mayAskToSignIn(part('https://tides.example/chart.png'), shows())).toBe(true);
      expect(mayAskToSignIn(load('https://tides.example/frame'), shows())).toBe(true);
    });

    it('is the same server over a socket, and with or without encryption', () => {
      expect(mayAskToSignIn(part('wss://tides.example/live'), shows())).toBe(true);
      expect(mayAskToSignIn(part('http://tides.example/chart.png'), shows())).toBe(true);
    });

    it('is told by its port too, when that is not the usual one', () => {
      const local = 'http://127.0.0.1:4310/hello';
      expect(mayAskToSignIn(part('http://127.0.0.1:4310/auth'), shows(local))).toBe(true);
      expect(mayAskToSignIn(part('http://127.0.0.1:4311/auth'), shows(local))).toBe(false);
      expect(mayAskToSignIn(part('https://tides.example:8443/x'), shows())).toBe(false);
      // The usual port, written out or not, is the same server.
      expect(mayAskToSignIn(part('https://tides.example:443/x'), shows())).toBe(true);
    });
  });

  describe('another server', () => {
    it.each([
      ['an image from elsewhere', part('https://elsewhere.example/pixel.png')],
      ['a frame that goes elsewhere', load('https://elsewhere.example/frame')],
      ['another name under the same domain', part('https://api.tides.example/data')],
      ['a name that only starts the same', part('https://tides.example.evil.example/x')],
      [
        'the same name by another spelling of the address',
        part('https://tides.example@evil.example/x'),
      ],
    ])('may not ask: %s', (_what, challenge) => {
      expect(mayAskToSignIn(challenge, shows())).toBe(false);
    });

    it('may not ask on one of Oriel’s own pages, which is on no server', () => {
      expect(mayAskToSignIn(part('https://tides.example/x'), shows('oriel://newtab/'))).toBe(false);
      expect(mayAskToSignIn(part('oriel://newtab/x'), shows('oriel://newtab/'))).toBe(false);
    });
  });

  describe('a challenge that is not what it should be', () => {
    it('may not ask, and throws nothing', () => {
      const odd = [
        { url: 'not an address', navigation: false, proxy: false },
        { url: '', navigation: true, proxy: false },
        { url: 42, navigation: true, proxy: false },
        { navigation: true, proxy: 'yes' },
        {},
      ] as unknown as Challenge[];
      for (const challenge of odd) {
        expect(() => mayAskToSignIn(challenge, shows(PAGE, 'not an address'))).not.toThrow();
        expect(mayAskToSignIn(challenge, shows(PAGE, 'not an address'))).toBe(false);
      }
    });

    it('takes a tab at no address to be on no server', () => {
      expect(mayAskToSignIn(part('https://tides.example/x'), shows('about:blank'))).toBe(false);
      expect(mayAskToSignIn(part('https://tides.example/x'), {} as Asker)).toBe(false);
    });
  });
});
