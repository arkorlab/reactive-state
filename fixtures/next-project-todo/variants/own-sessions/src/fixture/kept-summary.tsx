import type { ReactNode } from 'react';

import ProjectSummary from '@/components/project-summary.reactive';

/**
 * The project's totals, `ProjectSummary`, rendered from a module of its own rather than a page's:
 * no route registers it, so a build whose roots the deployment's cache keeps keeps it there, by the
 * reader's session, and the authority keeps the reader's view of it.
 */
export function KeptSummary({ projectId }: { readonly projectId: string }): ReactNode {
  return (
    <section data-testid="kept-summary">
      <ProjectSummary projectId={projectId} />
    </section>
  );
}
