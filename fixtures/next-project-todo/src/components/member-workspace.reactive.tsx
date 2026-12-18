import { asc, eq } from 'drizzle-orm';
import { requireUser } from '@/auth';
import { orm } from '@/db';
import { requireProjectAccess } from '@/permissions';
import { todos } from '@/schema';
import OwnProjectNote from '@/components/own-project-note.reactive';
import ProjectWorkspace from '@/components/project-workspace.reactive';

export default async function MemberWorkspace({ projectId }: { projectId: string }) {
  const user = await requireUser();
  const access = await requireProjectAccess(user, projectId);
  const choices = await orm
    .select({ id: todos.id, title: todos.title })
    .from(todos)
    .where(eq(todos.projectId, projectId))
    .orderBy(asc(todos.title), asc(todos.id));
  return (
    <section data-testid="member-workspace" data-can-edit={access.canEdit}>
      <OwnProjectNote projectId={projectId} />
      <ProjectWorkspace
        key={`${projectId}:${user.id}`}
        projectId={projectId}
        initialFilter="all"
        initialSelectedId=""
        choices={choices}
      >
        <p>共通ボードの集計は、この画面の上部に表示しています。</p>
      </ProjectWorkspace>
    </section>
  );
}
