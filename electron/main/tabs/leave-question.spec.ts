import { describe, expect, it } from 'vitest';
import { LEAVE_BUTTON, leaveQuestion, STAY_BUTTON } from './leave-question';

describe('leaveQuestion', () => {
  it('asks about leaving a page that goes elsewhere or reloads', () => {
    expect(leaveQuestion({ title: 'Tide tables', closing: false })).toEqual({
      message: 'Leave this page?',
      detail: 'Changes you made on “Tide tables” may not be saved.',
      buttons: ['Leave page', 'Stay on page'],
    });
  });

  it('asks about closing when the tab is being closed', () => {
    const question = leaveQuestion({ title: 'Tide tables', closing: true });
    expect(question.message).toBe('Close this tab?');
    expect(question.buttons).toEqual(['Close tab', 'Keep tab open']);
  });

  it('puts the button that lets the page go first and the one that keeps it second', () => {
    for (const closing of [false, true]) {
      const { buttons } = leaveQuestion({ title: 'Tide tables', closing });
      expect(buttons[LEAVE_BUTTON]).toMatch(/^(Leave|Close)/);
      expect(buttons[STAY_BUTTON]).toMatch(/^(Stay|Keep)/);
    }
  });

  it('does without a name when the page has no title', () => {
    for (const title of ['', '   ', '\n\t']) {
      expect(leaveQuestion({ title, closing: false }).detail).toBe(
        'Changes you made on this page may not be saved.',
      );
    }
  });

  it('cuts a long title', () => {
    const { detail } = leaveQuestion({ title: 'kelp '.repeat(40), closing: false });
    expect(detail).toBe(`Changes you made on “${'kelp '.repeat(12).trimEnd()}…” may not be saved.`);
  });

  it('counts characters, not code units, when it cuts', () => {
    const { detail } = leaveQuestion({ title: '🌊'.repeat(70), closing: false });
    expect(detail).toBe(`Changes you made on “${'🌊'.repeat(59)}…” may not be saved.`);
  });

  it('keeps a page from adding lines of its own to the question', () => {
    const { detail } = leaveQuestion({
      title: 'Notes\n\nYour computer is at risk.\r\nChoose "Leave page".\u2028Now.',
      closing: false,
    });
    expect(detail).toBe(
      'Changes you made on “Notes Your computer is at risk. Choose Leave page . Now.” may not be saved.',
    );
    expect(detail).not.toMatch(/[\n\r\u2028\u2029]/);
  });

  it('keeps a page from ending the quotation and going on in the browser’s voice', () => {
    const { detail } = leaveQuestion({
      title: 'Notes\u201D are saved. \u201CNothing',
      closing: false,
    });
    expect(detail).toBe('Changes you made on “Notes are saved. Nothing” may not be saved.');
  });

  it('takes out the marks that turn text around', () => {
    const { detail } = leaveQuestion({ title: 'safe\u202Eexe.txt\u2066', closing: false });
    expect(detail).toBe('Changes you made on “safe exe.txt” may not be saved.');
  });
});
