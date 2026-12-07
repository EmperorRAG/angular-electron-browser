import { app as electronApp, type Certificate, type Event, type WebContents } from 'electron';

/** A listener of Electron's `select-client-certificate` event. */
export type ClientCertificateListener = (
  event: Event,
  contents: WebContents | null,
  url: string,
  certificates: Certificate[],
  callback: (certificate?: Certificate) => void,
) => void;

/**
 * A server may ask the browser to prove who the person is with a certificate from the system's store. Left
 * alone, Electron answers with the first certificate it finds: to any site that asks, to whatever a page
 * loads from it, and without a word. A work identity or a smart card would name the person to whoever asked.
 *
 * Until Oriel can ask the person which certificate to use, it sends none. The server then answers as it does
 * to anybody without one.
 */
export function refuseClientCertificates(app: {
  on(event: 'select-client-certificate', listener: ClientCertificateListener): unknown;
}): void {
  app.on('select-client-certificate', (event, _contents, _url, _certificates, callback) => {
    event.preventDefault();
    callback();
  });
}

/** Call once, before the first window opens. */
export function guardClientCertificates(): void {
  refuseClientCertificates(electronApp);
}
