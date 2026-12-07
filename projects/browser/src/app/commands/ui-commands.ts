import { computed, DestroyRef, inject, Service } from '@angular/core';
import { type CommandId, primaryCommandKeys } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../bridge/bridge';
import { BrowserState } from '../state/browser-state';

type Handler = (from: 'page' | 'ui') => void;

/**
 * Commands, seen from the window UI. The main process decides when a command runs (a shortcut, the application
 * menu); the ones the UI carries out arrive here, and the UI asks for any command with `run`.
 */
@Service()
export class UiCommands {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly handlers = new Map<CommandId, Set<Handler>>();
  private readonly mac = computed(() => this.state.window().platform === 'mac');

  private readonly listening = this.bridge.on('command', ({ id, from }) => {
    for (const handler of [...(this.handlers.get(id) ?? [])]) {
      handler(from);
    }
  });

  /**
   * Carries out `id` with `handler` for as long as the caller lives. Call it where `inject()` works (a field
   * initialiser): `private readonly onFind = inject(UiCommands).handle('find.open', () => this.open());`
   */
  handle(id: CommandId, handler: Handler): void {
    const handlers = this.handlers.get(id) ?? new Set<Handler>();
    this.handlers.set(id, handlers);
    handlers.add(handler);
    inject(DestroyRef).onDestroy(() => handlers.delete(handler));
  }

  /** Asks the main process to run a command, exactly as its shortcut would. */
  run(id: CommandId): void {
    void this.bridge.invoke('command:run', { id });
  }

  /**
   * The shortcut to show for a command on this platform, in the design system's grammar (`Mod+T`), or `''`.
   * Give it to `oriKeys`, `actionShortcut` or `oriShortcut` with `oriShortcutScope="none"`: the UI only shows
   * and announces shortcuts, the main process is what listens for them.
   */
  keys(id: CommandId): string {
    return primaryCommandKeys(id, this.mac());
  }
}
