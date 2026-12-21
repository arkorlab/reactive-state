import { asc, count, desc, eq, sql } from 'drizzle-orm';

import { addTask, assignTask, deleteTask } from '@/actions/tasks';
import { orm } from '@/db';
import { requireRole } from '@/permissions';
import MemberList from '@/reactive/member-list.reactive';
import TaskFilter from '@/reactive/task-filter.reactive';
import TaskTitle from '@/reactive/task-title.reactive';
import { members, projects, tasks } from '@/schema';

export default async function Project({ projectId }: { projectId: string }) {
  const { role } = await requireRole(projectId);
  const [project] = await orm
    .select({ title: projects.title })
    .from(projects)
    .where(eq(projects.id, projectId));
  const [counts] = await orm
    .select({
      done: sql<number>`count(*) filter (where ${tasks.done})`.mapWith(Number),
      total: count(),
    })
    .from(tasks)
    .where(eq(tasks.projectId, projectId));
  const list = await orm
    .select({ id: tasks.id, title: tasks.title, done: tasks.done, assigneeId: tasks.assigneeId })
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .orderBy(asc(tasks.done), desc(tasks.createdAt), asc(tasks.id))
    .limit(50);
  const people = await orm
    .select({ userId: members.userId })
    .from(members)
    .where(eq(members.projectId, projectId))
    .orderBy(asc(members.userId));
  const canEdit = role !== 'viewer';

  return (
    <main>
      <h1>{project?.title ?? projectId}</h1>
      <p data-testid="counts">
        {counts?.done ?? 0} / {counts?.total ?? 0} done · you are {role}
      </p>
      {canEdit ? (
        <form action={addTask.bind(null, projectId)} className="add">
          <input name="title" aria-label="New task" required maxLength={200} />
          <button type="submit">Add</button>
        </form>
      ) : null}
      <ul className="tasks">
        {list.map((task) => (
          <li key={task.id} className={task.done ? 'done' : ''}>
            {canEdit ? (
              <TaskTitle key={task.id} projectId={projectId} taskId={task.id} />
            ) : (
              <>
                <span>{task.done ? '☑' : '☐'}</span>
                <span className="title">{task.title}</span>
              </>
            )}
            {canEdit ? (
              <form action={assignTask.bind(null, projectId, task.id)} className="assign">
                {/* Keyed by the stored assignee: another browser's assignment replaces the shown one. */}
                <select
                  key={task.assigneeId ?? ''}
                  name="assignee"
                  aria-label="Assignee"
                  defaultValue={task.assigneeId ?? ''}
                >
                  <option value="">nobody</option>
                  {people.map((person) => (
                    <option key={person.userId} value={person.userId}>
                      {person.userId}
                    </option>
                  ))}
                </select>
                <button type="submit">Assign</button>
              </form>
            ) : (
              <span className="assignee">{task.assigneeId ?? 'nobody'}</span>
            )}
            {canEdit ? (
              <form action={deleteTask.bind(null, projectId, task.id)}>
                <button type="submit" aria-label="Delete">
                  ✕
                </button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      <TaskFilter projectId={projectId} />
      <MemberList projectId={projectId} />
    </main>
  );
}
