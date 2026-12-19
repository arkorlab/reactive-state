'use server';

import { and, eq, ne } from 'drizzle-orm';

import { orm } from '@/db';
import { requireRole } from '@/permissions';
import { members, tasks } from '@/schema';

function textOf(form: FormData, key: string, maxLength: number): string {
  const value = form.get(key);
  if (typeof value !== 'string' || value.trim() === '' || value.length > maxLength) {
    throw new RangeError(`${key} must be 1 to ${maxLength} characters`);
  }
  return value.trim();
}

export async function addTask(projectId: string, form: FormData): Promise<void> {
  await requireRole(projectId, 'editor');
  await orm.insert(tasks).values({ projectId, title: textOf(form, 'title', 200) });
}

export async function assignTask(projectId: string, taskId: string, form: FormData) {
  await requireRole(projectId, 'editor');
  const assignee = form.get('assignee');
  await orm
    .update(tasks)
    .set({ assigneeId: typeof assignee === 'string' && assignee !== '' ? assignee : null })
    .where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
}

export async function deleteTask(projectId: string, taskId: string): Promise<void> {
  await requireRole(projectId, 'editor');
  await orm.delete(tasks).where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
}

export async function addMember(projectId: string, form: FormData): Promise<void> {
  await requireRole(projectId, 'owner');
  const role = form.get('role') === 'editor' ? 'editor' : 'viewer';
  await orm
    .insert(members)
    .values({ projectId, userId: textOf(form, 'userId', 64), role })
    // An invite never changes an owner's role: nothing here grants it, and a project whose only
    // owner invited herself would have no one left to manage it.
    .onConflictDoUpdate({
      target: [members.projectId, members.userId],
      set: { role },
      setWhere: ne(members.role, 'owner'),
    });
}

export async function removeMember(projectId: string, userId: string): Promise<void> {
  const { user } = await requireRole(projectId, 'owner');
  if (userId === user.id) throw new Error('An owner does not remove themselves.');
  await orm
    .delete(members)
    .where(and(eq(members.projectId, projectId), eq(members.userId, userId)));
}
