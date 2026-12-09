/**
 * Stands in for the `electron` module in Node unit tests (`vitest.config.mts` aliases it here). Specs test the
 * pure modules and pass plain objects where Electron's would go, so nothing in here does anything: importing a
 * module that imports `electron` must simply not fail.
 */
export const app = {};
export const session = {};
export const protocol = {};
export const nativeTheme = {};
export const Menu = {};
export const BaseWindow = undefined;
export const WebContentsView = undefined;
export const MessageChannelMain = undefined;
