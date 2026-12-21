import { forbidden } from '@arkorlab/reactive-state/server';
import { eq } from 'drizzle-orm';
import { orm } from '@/db';
import { projects } from '@/schema';

// Ordinary application authorization, not a cache/public-route declaration.
// This helper reads no session. Its successful result contains only presentation data.
export async function requirePublishedProject(projectId: string) {
  const [project] = await orm
    .select({ id: projects.id, title: projects.title, published: projects.published })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (project === undefined || project.published !== true) {
    forbidden();
  }

  return { id: project.id, title: project.title };
}
