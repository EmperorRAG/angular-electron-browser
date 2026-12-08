import { TestBed } from '@angular/core/testing';
import { type Notice, Notifier } from './notifier';

const REMOVED: Notice = { message: 'Bookmark removed' };
const DOWNLOADED: Notice = { message: 'Downloaded “harbour-map.png”' };

describe('Notifier', () => {
  it('has nothing to show until something is said', () => {
    const notifier = TestBed.inject(Notifier);

    expect(notifier.current()).toBeNull();
    expect(notifier.turn()).toBe(0);
  });

  it('shows the newest notice: it takes the place of the one before it', () => {
    const notifier = TestBed.inject(Notifier);

    notifier.show(REMOVED);
    notifier.show(DOWNLOADED);

    expect(notifier.current()).toBe(DOWNLOADED);
    // Nothing waits behind it.
    notifier.dismiss();
    expect(notifier.current()).toBeNull();
  });

  it('counts every notice shown, the same one shown again too', () => {
    const notifier = TestBed.inject(Notifier);

    notifier.show(REMOVED);
    notifier.show(REMOVED);

    expect(notifier.current()).toBe(REMOVED);
    expect(notifier.turn()).toBe(2);
  });

  it('takes away a notice by name only while that one is on show', () => {
    const notifier = TestBed.inject(Notifier);
    notifier.show(REMOVED);
    notifier.show(DOWNLOADED);

    // The first one's action has run by now, and asks for its own notice to go: it has gone already.
    notifier.dismiss(REMOVED);
    expect(notifier.current()).toBe(DOWNLOADED);

    notifier.dismiss(DOWNLOADED);
    expect(notifier.current()).toBeNull();
  });
});
