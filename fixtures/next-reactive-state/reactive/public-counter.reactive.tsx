import { forbidden } from '@arkorlab/reactive-state/server';
import { eq } from 'drizzle-orm';

import { orm } from '@/db';
import { counters } from '@/schema';

// The counter as anyone may see it: the counter `main`. It reads no session and is given no prop,
// so the route whose page renders it is one document for every visitor: the authority renders it
// once, notes the row it read, by its key, and renders it again once it has read a change of that
// row in the tables' log. It selects the count alone: nothing else of the row is in what every
// visitor is answered. A counter that is not there is refused, as the route then is, for every
// visitor alike.
export default async function PublicCounter() {
  const [counter] = await orm
    .select({ count: counters.count })
    .from(counters)
    .where(eq(counters.id, 'main'));
  if (counter === undefined) {
    forbidden();
  }
  const { count } = counter;

  return (
    <>
      <h1>Public counter</h1>
      <section className="card" data-testid="public-counter">
        <p className="eyebrow">PUBLIC / SHARED ROUTE</p>
        <output data-testid="public-count">{count}</output>
        <div className="row">
          <span>count × 2, computed as the authority renders</span>
          <strong data-testid="public-double">{count * 2}</strong>
        </div>
      </section>
      <p className="notice">
        This page is one document for every visitor, signed in or not. The authority renders it
        again once it has read a change of the counter in the log of the tables, and a page left
        open follows it.
      </p>
      <a href="/">Back to the counter</a>
    </>
  );
}
