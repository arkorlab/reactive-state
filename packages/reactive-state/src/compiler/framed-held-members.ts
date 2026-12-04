import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isVariableDeclaration,
  type Node,
  type ObjectLiteralExpression,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { destructuredFirst } from './destructuring-order.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameBindingOf, frameMemberName } from './framed-bindings.ts';
import type { CopiedMemberRead } from './framed-copied-member-reads.ts';
import { framedLoopSources } from './framed-loop-variables.ts';
import { enclosingEagerExpression } from './framed-map-order.ts';
import { framedAccessorTakes, framedLiteralAccessor } from './framed-member-accessors.ts';
import {
  framedHeldVariable,
  framedMemberDeletes,
  framedMemberWritesOf,
  framedPrototypeWrites,
  framedVariableWritesOf,
  type MemberDelete,
  type MemberWrite,
} from './framed-member-writes.ts';
import {
  framedCopiedPrototypes,
  framedLiteralPrototypes,
  framedObjectSources,
} from './framed-object-members.ts';
import { framedProxyValues } from './framed-receivers.ts';
import { framedReflectedObjectValues } from './framed-reflected-objects.ts';
import { isConstantAlias } from './framed-source-changes.ts';
import { framedSourceValues } from './framed-sources.ts';
import { framedAssignedSources, framedPossibleBranch, repeatedFrameRead } from './framed-writes.ts';

/** A member path read of what a variable holds, or of what an expression answers as it is given. */

/** Native calls that answer a fresh ordinary object or array, whose members a plain write replaces. */
const FRESH_RESULTS: ReadonlySet<string> = new Set([
  'Array.from',
  'Array.of',
  'Object.create',
  'Proxy.revocable',
]);

/** Native constructions that may answer an object they are given, a Proxy among them. */
const HANDING_CONSTRUCTORS: ReadonlySet<string> = new Set(['Object', 'Proxy']);

/** A value a read may meet on its path, with the member keys left after it. */
export interface Held {
  readonly value: Expression;
  readonly keys: readonly string[];
}

/** What a variable may hold on a member path where a read evaluates. */
export interface HeldValues {
  /** What its initializer holds there, unless a definite earlier change replaced it. */
  readonly initial: Held | undefined;
  /** The values assigned to it and written on the path that reach the read. */
  readonly held: readonly Held[];
}

/**
 * A source-written change reaching a read: where it stands and what it leaves on the path. The
 * writes of one call stand at one node and run in turn, in the order of their `order`.
 */
interface Change {
  readonly node: Node;
  readonly held: Held;
  readonly order: number;
}

/** The settings a definite change is looked for in. */
interface DefiniteSearch {
  readonly holder: VariableDeclaration;
  readonly path: readonly string[];
  readonly point: Node;
  readonly direct: boolean;
  readonly assigned: number;
  readonly copied: CopiedMemberRead | undefined;
}

/**
 * Whether a member path read of a variable, or of what a condition, a native identity or a Proxy
 * without an intercepting `get` answers, may select an error: `box.x` of `const box = { x: error }`
 * reads what the variable's initializer and the values assigned to it hold there, and what code
 * writes into that member (`framedHeldValues`); `new Proxy({ x: error }, {}).x` and
 * `new Object({ x: error }).x` read what the target holds there.
 */
export function framedHeldMember(
  node: Expression,
  keys: readonly string[],
  error: (value: Expression, path: readonly string[]) => boolean,
  point?: Node,
): boolean {
  let value = unwrapped(node);
  let path = keys;
  let walked = false;
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = frameMemberName(value);
    if (key === undefined) return false;
    path = [key, ...path];
    value = unwrapped(value.expression);
    walked = true;
  }
  if (path.length === 0) return false;
  if (isIdentifier(value)) {
    const values = framedHeldValues(value, path, node);
    const all = [
      ...(values?.held ?? []),
      ...heldPrototypes(value, path, node),
      ...deletedPrototypes(value, path, node),
    ];
    if (values?.initial !== undefined) all.push(values.initial);
    return all.some((each) => error(each.value, each.keys));
  }
  if (!walked) return false;
  const answered =
    framedSourceValues(value) ??
    framedReflectedObjectValues(value) ??
    framedProxyValues(value, point);
  return answered?.some((each) => error(each, path)) === true;
}

/**
 * What a variable may hold on a member path where a read evaluates `point`: what its initializer
 * holds there, the values assigned to it, and what code writes into that member — `box.x = error`,
 * `Object.assign(box, { x: error })`, `Object.defineProperty(box, 'x', { value })`, through whole
 * constant aliases too — before the read in the same function, from another function, or later in
 * a loop that repeats the read. A definite earlier change in the same function — a statement of a
 * block around the read, or an argument of the call that reads — replaces what came before it: a
 * plain assignment of the variable, or a write of the path into the fresh ordinary object it holds.
 */
export function framedHeldValues(
  name: Identifier,
  path: readonly string[],
  point: Node,
  copied?: CopiedMemberRead,
): HeldValues | undefined {
  const selected = frameBindingOf(name);
  if (selected === undefined || !isVariableDeclaration(selected.binding)) return undefined;
  const assigned: Change[] = framedAssignedSources(name).map((each) => {
    return {
      node: each.value,
      held: { value: each.value, keys: [...each.keys, ...path] },
      order: 0,
    };
  });
  const { initializer } = selected.binding;
  // What a `for … of` header's declaration takes is held on the path as the loop iterates it.
  const looped = framedLoopSources(selected.binding, [...selected.keys, ...path]);
  if (selected.keys.length > 0) {
    const keys = [...selected.keys, ...path];
    return {
      initial: initializer === undefined ? undefined : { value: initializer, keys },
      held: [...assigned.map((each) => each.held), ...looped],
    };
  }
  const holder = framedHeldVariable(selected.binding);
  const direct = holder === selected.binding;
  const search = { holder, path, point, copied, direct, assigned: assigned.length };
  const changes = [...assigned, ...memberChanges(name, search)];
  const made = capturedFrom(selected.binding, holder);
  const captured = made === undefined ? undefined : framedHeldValues(made, path, made);
  if (captured !== undefined) {
    return {
      initial: captured.initial,
      held: [...captured.held, ...changes.map((each) => each.held)],
    };
  }
  const cut = direct || isConstantAlias(holder) ? lastDefinite(search) : undefined;
  if (cut === undefined) {
    const initial =
      holder.initializer === undefined ? undefined : { value: holder.initializer, keys: path };
    return { initial, held: [...changes.map((each) => each.held), ...looped] };
  }
  const later = changes.filter((each) => !replacedBy(each, cut, point));
  // The plain assignment of the loop's own variable replaces what the header gave it.
  const headed = direct ? [] : looped;
  return { initial: undefined, held: [cut.held, ...later.map((each) => each.held), ...headed] };
}

/** A selected own member stays installed if a reached use cannot delete it. */
export function framedDefiniteOwnMember(
  name: Identifier,
  key: string,
  point: Node,
): readonly Expression[] | undefined {
  const values = framedOwnMemberValues(name, [key], point);
  if (values === undefined || values.initial !== undefined || values.held.length === 0)
    return undefined;
  if (values.held.some(({ keys }) => keys.length > 0)) return undefined;
  return values.held.map(({ value }) => value);
}

/** An own path's reaching values, while no prior deletion or handoff could remove a selected member. */
export function framedOwnMemberValues(
  name: Identifier,
  path: readonly string[],
  point: Node,
): HeldValues | undefined {
  const selected = frameBindingOf(name);
  if (selected === undefined || !isVariableDeclaration(selected.binding)) return undefined;
  const holder = framedHeldVariable(selected.binding);
  const removed = framedMemberDeletes(name.getSourceFile()).some((each) => {
    return (
      each.holder === holder &&
      each.node !== point.parent &&
      each.node !== point &&
      path.some((_, depth) => removesAt(each, path, depth)) &&
      framedWriteReaches(each.node, name, point)
    );
  });
  return removed ? undefined : framedHeldValues(name, path, point);
}

/**
 * The names a variable's members are written by, and what writes under a key the compile cannot
 * read put there beneath `prefix`, reaching a read that evaluates `point`; the names of the
 * literals assigned to the whole variable when the prefix is empty.
 */
export function framedHeldFields(
  name: Identifier,
  point: Node,
  prefix: readonly string[] = [],
): { readonly names: ReadonlySet<string>; readonly unknown: readonly Held[] } | undefined {
  const selected = frameBindingOf(name);
  if (selected === undefined || !isVariableDeclaration(selected.binding)) return undefined;
  const holder = framedHeldVariable(selected.binding);
  const names = prefix.length === 0 ? assignedFieldNames(name) : new Set<string>();
  const unknown: Held[] = [];
  const made = capturedFrom(selected.binding, holder);
  const captured = made === undefined ? undefined : framedHeldFields(made, made, prefix);
  if (captured !== undefined) {
    for (const each of captured.names) names.add(each);
    unknown.push(...captured.unknown);
  }
  for (const write of framedMemberWritesOf(name.getSourceFile(), holder)) {
    if (
      write.path.length !== prefix.length + 1 ||
      write.path
        .slice(0, prefix.length)
        .some((part, index) => part?.includes(prefix[index] ?? '') === false) ||
      !framedWriteReaches(write.node, name, point)
    )
      continue;
    const first = write.path[prefix.length];
    if (first === undefined) unknown.push({ value: write.value, keys: [] });
    else for (const each of first) names.add(each);
  }
  return { names, unknown };
}

/**
 * Where a constant alias takes its object from a variable that is assigned again, the alias holds
 * what that variable held where the alias was made, which is read there: its initializer, what was
 * assigned to it before, and what code wrote into it. The identifier the alias names is returned.
 */
function capturedFrom(
  alias: VariableDeclaration,
  holder: VariableDeclaration,
): Identifier | undefined {
  if (alias === holder || alias.initializer === undefined || isConstantAlias(holder))
    return undefined;
  const made = unwrapped(alias.initializer);
  return isIdentifier(made) ? made : undefined;
}

/**
 * The prototypes code sets on what a variable holds along a read path (`framedPrototypeWrites`),
 * each read past the object it is set on, where that object's own fields may not define the rest.
 */
function heldPrototypes(name: Identifier, path: readonly string[], point: Node): readonly Held[] {
  const selected = frameBindingOf(name);
  if (selected === undefined || selected.keys.length > 0) return [];
  if (!isVariableDeclaration(selected.binding)) return [];
  const holder = framedHeldVariable(selected.binding);
  return framedPrototypeWrites(name.getSourceFile())
    .filter((write) => {
      return (
        write.holder === holder &&
        write.path.length < path.length &&
        write.path.every((names, index) => names?.includes(path[index] ?? '') !== false) &&
        framedWriteReaches(write.node, name, point)
      );
    })
    .map((write) => ({ value: write.value, keys: path.slice(write.path.length) }));
}

/**
 * Where a delete, an unread-key delete or a hand-off (`framedMemberDeletes`) may remove an own field
 * a read selects, the prototype its object's initializer gives — a literal's `__proto__` entry,
 * `Object.create`'s first argument — is read for that field again, past the object.
 */
function deletedPrototypes(
  name: Identifier,
  path: readonly string[],
  point: Node,
): readonly Held[] {
  const selected = frameBindingOf(name);
  if (selected === undefined || selected.keys.length > 0) return [];
  if (!isVariableDeclaration(selected.binding)) return [];
  const holder = framedHeldVariable(selected.binding);
  const { initializer } = holder;
  if (initializer === undefined) return [];
  const deletes = framedMemberDeletes(name.getSourceFile()).filter(
    (each) => each.holder === holder && framedWriteReaches(each.node, name, point),
  );
  const held: Held[] = [];
  for (const depth of path.keys()) {
    if (deletes.every((each) => !removesAt(each, path, depth))) continue;
    const prototypes = prototypesAt(initializer, path.slice(0, depth));
    for (const prototype of prototypes)
      held.push({ value: prototype.value, keys: [...prototype.keys, ...path.slice(depth)] });
  }
  return held;
}

/** Whether a change may remove the field a read path selects at a depth of its objects. */
function removesAt(change: MemberDelete, path: readonly string[], depth: number): boolean {
  const reached = change.handed ? change.path.length <= depth : change.path.length === depth + 1;
  return (
    reached && change.path.every((names, index) => names?.includes(path[index] ?? '') !== false)
  );
}

/** The prototypes of the objects a written initializer holds at a path. */
function prototypesAt(initializer: Expression, keys: readonly string[]): readonly Held[] {
  const objects =
    keys.length === 0
      ? [initializer]
      : (framedObjectSources(initializer, keys) ?? [])
          .filter((each) => each.keys.length === 0)
          .map((each) => each.value);
  return objects.flatMap((each) => {
    const object = unwrapped(each);
    const assigned = assignedLiteral(object);
    const literal = assigned?.target ?? object;
    if (isObjectLiteralExpression(literal))
      return [
        ...framedLiteralPrototypes(literal).map((value) => ({ value, keys: [] })),
        ...framedCopiedPrototypes(literal, assigned?.sources ?? []),
      ];
    if (!isCallExpression(object) || globalPathOf(object.expression)?.join('.') !== 'Object.create')
      return [];
    const prototype = object.arguments[0];
    return prototype === undefined || unwrapped(prototype).kind === SyntaxKind.NullKeyword
      ? []
      : [{ value: prototype, keys: [] }];
  });
}

/** The entry names of the object literals assigned to a variable. */
function assignedFieldNames(name: Identifier): Set<string> {
  const names = new Set<string>();
  for (const each of framedAssignedSources(name)) {
    const value = unwrapped(each.value);
    if (each.keys.length > 0 || !isObjectLiteralExpression(value)) continue;
    for (const property of value.properties) {
      const key = isSpreadAssignment(property) ? undefined : writtenArrayKey(property.name);
      if (key !== undefined) names.add(key);
    }
  }
  return names;
}

/** The member writes on the path that reach the read, with the keys each leaves. */
function memberChanges(
  name: Identifier,
  { holder, path, point, copied }: DefiniteSearch,
): readonly Change[] {
  if (path.length === 0) return [];
  const reached: Change[] = [];
  for (const [order, write] of framedMemberWritesOf(name.getSourceFile(), holder).entries()) {
    if (write.path.length > path.length) continue;
    if (write.path.some((names, index) => names?.includes(path[index] ?? '') === false)) continue;
    if (!framedWriteReaches(write.node, name, point) || copied?.allows(write, false) === false)
      continue;
    reached.push({
      node: write.node,
      held: { value: write.value, keys: path.slice(write.path.length) },
      order,
    });
  }
  return reached;
}

/** Whether a write can come before a read: from another function, before it, or in a loop again. */
export function framedWriteReaches(write: Node, name: Identifier, point: Node): boolean {
  if (!framedPossibleBranch(write)) return false;
  const owner = executionOwner(point);
  if (executionOwner(write) !== owner || write.pos < point.end || destructuredFirst(write, point))
    return true;
  const declared = frameBindingOf(name)?.binding;
  return declared !== undefined && repeatedFrameRead(write, name, declared, owner);
}

/** The last definite change before the read: an assignment of the variable, or a member write. */
function lastDefinite(search: DefiniteSearch): Change | undefined {
  let last: Change | undefined;
  const candidates: readonly Change[] = [...reassignments(search), ...overwrites(search)];
  for (const candidate of candidates) {
    const operation =
      search.copied === undefined ? candidate.node : enclosingEagerExpression(candidate.node);
    if (!definiteHolderChangeBefore(operation, search.point)) continue;
    if (last === undefined || stands(candidate, last)) last = candidate;
  }
  return last;
}

/** Plain assignments of the variable read directly, each replacing the object it holds. */
function reassignments({ holder, path, point, direct, copied }: DefiniteSearch): readonly Change[] {
  if (!direct) return [];
  const writes = framedVariableWritesOf(point.getSourceFile(), holder);
  return writes
    .filter(({ node }) => copied?.beforeCopy(node) !== false)
    .map(({ node, value }) => ({ node, held: { value, keys: path }, order: 0 }));
}

/** Member writes on the path into the fresh ordinary object a variable assigned nothing anew holds. */
function overwrites({ holder, path, point, assigned, copied }: DefiniteSearch): readonly Change[] {
  const { initializer } = holder;
  if (initializer === undefined || assigned > 0 || !framedOrdinaryObject(initializer)) return [];
  const writes = framedMemberWritesOf(point.getSourceFile(), holder);
  const relevant =
    copied === undefined
      ? writes
      : writes.filter((each) => each.path.length > 1 || copied.beforeCopy(each.node));
  return [...writes.entries()]
    .filter(([, write]) => {
      return (
        copied?.allows(write, true) !== false &&
        framedReplacesMember(initializer, write, path, relevant)
      );
    })
    .map(([order, write]) => {
      return {
        node: write.node,
        held: { value: write.value, keys: path.slice(write.path.length) },
        order,
      };
    });
}

/**
 * Whether a write puts its value in place of the member it names: a definition does; an assignment
 * or `Object.assign` does only where no accessor of the fresh object or its prototype may take the
 * name (a setter leaves its getter), along written literal members that no other write may replace.
 */
export function framedReplacesMember(
  initializer: Expression,
  write: MemberWrite,
  path: readonly string[],
  writes: readonly MemberWrite[],
): boolean {
  if (!exactPrefix(write, path)) return false;
  const keys = write.path.map((names) => names?.[0]);
  if (keys.length > 1 && writes.some((other) => replacesPrefix(other, keys))) return false;
  const { node } = write;
  const defined =
    isCallExpression(node) &&
    globalPathOf(unwrapped(node.expression))?.join('.') === 'Object.defineProperty';
  let value = unwrapped(initializer);
  const filled = assignedLiteral(value);
  if (filled !== undefined) return replacesAssigned(filled, keys, defined);
  for (const [index, key] of keys.entries()) {
    if (key === undefined || key === '__proto__') return false;
    if (index === keys.length - 1) return defined || !accessorMayTake(value, key);
    const member = isObjectLiteralExpression(value) ? plainMember(value, key) : undefined;
    if (member === undefined) return false;
    value = unwrapped(member);
  }
  return false;
}

/**
 * Whether a write of one name puts its value in place of what `Object.assign` copied into the
 * literal it fills. An accessor of the literal or its prototype may receive the assignment, and
 * a path of more names may run through a value copied from a source.
 */
function replacesAssigned(
  { target, sources }: AssignedLiteral,
  keys: readonly (string | undefined)[],
  defined: boolean,
): boolean {
  const [key] = keys;
  return (
    keys.length === 1 &&
    key !== undefined &&
    key !== '__proto__' &&
    (defined || !accessorMayTake(target, key, sources))
  );
}

/** A prototype can intercept the assignment only where the target has no own data field. */
function accessorMayTake(value: Expression, key: string, sources?: readonly Expression[]): boolean {
  if (framedAccessorTakes(value, key)) return true;
  if (!isObjectLiteralExpression(value)) return false;
  const own = value.properties.some(
    (property) => !isSpreadAssignment(property) && writtenArrayKey(property.name) === key,
  );
  if (own) return false;
  return (
    framedLiteralPrototypes(value).length > 0 ||
    (sources !== undefined && framedCopiedPrototypes(value, sources).length > 0)
  );
}

/** Whether another write may replace an object on a nested write's path, before it or after. */
function replacesPrefix(other: MemberWrite, keys: readonly (string | undefined)[]): boolean {
  return (
    other.path.length < keys.length &&
    other.path.every((names, index) => names === undefined || names.includes(keys[index] ?? ''))
  );
}

/** What a fresh literal's own data member holds where it is the name's last written definition. */
function plainMember(literal: ObjectLiteralExpression, key: string): Expression | undefined {
  if (framedLiteralAccessor(literal, key)) return undefined;
  let found: Expression | undefined;
  for (const property of literal.properties) {
    const name = isSpreadAssignment(property) ? undefined : writtenArrayKey(property.name);
    if (name === undefined) found = undefined;
    else if (name === key)
      found = isPropertyAssignment(property) ? property.initializer : undefined;
  }
  if (found === undefined) return undefined;
  const value = unwrapped(found);
  return isObjectLiteralExpression(value) || isArrayLiteralExpression(value) ? value : undefined;
}

/**
 * A plain assignment, `Object.assign` entry or definition of known names on the read path, that
 * nothing the walk cannot read in its own call may write over.
 */
function exactPrefix(write: MemberWrite, path: readonly string[]): boolean {
  const { node } = write;
  return (
    !write.reopened &&
    write.path.length <= path.length &&
    write.path.every((names, index) => names?.length === 1 && names[0] === path[index]) &&
    (isCallExpression(node) ||
      (isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsToken))
  );
}

interface AssignedLiteral {
  readonly target: ObjectLiteralExpression;
  readonly sources: readonly Expression[];
}

/** The literal an `Object.assign` call fills and the sources whose own fields it copies. */
function assignedLiteral(node: Expression): AssignedLiteral | undefined {
  const call = unwrapped(node);
  if (!isCallExpression(call) || globalPathOf(call.expression)?.join('.') !== 'Object.assign')
    return undefined;
  const [first, ...sources] = call.arguments;
  const target = first === undefined ? undefined : unwrapped(first);
  return target !== undefined && isObjectLiteralExpression(target)
    ? { target, sources }
    : undefined;
}

/** A fresh ordinary object or array, written there or answered by a native construction. */
export function framedOrdinaryObject(node: Expression): boolean {
  const value = unwrapped(node);
  if (isObjectLiteralExpression(value) || isArrayLiteralExpression(value)) return true;
  if (assignedLiteral(value) !== undefined) return true;
  if (!isNewExpression(value) && !isCallExpression(value)) return false;
  const name = globalPathOf(value.expression)?.join('.') ?? '';
  return isNewExpression(value)
    ? name !== '' && !HANDING_CONSTRUCTORS.has(name)
    : FRESH_RESULTS.has(name);
}

/**
 * Whether a change certainly runs before the read, in the same function: as an earlier statement of
 * a block around it, or as an argument of the call that reads.
 */
export function definiteHolderChangeBefore(change: Node, point: Node): boolean {
  if (executionOwner(change) !== executionOwner(point)) return false;
  if (change.parent === point && (isCallExpression(point) || isNewExpression(point))) return true;
  const statement = change.parent;
  if (!isExpressionStatement(statement)) return false;
  const block = statement.parent;
  if (!isBlock(block) && !isSourceFile(block)) return false;
  for (let at: Node = point; !isSourceFile(at); at = at.parent) {
    if (at.parent === block) return at.pos > statement.pos;
  }
  return false;
}

/** Whether a definite change comes after another: later in the file, or later in one call. */
function stands(change: Change, other: Change): boolean {
  return change.node === other.node ? change.order > other.order : change.node.pos > other.node.pos;
}

/**
 * The definite change itself, the writes of its own call that ran before it, and same-function
 * changes before it, do not reach past it; what the same call writes after it does.
 */
function replacedBy(change: Change, cut: Change, point: Node): boolean {
  if (change.node === cut.node) return change.order <= cut.order;
  return change.node.pos < cut.node.pos && executionOwner(change.node) === executionOwner(point);
}
