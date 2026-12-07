/** The closed lists behind the design system's union types, for menus, forms and runtime checks. */
import type { OriClearDataRange, OriPermissionKind } from '../projects/oriel-ui/src/lib/models';

export const PERMISSION_KINDS = [
  'camera',
  'microphone',
  'location',
  'notifications',
  'clipboard',
  'language-model',
] as const satisfies readonly OriPermissionKind[];

export const CLEAR_DATA_RANGES = [
  'hour',
  'day',
  'week',
  'month',
  'all',
] as const satisfies readonly OriClearDataRange[];

/**
 * How far back each range of "Clear browsing data" reaches, in milliseconds. `all` has no limit. Each is what
 * the dialog calls it: `month` is its "Last 4 weeks".
 */
export const CLEAR_DATA_RANGE_MS: Readonly<Record<OriClearDataRange, number>> = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  month: 4 * 7 * 24 * 60 * 60 * 1000,
  all: Number.POSITIVE_INFINITY,
};

export const KIND_LISTS_ARE_COMPLETE: [
  Exclude<OriPermissionKind, (typeof PERMISSION_KINDS)[number]>,
  Exclude<OriClearDataRange, (typeof CLEAR_DATA_RANGES)[number]>,
] extends [never, never]
  ? true
  : never = true;
