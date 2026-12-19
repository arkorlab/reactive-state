import { forbidden } from '@arkorlab/reactive-state/server';
import { and, eq, exists, or, sql, type SQL } from 'drizzle-orm';
import type { User } from '@/auth';
import { orm } from '@/db';
import { memberships, projects, todos } from '@/schema';

export async function requireProjectAccess(user: User, projectId: string) {
  const [project] = await orm
    .select({ id: projects.id, ownerId: projects.ownerId, title: projects.title })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (project === undefined) forbidden();

  const [membership] = await orm
    .select({ canEdit: memberships.canEdit })
    .from(memberships)
    .where(and(eq(memberships.projectId, projectId), eq(memberships.userId, user.id)));
  const owner = project.ownerId === user.id;
  if (!owner && membership === undefined) forbidden();

  // Only the selected presentation data crosses the rendering boundary, not a User/session.
  return {
    project: { id: project.id, title: project.title },
    canEdit: owner || membership?.canEdit === true,
    canManageMembers: owner,
  };
}

export async function assertCanEditProject(user: User, projectId: string): Promise<void> {
  const access = await requireProjectAccess(user, projectId);
  if (!access.canEdit) forbidden();
}

export async function assertOwnsProject(user: User, projectId: string): Promise<void> {
  const [project] = await orm
    .select({ ownerId: projects.ownerId })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (project === undefined || project.ownerId !== user.id) forbidden();
}

export async function assertCanReadTodo(
  user: User, projectId: string, todoId: string,
): Promise<void> {
  await requireProjectAccess(user, projectId);
  const [todo] = await orm
    .select({ projectId: todos.projectId })
    .from(todos)
    .where(eq(todos.id, todoId));
  if (todo === undefined || todo.projectId !== projectId) forbidden();
}

export async function assertCanEditTodo(
  user: User, projectId: string, todoId: string,
): Promise<void> {
  await assertCanEditProject(user, projectId);
  const [todo] = await orm
    .select({ projectId: todos.projectId })
    .from(todos)
    .where(eq(todos.id, todoId));
  if (todo === undefined || todo.projectId !== projectId) forbidden();
}

export async function assertCanManageMembership(
  user: User, projectId: string, membershipId: string,
): Promise<void> {
  await assertOwnsProject(user, projectId);
  const [membership] = await orm
    .select({ projectId: memberships.projectId })
    .from(memberships)
    .where(eq(memberships.id, membershipId));
  if (membership === undefined || membership.projectId !== projectId) forbidden();
}

// The edit permission as a condition of a statement: the project is there, and its owner is the
// user or a membership of the user's lets the user edit it. D1 runs no transaction an operation's
// code runs in, so the statement that writes holds this itself, beside the check read before it.
export function mayEdit(userId: string, projectId: string): SQL {
  const editing = orm
    .select({ one: sql`1` })
    .from(memberships)
    .where(and(
      eq(memberships.projectId, projectId),
      eq(memberships.userId, userId),
      eq(memberships.canEdit, true),
    ));
  return exists(
    orm
      .select({ one: sql`1` })
      .from(projects)
      .where(and(
        eq(projects.id, projectId),
        or(eq(projects.ownerId, userId), exists(editing)),
      )),
  );
}
