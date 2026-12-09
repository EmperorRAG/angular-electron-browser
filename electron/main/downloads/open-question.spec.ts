import { describe, expect, it } from 'vitest';
import { CANCEL_BUTTON, OPEN_BUTTON, openQuestion } from './open-question';

describe('openQuestion', () => {
  it('names the file, says what such a file can do, and offers to open it or not', () => {
    expect(openQuestion('install.sh')).toEqual({
      message: 'Open “install.sh”?',
      detail:
        'Files of this kind can run programs on your computer or change how it is set up. Open it only if you trust where it came from.',
      buttons: ['Open', 'Cancel'],
    });
  });

  it('opens with the first button, and keeps the file closed with the one a key pressed in haste chooses', () => {
    const { buttons } = openQuestion('setup.exe');
    expect(buttons[OPEN_BUTTON]).toBe('Open');
    expect(buttons[CANCEL_BUTTON]).toBe('Cancel');
  });

  it('keeps the end of a long name in sight: it says what opening the file does', () => {
    const { message } = openQuestion(`holiday-photos-${'a'.repeat(200)}.pdf.exe`);
    expect(message.length).toBeLessThan(90);
    expect(message.startsWith('Open “holiday-photos-')).toBe(true);
    expect(message.endsWith('.pdf.exe”?')).toBe(true);
  });

  it('lets a name end neither its quotation nor its line, nor turn the text around', () => {
    const { message } = openQuestion('report”.pdf\n“Open this instead‮gnp.exe');
    expect(message.split('\n')).toHaveLength(1);
    expect(message).not.toContain('‮');
    // The marks around the name are the question's own, and the only ones.
    expect(message.match(/[“”"]/g)).toEqual(['“', '”']);
  });

  it('asks about "this file" when the name has nothing to show', () => {
    expect(openQuestion('').message).toBe('Open this file?');
    expect(openQuestion('‮\n').message).toBe('Open this file?');
  });
});
