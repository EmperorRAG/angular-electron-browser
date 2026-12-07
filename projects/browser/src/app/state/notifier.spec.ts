import { TestBed } from '@angular/core/testing';
import { Notifier } from './notifier';

describe('Notifier', () => {
  it('shows notices one at a time, in the order they came', () => {
    const notifier = TestBed.inject(Notifier);
    expect(notifier.current()).toBeNull();

    notifier.show({ message: 'Bookmark removed' });
    notifier.show({ message: 'Download finished' });
    expect(notifier.current()?.message).toBe('Bookmark removed');

    notifier.dismiss();
    expect(notifier.current()?.message).toBe('Download finished');

    notifier.dismiss();
    expect(notifier.current()).toBeNull();
  });
});
