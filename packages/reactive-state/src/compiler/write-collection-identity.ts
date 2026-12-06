import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { type FrameBinding, frameBindingOf } from './framed-bindings.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedNativeConstructor, framedSourceValues, nativeClone } from './framed-sources.ts';
import { givenValue } from './write-untraced-answers.ts';

export const COLLECTION_CONSTRUCTORS: ReadonlySet<string> = new Set([
  'Map',
  'Set',
  'WeakMap',
  'WeakRef',
  'WeakSet',
]);
const FRESH_COLLECTIONS = new Set([...COLLECTION_CONSTRUCTORS, 'Array']);

export interface CollectionIdentity {
  readonly bindings: ReadonlySet<FrameBinding>;
  readonly known: ReadonlySet<Expression>;
  readonly unread: boolean;
}

const COLLECTION_IDENTITIES = new WeakMap<Expression, CollectionIdentity>();

function freshCollection(value: Expression): boolean {
  return (
    isArrayLiteralExpression(value) ||
    isObjectLiteralExpression(value) ||
    nativeClone(value) ||
    (isNewExpression(value) && framedNativeConstructor(value.expression, FRESH_COLLECTIONS))
  );
}

/** Allocations and lexical bindings that can reach this receiver at its evaluation point. */
export function collectionIdentity(root: Expression): CollectionIdentity {
  const cached = COLLECTION_IDENTITIES.get(root);
  if (cached !== undefined) return cached;
  const known = new Set<Expression>();
  const bindings = new Set<FrameBinding>();
  const seen = new Set<Expression>();
  const pending: (Expression | undefined)[] = [root];
  let unread = false;
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === undefined) {
      unread = true;
      continue;
    }
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (freshCollection(value)) {
      known.add(value);
      continue;
    }
    const sources = isIdentifier(value)
      ? collectionBindingValues(value, bindings)
      : framedSourceValues(value);
    if (sources === undefined || sources.length === 0) unread = true;
    else pending.push(...sources);
  }
  const identity = { known, bindings, unread: unread || known.size === 0 };
  COLLECTION_IDENTITIES.set(root, identity);
  return identity;
}

/** Each binding is read where that reference was evaluated, including a constant capture. */
function collectionBindingValues(
  read: Identifier,
  bindings: Set<FrameBinding>,
): readonly (Expression | undefined)[] {
  const selected = frameBindingOf(read);
  if (selected !== undefined) bindings.add(selected.binding);
  const values = framedHeldValues(read, [], read);
  if (values === undefined) return [];
  const sources = values.initial === undefined ? values.held : [values.initial, ...values.held];
  return sources.map((value) => givenValue(value));
}
