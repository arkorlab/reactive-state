import { and, asc, eq } from 'drizzle-orm';
import { requireUser } from '@/auth';
import { orm } from '@/db';
import { requireProjectAccess } from '@/permissions';
import { todos as todoTable } from '@/schema';
import type { TodoFilter } from '@/navigation';
import TodoList from '@/components/todo-list.reactive';

export default async function TodoResults({ projectId, filter }: {
  projectId: string;
  filter: TodoFilter;
}) {
  const user = await requireUser();
  await requireProjectAccess(user, projectId);

  const where = filter === 'all'
    ? eq(todoTable.projectId, projectId)
    : and(eq(todoTable.projectId, projectId), eq(todoTable.completed, filter === 'done'));
  const todos = await orm
    .select({ id: todoTable.id })
    .from(todoTable)
    .where(where)
    .orderBy(asc(todoTable.title), asc(todoTable.id));
  const label = filter === 'all' ? 'すべて' : filter === 'active' ? '未完了' : '完了';

  return (
    <section data-testid="results" data-filter={filter}>
      <h3>表示中の一覧: {label} / {todos.length} 件</h3>
      <TodoList projectId={projectId} ids={todos.map(todo => todo.id)} filter={filter} />
    </section>
  );
}
