import { app } from 'electron';

/**
 * Defaults for every web contents the app ever creates, whoever creates it: no `<webview>`, and no new windows.
 * The tab controller replaces the window-open handler on tab views, where a new window becomes a tab.
 */
export function guardAllWebContents(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}
