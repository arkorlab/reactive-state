import Link from 'next/link';
import { and, eq } from 'drizzle-orm';
import { useReactiveState } from '@arkorlab/reactive-state';
import { requireUser } from '@/auth';
import { db } from '@/db';
import { assertCanReadTodo } from '@/permissions';
import { todos } from '@/schema';
import { projectHref, type TodoFilter } from '@/navigation';

export default async function TodoRow({ projectId, id, filter }: {
  projectId: string; id: string; filter: TodoFilter;
}) {
  const user = await requireUser();
  await assertCanReadTodo(user, projectId, id);

  // The row is this project's alone: a to-do moved out of it is no row of the condition.
  const todo = db.todos.where(and(eq(todos.id, id), eq(todos.projectId, projectId)));
  const [title] = useReactiveState(todo.title);
  const [completed] = useReactiveState(todo.completed);
  const [estimate] = useReactiveState(todo.estimate);

  return (
    <li data-todo-id={id}>
      <Link href={projectHref(projectId, filter, id)}>{title || '無題'}</Link>
      {' — '}{completed ? '完了' : '未完了'} / 見積もり {estimate}
    </li>
  );
}
