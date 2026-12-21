import type { ReactNode } from 'react';

import PublicCounter from '../../reactive/public-counter.reactive';

interface Props {
  /** The params of the route, which has no dynamic segment: none. */
  readonly params: Promise<Record<string, never>>;
}

/**
 * The counter as anyone may see it: a page of one reactive root of its route's params — none, here
 * — and of nothing of the request, which the compile registers as a route every visitor shares. No
 * session, cache tag or revalidation is written here: the authority renders the root once with no
 * session, keeps the document it makes of this page, and makes it again as the counter changes.
 * The page is written in the shape the compile reads such a page by, its params awaited and
 * destructured though there are none, and its root the one element it returns.
 */
export default async function PublicPage({ params }: Props): Promise<ReactNode> {
  // eslint-disable-next-line no-empty-pattern -- the shape the compile reads a page of a root of its params by, of a route of none
  const {} = await params;
  return <PublicCounter />;
}
