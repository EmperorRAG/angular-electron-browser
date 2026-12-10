/**
 * The names an extension's API is made of, for the host's page, its worker and main. Imports nothing: the folder
 * runs in a page without Node, and reaches nothing outside itself.
 */

/** The same list as `EXTENSION_PERMISSIONS` in `contract/extensions.ts`: a spec holds the two equal. C adds 'storage'. */
export const PERMISSIONS = ['automation', 'interface', 'endpoint'] as const;
export type Permission = (typeof PERMISSIONS)[number];
