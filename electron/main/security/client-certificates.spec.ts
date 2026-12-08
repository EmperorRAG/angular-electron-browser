import type { Certificate, Event, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { type ClientCertificateListener, refuseClientCertificates } from './client-certificates';

function setUp() {
  const heard: ClientCertificateListener[] = [];
  refuseClientCertificates({
    on: (event, listener) => {
      expect(event).toBe('select-client-certificate');
      heard.push(listener);
    },
  });
  return {
    heard,
    /** A server asks for a certificate, as Electron tells of it. */
    ask(contents: WebContents | null, certificates: Certificate[]) {
      const event = { preventDefault: vi.fn() };
      const callback = vi.fn<(certificate?: Certificate) => void>();
      for (const listener of heard) {
        listener(
          event as unknown as Event,
          contents,
          'https://intranet.example/',
          certificates,
          callback,
        );
      }
      return { event, callback };
    },
  };
}

const certificate = (subjectName: string): Certificate => ({ subjectName }) as Certificate;

describe('refuseClientCertificates', () => {
  it('listens once', () => {
    expect(setUp().heard).toHaveLength(1);
  });

  it('sends no certificate, and keeps Electron from sending the first one', () => {
    const { ask } = setUp();
    const { event, callback } = ask({} as WebContents, [
      certificate('Ada Marsh (work)'),
      certificate('Ada Marsh (card)'),
    ]);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(callback).toHaveBeenCalledOnce();
    expect(callback).toHaveBeenCalledWith();
  });

  it('answers the same way for a request of the main process, which has no page', () => {
    const { ask } = setUp();
    const { event, callback } = ask(null, [certificate('Ada Marsh (work)')]);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(callback).toHaveBeenCalledWith();
  });

  it('answers when the store holds no certificate at all', () => {
    const { ask } = setUp();
    const { event, callback } = ask({} as WebContents, []);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(callback).toHaveBeenCalledWith();
  });
});
