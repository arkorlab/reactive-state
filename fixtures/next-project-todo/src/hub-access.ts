import { forbidden } from '@arkorlab/reactive-state/server';
import { and, eq } from 'drizzle-orm';
import type { User } from '@/auth';
import { orm } from '@/db';
import { requireProjectAccess } from '@/permissions';
import { memberships, projectNotes, projects } from '@/schema';

// An ordinary app helper: no catch-all turns an infrastructure failure into a permission result.
export async function hasWorkspaceAccess(user: User, projectId: string): Promise<boolean> {
  const [project] = await orm
    .select({ ownerId: projects.ownerId })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (project === undefined) return false;
  if (project.ownerId === user.id) return true;

  const found = await orm
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.projectId, projectId), eq(memberships.userId, user.id)));
  return found.length !== 0;
}

// A client never selects another user's note by passing a userId or noteId to the editor.
export async function requireOwnProjectNote(user: User, projectId: string) {
  await requireProjectAccess(user, projectId);
  const [note] = await orm
    .select({ id: projectNotes.id })
    .from(projectNotes)
    .where(and(eq(projectNotes.projectId, projectId), eq(projectNotes.userId, user.id)));
  // The fixture seeds Alice and Bob. Rendering must not create a missing record.
  if (note === undefined) forbidden();
  return { id: note.id };
}
