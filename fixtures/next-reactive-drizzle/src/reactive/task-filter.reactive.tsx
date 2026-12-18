import { useReactiveState } from '@arkorlab/reactive-state';
import { asc, desc, eq } from 'drizzle-orm';

import { orm } from '@/db';
import { requireRole } from '@/permissions';
import { tasks } from '@/schema';

export default async function TaskFilter({ projectId }: { projectId: string }) {
  await requireRole(projectId);
  const list = await orm
    .select({ id: tasks.id, title: tasks.title, done: tasks.done })
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .orderBy(asc(tasks.done), desc(tasks.createdAt), asc(tasks.id))
    .limit(50);

  const [all] = useReactiveState(list);
  const [hideDone, setHideDone] = useReactiveState(false);

  const shown = hideDone ? all.filter((task) => !task.done) : all;

  return (
    <section className="filter">
      <label>
        <input
          type="checkbox"
          checked={hideDone}
          onChange={(event) => setHideDone(event.currentTarget.checked)}
        />
        Hide done
      </label>
      <ul data-testid="filtered">
        {shown.map((task) => (
          <li key={task.id}>{task.title}</li>
        ))}
      </ul>
    </section>
  );
}
