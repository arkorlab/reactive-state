import { useReactiveState } from '@arkorlab/reactive-state';
import { eq } from 'drizzle-orm';
import { type ReactNode, useState } from 'react';

import { db } from '@/db';
import { todos } from '@/schema';

export default function Draft({
  id,
  header,
  children,
}: {
  readonly id: string;
  readonly header: ReactNode;
  readonly children: ReactNode;
}) {
  const ref = db.todos.where(eq(todos.id, id));
  const [title, setTitle] = useReactiveState(ref.title);
  const [draft, setDraft] = useState(title);
  const [completed] = useReactiveState(ref.completed);
  const [showHelp, setShowHelp] = useState(false);
  return (
    <section>
      {header}
      <h2>
        Draft <span>title</span> &amp; status
      </h2>
      <output>
        {completed ? 'Done' : 'Open'}: {title}
      </output>
      <input
        aria-label="Draft"
        value={draft}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
        }}
      />
      <button
        onClick={() => {
          setTitle(draft);
        }}
      >
        Save
      </button>
      <button
        onClick={() => {
          setShowHelp(!showHelp);
        }}
      >
        Toggle help
      </button>
      {showHelp && <p>Save the edited title.</p>}
      {children}
    </section>
  );
}
