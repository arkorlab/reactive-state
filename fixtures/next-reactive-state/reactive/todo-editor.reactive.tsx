import { eq } from "drizzle-orm";
import { useReactiveState } from "@arkorlab/reactive-state";
import { db } from "@/db";
import { todos } from "@/schema";
import { requireUser } from "@/auth";
import { assertCanEditTodo } from "@/permissions";
import { TextInput, Checkbox } from "@/ui";

export default async function TodoEditor({
  id,
}: {
  id: string;
}) {
  const user = await requireUser();
  await assertCanEditTodo(user, id);

  const ref = db.todos.where(eq(todos.id, id));

  const [title, setTitle] = useReactiveState(ref.title);
  const [completed, setCompleted] = useReactiveState(ref.completed);
  const [expanded, setExpanded] = useReactiveState(false);

  const status = completed ? "完了" : "未完了";

  return (
    <section>
      <TextInput value={title} onChange={setTitle} />

      <Checkbox
        checked={completed}
        onCheckedChange={setCompleted}
      />

      <p>{status}</p>

      <button onClick={() => setExpanded(open => !open)}>
        詳細
      </button>

      {expanded && <p>編集中の Todo: {id}</p>}
    </section>
  );
}
