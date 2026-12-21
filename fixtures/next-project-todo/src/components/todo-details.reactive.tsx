import { eq } from 'drizzle-orm';
import { requireUser } from '@/auth';
import { orm } from '@/db';
import { requireProjectAccess } from '@/permissions';
import { todos } from '@/schema';
import TodoEditor from '@/components/todo-editor.reactive';
import TodoReadOnly from '@/components/todo-readonly.reactive';

export default async function TodoDetails({ projectId, id }: {
  projectId: string; id: string;
}) {
  const user = await requireUser();
  const access = await requireProjectAccess(user, projectId);
  const [todo] = await orm
    .select({ projectId: todos.projectId })
    .from(todos)
    .where(eq(todos.id, id));

  // No hooks precede/follow this conditional in this component.
  if (todo === undefined || todo.projectId !== projectId) {
    return <p role="status">選択した Todo は削除または移動されました。</p>;
  }

  return access.canEdit
    ? <TodoEditor key={id} projectId={projectId} id={id} />
    : <TodoReadOnly key={id} projectId={projectId} id={id} />;
}
