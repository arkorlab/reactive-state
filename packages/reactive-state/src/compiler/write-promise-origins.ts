import type { Expression } from 'typescript/ast';

import type { MetadataArgument } from './input-bindings.ts';
import { type Source, sourceVisitor } from './write-origin-values.ts';

export const FRESH = { reached: 'none', sources: [], argument: undefined } as const;
export const UNKNOWN = { reached: 'formal', sources: [], argument: 'unknown' } as const;
export interface Origin {
  readonly reached: 'formal' | 'none';
  readonly sources: readonly Source[];
  readonly alternatives?: readonly Origin[] | undefined;
  readonly argument: MetadataArgument;
  /** A generator call always supplies its iterator object to the next handler. */
  readonly iterator?: Expression | undefined;
  /** A returned local shell is selected at the return site; its initializer no longer proves its pattern. */
  readonly changedShell?: Expression | undefined;
  readonly adopted?: Origin | undefined;
  readonly field?: ((value: Expression, awaited: boolean, level: number) => Origin) | undefined;
}
const MAX_PROMISE_ALTERNATIVES = 32;

/** Possible callback inputs retain their distinct bindings until the next handler reads them. */
export function alternative(
  first: Origin | undefined,
  second: Origin | undefined,
): Origin | undefined {
  if (first === undefined || second === undefined || first === second) return first ?? second;
  if (first === UNKNOWN || second === UNKNOWN) return UNKNOWN;
  const inputs = new Set(first.alternatives ?? [first]);
  const other = second.alternatives ?? [second];
  for (const origin of other) inputs.add(origin);
  if (inputs.size > MAX_PROMISE_ALTERNATIVES) return UNKNOWN;
  return { ...merged(first, second), alternatives: [...inputs] };
}

export function combined(
  first: Origin | undefined,
  second: Origin | undefined,
): Origin | undefined {
  if (first === undefined || second === undefined || first === second) return first ?? second;
  const raw = merged(first, second);
  if (first.adopted === undefined && second.adopted === undefined) return raw;
  return { ...raw, adopted: merged(first.adopted ?? first, second.adopted ?? second) };
}

function merged(first: Origin, second: Origin): Origin {
  if (first.reached === 'formal' || second.reached === 'formal') return UNKNOWN;
  const visited = sourceVisitor();
  const sources = [...first.sources, ...second.sources].filter(
    (source) => !visited(source, source.node),
  );
  return {
    reached: 'none',
    sources,
    argument: first.argument === second.argument ? first.argument : 'unknown',
    changedShell: first.changedShell === second.changedShell ? first.changedShell : undefined,
  };
}
