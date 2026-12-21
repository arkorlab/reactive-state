import { useReactiveState } from '@arkorlab/reactive-state';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { requireRole } from '@/permissions';
import { tasks } from '@/schema';

/**
 * A task's title and whether it is done, each bound to its column: what a setter sets shows at
 * once, and the authority writes the row. `requireRole` runs for each write as for each render, and
 * the row is the project's alone: a task moved out of it is no row of this condition.
 */
export default async function TaskTitle({
  projectId,
  taskId,
}: {
  projectId: string;
  taskId: string;
}) {
  await requireRole(projectId, 'editor');
  const row = db.tasks.where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));

  const [done, setDone] = useReactiveState(row.done);
  const [title, setTitle] = useReactiveState(row.title);

  return (
    <>
      <input
        type="checkbox"
        aria-label="Done"
        checked={done}
        onChange={(event) => setDone(event.currentTarget.checked)}
      />
      <input
        className="title"
        aria-label="Title"
        maxLength={200}
        value={title}
        onChange={(event) => setTitle(event.currentTarget.value)}
      />
    </>
  );
}
