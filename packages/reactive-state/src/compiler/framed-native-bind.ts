import {
  type Expression,
  type Identifier,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { destructuredFirst } from './destructuring-order.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { unreferencedLocalFunction } from './framed-function-references.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedPossibleBranch, reachedLoopRead, type repeatedFrameRead } from './framed-writes.ts';
import { isTypeOnly, readsBinding } from './scope.ts';

/** Additional bind normalization retains opacity after a possible constructor or bind exposure. */

/**
 * Selected constructor aliases do not excuse earlier own bind replacements or prototype exposures.
 * A reader whose proof an exposure drops passes `reach` false, to count only a loop body's uses; a
 * function `reach` names the reads that leave the bind unchanged, under main's loop rule. A reader
 * checking native members passes `{ members: true }` and also looks through accesses via the global
 * object.
 */
export function unchangedNativeBind(
  target: Expression,
  call: Expression,
  names: ReadonlySet<string>,
  reach: boolean | ((name: Identifier) => boolean) | { readonly members: true } = true,
): boolean {
  const quietRead = typeof reach === 'function' ? reach : undefined;
  const includesMembers = typeof reach === 'object';
  const scope = { reads: constructorReads(target), later: reachedLoopRead(reach !== false) };
  const pending: Node[] = [call.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    if (
      ((isIdentifier(node) && quietRead?.(node) !== true) ||
        (includesMembers && namedMember(node, names))) &&
      bindExposure(node, call, names, scope)
    )
      return false;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}

/** The source names the native owner or member through the global object or its own name. */
function namedMember(node: Node, names: ReadonlySet<string>): node is Expression {
  return (
    (isPropertyAccessExpression(node) || isElementAccessExpression(node)) &&
    names.has(globalPathOf(node)?.join('.') ?? '')
  );
}

/** Whole constant constructor aliases retain only the exact initializer reads used by this bind. */
function constructorReads(target: Expression): ReadonlySet<Identifier> {
  let value = unwrapped(target);
  const selected = new Set<Identifier>();
  while (isIdentifier(value) && !selected.has(value)) {
    selected.add(value);
    const reading = frameBindingOf(value);
    if (reading === undefined || reading.keys.length > 0) break;
    const { binding } = reading;
    if (
      !isVariableDeclaration(binding) ||
      !isVariableDeclarationList(binding.parent) ||
      !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) ||
      binding.initializer === undefined
    )
      break;
    value = unwrapped(binding.initializer);
  }
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value))
    value = unwrapped(value.expression);
  if (isIdentifier(value)) selected.add(value);
  return selected;
}

/** Same-owner later reads are excluded unless repeated; captured earlier mutation remains possible. */
function bindExposure(
  value: Expression,
  call: Expression,
  names: ReadonlySet<string>,
  scope: { readonly reads: ReadonlySet<Identifier>; readonly later: typeof repeatedFrameRead },
): boolean {
  if (
    isIdentifier(value) &&
    (!readsBinding(value) ||
      scope.reads.has(value) ||
      value === frameBindingOf(value)?.binding.name)
  )
    return false;
  const reader = executionOwner(call);
  const writer = executionOwner(value);
  if (
    reader === writer &&
    (value.pos >= call.pos || destructuredFirst(call, value)) &&
    !scope.later(value, call, value, reader)
  )
    return false;
  if (reader !== writer && unreferencedLocalFunction(writer, reader)) return false;
  if (!framedPossibleBranch(value)) return false;
  if (globalPathOf(value)?.join('.') === 'Function') return true;
  return framedNativeConstructor(value, names) && !quietNativeCreation(value);
}

/** An ordinary native Error construction with literal data cannot replace a constructor's bind member. */
function quietNativeCreation(name: Expression): boolean {
  const call = name.parent;
  return (
    (isCallExpression(call) || isNewExpression(call)) &&
    call.expression === name &&
    (call.arguments ?? []).every(framedQuietData)
  );
}
