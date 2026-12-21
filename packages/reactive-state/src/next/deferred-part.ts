import { createElement, type ReactNode } from 'react';

import { AUTHORITY_UNAVAILABLE } from '../client/index.ts';
import type { Frame, PartsAnswer, Rendered, Result } from '../program.ts';
import { PartFrame, PartResync } from '../react/part-frame.tsx';
import { ownPart } from './own-parts.ts';

/**
 * A part of a session's render the authority deferred (`RenderedDeferred`), as the server renders
 * it: inside the `<Suspense>` it stands directly in, whose fallback the page shows until the
 * authority's answer for the render's parts comes, after the rest, on the call that asked for the
 * render (`RenderResult.parts`). The part is shown inside the frame it came with (`PartFrame`),
 * which completes the frame its root is shown at; a part the answer does not hold — the authority
 * did not answer, or not in time — shows the fallback on, while the page renders the root again
 * (`PartResync`). A fault of its render is the boundary's error, as a fault of any render is its
 * page's.
 */

export interface DeferredPartProps {
  /** The part's name in the render. */
  readonly part: string;
  /** The authority's answer for the render's parts. */
  readonly answer: Promise<Result<PartsAnswer>>;
  /** The fallback of the `<Suspense>` the part stands in. */
  readonly fallback: ReactNode;
  /** Every deferred part directly inside the same boundary, in tree order. */
  readonly fallbackParts?: readonly string[];
  /** Renders a part's tree, as the rest of the render was. */
  readonly render: (tree: Rendered) => ReactNode;
}

/** The boundary fallback belongs to its first missing part, also when earlier parts succeeded. */
function fallbackOf(
  answered: Result<PartsAnswer>,
  fallback: ReactNode,
  part: string,
  parts: readonly string[] | undefined,
): ReactNode {
  if (parts === undefined) return fallback;
  const first = answered.ok
    ? parts.find((name) => !Object.hasOwn(answered.value.parts, name))
    : parts[0];
  return first === part ? fallback : null;
}

export async function DeferredPart({
  answer,
  fallback,
  fallbackParts,
  part,
  render,
}: DeferredPartProps): Promise<ReactNode> {
  const answered = await answer;
  if (!answered.ok) {
    if (answered.code === AUTHORITY_UNAVAILABLE) {
      return createElement(PartResync, null, fallbackOf(answered, fallback, part, fallbackParts));
    }
    throw new Error(
      `The authority did not render the deferred parts (${String(answered.status)} ${answered.code}): ${answered.message}`,
    );
  }
  const { value } = answered;
  if (!Object.hasOwn(value.parts, part)) {
    return createElement(PartResync, null, fallbackOf(answered, fallback, part, fallbackParts));
  }
  const rendered = value.parts[part] as Rendered;
  return createElement(PartFrame, { frame: value.frame, own: ownPart(rendered) }, render(rendered));
}

/**
 * The frame the parts' answer completes the root's with, for the root itself (`LiveRoot`'s
 * `completed`): the whole render's, where the authority handed the parts over; `null` where it did
 * not, or did not answer, and the page is to render the root again.
 */
export async function completedBy(answer: Promise<Result<PartsAnswer>>): Promise<Frame | null> {
  try {
    const answered = await answer;
    return answered.ok ? answered.value.frame : null;
  } catch {
    return null;
  }
}
