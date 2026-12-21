import { forbidden } from '@arkorlab/reactive-state/server';
import { eq } from 'drizzle-orm';

import { orm } from '@/db';
import { counters } from '@/schema';

// The counter as anyone may see it, as `PublicCounter` shows it, for the page that holds its root
// inside a `<Suspense>` (`app/public/streamed/page.tsx`): a root is one route's, so the second
// public page renders a root of its own, of the same read. It reads no session and is given no
// prop, so its route too is one document for every visitor, which the authority keeps current.
export default async function PublicCounterStreamed() {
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
      <h1>Public counter, streamed</h1>
      <section className="card" data-testid="public-counter">
        <p className="eyebrow">PUBLIC / SHARED ROUTE IN A SUSPENSE</p>
        <output data-testid="public-count">{count}</output>
        <div className="row">
          <span>count × 2, computed as the authority renders</span>
          <strong data-testid="public-double">{count * 2}</strong>
        </div>
      </section>
      <p className="notice">
        The same counter as the public page, on a page that holds this part inside a Suspense: its
        shell is prerendered, and this part is resumed into it. It is one document for every visitor
        all the same, and follows the counter as the public page does.
      </p>
      <a href="/public">The public page</a>
    </>
  );
}
