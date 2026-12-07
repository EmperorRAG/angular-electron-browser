import { OriBookmark, OriDownload, OriSuggestion, OriTabData } from 'oriel-ui';

/** Fictional sites on reserved `.example` domains; favicons are plain lettered tiles (no real marks). */
export function letterIcon(letter: string, fill: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${fill}"/>` +
    `<text x="8" y="12" text-anchor="middle" font-family="system-ui,sans-serif" font-size="10" font-weight="700" fill="#fff">${letter}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export const ICONS = {
  notes: letterIcon('N', '#3b6939'),
  tides: letterIcon('T', '#1f5f8b'),
  mail: letterIcon('M', '#8c3b2e'),
  docs: letterIcon('D', '#5b4b8a'),
  radio: letterIcon('R', '#7a4f00'),
  maps: letterIcon('P', '#00605a'),
};

export const TABS: readonly OriTabData[] = [
  { id: 'mail', title: 'Inbox (3) — Fieldwork Mail', url: 'https://mail.example/inbox', favicon: ICONS.mail, pinned: true },
  { id: 'notes', title: 'Weekend plans — Orchard Notes', url: 'https://notes.example/weekend', favicon: ICONS.notes },
  { id: 'tides', title: 'Tide times, Hout Bay', url: 'https://tides.example/za/hout-bay', favicon: ICONS.tides, loading: true },
  { id: 'radio', title: 'Late-night jazz — Harbour Radio', url: 'https://radio.example/live', favicon: ICONS.radio, audible: true },
  { id: 'docs', title: 'Signals guide — Lumen Docs', url: 'https://docs.example/guide/signals', favicon: ICONS.docs },
];

export const BOOKMARKS: readonly OriBookmark[] = [
  { id: 'b1', title: 'Orchard Notes', url: 'https://notes.example/', favicon: ICONS.notes },
  { id: 'b2', title: 'Tide times', url: 'https://tides.example/za/hout-bay', favicon: ICONS.tides },
  {
    id: 'f1',
    title: 'Reading',
    children: [
      { id: 'b3', title: 'Signals guide — Lumen Docs', url: 'https://docs.example/guide/signals', favicon: ICONS.docs },
      { id: 'b4', title: 'Harbour Radio', url: 'https://radio.example/live', favicon: ICONS.radio },
    ],
  },
  { id: 'b5', title: 'Fieldwork Mail', url: 'https://mail.example/inbox', favicon: ICONS.mail },
  { id: 'b6', title: 'Broken favicon falls back', url: 'https://maps.example/', favicon: 'data:image/png;base64,AAAA' },
];

export const HISTORY: readonly OriSuggestion[] = [
  { id: 's1', kind: 'history', title: 'Tide times, Hout Bay', url: 'https://tides.example/za/hout-bay' },
  { id: 's2', kind: 'bookmark', title: 'Signals guide — Lumen Docs', url: 'https://docs.example/guide/signals' },
  { id: 's3', kind: 'history', title: 'Signal forms — Lumen Docs', url: 'https://docs.example/guide/forms/signals' },
  { id: 's4', kind: 'bookmark', title: 'Orchard Notes', url: 'https://notes.example/' },
  { id: 's5', kind: 'history', title: 'Harbour Radio — live', url: 'https://radio.example/live' },
];

export function searchSuggestion(query: string): OriSuggestion {
  return {
    id: 'search',
    kind: 'search',
    title: `${query} — search`,
    url: `https://search.example/?q=${encodeURIComponent(query)}`,
  };
}

export const DOWNLOADS: readonly OriDownload[] = [
  {
    id: 'd1',
    fileName: 'tide-tables-2027.pdf',
    url: 'https://tides.example/tables.pdf',
    state: 'in-progress',
    receivedBytes: 1_800_000,
    totalBytes: 4_200_000,
  },
  {
    id: 'd2',
    fileName: 'field-photos.zip',
    url: 'https://notes.example/photos.zip',
    state: 'paused',
    receivedBytes: 61_000_000,
    totalBytes: 148_000_000,
  },
  {
    id: 'd3',
    fileName: 'harbour-map.png',
    url: 'https://maps.example/harbour.png',
    state: 'complete',
    receivedBytes: 845_000,
    totalBytes: 845_000,
  },
  {
    id: 'd4',
    fileName: 'quarterly-report.docx',
    url: 'https://docs.example/q3.docx',
    state: 'failed',
    receivedBytes: 120_000,
    totalBytes: 2_400_000,
    error: 'Network connection lost',
  },
];
