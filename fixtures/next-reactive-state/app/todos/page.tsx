import { type ReactNode, Suspense } from 'react';

import { SessionButtons } from '../../components/session-buttons';
import TodoEditor from '../../reactive/todo-editor.reactive';

/** The to-do the page edits. */
const TODO = 't-1';

/** A static shell, with the TodoEditor of the session resumed into it. */
export default function TodosPage(): ReactNode {
  return (
    <>
      <div className="intro">
        <p className="eyebrow">COMPILED REACT / APPLICATION MODULES</p>
        <h1 data-testid="shell">
          TodoEditor
          <br />
          <span>Two fields of one record, edited live.</span>
        </h1>
        <p>
          The component imports the application&apos;s own database, sign-in, permissions and
          controls. Its authorization runs in the authority on every read and write; the text and
          the checkbox are written as the controls report them.
        </p>
      </div>
      <SessionButtons />
      <Suspense
        fallback={
          <p className="notice" data-testid="session-pending">
            Checking the session…
          </p>
        }
      >
        <div className="card todo" data-testid="todo-mount">
          <TodoEditor id={TODO} />
        </div>
      </Suspense>
    </>
  );
}
