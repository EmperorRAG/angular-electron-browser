import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..', '..');

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter(
      (entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts'),
    )
    .map((entry) => path.join(entry.parentPath, entry.name));
}

const importsElectron = (file: string): boolean =>
  /from 'electron'|require\('electron'\)/.test(readFileSync(file, 'utf8'));
const relative = (file: string): string => path.relative(ROOT, file);

describe('module boundaries', () => {
  it('keeps the contract free of Electron and of Angular', () => {
    for (const file of sources(path.join(ROOT, 'contract'))) {
      const text = readFileSync(file, 'utf8');
      expect(/from '(electron|@angular\/[^']+|node:[^']+)'/.test(text), relative(file)).toBe(false);
    }
  });

  // Pure modules hold the rules (what may load, where views go, what a permission gets). They take plain data
  // so they can be tested without Electron; this list is the promise that they stay that way.
  it('keeps the pure main-process modules free of Electron', () => {
    const pure = [
      'electron/main/permissions/policy.ts',
      'electron/main/sessions/csp.ts',
      'electron/main/sessions/placeholder-protocol.ts',
      'electron/main/sessions/ui-protocol.ts',
      'electron/main/sessions/url-policy.ts',
      'electron/main/sessions/user-agent.ts',
      'electron/main/windows/layout.ts',
      'electron/main/windows/page-area.ts',
      'electron/main/ipc/publisher.ts',
      'electron/main/store.ts',
      'electron/main/settings/settings-store.ts',
      'electron/main/bookmarks/bookmarks-store.ts',
      'electron/main/history/history-store.ts',
      'electron/main/prompts/prompt-queue.ts',
      'electron/main/prompts/sign-in-rules.ts',
      'electron/main/persistence/memory-storage.ts',
      'electron/main/commands/accelerator.ts',
      'electron/main/commands/key-match.ts',
      'electron/main/commands/menu-template.ts',
      'electron/main/commands/shortcuts.ts',
      'electron/main/downloads/file-name.ts',
      'electron/main/downloads/quarantine.ts',
      'electron/main/history/frecency.ts',
      'electron/main/ipc/throttle.ts',
      'electron/main/permissions/origin.ts',
      'electron/main/tabs/arrivals.ts',
      'electron/main/tabs/tab-order.ts',
      'electron/main/tabs/keyboard.ts',
      'electron/main/tabs/leave-question.ts',
      'electron/main/tabs/certificate-rules.ts',
      'electron/main/favicons/favicon-rules.ts',
      'electron/main/favicons/favicons.ts',
      'electron/main/favicons/bookmark-icons.ts',
      'electron/main/persistence/document-file.ts',
      'electron/main/persistence/saver.ts',
      'electron/main/persistence/storage.ts',
      'electron/main/history/history-rules.ts',
      'electron/main/history/history-database.ts',
      'electron/main/history/open-history.ts',
      'electron/main/browsing-data/clear-data.ts',
      'electron/main/session-restore/kept-tabs.ts',
      'electron/main/session-restore/saved-session.ts',
      'electron/main/session-restore/session-keeper.ts',
      'electron/main/downloads/downloads.ts',
      'electron/main/context-menu/page-menu-items.ts',
      'electron/main/permissions/site-permissions.ts',
      'electron/main/sessions/cookie-policy.ts',
      'electron/main/ai/catalogue.ts',
      'electron/main/ai/ai-state.ts',
      'electron/main/ai/ai.ts',
      'electron/main/ai/ai-policy.ts',
      'electron/main/ai/ai-gate.ts',
      'electron/main/ai/host-supervisor.ts',
      'electron/main/ai/download-rules.ts',
      'electron/main/ai/model-files.ts',
      'electron/main/ai/model-download.ts',
      'electron/main/ai/model-store.ts',
      'electron/main/ai/shipped-store.ts',
    ];
    for (const file of pure) {
      expect(importsElectron(path.join(ROOT, file)), file).toBe(false);
    }
  });

  it('lets the preload import nothing but Electron and the contract', () => {
    for (const file of sources(path.join(ROOT, 'electron', 'preload'))) {
      const imports = [...readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)].map(
        (match) => match[1],
      );
      expect(
        imports.filter((name) => name !== 'electron' && name !== '@oriel/contract'),
        relative(file),
      ).toEqual([]);
    }
  });
});
