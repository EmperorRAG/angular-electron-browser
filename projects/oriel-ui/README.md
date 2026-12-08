# oriel-ui

The Oriel design system's Angular library: browser-chrome components (tab strip, navigation toolbar, omnibox, bookmark bar, find bar, permission prompt, download item, notice for the snack bar, theme picker, clear-data dialog), standalone directives (`oriShortcut`, `oriToolbarAction`, `oriFavicon`, `oriAutoSelect`, `oriOpensToChoose`), pipes (`oriKeys`, `oriDisplayUrl`, `oriBytes`), `provideOriel()` and the Sass theme (`styles/`).

- Build: `npm run build:lib` (from the workspace root). Output: `dist/oriel-ui`, with the Sass theme in `dist/oriel-ui/styles`.
- Usage, code rules and accessibility rules: `design-system/angular.md`, `design-system/accessibility.md` and the per-component READMEs in `design-system/components/`.
- Generated files, never edited by hand: `styles/_theme-colors.scss` and `styles/_aaa-overrides.scss` (`npm run theme`), `src/lib/icons/icon-set.ts` (`npm run icons`).
