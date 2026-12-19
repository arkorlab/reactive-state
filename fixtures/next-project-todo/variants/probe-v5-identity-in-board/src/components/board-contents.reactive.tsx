import { currentUser, forbidden } from '@arkorlab/reactive-state/server';
import { asc, count, eq, sql } from 'drizzle-orm';
import { orm } from '@/db';
import { projects, todos as todoTable } from '@/schema';

// Probe: this child really reads identity, so its output must NOT be shared across viewers.
// This file has no public route of its own. Being shareable does NOT authorize direct access.
export default async function BoardContents({ projectId }: { projectId: string }) {
  const viewer = await currentUser();
  const [project] = await orm
    .select({ title: projects.title })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (project === undefined) forbidden();

  const todos = await orm
    .select({
      id: todoTable.id, title: todoTable.title,
      completed: todoTable.completed, estimate: todoTable.estimate,
    })
    .from(todoTable)
    .where(eq(todoTable.projectId, projectId))
    .orderBy(asc(todoTable.title), asc(todoTable.id));
  // Both counts by one statement: a render reads no snapshot across two.
  const [counts] = await orm
    .select({
      total: count(),
      remaining: sql<number>`count(*) FILTER (WHERE ${todoTable.completed} = 0)`,
    })
    .from(todoTable)
    .where(eq(todoTable.projectId, projectId));
  const total = counts?.total ?? 0;
  const remaining = counts?.remaining ?? 0;

  return (
    <section aria-label="共通ボード" data-testid="board-contents" data-board-project={projectId}>
      <h1>{project.title}</h1>
      <p data-testid="board-viewer">{viewer === null ? 'anonymous' : viewer.id}</p>
      <p data-testid="board-counts" data-total={total} data-remaining={remaining}>
        確定した集計: 全 {total} 件 / 未完了 {remaining} 件 / 完了 {total - remaining} 件
      </p>
      <ul data-testid="board-todos">
        {todos.map(todo => (
          <li key={todo.id} data-board-todo-id={todo.id} data-completed={todo.completed}>
            <span data-testid="board-title">{todo.title || '無題'}</span>
            {' / '}{todo.completed ? '完了' : '未完了'}
            {' / '}見積もり <span data-testid="board-estimate">{todo.estimate}</span>
          </li>
        ))}
      </ul>
      {todos.length === 0 && <p data-testid="board-empty">Todo はまだありません。</p>}
    </section>
  );
}
