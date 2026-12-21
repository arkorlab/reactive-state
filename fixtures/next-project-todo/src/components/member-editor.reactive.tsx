import { and, eq } from 'drizzle-orm';
import { useReactiveState } from '@arkorlab/reactive-state';
import { requireUser } from '@/auth';
import { db } from '@/db';
import { assertCanManageMembership } from '@/permissions';
import { memberships } from '@/schema';
import { Checkbox } from '@/ui';

export default async function MemberEditor({ projectId, id }: {
  projectId: string; id: string;
}) {
  const user = await requireUser();
  await assertCanManageMembership(user, projectId, id);

  // The row is this project's alone: a membership of another project is no row of the condition.
  const membership = db.memberships.where(
    and(eq(memberships.id, id), eq(memberships.projectId, projectId)),
  );
  const [canEdit, setCanEdit] = useReactiveState(membership.canEdit);
  return (
    <label>
      {id} の編集権限
      <Checkbox checked={canEdit} onCheckedChange={setCanEdit} />
    </label>
  );
}
