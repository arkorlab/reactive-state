import type { ReactNode } from 'react';

import type { Frame, Result } from '../program.ts';
import type { Page } from '../runtime/page.ts';
import type { ViewAnswer } from '../runtime/view.ts';
import type { Shown } from './root-state.ts';

/**
 * What a root about to show a frame shows first (`LiveRoot`), where the frame is older than one the
 * page showed since, or one a notice of a view that changed outdated (`Page.outdated`): what the
 * page kept of that root, at once, or the root rendered again, which it waits for.
 */

/** The view Server Function, as the root calls it. */
export type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;

/** A catch-up a root waits for as it mounts: its key, and what it shows once it is in. */
interface CatchUp {
  readonly key: string;
  readonly caught: Promise<Shown | undefined>;
}

/** Longer than the authority takes to render a root again; past it, a root shows what it has. */
const CATCH_UP_MS = 5000;

/**
 * The root rendered again, once, for the view `frame` was rendered for, unless `timedOut` comes
 * first: what it answered, or nothing — another session's answer, a refusal, no answer in time.
 */
async function askedOnce(
  view: ViewFunction,
  frame: Frame,
  timedOut: Promise<null>,
): Promise<Shown | undefined> {
  let result: Result<ViewAnswer<ReactNode>> | null;
  try {
    // The view the subscription names: the frame's, which the request changes nothing of.
    const asked = view({ subscription: frame.subscription, view: {} });
    result = await Promise.race([asked, timedOut]);
  } catch {
    result = null;
  }
  const renderedAt = result?.ok === true ? result.value.frame : undefined;
  return renderedAt?.rootKey === frame.rootKey &&
    renderedAt.revision >= frame.revision &&
    result?.ok === true
    ? { children: result.value.children, frame: renderedAt }
    : undefined;
}

/**
 * The root rendered again at the authority's revision, for the view `frame` was rendered for: what
 * it shows instead of `frame`, or nothing — another session's answer, a refusal, no answer in
 * time — where it shows `frame` and follows it from there. An answer a notice of the root read
 * while it was asked may be older than (`Page.staleAnswer`) is not shown: the root is asked once
 * more, within the same time, and shows what that answers — or, of nothing, the first answer:
 * notices that keep coming hold no root back for longer. Of a notice of `''` read meanwhile, the
 * first answer, of that revision or under it, is always so; the second is shown.
 */
async function caughtUpWith(
  runtime: Page,
  view: ViewFunction,
  frame: Frame,
): Promise<Shown | undefined> {
  // Called once the render that asks has let go: a Server Function's call updates the router's
  // state, which no render may.
  await Promise.resolve();
  let late: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<null>((resolve) => {
    late = setTimeout(() => {
      resolve(null);
    }, CATCH_UP_MS);
  });
  try {
    const asked = runtime.heard;
    const first = await askedOnce(view, frame, timedOut);
    if (first === undefined) {
      return undefined;
    }
    // What a root shows of an answer asks for nothing more of it but behind a later notice
    // (`Page.caughtUpAt`): its floor, of `''` above all, would else have it asked for on and on.
    runtime.caughtUpAt(first.frame, asked);
    if (!runtime.staleAnswer(first.frame, asked)) {
      return first;
    }
    // What it answers is shown, whatever came since.
    const again = runtime.heard;
    const second = await askedOnce(view, frame, timedOut);
    if (second === undefined) {
      return first;
    }
    runtime.caughtUpAt(second.frame, again);
    return second;
  } finally {
    clearTimeout(late);
  }
}

/**
 * The catch-up a root about to show `frame` waits for, asked once for every render that waits for
 * it (`Page.catchUp`): its key, and what it shows once it is in.
 */
export function caughtUp(runtime: Page, frame: Frame, view: ViewFunction): CatchUp {
  const key = catchUpKey(frame);
  const caught = runtime.catchUp(
    key,
    async () => caughtUpWith(runtime, view, frame),
    (answer) => answer?.frame,
  );
  return { caught, key };
}

/** The key a catch-up of `frame` is kept under, for every render that waits for it. */
export function catchUpKey(frame: Frame): string {
  return `${frame.subscription}@${String(frame.revision)}`;
}

/**
 * The revision a root shown at `frame` is to be rendered again at once at: of a shell its visitor's
 * part completed at a revision older than one the page has shown since — the page the browser kept
 * of the shell, gone back to — whose shell's frame named no subscription to catch up by before it
 * showed (`insteadOf`), the page's newest, asked for by the subscription the part brings; none of
 * any other.
 */
export function behindOf(runtime: Page | null, frame: Frame): number | undefined {
  const completed =
    frame.shell !== undefined && frame.deferred !== true && frame.subscription !== '';
  return runtime !== null && completed && frame.revision < runtime.newest
    ? runtime.newest
    : undefined;
}

/**
 * What a root about to show an older frame shows in its place: what the page kept of it, at once —
 * the root asked for again as it shows — or the root rendered again, once its catch-up is in.
 */
type Instead = CatchUp | Shown;

/** Whether a root waits for `instead` before it shows: a catch-up, not a render the page kept. */
export function waits(instead: Instead): instead is CatchUp {
  return 'caught' in instead;
}

/** How a root about to show a frame is rendered again, and whether a prefetch may carry it. */
interface InsteadOptions {
  readonly view: ViewFunction;
  readonly prefetchable: boolean | undefined;
}

/**
 * What a root about to show `frame` — mounted with it, or shown in another root's place — shows
 * first, where the frame is older than one the page has shown since — the route the router kept,
 * gone back to, whose tree is as it was first rendered — or a notice of a view that changed told the
 * page that the frame is a copy from before it, or its count of notices says it was made before
 * notices the page never read (`Page.outdated`), whatever revision the page shows:
 * what the page kept of that root as a root let it go, at once, marked `kept` to be asked for again
 * as it shows, where a link's prefetch may carry the root and the page kept a render of it as new
 * as anything it showed of it, and not outdated either (`Page.kept`); otherwise the root rendered
 * again, which it waits for. Nothing for a frame the page has shown nothing newer than and no notice
 * outdated, nor on the server, nor for a root nobody's session follows.
 */
export function insteadOf(
  runtime: Page | null,
  frame: Frame,
  options: InsteadOptions,
): Instead | undefined {
  if (runtime === null || frame.subscription === '') {
    return undefined;
  }
  // Read first: an outdated frame is old whatever the page shows of other roots.
  const outdated = runtime.behind(frame);
  if (!outdated && frame.revision >= runtime.newest) {
    return undefined;
  }
  if (options.prefetchable === true) {
    // A frame a link's prefetch carried shows at once, older than the page's newest though it is,
    // where the page showed nothing newer of this very root, wrote nothing since, and was told of no
    // change of it since: its stream, as it opens, sets it right.
    if (!outdated && frame.revision >= runtime.carriedFloor(frame.rootKey)) {
      return undefined;
    }
    // Where it showed newer, what it kept of the root as it let it go — newer than `frame`, then —
    // shows at once in its place, and the root is asked for again as it shows.
    const kept = runtime.kept(frame.rootKey);
    if (kept !== undefined) {
      return { children: kept.children as ReactNode, frame: kept.frame, kept: true };
    }
  }
  return caughtUp(runtime, frame, options.view);
}
