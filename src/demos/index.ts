import { Type } from '@angular/core';
import { AutoSelectDemo, ButtonDemo, FaviconDemo, IconButtonDemo, PipesDemo, ShortcutDemo, ThemePickerDemo, ToolbarActionDemo } from './basics-demos';
import {
  BookmarkBarDemo,
  BrowserChromeDemo,
  FindBarDemo,
  NavToolbarDemo,
  OmniboxDemo,
  PermissionPromptDemo,
  TabStripDemo,
} from './chrome-demos';
import { AppMenuDemo, ClearDataDialogDemo, DownloadItemDemo, SnackbarDemo } from './feedback-demos';
import { SettingsFormDemo } from './settings-form';

/** Preview hosts, by design-system card name. Each is an ordinary standalone component. */
export const DEMOS = {
  BrowserChrome: BrowserChromeDemo,
  TabStrip: TabStripDemo,
  NavToolbar: NavToolbarDemo,
  Omnibox: OmniboxDemo,
  BookmarkBar: BookmarkBarDemo,
  FindBar: FindBarDemo,
  PermissionPrompt: PermissionPromptDemo,
  DownloadItem: DownloadItemDemo,
  Snackbar: SnackbarDemo,
  ClearDataDialog: ClearDataDialogDemo,
  AppMenu: AppMenuDemo,
  Button: ButtonDemo,
  IconButton: IconButtonDemo,
  SettingsForm: SettingsFormDemo,
  ThemePicker: ThemePickerDemo,
  Shortcut: ShortcutDemo,
  ToolbarAction: ToolbarActionDemo,
  Favicon: FaviconDemo,
  AutoSelect: AutoSelectDemo,
  Pipes: PipesDemo,
} satisfies Record<string, Type<unknown>>;

export type DemoName = keyof typeof DEMOS;
