'use server';

import { forbidden } from '@arkorlab/reactive-state/server';
import { and, eq } from 'drizzle-orm';
import { requireUser } from '@/auth';
import { assertOwnsProject } from '@/permissions';
import { orm } from '@/db';
import { projects } from '@/schema';

// D1 runs no transaction this code runs in: the owner is checked first, to refuse as before, and
// the one statement that writes holds the owner in its condition. One that wrote no row was
// forbidden.
export async function publishBoard(projectId: string): Promise<void> {
  const user = await requireUser();
  await assertOwnsProject(user, projectId);
  const written = await orm
    .update(projects)
    .set({ published: true })
    .where(and(eq(projects.id, projectId), eq(projects.ownerId, user.id)))
    .returning({ id: projects.id });
  if (written.length === 0) forbidden();
}

export async function withdrawBoard(projectId: string): Promise<void> {
  const user = await requireUser();
  await assertOwnsProject(user, projectId);
  const written = await orm
    .update(projects)
    .set({ published: false })
    .where(and(eq(projects.id, projectId), eq(projects.ownerId, user.id)))
    .returning({ id: projects.id });
  if (written.length === 0) forbidden();
}
