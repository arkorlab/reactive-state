import { type ReactNode, useCallback, useRef, useState } from 'react';

import type { Frame, RenderStatus, Result } from '../program.ts';
import { revisionIn } from '../runtime/follow.ts';
import type { ViewAnswer } from '../runtime/view.ts';

type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;

/** What a root's stream said the viewer may see no more (`denied`): the root's, at the revision. */
export interface Denial {
  readonly rootKey: string;
  readonly revision: number;
  /** Frames requested after this denial, which can acknowledge the same database revision. */
  readonly checked: WeakMap<Frame, RenderStatus>;
}

/**
 * What each root's stream said the viewer may see no more (`Denial`), kept by its key across route
 * switches: its revision, the newest one it said so at of that root.
 */
export function useDenied(): readonly [
  ReadonlyMap<string, Denial>,
  (data: unknown, rootKey: string) => number | undefined,
  (view: ViewFunction, input: unknown) => ReturnType<ViewFunction>,
  (frame: Frame) => boolean,
] {
  const [denials, setDenials] = useState<ReadonlyMap<string, Denial>>(() => new Map());
  const latest = useRef(denials);
  const deny = useCallback((data: unknown, rootKey: string): number | undefined => {
    const revision = revisionIn(data);
    if (revision !== undefined) {
      const at = latest.current.get(rootKey);
      if (at === undefined || at.revision <= revision) {
        const next = new Map<string, Denial>([
          ...latest.current,
          [rootKey, { checked: new WeakMap<Frame, RenderStatus>(), revision, rootKey }],
        ]);
        latest.current = next;
        setDenials(next);
      }
    }
    return revision;
  }, []);
  const request = useCallback(async (view: ViewFunction, input: unknown) => {
    const before = latest.current;
    const answer = await view(input);
    if (!answer.ok) return answer;
    const at = before.get(answer.value.frame.rootKey);
    if (at === undefined) return answer;
    // A reused input frame must not authorize the old tree that arrived with it.
    const value = { ...answer.value, frame: { ...answer.value.frame } };
    at.checked.set(value.frame, value.status);
    return { ...answer, value };
  }, []);
  const rechecks = useCallback((frame: Frame) => {
    const at = latest.current.get(frame.rootKey);
    return (
      at !== undefined && frame.revision <= at.revision && at.checked.get(frame) !== 'rendered'
    );
  }, []);
  return [denials, deny, request, rechecks];
}

/**
 * Whether a root shown at `frame` shows its tree: not once its stream said the viewer may see it no
 * more (`denial`), until a newer frame, or a rendered answer requested after the denial at the same revision,
 * is shown. Another root shown in its place is that root's own, which the denial says nothing of.
 */
export function shows(frame: Frame, denials: ReadonlyMap<string, Denial>): boolean {
  const denial = denials.get(frame.rootKey);
  return (
    denial === undefined ||
    frame.revision > denial.revision ||
    (frame.revision === denial.revision && denial.checked.get(frame) === 'rendered')
  );
}
