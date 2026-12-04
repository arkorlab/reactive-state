import {
  type Expression,
  type Identifier,
  isBinaryExpression,
  isArrowFunction,
  isBlock,
  isFunctionDeclaration,
  isFunctionExpression,
  isReturnStatement,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { globalPathOf, useOf } from './code-globals.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { definiteBefore } from './framed-map-order.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { constantOrigin } from './framed-sources.ts';
import { assignedTo } from './write-declarations.ts';
import { type MemberGiven, membersGiven } from './write-members.ts';
import { propertyDeletions } from './write-property-deletions.ts';

interface MethodSlot {
  readonly holder: Identifier;
  readonly method?: string;
}

type NativeWrapper = 'call' | 'apply' | 'reflect';

/** A known own assignment can replace or restore the intrinsic used for this member call. */
export function borrowedWrapper(
  source: Expression,
  key: 'call' | 'apply',
  read: Expression,
): NativeWrapper | undefined {
  const slot = methodSlot(source);
  if (slot === undefined) return key;
  const { holder, method } = slot;
  const declaration = frameDeclarationOf(holder);
  if (
    method === undefined &&
    constantOrigin(holder) === undefined &&
    (declaration === undefined || !isFunctionDeclaration(declaration))
  )
    return key;
  const selected = method === undefined ? [key] : [method, key];
  const writes = membersGiven(holder);
  const last = latestWrapperWrite(writes, selected, read);
  if (last === undefined || !wrapperSurvives({ ...slot, key, read, prior: last.site }, writes))
    return key;
  const value = constantOrigin(last.value) ?? unwrapped(last.value);
  const path = globalPathOf(value)?.join('.');
  if (path === 'Function.prototype.call') return 'call';
  if (path === 'Function.prototype.apply') return 'apply';
  if (path === 'Reflect.apply') return 'reflect';
  return inertReplacement(value) ? undefined : key;
}

function latestWrapperWrite(
  writes: readonly MemberGiven[],
  selected: readonly string[],
  read: Expression,
): { readonly site: Node; readonly value: Expression } | undefined {
  const owner = executionOwner(read);
  let last: { readonly site: Node; readonly value: Expression } | undefined;
  for (const write of writes) {
    if (
      write.path.length !== selected.length ||
      selected.some((piece, at) => write.path[at] !== piece)
    )
      continue;
    const site = directAssignment(write);
    if (
      site !== undefined &&
      definiteBefore(site, read, owner) &&
      (last === undefined || last.site.end < site.end)
    )
      last = { site, value: write.value };
  }
  return last;
}

/** A primitive or a source function with no work cannot forward to the original method. */
function inertReplacement(value: Expression): boolean {
  if (framedQuietPrimitive(value)) return true;
  if (!isArrowFunction(value) && !isFunctionExpression(value)) return false;
  if (
    value.parameters.some(
      (parameter) => parameter.initializer !== undefined || !isIdentifier(parameter.name),
    )
  )
    return false;
  if (!isBlock(value.body)) return framedQuietPrimitive(value.body);
  const [only] = value.body.statements;
  return (
    only === undefined ||
    (value.body.statements.length === 1 &&
      isReturnStatement(only) &&
      (only.expression === undefined || framedQuietPrimitive(only.expression)))
  );
}

function methodSlot(source: Expression): MethodSlot | undefined {
  const value = unwrapped(source);
  if (isIdentifier(value)) return { holder: value };
  if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) return undefined;
  const holder = unwrapped(value.expression);
  const method = frameMemberName(value);
  return method !== undefined && isIdentifier(holder) ? { holder, method } : undefined;
}

function directAssignment(write: MemberGiven): Node | undefined {
  const { at, parent } = useOf(write.value);
  return isBinaryExpression(parent) &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken &&
    parent.right === at
    ? parent
    : undefined;
}

interface WrapperRead extends MethodSlot {
  readonly key: string;
  readonly read: Expression;
  readonly prior: Node;
}

function wrapperSurvives(proof: WrapperRead, writes: readonly MemberGiven[]): boolean {
  const { holder, method, key, read } = proof;
  const declaration = frameDeclarationOf(holder);
  if (
    declaration === undefined ||
    assignedTo(declaration, holder).some(({ value }) => mayIntervene(value, proof))
  )
    return false;
  const replaced = writes.some(({ path, value, definedAt = value }) => {
    const methodChanged =
      method !== undefined && path.length === 1 && (path[0] === undefined || path[0] === method);
    const wrapperPath = method === undefined ? [key] : [method, key];
    const wrapper =
      path.length === wrapperPath.length &&
      path.every((part, index) => part === undefined || part === wrapperPath[index]);
    return (methodChanged || wrapper) && mayIntervene(definedAt, proof);
  });
  if (replaced) return false;
  const deletions = propertyDeletions(read.getSourceFile());
  if (deletions.unread.has(undefined) || deletions.unread.has(key) || deletions.unread.has(method))
    return false;
  return deletions.written.every(({ receiver, names, node }) => {
    if (!mayIntervene(node, proof)) return true;
    const removed = methodSlot(receiver);
    if (removed === undefined) return true;
    if (
      method !== undefined &&
      removed.method === undefined &&
      sameHolder(removed.holder, holder) &&
      (names === undefined || names.includes(method))
    )
      return false;
    if (names !== undefined && !names.includes(key)) return true;
    return !sameMethod(removed, proof);
  });
}

function sameMethod(left: MethodSlot, right: MethodSlot): boolean {
  const old = resolvedMethod(left);
  const next = resolvedMethod(right);
  return old.method === next.method && sameHolder(old.holder, next.holder);
}

function resolvedMethod(slot: MethodSlot): MethodSlot {
  if (slot.method !== undefined) return slot;
  const resolved = constantOrigin(slot.holder);
  return (resolved === undefined ? undefined : methodSlot(resolved)) ?? slot;
}

function mayIntervene(site: Node, { prior, read }: WrapperRead): boolean {
  return (
    framedPossibleBranch(site) &&
    (executionOwner(site) !== executionOwner(read) || (site.end > prior.end && site.pos < read.pos))
  );
}

function sameHolder(left: Identifier, right: Identifier): boolean {
  const binding = frameDeclarationOf(left);
  if (binding !== undefined && binding === frameDeclarationOf(right)) return true;
  const other = candidatesOf(right).values;
  return candidatesOf(left).values.some((candidate) => other.includes(candidate));
}
