import { eq } from 'drizzle-orm';

import { requireUser } from '@/auth';
import { orm } from '@/db';
import { assertCanEditCounter } from '@/permissions';
import { counters } from '@/schema';

// A component the server renders, with no state of its own: what it shows is computed from the
// counter as the authority renders it, and is rendered again when the counter changes.
export default async function CounterServerView({ id }: { readonly id: string }) {
  const user = await requireUser();
  await assertCanEditCounter(user, id);
  const [counter] = await orm
    .select({ count: counters.count })
    .from(counters)
    .where(eq(counters.id, id));

  return (
    <section className="card" data-testid="server-rendering">
      <p className="eyebrow">RENDERED ON THE SERVER</p>
      <div className="row">
        <span>count × 2, computed as the server renders</span>
        <strong data-testid="server-double">
          {counter === undefined ? '—' : counter.count * 2}
        </strong>
      </div>
    </section>
  );
}
