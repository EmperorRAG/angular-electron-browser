/**
 * Which certificate problems a person may choose to pass, and what such a choice covers. Pure.
 *
 * Electron hands every certificate problem to the app and takes its yes for an answer, whatever the problem.
 * Two things Chromium decides for Chrome never reach an Electron app: which problems are final, and that a site
 * which demands a safe connection (HSTS) gets no exception. The first is decided here, by Chromium's own list.
 * The second cannot be: Electron does not say which sites demand it.
 */

/** Chromium's numbers for a problem with a certificate: `ERR_CERT_COMMON_NAME_INVALID` to just above `ERR_CERT_END`. */
const FIRST_CERTIFICATE_ERROR = -200;
const CERTIFICATE_ERRORS_END = -220;

/**
 * The problems Chromium lets a person pass, by number (`IsCertErrorFatal` in its
 * `components/security_interstitials/core/ssl_error_options_mask.cc`, read at the version Electron ships).
 * Every other problem is final: a certificate that was revoked, one that cannot be read, and whatever a later
 * Chromium adds.
 */
const PASSABLE: ReadonlySet<number> = new Set([
  -200, // ERR_CERT_COMMON_NAME_INVALID
  -201, // ERR_CERT_DATE_INVALID
  -202, // ERR_CERT_AUTHORITY_INVALID
  -204, // ERR_CERT_NO_REVOCATION_MECHANISM
  -205, // ERR_CERT_UNABLE_TO_CHECK_REVOCATION
  -208, // ERR_CERT_WEAK_SIGNATURE_ALGORITHM
  -210, // ERR_CERT_NON_UNIQUE_NAME
  -211, // ERR_CERT_WEAK_KEY
  -212, // ERR_CERT_NAME_CONSTRAINT_VIOLATION
  -213, // ERR_CERT_VALIDITY_TOO_LONG
  -214, // ERR_CERTIFICATE_TRANSPARENCY_REQUIRED
  -217, // ERR_CERT_KNOWN_INTERCEPTION_BLOCKED
  -219, // ERR_CERT_SELF_SIGNED_LOCAL_NETWORK
]);

/** Whether a load failed because of the site's certificate. */
export function isCertificateError(code: number): boolean {
  return code <= FIRST_CERTIFICATE_ERROR && code > CERTIFICATE_ERRORS_END;
}

/** Whether a person may be offered a way past this problem. */
export function isPassable(code: number): boolean {
  return PASSABLE.has(code);
}

/**
 * A problem's name as both of Electron's events write it. `certificate-error` says
 * `net::ERR_CERT_DATE_INVALID` and `did-fail-load` says `ERR_CERT_DATE_INVALID`.
 */
export function problemName(error: string): string {
  return error.replace(/^net::/, '');
}

/** What a certificate problem was about, as it is kept between the problem and the person's decision. */
export interface CertificateProblem {
  /** The host that showed the certificate, with its port when it has one. */
  readonly host: string;
  /** The certificate's fingerprint, as Electron gives it. */
  readonly fingerprint: string;
  /** The problem's name, without `net::`. */
  readonly error: string;
}

/**
 * What a decision to go on covers: this host showing this very certificate with this very problem. Another
 * certificate for the host, or another problem with the same one, is asked about again.
 */
export function exceptionKey({ host, fingerprint, error }: CertificateProblem): string {
  return JSON.stringify([host, fingerprint, error]);
}

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).host : '';
}

/** A request that met a certificate problem (Electron's `certificate-error`). */
export interface CertificateRequest {
  readonly url: string;
  /** The problem as the event names it, such as `net::ERR_CERT_DATE_INVALID`. */
  readonly error: string;
  readonly fingerprint: string;
  /** The request is for the tab's own page, not for a frame or a file inside it. */
  readonly mainFrame: boolean;
}

/** A page that did not load because of its certificate (Electron's `did-fail-load`). */
export interface CertificateFailure {
  readonly code: number;
  readonly description: string;
  readonly failedUrl: string;
}

/**
 * One tab's dealings with certificate problems: which requests go on, and whether the person may pass the
 * warning the tab shows.
 */
export interface CertificateGate {
  /**
   * A request of the tab met a certificate problem. True when it may go on: only when the person already chose
   * that for this host, this certificate and this problem.
   */
  met(request: CertificateRequest): boolean;
  /**
   * The tab's page did not load because of its certificate. True when the person may be offered a way on: the
   * problem is one Chromium lets a person pass, and it is known which certificate it is about.
   */
  failed(failure: CertificateFailure): boolean;
  /**
   * The person chose to go on to `failedUrl`. True when that was theirs to choose: the tab's warning is about
   * that very address and may be passed. The choice then covers the problem the warning was about.
   */
  pass(failedUrl: string): boolean;
  /** The tab shows something else now: nothing is on offer. */
  clear(): void;
}

/**
 * @param exceptions What the person chose to pass, as `exceptionKey` writes it. A profile's tabs share it, and
 *   it goes when the browser quits.
 */
export function createCertificateGate(exceptions: Set<string>): CertificateGate {
  /** The newest problem the tab's own page met, until the load it stopped is reported. */
  let met: CertificateProblem | null = null;
  /** What the warning on show is about, while the person may pass it. */
  let offered: { readonly problem: CertificateProblem; readonly failedUrl: string } | null = null;

  return {
    met({ url, error, fingerprint, mainFrame }) {
      const problem = { host: hostOf(url), fingerprint, error: problemName(error) };
      if (exceptions.has(exceptionKey(problem))) {
        return true;
      }
      if (mainFrame) {
        met = problem;
      }
      return false;
    },
    failed({ code, description, failedUrl }) {
      const problem = met;
      met = null;
      // A problem that belongs to another load (another host, another fault) is not this warning's to offer.
      const known =
        problem !== null &&
        problem.host !== '' &&
        problem.fingerprint !== '' &&
        problem.host === hostOf(failedUrl) &&
        problem.error === problemName(description);
      offered = problem && known && isPassable(code) ? { problem, failedUrl } : null;
      return offered !== null;
    },
    pass(failedUrl) {
      if (offered?.failedUrl !== failedUrl) {
        return false;
      }
      exceptions.add(exceptionKey(offered.problem));
      offered = null;
      return true;
    },
    clear() {
      met = null;
      offered = null;
    },
  };
}
