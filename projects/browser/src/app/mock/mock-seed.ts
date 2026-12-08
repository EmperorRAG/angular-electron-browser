/**
 * Sample data for the window UI when it runs against the mock: `npm run start:ui` and the accessibility gate.
 * Every site is fictional and lives on the reserved `.example` domain.
 */
import type {
  DownloadState,
  HistoryEntry,
  OriBookmark,
  Prompt,
  SitePermissions,
} from '@oriel/contract';
import type { MockOptions } from './mock-bridge';

/**
 * A fixed moment, 7 December 2026 at 09:00 UTC, which everything below is dated from. The accessibility gate
 * opens the app at this moment (it reads it from `__orielSeed.now`, see `main.mock.ts`), so that what it
 * renders does not change from run to run. In `npm run start:ui` the clock is the real one, and the sample data
 * grows older by the day.
 */
export const SEED_NOW = Date.UTC(2026, 11, 7, 9, 0, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const SEED_BOOKMARKS: readonly OriBookmark[] = [
  { id: 'seed-b1', title: 'Orchard Notes', url: 'https://notes.example/' },
  { id: 'seed-b2', title: 'Tide times', url: 'https://tides.example/za/hout-bay' },
  {
    id: 'seed-f1',
    title: 'Reading',
    children: [
      { id: 'seed-b3', title: 'Signals guide', url: 'https://docs.example/guide/signals' },
      { id: 'seed-b4', title: 'Harbour Radio', url: 'https://radio.example/live' },
      {
        id: 'seed-f2',
        title: 'Later',
        children: [
          { id: 'seed-b5', title: 'Lighthouse walks', url: 'https://walks.example/lighthouses' },
        ],
      },
    ],
  },
  { id: 'seed-b6', title: 'Fieldwork Mail', url: 'https://mail.example/inbox' },
];

export const SEED_DOWNLOADS: readonly DownloadState[] = [
  {
    id: 'seed-d1',
    fileName: 'tide-tables-2027.pdf',
    url: 'https://tides.example/files/tide-tables-2027.pdf',
    state: 'in-progress',
    receivedBytes: 3_400_000,
    totalBytes: 8_200_000,
    startedAt: SEED_NOW - 2 * MINUTE,
    bytesPerSecond: 420_000,
    risky: false,
  },
  {
    id: 'seed-d2',
    fileName: 'harbour-radio-schedule.csv',
    url: 'https://radio.example/schedule.csv',
    state: 'complete',
    receivedBytes: 48_213,
    totalBytes: 48_213,
    startedAt: SEED_NOW - 3 * HOUR,
    bytesPerSecond: 0,
    risky: false,
  },
  {
    id: 'seed-d3',
    fileName: 'orchard-notes-setup.dmg',
    url: 'https://notes.example/download/orchard-notes-setup.dmg',
    state: 'complete',
    receivedBytes: 61_000_000,
    totalBytes: 61_000_000,
    startedAt: SEED_NOW - DAY,
    bytesPerSecond: 0,
    risky: true,
  },
  {
    id: 'seed-d4',
    fileName: 'lighthouse-map.zip',
    url: 'https://walks.example/maps/lighthouse-map.zip',
    state: 'failed',
    receivedBytes: 1_200_000,
    totalBytes: 9_600_000,
    error: 'The connection was lost.',
    startedAt: SEED_NOW - 2 * DAY,
    bytesPerSecond: 0,
    risky: false,
  },
  {
    id: 'seed-d5',
    fileName: 'signals-cheatsheet.png',
    url: 'https://docs.example/assets/signals-cheatsheet.png',
    state: 'paused',
    receivedBytes: 220_000,
    totalBytes: 0,
    startedAt: SEED_NOW - 5 * MINUTE,
    bytesPerSecond: 0,
    risky: false,
  },
];

const VISITED: readonly (readonly [title: string, url: string, ago: number])[] = [
  ['Tide times, Hout Bay', 'https://tides.example/za/hout-bay', 4 * MINUTE],
  ['Signals guide — Lumen Docs', 'https://docs.example/guide/signals', 25 * MINUTE],
  ['Signal forms — Lumen Docs', 'https://docs.example/guide/forms/signals', 40 * MINUTE],
  ['Harbour Radio — live', 'https://radio.example/live', 2 * HOUR],
  ['Weekend plans — Orchard Notes', 'https://notes.example/weekend', 5 * HOUR],
  ['Tide times, Hout Bay', 'https://tides.example/za/hout-bay', DAY + HOUR],
  ['Inbox — Fieldwork Mail', 'https://mail.example/inbox', DAY + 2 * HOUR],
  ['Lighthouse walks', 'https://walks.example/lighthouses', DAY + 3 * HOUR],
  ['Orchard Notes', 'https://notes.example/', 2 * DAY + HOUR],
  ['Harbour Radio — schedule', 'https://radio.example/schedule', 2 * DAY + 4 * HOUR],
  ['Tide times, Kalk Bay', 'https://tides.example/za/kalk-bay', 6 * DAY],
  ['Signals guide — Lumen Docs', 'https://docs.example/guide/signals', 9 * DAY],
];

export const SEED_HISTORY: readonly HistoryEntry[] = VISITED.map(([title, url, ago], index) => ({
  id: `seed-v${index + 1}`,
  title,
  url,
  visitedAt: SEED_NOW - ago,
  favicon: null,
}));

export const SEED_SITE_PERMISSIONS: readonly SitePermissions[] = [
  { origin: 'https://meet.example', grants: { camera: 'allow', microphone: 'allow' } },
  {
    origin: 'https://tides.example',
    grants: { location: 'allow', notifications: 'block', 'language-model': 'allow' },
  },
];

/** Prompts for a tab, for states that need one on screen. */
export function seedPrompts(tabId: string): {
  readonly permission: Prompt;
  readonly signIn: Prompt;
  readonly external: Prompt;
} {
  return {
    permission: {
      kind: 'permission',
      id: 'seed-p1',
      tabId,
      origin: 'https://tides.example',
      permission: 'location',
      rememberable: true,
    },
    signIn: {
      kind: 'signIn',
      id: 'seed-p2',
      tabId,
      host: 'staff.radio.example:443',
      realm: 'Staff area',
      proxy: false,
      insecure: false,
      retry: false,
      username: '',
    },
    external: {
      kind: 'external',
      id: 'seed-p3',
      tabId,
      origin: 'https://mail.example',
      scheme: 'mailto',
      url: 'mailto:crew@radio.example',
    },
  };
}

/** What `npm run start:ui` starts with: a few tabs and enough of everything to see every screen filled in. */
export const SEED: MockOptions = {
  urls: ['oriel://newtab/', 'https://tides.example/za/hout-bay', 'http://radio.example/live'],
  slices: {
    bookmarks: { items: SEED_BOOKMARKS },
    downloads: { items: SEED_DOWNLOADS },
    sitePermissions: { sites: SEED_SITE_PERMISSIONS },
  },
  history: SEED_HISTORY,
};
