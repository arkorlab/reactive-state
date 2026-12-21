import type { Expression } from 'typescript/ast';

import type { HookCall } from './analyze.ts';
import type { ReactState, ReactiveState } from './statements.ts';

/** One evaluation in source order. A hook can contribute several, with distinct keys. */
interface Input {
  readonly key: string;
  readonly input: Expression;
}

/** React only uses the initial value on mount. Its edited type may be wider than the value the root sends. */
export interface Initial extends Input {
  readonly kind: 'initial';
  readonly state: ReactState;
  readonly valueType: 'seed' | 'owner';
}

/** A framework input is either known to be page data or resolved at run time. */
export interface Subscription extends Input {
  readonly kind: 'subscription';
  readonly state: ReactiveState | HookCall;
  readonly lookup: 'local' | 'resolve';
  /** The type a promoted state or a local hook parameter gives its input. */
  readonly type?: string | undefined;
}

export type ServerInput = Initial | Subscription;

export function canBindField(input: ServerInput): boolean {
  return input.kind === 'subscription' && input.lookup === 'resolve';
}
