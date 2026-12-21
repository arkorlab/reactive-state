/** Ordinary navigation examples, not a public-route registry or a warming manifest. */
export const HUB_DESTINATIONS = [
  { key: 'p1-public', href: '/private/p1', label: 'p1 の公開 Hub' },
  { key: 'p1-team', href: '/public/p1/members', label: 'p1 の Team Hub' },
  { key: 'p2-public', href: '/private/p2', label: 'p2 の公開 Hub' },
  { key: 'p2-team', href: '/public/p2/members', label: 'p2 の Team Hub' },
] as const;

export const NAVIGATION_MODES = ['off', 'auto', 'full'] as const;
export type NavigationMode = (typeof NAVIGATION_MODES)[number];

/** Ambiguous/unknown input must not enable prefetch accidentally. */
export function navigationMode(value: string | readonly string[] | undefined): NavigationMode {
  return value === 'auto' || value === 'full' ? value : 'off';
}

/** Next.js Link's normal public API; no framework-specific navigation behavior. */
export function linkPrefetch(mode: NavigationMode): boolean | null {
  return mode === 'auto' ? null : mode === 'full';
}
