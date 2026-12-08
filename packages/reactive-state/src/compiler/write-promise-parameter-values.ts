import type { Expression, Identifier, Node, ParameterDeclaration } from 'typescript/ast';

import type { Answering } from './answers.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedWriteReaches } from './framed-held-members.ts';
import { definiteBefore } from './framed-map-order.ts';
import { framedParameterWrites } from './framed-parameter-writes.ts';
import { methodInvocationSites } from './write-observed-call-sites.ts';

interface ParameterValues {
  readonly initial: boolean;
  readonly values: readonly Expression[];
  readonly unknown: boolean;
}

/**
 * Values that can reach the return reference, after any definite reassignment. A pattern's names
 * share one parameter declaration, so only the writes of the name the reference reads count.
 */
export function returnedParameterValues(
  fn: Answering,
  parameter: ParameterDeclaration,
  reference: Identifier,
): ParameterValues {
  const sites = (change: Node) => methodInvocationSites(change, fn);
  const reaches = (change: Node, target: Identifier) => {
    return (
      target.text === reference.text &&
      framedPossibleBranch(change) &&
      sites(change).some((site) => framedWriteReaches(site, reference, reference))
    );
  };
  const writes = framedParameterWrites(fn, parameter, reference, reaches);
  if (writes.definite !== undefined)
    return { initial: false, values: [writes.definite], unknown: false };
  let cut: Expression | undefined;
  for (const value of writes.values) {
    if (definiteBefore(value.parent, reference, fn) && (cut === undefined || cut.end < value.end))
      cut = value;
  }
  if (cut === undefined) return { initial: true, values: writes.values, unknown: writes.unknown };
  const end = cut.end;
  const values = writes.values.filter(
    (value) => value === cut || sites(value).some((site) => site.end > end),
  );
  return { initial: false, values, unknown: writes.unknown };
}
