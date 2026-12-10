import type { ControlHolder } from '@oriel/contract';
import { describe, expect, it, vi } from 'vitest';
import { vouchedQuestion } from '../extensions/questions';
import type { Ask, Question } from '../extensions/types';
import type { InvokeGate } from '../ipc/register';
import { commandWords } from '../ipc/vouch-words';
import type { Services } from '../services';
import type { OrielWindow } from '../windows/window';
import type { WindowManager } from '../windows/window-manager';
import { createCommandRunner } from './run-command';

vi.mock('../extensions/questions', async (original) => {
  const real = await original<typeof import('../extensions/questions')>();
  return { ...real, vouchedQuestion: vi.fn(real.vouchedQuestion) };
});

const CLAUDE: ControlHolder = { extensionId: 'claude', name: 'Claude' };

type Answer = Awaited<ReturnType<Ask>> | Error;

/** A window whose tab on show is `active`, over services that record what they are asked. */
function setUp(
  active: string | null,
  control: {
    holder?: ControlHolder | null;
    seeded?: boolean;
    answer?: Answer;
    asking?: boolean;
    /** The window holds its tab on show alone. */
    alone?: boolean;
    homepage?: string;
    mayOpen?: (url: string) => boolean;
    /** The tabs of the window, as the gate counts them for its last tab (`alone` says the same of one). */
    tabIds?: readonly string[];
  } = {},
) {
  const translation = { showOriginal: vi.fn() };
  const pictures = { showOriginal: vi.fn() };
  const settings = { get: () => ({ homepage: control.homepage ?? '' }) };
  const quit = vi.fn();
  const run = createCommandRunner({
    services: { translation, pictures, settings } as unknown as Services,
    windows: {} as WindowManager,
    quit,
  });
  const questions: Question[] = [];
  const answer: Answer =
    control.answer === undefined ? { yes: true, checked: false } : control.answer;
  // As the window's: a question counts as open from the moment it is asked until it is answered.
  let open = 0;
  const gate: InvokeGate = {
    controlled: () => control.holder ?? null,
    seeded: control.seeded ?? false,
    asking: () => open > 0 || control.asking === true,
    lastTab: () => {
      if (control.alone === true) {
        return active;
      }
      const ids = control.tabIds;
      return ids !== undefined && ids.length === 1 ? (ids[0] ?? null) : null;
    },
    ask: (question) => {
      questions.push(question);
      open += 1;
      const given = answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      return given.finally(() => {
        open -= 1;
      });
    },
  };
  const tabs = {
    leaveFullscreen: vi.fn(() => false),
    activeId: () => active,
    print: vi.fn(),
    open: vi.fn(),
    navigate: vi.fn(),
    close: vi.fn(),
    state: () => ({
      tabs: (control.tabIds ?? (active === null ? [] : [active])).map((id) => ({ id })),
    }),
  };
  const window = {
    tabs,
    gate,
    mayOpen: vi.fn(control.mayOpen ?? (() => true)),
    base: { close: vi.fn() },
    sendCommand: vi.fn(),
    stopControl: vi.fn(),
    openInternal: vi.fn(),
    toggleFullscreen: vi.fn(),
    isModal: () => true,
  };
  return {
    run,
    window: window as unknown as OrielWindow,
    fake: window,
    tabs,
    translation,
    pictures,
    quit,
    questions,
  };
}

/** Lets the question's promise and what follows it settle. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('"Show original"', () => {
  it('puts back both the text and the pictures of the tab on show', () => {
    const { run, window, translation, pictures } = setUp('tab-1');
    run('page.showOriginal', window, 'page');
    expect(translation.showOriginal).toHaveBeenCalledExactlyOnceWith('tab-1');
    expect(pictures.showOriginal).toHaveBeenCalledExactlyOnceWith('tab-1');
  });

  it('asks neither service when no tab is on show', () => {
    const { run, window, translation, pictures } = setUp(null);
    run('page.showOriginal', window, 'ui');
    expect(translation.showOriginal).not.toHaveBeenCalled();
    expect(pictures.showOriginal).not.toHaveBeenCalled();
  });
});

describe('the classes of commands while an extension controls the window', () => {
  it('asks before closing the window’s last tab, in `window.close`’s words, and closes it on a yes', async () => {
    const { run, window, tabs, questions } = setUp('tab-1', { holder: CLAUDE, alone: true });
    vi.mocked(vouchedQuestion).mockClear();
    run('tab.close', window, 'ui');
    expect(tabs.close).not.toHaveBeenCalled();
    await settle();
    const { what, action } = commandWords('window.close');
    expect(vouchedQuestion).toHaveBeenCalledExactlyOnceWith('Claude', what, action);
    expect(questions).toHaveLength(1);
    expect(tabs.close).toHaveBeenCalledExactlyOnceWith('tab-1');
  });

  it('keeps the window’s last tab on a no', async () => {
    const { run, window, tabs } = setUp('tab-1', {
      holder: CLAUDE,
      alone: true,
      answer: { yes: false, checked: false },
    });
    run('tab.close', window, 'page');
    await settle();
    expect(tabs.close).not.toHaveBeenCalled();
  });

  it('closes a tab that is not the last, or the last while nothing controls the window, without a question', () => {
    const among = setUp('tab-1', { holder: CLAUDE });
    among.run('tab.close', among.window, 'ui');
    expect(among.tabs.close).toHaveBeenCalledExactlyOnceWith('tab-1');
    expect(among.questions).toEqual([]);
    const free = setUp('tab-1', { alone: true });
    free.run('tab.close', free.window, 'ui');
    expect(free.tabs.close).toHaveBeenCalledExactlyOnceWith('tab-1');
    expect(free.questions).toEqual([]);
  });

  it('quits at once while nothing controls the window', () => {
    const { run, window, quit, questions } = setUp('tab-1');
    run('app.quit', window, 'ui');
    expect(quit).toHaveBeenCalledOnce();
    expect(questions).toEqual([]);
  });

  it('asks before quitting, in the window’s box with the command’s words, and quits on a yes', async () => {
    const { run, window, quit, questions } = setUp('tab-1', { holder: CLAUDE });
    vi.mocked(vouchedQuestion).mockClear();
    run('app.quit', window, 'ui');
    expect(quit).not.toHaveBeenCalled();
    await settle();
    const { what, action } = commandWords('app.quit');
    expect(vouchedQuestion).toHaveBeenCalledExactlyOnceWith('Claude', what, action);
    expect(questions).toEqual([vouchedQuestion('Claude', what, action)]);
    expect(quit).toHaveBeenCalledOnce();
  });

  it.each<[string, Answer]>([
    ['a no', { yes: false, checked: false }],
    ['a box taken away', null],
    ['a failure', new Error('the box could not open')],
  ])('does not quit on %s', async (_name, answer) => {
    const { run, window, quit, questions } = setUp('tab-1', { holder: CLAUDE, answer });
    run('app.quit', window, 'page');
    await settle();
    expect(questions).toHaveLength(1);
    expect(quit).not.toHaveBeenCalled();
  });

  it('quits without a question in a seeded run', () => {
    const { run, window, quit, questions } = setUp('tab-1', { holder: CLAUDE, seeded: true });
    run('app.quit', window, 'ui');
    expect(quit).toHaveBeenCalledOnce();
    expect(questions).toEqual([]);
  });

  it('closes the window, after the question, only on a yes', async () => {
    const yes = setUp('tab-1', { holder: CLAUDE });
    yes.run('window.close', yes.window, 'ui');
    await settle();
    expect(yes.fake.base.close).toHaveBeenCalledOnce();
    const no = setUp('tab-1', { holder: CLAUDE, answer: { yes: false, checked: false } });
    no.run('window.close', no.window, 'ui');
    await settle();
    expect(no.fake.base.close).not.toHaveBeenCalled();
  });

  it('refuses to print in a seeded run, without a question, and leaves the page’s whole screen alone', async () => {
    const { run, window, fake, questions } = setUp('tab-1', { holder: CLAUDE, seeded: true });
    run('page.print', window, 'ui');
    run('view.fullscreen', window, 'ui');
    await settle();
    expect(fake.tabs.print).not.toHaveBeenCalled();
    expect(fake.toggleFullscreen).not.toHaveBeenCalled();
    expect(fake.tabs.leaveFullscreen).not.toHaveBeenCalled();
    expect(questions).toEqual([]);
  });

  it('asks before printing when the run is not seeded, and prints on a yes', async () => {
    const { run, window, fake, questions } = setUp('tab-1', { holder: CLAUDE });
    run('page.print', window, 'ui');
    expect(fake.tabs.leaveFullscreen).not.toHaveBeenCalled();
    await settle();
    expect(questions).toHaveLength(1);
    expect(fake.tabs.leaveFullscreen).toHaveBeenCalledOnce();
    expect(fake.tabs.print).toHaveBeenCalledExactlyOnceWith('tab-1');
  });

  it('prints at once while nothing controls the window', () => {
    const { run, window, fake } = setUp('tab-1', { seeded: true });
    run('page.print', window, 'ui');
    expect(fake.tabs.print).toHaveBeenCalledExactlyOnceWith('tab-1');
  });

  it('never asks about a free command', () => {
    const { run, window, fake, questions } = setUp('tab-1', { holder: CLAUDE, answer: null });
    run('tab.new', window, 'ui');
    run('open.settings', window, 'ui');
    expect(fake.tabs.open).toHaveBeenCalledOnce();
    expect(fake.openInternal).toHaveBeenCalledExactlyOnceWith('settings');
    expect(questions).toEqual([]);
  });

  it('asks nothing, and does nothing, while a box is open on the window', async () => {
    const { run, window, quit, fake, questions } = setUp('tab-1', { holder: CLAUDE, asking: true });
    run('app.quit', window, 'ui');
    run('page.print', window, 'ui');
    await settle();
    expect(questions).toEqual([]);
    expect(quit).not.toHaveBeenCalled();
    expect(fake.tabs.print).not.toHaveBeenCalled();
  });

  it('asks once for a flood of commands, and runs only the one asked about', async () => {
    const { run, window, quit, questions } = setUp('tab-1', { holder: CLAUDE });
    run('app.quit', window, 'ui');
    run('app.quit', window, 'ui');
    run('app.quit', window, 'ui');
    await settle();
    expect(questions).toHaveLength(1);
    expect(quit).toHaveBeenCalledOnce();
  });

  it('runs Stop while a box is open on the window', () => {
    const { run, window, fake, questions } = setUp('tab-1', { holder: CLAUDE, asking: true });
    run('control.stop', window, 'ui');
    expect(fake.stopControl).toHaveBeenCalledOnce();
    expect(questions).toEqual([]);
  });
});

describe('Stop and the Extensions page', () => {
  it.each([
    [null, false],
    [CLAUDE, false],
    [CLAUDE, true],
  ] as const)(
    'stops every extension’s control at once, while modal, held by %j, seeded %s',
    (holder, seeded) => {
      const { run, window, fake, questions } = setUp('tab-1', { holder, seeded, answer: null });
      run('control.stop', window, 'page');
      expect(fake.stopControl).toHaveBeenCalledOnce();
      expect(questions).toEqual([]);
    },
  );

  it('opens the Extensions page', () => {
    const { run, window, fake } = setUp('tab-1');
    run('open.extensions', window, 'ui');
    expect(fake.openInternal).toHaveBeenCalledExactlyOnceWith('extensions');
  });
});

describe('Home in a window an extension controls (final review, F2)', () => {
  it('goes to no home page the controller may not use', () => {
    const { run, window, fake } = setUp('tab-1', {
      holder: CLAUDE,
      homepage: 'https://bank.test/',
      mayOpen: (url) => url !== 'https://bank.test/',
    });
    run('nav.home', window, 'ui');
    expect(fake.mayOpen).toHaveBeenCalledWith('https://bank.test/');
    expect(fake.tabs.navigate).not.toHaveBeenCalled();
  });

  it('goes home where the window may load it', () => {
    const { run, window, fake } = setUp('tab-1', { homepage: 'https://home.test/' });
    run('nav.home', window, 'ui');
    expect(fake.tabs.navigate).toHaveBeenCalledWith('tab-1', 'https://home.test/');
  });
});

describe('closing the last tab of a window an extension controls (final review, F4)', () => {
  it('asks as "Close window" does, and closes nothing on a no', async () => {
    const { run, window, fake, questions } = setUp('tab-1', {
      holder: CLAUDE,
      tabIds: ['tab-1'],
      answer: { yes: false, checked: false },
    });
    run('tab.close', window, 'ui');
    await settle();
    expect(questions).toEqual([
      vouchedQuestion(
        'Claude',
        commandWords('window.close').what,
        commandWords('window.close').action,
      ),
    ]);
    expect(fake.tabs.close).not.toHaveBeenCalled();
  });

  it('closes the tab on a yes', async () => {
    const { run, window, fake, questions } = setUp('tab-1', { holder: CLAUDE, tabIds: ['tab-1'] });
    run('tab.close', window, 'ui');
    await settle();
    expect(questions).toHaveLength(1);
    expect(fake.tabs.close).toHaveBeenCalledWith('tab-1');
  });

  it('asks nothing for a tab that is not the last, nor in a window nobody controls', () => {
    const many = setUp('tab-1', { holder: CLAUDE, tabIds: ['tab-1', 'tab-2'] });
    many.run('tab.close', many.window, 'ui');
    expect(many.questions).toEqual([]);
    expect(many.fake.tabs.close).toHaveBeenCalledWith('tab-1');
    const free = setUp('tab-1');
    free.run('tab.close', free.window, 'ui');
    expect(free.questions).toEqual([]);
    expect(free.fake.tabs.close).toHaveBeenCalledWith('tab-1');
  });
});

describe('what the runner says became of a command (final review, F6)', () => {
  it('ran, for a free command and for a vouched one where nobody controls the window', () => {
    const { run, window } = setUp('tab-1');
    expect(run('page.showOriginal', window, 'page')).toBe('ran');
    expect(run('window.close', window, 'ui')).toBe('ran');
  });

  it('asked, for a vouched command an extension pressed: it runs only on a yes', async () => {
    const { run, window, fake } = setUp('tab-1', {
      holder: CLAUDE,
      answer: { yes: false, checked: false },
    });
    expect(run('window.close', window, 'ui')).toBe('asked');
    await settle();
    expect(fake.base.close).not.toHaveBeenCalled();
  });

  it('refused, while a box is open, and for what leaves Oriel in a seeded run', () => {
    const asking = setUp('tab-1', { holder: CLAUDE, asking: true });
    expect(asking.run('window.close', asking.window, 'ui')).toBe('refused');
    const seeded = setUp('tab-1', { holder: CLAUDE, seeded: true });
    expect(seeded.run('page.print', seeded.window, 'ui')).toBe('refused');
  });
});
