import { asc, eq } from 'drizzle-orm';

import { addMember, removeMember } from '@/actions/tasks';
import { orm } from '@/db';
import { requireRole } from '@/permissions';
import { members } from '@/schema';

export default async function MemberList({ projectId }: { projectId: string }) {
  const { role, user } = await requireRole(projectId);
  const list = await orm
    .select({ userId: members.userId, role: members.role })
    .from(members)
    .where(eq(members.projectId, projectId))
    .orderBy(asc(members.userId));
  const owner = role === 'owner';

  return (
    <section className="members">
      <h2>Members</h2>
      <ul>
        {list.map((member) => (
          <li key={member.userId}>
            {member.userId} ({member.role})
            {owner && member.userId !== user.id ? (
              <form action={removeMember.bind(null, projectId, member.userId)}>
                <button type="submit">Remove</button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      {owner ? (
        <form action={addMember.bind(null, projectId)} className="add">
          <input name="userId" aria-label="User" placeholder="carol" required maxLength={64} />
          <select name="role" aria-label="Role" defaultValue="editor">
            <option value="editor">editor</option>
            <option value="viewer">viewer</option>
          </select>
          <button type="submit">Invite</button>
        </form>
      ) : null}
    </section>
  );
}
