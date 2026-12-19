import { forbidden, requireUser } from '@arkorlab/reactive-state/server';
import { and, eq } from 'drizzle-orm';

import { orm } from '@/db';
import { members, type Role } from '@/schema';

const RANK: Readonly<Record<Role, number>> = { viewer: 0, editor: 1, owner: 2 };

/** The signed-in user's role in the project, at least `least`; refused otherwise. */
export async function requireRole(projectId: string, least: Role = 'viewer') {
  const user = await requireUser();
  const [member] = await orm
    .select({ role: members.role })
    .from(members)
    .where(and(eq(members.projectId, projectId), eq(members.userId, user.id)));
  if (member === undefined || RANK[member.role] < RANK[least]) forbidden();
  return { user, role: member.role };
}
