import { type ReactNode, Suspense } from 'react';

import PublicCounterStreamed from '../../../reactive/public-counter-streamed.reactive';

interface Props {
  /** The params of the route, which has no dynamic segment: none. */
  readonly params: Promise<Record<string, never>>;
}

/**
 * The public counter again, in the other shape the compile reads a page of one reactive root of its
 * route's params by: the page returns a `<Suspense>` alone, and a function of this file awaits the
 * params within it and returns the root. The compile registers this route as shared too, and as
 * one that does not block: Next.js prerenders the shell — the layout and the fallback — and resumes
 * the root into it, where `/public`, which awaits its params outside any `<Suspense>`, is rendered
 * whole for a request. Nothing may stand around the `<Suspense>`: a page that renders more than its
 * root of its params is the request's.
 */
export default function StreamedPublicPage({ params }: Props): ReactNode {
  return (
    <Suspense
      fallback={
        <p className="notice" data-testid="public-pending">
          Reading the counter…
        </p>
      }
    >
      <StreamedRoot params={params} />
    </Suspense>
  );
}

/** The root of the route's params, of which there are none, awaited within the `<Suspense>`. */
async function StreamedRoot({ params }: Props): Promise<ReactNode> {
  // eslint-disable-next-line no-empty-pattern -- the shape the compile reads a page of a root of its params by, of a route of none
  const {} = await params;
  return <PublicCounterStreamed />;
}
