'use server';

import { forbidden } from '@arkorlab/reactive-state/server';
import { and, eq, sql } from 'drizzle-orm';
import { requireUser } from '@/auth';
import { orm } from '@/db';
import { assertCanEditProject, assertCanEditTodo, mayEdit } from '@/permissions';
import { requiredText } from '@/input';
import { projects, todos } from '@/schema';

// D1 runs no transaction this code runs in. Each operation reads its permission first and refuses
// as before (403, then its input's 422); then it writes by ONE statement whose condition holds the
// permission again (`mayEdit`), so that no row is written that the user may not write, whatever
// changed since the read. A statement that wrote no row was forbidden.
// The framework's generated transport supplies operation IDs; authors do not supply them.
export async function createTodo(projectId: string, form: FormData): Promise<void> {
  const user = await requireUser();
  await assertCanEditProject(user, projectId);
  const title = requiredText(form, 'title', 200);
  // The operation makes the id: the schema has no default that reads `crypto`.
  const id = crypto.randomUUID();
  const created = await orm
    .insert(todos)
    .select(sql`SELECT ${id}, ${projectId}, ${title}, 0, 0 WHERE ${mayEdit(user.id, projectId)}`)
    .returning({ id: todos.id });
  if (created.length === 0) forbidden();
}

export async function deleteTodo(projectId: string, id: string): Promise<void> {
  const user = await requireUser();
  await assertCanEditTodo(user, projectId, id);
  const deleted = await orm
    .delete(todos)
    .where(and(eq(todos.id, id), eq(todos.projectId, projectId), mayEdit(user.id, projectId)))
    .returning({ id: todos.id });
  if (deleted.length === 0) forbidden();
}

export async function moveTodo(projectId: string, id: string, form: FormData): Promise<void> {
  const user = await requireUser();
  await assertCanEditTodo(user, projectId, id);
  const targetProjectId = requiredText(form, 'targetProjectId', 64);
  await assertCanEditProject(user, targetProjectId);
  const moved = await orm
    .update(todos)
    .set({ projectId: targetProjectId })
    .where(and(
      eq(todos.id, id),
      eq(todos.projectId, projectId),
      mayEdit(user.id, projectId),
      mayEdit(user.id, targetProjectId),
    ))
    .returning({ id: todos.id });
  if (moved.length === 0) forbidden();
}

export async function completeProject(projectId: string): Promise<void> {
  const user = await requireUser();
  await assertCanEditProject(user, projectId);
  const completed = await orm
    .update(todos)
    .set({ completed: true })
    .where(and(
      eq(todos.projectId, projectId),
      eq(todos.completed, false),
      mayEdit(user.id, projectId),
    ))
    .returning({ id: todos.id });
  if (completed.length > 0) return;
  // A project of no open to-do writes no row either: the permission is read again, and refuses
  // where it is gone.
  const [allowed] = await orm
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), mayEdit(user.id, projectId)));
  if (allowed === undefined) forbidden();
}
