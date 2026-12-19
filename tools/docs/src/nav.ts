/**
 * The site's navigation: its sections and the order of their pages, as the sidebar lists them and
 * the previous and next links follow them. Each page is named by its path under `docs/`; the
 * page's own first heading is its title.
 */

export interface NavSection {
  readonly title: string;
  readonly pages: readonly string[];
}

/** The home page, which no section holds: the sidebar's first link. */
export const HOME = 'README.md';

export const SECTIONS: readonly NavSection[] = [
  {
    title: 'Get started',
    pages: [
      'getting-started/what-is-reactive-state.md',
      'getting-started/quickstart.md',
      'getting-started/tutorial.md',
    ],
  },
  {
    title: 'Concepts',
    pages: [
      'concepts/how-it-works.md',
      'concepts/reactive-components.md',
      'concepts/state.md',
      'concepts/authorization.md',
      'concepts/server-operations.md',
      'concepts/live-updates.md',
      'concepts/modules.md',
      'concepts/sharing-and-caching.md',
    ],
  },
  {
    title: 'Guides',
    pages: [
      'guides/adopt-in-existing-app.md',
      'guides/drizzle.md',
      'guides/authentication.md',
      'guides/route-middleware.md',
      'guides/errors-and-status.md',
      'guides/deployment.md',
      'guides/no-authority.md',
      'guides/troubleshooting.md',
    ],
  },
  {
    title: 'Reference',
    pages: [
      'reference/api.md',
      'reference/configuration.md',
      'reference/cli.md',
      'reference/compiler-rules.md',
      'reference/limits.md',
      'reference/error-codes.md',
      'reference/glossary.md',
    ],
  },
  {
    title: 'AI',
    pages: ['ai/agents.md'],
  },
];

/** Every page, in reading order: the home page, then each section's. */
export function pagesInOrder(): readonly string[] {
  return [HOME, ...SECTIONS.flatMap((section) => section.pages)];
}

/** The section that holds `page`, or `undefined` for the home page. */
export function sectionOf(page: string): NavSection | undefined {
  return SECTIONS.find((section) => section.pages.includes(page));
}
