import { requireUser } from '@/auth';
import { requireProjectAccess } from '@/permissions';

// The project's title, for one who may see it: a root of no to-do, which a to-do's change leaves as
// it is.
export default async function ProjectHeading({ projectId }: { projectId: string }) {
  const user = await requireUser();
  const access = await requireProjectAccess(user, projectId);

  return <h2 data-testid="project-heading">{access.project.title}</h2>;
}
