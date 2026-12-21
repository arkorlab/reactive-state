import { type ReactNode, Suspense } from 'react';

import { LocalDraft } from '../components/local-draft';
import { SessionButtons } from '../components/session-buttons';
import Home from '../reactive/home.reactive';

/** The counter's `main`, which the home page renders. */
const COUNTER = 'main';

/**
 * A static shell, with the session's part — the reactive components, rendered the authority's way
 * — resumed into it. A visitor without a session gets the shell and the sign-in buttons alone.
 */
export default function HomePage(): ReactNode {
  return (
    <>
      <div className="intro">
        <p className="eyebrow">COMPILED REACT / PRODUCTION BUILD</p>
        <h1 data-testid="shell">
          useReactiveState
          <br />
          <span>The server&apos;s state, as React state.</span>
        </h1>
        <p>
          Every write replays the authorization of the components that rendered it on the authority,
          and is confirmed by the update the authority registered for it.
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
        <Home id={COUNTER} />
      </Suspense>
      <LocalDraft />
    </>
  );
}
