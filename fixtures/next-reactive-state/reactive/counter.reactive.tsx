import { useReactiveState } from '@arkorlab/reactive-state';
import { eq } from 'drizzle-orm';

import { requireUser } from '@/auth';
import { db } from '@/db';
import { assertCanEditCounter } from '@/permissions';
import { counters } from '@/schema';

// The compiler's input; React never imports this file. The authorization stays here, before the
// state is declared — the application's own code, which the authority runs as it is, for every
// read and every write. The count is bound to its column of the counter's row, by the row's key.
export default async function Counter({ id }: { readonly id: string }) {
  const user = await requireUser();
  await assertCanEditCounter(user, id);

  const [count, setCount] = useReactiveState(db.counters.where(eq(counters.id, id)).count);
  const [expanded, setExpanded] = useReactiveState(false);

  return (
    <section className="counter-card">
      <p className="eyebrow">COMPILED / REACTIVE STATE</p>
      <h2>Shared counter</h2>
      <output data-testid="react-count" className="count">
        {count}
      </output>
      <div className="buttons">
        <button
          data-testid="increment"
          onClick={() => {
            setCount((n) => n + 1);
          }}
        >
          +1
        </button>
        <button
          data-testid="decrement"
          onClick={() => {
            setCount((n) => n - 1);
          }}
        >
          −1
        </button>
        <button
          onClick={() => {
            setCount(0);
          }}
        >
          Reset
        </button>
      </div>
      <button
        className="quiet"
        onClick={() => {
          setExpanded((v) => !v);
        }}
      >
        Toggle local state
      </button>
      {expanded && <p data-testid="expanded">This open state belongs to this page alone.</p>}
    </section>
  );
}
