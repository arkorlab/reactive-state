import { asc, eq } from 'drizzle-orm';
import { requireUser } from '@/auth';
import { orm } from '@/db';
import { requireProjectAccess } from '@/permissions';
import { memberships as membershipTable, todos } from '@/schema';
import type { TodoFilter } from '@/navigation';
import ProjectLayout from '@/components/project-layout.reactive';
import ProjectWorkspace from '@/components/project-workspace.reactive';
import ProjectSummary from '@/components/project-summary.reactive';
import ProjectCommands from '@/components/project-commands.reactive';
import MemberEditor from '@/components/member-editor.reactive';

export default async function ProjectContent({
  projectId, initialFilter, initialSelectedId,
}: {
  projectId: string;
  initialFilter: TodoFilter;
  initialSelectedId: string;
}) {
  const user = await requireUser();
  const access = await requireProjectAccess(user, projectId);

  // All this project's ids are choices, even when the list below is filtered.
  const choices = await orm
    .select({ id: todos.id, title: todos.title })
    .from(todos)
    .where(eq(todos.projectId, projectId))
    .orderBy(asc(todos.title), asc(todos.id));
  const memberships = access.canManageMembers
    ? await orm
        .select({ id: membershipTable.id })
        .from(membershipTable)
        .where(eq(membershipTable.projectId, projectId))
        .orderBy(asc(membershipTable.id))
    : [];

  return (
    <ProjectLayout title={access.project.title}>
      <ProjectWorkspace
        key={JSON.stringify([projectId, initialFilter, initialSelectedId])}
        projectId={projectId}
        initialFilter={initialFilter}
        initialSelectedId={initialSelectedId}
        choices={choices}
      >
        <ProjectSummary projectId={projectId} />
      </ProjectWorkspace>

      {access.canEdit && <ProjectCommands projectId={projectId} />}

      {access.canManageMembers && (
        <aside>
          <h3>メンバーの編集権限</h3>
          {memberships.map(membership => (
            <MemberEditor
              key={membership.id}
              projectId={projectId}
              id={membership.id}
            />
          ))}
        </aside>
      )}
    </ProjectLayout>
  );
}
