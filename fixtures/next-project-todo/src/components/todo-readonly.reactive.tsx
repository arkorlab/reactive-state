import { and, eq } from 'drizzle-orm';
import { useReactiveState } from '@arkorlab/reactive-state';
import { requireUser } from '@/auth';
import { db } from '@/db';
import { assertCanReadTodo } from '@/permissions';
import { todos } from '@/schema';

export default async function TodoReadOnly({ projectId, id }: {
  projectId: string; id: string;
}) {
  const user = await requireUser();
  await assertCanReadTodo(user, projectId, id);

  // The row is this project's alone: a to-do moved out of it is no row of the condition.
  const todo = db.todos.where(and(eq(todos.id, id), eq(todos.projectId, projectId)));
  const [title] = useReactiveState(todo.title);
  const [completed] = useReactiveState(todo.completed);
  const [estimate] = useReactiveState(todo.estimate);

  return (
    <section>
      <h3>{title || '無題'}</h3>
      <p>{completed ? '完了' : '未完了'} / 見積もり {estimate}</p>
      <p>閲覧のみ</p>
    </section>
  );
}
