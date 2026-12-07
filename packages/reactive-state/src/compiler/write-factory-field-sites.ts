import {
  type Expression,
  isBlock,
  isReturnStatement,
  isSourceFile,
  type Node,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { framedFactoryReturns } from './framed-factory-returns.ts';
import { immediateBody } from './immediate-body.ts';

interface ObservedReturn {
  readonly owner: Answering;
  readonly exit: Expression;
}
const FACTORY_ROOTS = new WeakMap<Node, ReadonlySet<Node>>();
const REACHABLE_EXITS = new WeakMap<Node, ReadonlySet<Expression> | null>();

/** A deep read of the returned local must follow the same exit as its projected field writes. */
export function returnObservedAt(read: Node): ObservedReturn | undefined {
  for (let at = read; !isSourceFile(at) && !isAnswering(at); at = at.parent) {
    if (!isReturnStatement(at) || at.expression === undefined) continue;
    const owner = executionOwner(at);
    return isAnswering(owner) ? { owner, exit: at.expression } : undefined;
  }
  return undefined;
}

export function excludesReturnedWrite(site: Node, returned: ObservedReturn | undefined): boolean {
  if (returned === undefined) return false;
  if (!Object.is(executionOwner(site), returned.owner)) return false;
  const reachable = possibleExits(site, returned.owner);
  return reachable !== undefined && (returned.exit.end < site.end || !reachable.has(returned.exit));
}

/** A returned allocation carries writes on paths that can reach an exit returning that allocation. */
export function reachesReturnedAllocation(
  site: Node,
  fn: Answering,
  exits: ReadonlySet<Expression>,
): boolean {
  if (executionOwner(site) !== fn || fn.body === undefined) return false;
  const roots = FACTORY_ROOTS.get(fn) ?? new Set(immediateBody(fn.body, 'possible'));
  FACTORY_ROOTS.set(fn, roots);
  for (let at = site; at !== fn; at = at.parent) {
    if (!roots.has(at)) continue;
    const reachable = possibleExits(site, fn);
    if (reachable === undefined) return true;
    for (const exit of exits) if (exit.end >= site.end && reachable.has(exit)) return true;
    return false;
  }
  return false;
}

function possibleExits(site: Node, owner: Answering): ReadonlySet<Expression> | undefined {
  const known = REACHABLE_EXITS.get(site);
  if (known !== undefined) return known ?? undefined;
  const body = owner.body;
  const exits =
    body !== undefined && isBlock(body)
      ? framedFactoryReturns(body, () => true, true, site)
      : undefined;
  const reachable = exits === undefined ? undefined : new Set(exits);
  REACHABLE_EXITS.set(site, reachable ?? null);
  return reachable;
}
