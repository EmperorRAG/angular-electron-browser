/** The origin every local file shares, as the main process writes it. */
const FILE_ORIGIN = 'file://';

/**
 * Whose page has the whole screen, as the notice names them. A website is named by its host exactly as it
 * stands, `www.` and a port that says something included: the notice says who has the screen, and
 * `www.example.com` is not `example.com`. An internationalised name stays in its ASCII form, which cannot be
 * taken for another site's. A page opened from a file is "This file", as in the question for a permission, and
 * a page that belongs to no site (`about:blank`) is "This page".
 */
export function screenHolder(origin: string | null): string {
  if (origin === FILE_ORIGIN) {
    return 'This file';
  }
  const site = origin !== null && URL.canParse(origin) ? new URL(origin) : null;
  return site && /^https?:$/.test(site.protocol) && site.host ? site.host : 'This page';
}
