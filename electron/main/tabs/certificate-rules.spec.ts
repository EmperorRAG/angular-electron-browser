import { describe, expect, it } from 'vitest';
import {
  type CertificateGate,
  createCertificateGate,
  exceptionKey,
  isCertificateError,
  isPassable,
  problemName,
} from './certificate-rules';

const SITE = 'https://tides.example/za/hout-bay';
const FINGERPRINT = 'sha256/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const OTHER_FINGERPRINT = 'sha256/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=';
const AUTHORITY = -202;
const REVOKED = -206;

/** The tab's own page meets a problem and does not load, as Electron reports the two. */
function fail(
  gate: CertificateGate,
  {
    url = SITE,
    name = 'ERR_CERT_AUTHORITY_INVALID',
    code = AUTHORITY,
    fingerprint = FINGERPRINT,
  } = {},
): boolean {
  expect(gate.met({ url, error: `net::${name}`, fingerprint, mainFrame: true })).toBe(false);
  return gate.failed({ code, description: name, failedUrl: url });
}

describe('certificate problems', () => {
  it('knows a certificate error by its number', () => {
    expect([-199, -200, -207, -219, -220, -3, 0].map(isCertificateError)).toEqual([
      false,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it('lets a person pass the problems Chromium lets them pass', () => {
    const passable = [-200, -201, -202, -204, -205, -208, -210, -211, -212, -213, -214, -217, -219];
    for (let code = -200; code > -220; code--) {
      expect(isPassable(code), String(code)).toBe(passable.includes(code));
    }
  });

  it('lets nobody pass a revoked certificate, one that cannot be read, or a problem it does not know', () => {
    // ERR_CERT_CONTAINS_ERRORS, ERR_CERT_REVOKED, ERR_CERT_INVALID, and numbers no Chromium uses yet.
    expect([-203, -206, -207, -209, -215, -216, -218, -150, -220, 0].some(isPassable)).toBe(false);
  });

  it('reads one name out of both of Electron’s spellings', () => {
    expect(problemName('net::ERR_CERT_DATE_INVALID')).toBe('ERR_CERT_DATE_INVALID');
    expect(problemName('ERR_CERT_DATE_INVALID')).toBe('ERR_CERT_DATE_INVALID');
  });

  it('keys a decision on the host, the certificate and the problem together', () => {
    const problem = {
      host: 'tides.example',
      fingerprint: FINGERPRINT,
      error: 'ERR_CERT_DATE_INVALID',
    };
    const keys = new Set([
      exceptionKey(problem),
      exceptionKey({ ...problem, host: 'tides.example:8443' }),
      exceptionKey({ ...problem, fingerprint: OTHER_FINGERPRINT }),
      exceptionKey({ ...problem, error: 'ERR_CERT_AUTHORITY_INVALID' }),
    ]);

    expect(keys.size).toBe(4);
    // No part can be written so that it reads as another: the parts are not simply joined.
    expect(exceptionKey({ host: 'a","b', fingerprint: 'c', error: 'd' })).not.toBe(
      exceptionKey({ host: 'a', fingerprint: 'b","c', error: 'd' }),
    );
  });
});

describe('a tab’s certificate gate', () => {
  it('stops a page with a certificate problem, and offers a way on when the problem may be passed', () => {
    const exceptions = new Set<string>();
    const gate = createCertificateGate(exceptions);

    expect(fail(gate)).toBe(true);
    expect(exceptions.size).toBe(0);
  });

  it('offers no way on past a problem that is final', () => {
    const exceptions = new Set<string>();
    const gate = createCertificateGate(exceptions);

    expect(fail(gate, { name: 'ERR_CERT_REVOKED', code: REVOKED })).toBe(false);
    expect(gate.pass(SITE)).toBe(false);
    expect(exceptions.size).toBe(0);
  });

  it('lets the page load once the person has chosen to go on, and not before', () => {
    const exceptions = new Set<string>();
    const gate = createCertificateGate(exceptions);
    const request = {
      url: SITE,
      error: 'net::ERR_CERT_AUTHORITY_INVALID',
      fingerprint: FINGERPRINT,
      mainFrame: true,
    };
    fail(gate);

    expect(gate.met(request)).toBe(false);
    expect(gate.pass(SITE)).toBe(true);
    expect(gate.met(request)).toBe(true);
    // The frames and files of the page come from the same host with the same certificate.
    expect(gate.met({ ...request, url: 'https://tides.example/chart.js', mainFrame: false })).toBe(
      true,
    );
  });

  it('takes the choice once: a second press adds nothing', () => {
    const exceptions = new Set<string>();
    const gate = createCertificateGate(exceptions);
    fail(gate);

    expect(gate.pass(SITE)).toBe(true);
    expect(gate.pass(SITE)).toBe(false);
    expect(exceptions.size).toBe(1);
  });

  it('refuses a choice made for another address than the one the warning is about', () => {
    const exceptions = new Set<string>();
    const gate = createCertificateGate(exceptions);
    fail(gate, { url: 'https://nas.example/' });
    // The tab was sent on to another site, whose certificate also failed, while the person was reading.
    fail(gate, { url: 'https://bank.example/' });

    expect(gate.pass('https://nas.example/')).toBe(false);
    expect(exceptions.size).toBe(0);
    expect(gate.pass('https://bank.example/')).toBe(true);
    expect([...exceptions]).toEqual([
      exceptionKey({
        host: 'bank.example',
        fingerprint: FINGERPRINT,
        error: 'ERR_CERT_AUTHORITY_INVALID',
      }),
    ]);
  });

  it('asks again when the host shows another certificate, or the same one has another problem', () => {
    const exceptions = new Set<string>();
    const gate = createCertificateGate(exceptions);
    fail(gate);
    gate.pass(SITE);
    const request = {
      url: SITE,
      error: 'net::ERR_CERT_AUTHORITY_INVALID',
      fingerprint: FINGERPRINT,
      mainFrame: true,
    };

    expect(gate.met({ ...request, fingerprint: OTHER_FINGERPRINT })).toBe(false);
    expect(gate.met({ ...request, error: 'net::ERR_CERT_REVOKED' })).toBe(false);
    expect(gate.met({ ...request, url: 'https://tides.example:8443/' })).toBe(false);
    expect(gate.met({ ...request, url: 'https://other.example/' })).toBe(false);
    expect(gate.met(request)).toBe(true);
  });

  it('shares what was chosen with the profile’s other tabs, and forgets it when the profile does', () => {
    const exceptions = new Set<string>();
    const first = createCertificateGate(exceptions);
    const second = createCertificateGate(exceptions);
    const request = {
      url: SITE,
      error: 'net::ERR_CERT_AUTHORITY_INVALID',
      fingerprint: FINGERPRINT,
      mainFrame: true,
    };
    fail(first);
    first.pass(SITE);

    expect(second.met(request)).toBe(true);

    // "Clear browsing data" empties the set.
    exceptions.clear();

    expect(second.met(request)).toBe(false);
    expect(first.met(request)).toBe(false);
  });

  it('offers nothing when it does not know which certificate the failure is about', () => {
    const gate = createCertificateGate(new Set());

    // No problem was reported for the tab's own page.
    expect(
      gate.failed({ code: AUTHORITY, description: 'ERR_CERT_AUTHORITY_INVALID', failedUrl: SITE }),
    ).toBe(false);

    // A frame's problem is not the page's.
    gate.met({
      url: SITE,
      error: 'net::ERR_CERT_AUTHORITY_INVALID',
      fingerprint: FINGERPRINT,
      mainFrame: false,
    });
    expect(
      gate.failed({ code: AUTHORITY, description: 'ERR_CERT_AUTHORITY_INVALID', failedUrl: SITE }),
    ).toBe(false);

    // The problem reported was another site's, or another fault.
    gate.met({
      url: 'https://other.example/',
      error: 'net::ERR_CERT_AUTHORITY_INVALID',
      fingerprint: FINGERPRINT,
      mainFrame: true,
    });
    expect(
      gate.failed({ code: AUTHORITY, description: 'ERR_CERT_AUTHORITY_INVALID', failedUrl: SITE }),
    ).toBe(false);
    gate.met({
      url: SITE,
      error: 'net::ERR_CERT_DATE_INVALID',
      fingerprint: FINGERPRINT,
      mainFrame: true,
    });
    expect(
      gate.failed({ code: AUTHORITY, description: 'ERR_CERT_AUTHORITY_INVALID', failedUrl: SITE }),
    ).toBe(false);

    // A certificate without a fingerprint, or an address that is none, could stand for any other.
    expect(fail(gate, { fingerprint: '' })).toBe(false);
    expect(fail(gate, { url: 'not an address' })).toBe(false);
    expect(gate.pass(SITE)).toBe(false);
  });

  it('uses a reported problem for one failure only', () => {
    const gate = createCertificateGate(new Set());
    fail(gate);

    expect(
      gate.failed({ code: AUTHORITY, description: 'ERR_CERT_AUTHORITY_INVALID', failedUrl: SITE }),
    ).toBe(false);
    expect(gate.pass(SITE)).toBe(false);
  });

  it('offers nothing once the tab shows something else', () => {
    const exceptions = new Set<string>();
    const gate = createCertificateGate(exceptions);
    fail(gate);
    gate.clear();

    expect(gate.pass(SITE)).toBe(false);
    expect(exceptions.size).toBe(0);
  });
});
