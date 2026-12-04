/**
 * Where what a mapper of the language's `Array.from` answers holds what it is handed: the members
 * its returns select off its first formal, projected out of the keys the walk reads at.
 */

import {
  type BinaryExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isBlock,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVoidExpression,
  type Node,
  type ObjectLiteralElementLike,
  type ParameterDeclaration,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { globalOf, unwrapped } from './bounded.ts';
import { frameBindingOf, frameDeclarationOf } from './framed-bindings.ts';
import { bindingIdentifiers, isBlockScoped } from './scope.ts';
import { takenApart } from './write-binding-paths.ts';
import { assignedTo, type Given, type Keys } from './write-declarations.ts';
import { PRIMITIVES } from './write-handed-alternatives.ts';
import { type Callable, type Callees, formalsOf, isCallable } from './write-handed-formals.ts';
import { isWild, SPREAD_KEY } from './write-handed-keys.ts';
import { isFresh, isPrototypeSetter, PRIMITIVE_BINARY } from './write-handed-mapped-fresh.ts';
import { loopAssigned } from './write-handed-patterns.ts';
import { ownedBy, rootAndKeys } from './write-handed-syntax.ts';
import { diverges } from './write-handed-wildcards.ts';
import { memberName } from './write-member-names.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';

/**
 * What one of a mapper's answers holds of its element: the keys within the answer at which what
 * the walk reads lies, none of it (`keys` undefined), or any part of it, where it cannot tell.
 */
interface Projection {
  readonly keys: Keys | undefined;
  readonly any: boolean;
}

/** What `mapper` may be besides the application functions `functionsOf` resolved. */
type Fallback = 'none' | 'identity' | 'any';

/** An answer that holds none of the element. */
const NONE: Projection = { keys: undefined, any: false };

/** An answer that may hold any part of the element, read as the element itself. */
const ANY: Projection = { keys: [], any: true };

/**
 * The keys, within an element of what `Array.from` answers, at which what the walk reads lies,
 * where it lies at `rest` within the element `mapper` is handed: past the members each answer
 * selects off the mapper's first formal (`entry.item`, `({ item }) => item`), or within an object
 * or an array an answer writes. `undefined` where no answer holds any of it; `[]`, the element
 * itself, where the compile cannot read the mapper or an answer.
 */
export function mappedPath(mapper: Expression, rest: Keys, callees: Callees): Keys | undefined {
  const resolved = callees.functionsOf(mapper, []);
  if (resolved.unread || resolved.functions.length === 0) return [];
  const fallback = mapperFallback(mapper, new Set());
  if (fallback === 'any') return [];
  let merged: Projection = fallback === 'identity' ? { keys: rest, any: false } : NONE;
  for (const fn of resolved.functions) {
    const projected = callableProjection(fn, rest, callees);
    if (projected.any) return [];
    merged = joined(merged, projected);
  }
  return merged.keys;
}

/** What one resolved callable answers of the element at `rest`. */
function callableProjection(fn: Node, rest: Keys, callees: Callees): Projection {
  if (!isCallable(fn) || generates(fn)) return ANY;
  const answers = answersOf(fn);
  if (answers === undefined) return ANY;
  const [formal] = formalsOf(fn);
  let merged = NONE;
  for (const answer of answers) {
    const projected = projection(answer, formal, rest, callees);
    if (projected.any) return ANY;
    merged = joined(merged, projected);
  }
  return merged;
}

/** What two mapper fallbacks allow together. */
function combineFallback(left: Fallback, right: Fallback): Fallback {
  if (left === 'any' || right === 'any') return 'any';
  return left === 'identity' || right === 'identity' ? 'identity' : 'none';
}

/** Whether `node` is a written value that `Array.from` rejects as non-callable rather than skipping. */
function isNonCallableLiteral(node: Expression): boolean {
  return (
    PRIMITIVES.has(node.kind) ||
    isObjectLiteralExpression(node) ||
    isArrayLiteralExpression(node) ||
    isClassExpression(node)
  );
}

/**
 * Whether `expr`, `Array.from`'s second argument, may evaluate to `undefined` (`'identity'`,
 * leaving elements unmapped) or to a callable outside `resolved.functions` (`'any'`).
 */
function mapperFallback(expr: Expression, seen: Set<Node>): Fallback {
  const at = unwrapped(expr);
  if (isArrowFunction(at) || isFunctionExpression(at) || isNonCallableLiteral(at)) return 'none';
  if (isVoidExpression(at)) return 'identity';
  if (isConditionalExpression(at))
    return combineFallback(mapperFallback(at.whenTrue, seen), mapperFallback(at.whenFalse, seen));
  if (isBinaryExpression(at)) return binaryFallback(at, seen);
  return isIdentifier(at) ? identifierFallback(at, seen) : 'any';
}

/** What a binary expression as `mapper` may evaluate to besides resolved callables. */
function binaryFallback(at: BinaryExpression, seen: Set<Node>): Fallback {
  const kind = at.operatorToken.kind;
  if (kind === SyntaxKind.CommaToken) return mapperFallback(at.right, seen);
  if (kind === SyntaxKind.AmpersandAmpersandToken)
    return combineFallback('identity', mapperFallback(at.right, seen));
  if (kind !== SyntaxKind.BarBarToken && kind !== SyntaxKind.QuestionQuestionToken) return 'any';
  return mapperFallback(at.left, seen) === 'any' ? 'any' : mapperFallback(at.right, seen);
}

/** What an identifier as `mapper` may evaluate to besides resolved callables. */
function identifierFallback(at: Identifier, seen: Set<Node>): Fallback {
  if (globalOf(at) === 'undefined') return 'identity';
  const declared = frameDeclarationOf(at);
  if (declared === undefined || seen.has(declared)) return 'any';
  seen.add(declared);
  if (isFunctionDeclaration(declared) || isClassDeclaration(declared))
    return assignedFallback(assignedTo(declared, at), 'none', seen);
  if (!isVariableDeclaration(declared) || !isIdentifier(declared.name)) return 'any';
  if (!isVariableDeclarationList(declared.parent) || !isBlockScoped(declared.parent)) return 'any';
  if (loopAssigned(declared)) return 'any';
  const initial =
    declared.initializer === undefined ? 'identity' : mapperFallback(declared.initializer, seen);
  return assignedFallback(assignedTo(declared, at), initial, seen);
}

/** What reassignments of a local mapper binding add to its initial fallback. */
function assignedFallback(
  assigned: readonly Given[],
  initial: Fallback,
  seen: Set<Node>,
): Fallback {
  let merged = initial;
  for (const each of assigned) {
    if (each.keys.length > 0) return 'any';
    merged = combineFallback(merged, mapperFallback(each.value, seen));
    if (merged === 'any') return 'any';
  }
  return merged;
}

/** Whether `held` proves an answer holds none of the element. */
function isNone(held: Projection): boolean {
  return held.keys === undefined && !held.any;
}

/** What two answers hold together: the one that holds any, else both as one (`common`). */
function joined(merged: Projection, next: Projection): Projection {
  if (next.any || merged.any) return ANY;
  if (next.keys === undefined) return merged;
  return merged.keys === undefined ? next : { keys: common(merged.keys, next.keys), any: false };
}

/** What an answer holds at `key` within what holds it: none, past the key, or any part. */
function within(key: string | undefined, held: Projection): Projection {
  if (held.any || held.keys === undefined) return held;
  return { keys: [key, ...held.keys], any: false };
}

/** Whether `mapper`, `Array.from`'s second argument, maps: neither none nor `undefined` written. */
export function maps(mapper: Expression | undefined): mapper is Expression {
  if (mapper === undefined) return false;
  const value = unwrapped(mapper);
  return !isVoidExpression(value) && !(isIdentifier(value) && globalOf(value) === 'undefined');
}

/** Whether `fn` is a generator, whose call answers what it yields. */
function generates(fn: Node): boolean {
  const { asteriskToken } = fn as { readonly asteriskToken?: Node };
  return asteriskToken !== undefined;
}

/** What `fn`'s own code answers: an arrow's expression, each of its own `return`s' values. */
function answersOf(fn: Callable): readonly Expression[] | undefined {
  const { body } = fn;
  if (body === undefined) return undefined;
  if (isArrowFunction(fn) && !isBlock(body)) return [body as Expression];
  const found: Expression[] = [];
  const visit = (node: Node): void => {
    if (isReturnStatement(node) && node.expression !== undefined && ownedBy(node, fn))
      found.push(node.expression);
    node.forEachChild(visit);
  };
  body.forEachChild(visit);
  return found;
}

/**
 * What an answer holds of the element the mapper is handed, where what the walk reads lies at
 * `rest` in it: a member chain off an unchanged formal or `const` alias selects the keys it reads
 * (`selected`); an object or array literal holds what each member or element holds; a proven
 * primitive or fresh native call holds none; any other expression may hold any part of it.
 */
function projection(
  answer: Expression,
  formal: ParameterDeclaration | undefined,
  rest: Keys,
  callees: Callees,
): Projection {
  const value = unwrapped(answer);
  const chain = formalProjection(value, formal, rest);
  if (chain !== undefined) return chain;
  if (isObjectLiteralExpression(value))
    return objectMembers(value.properties, formal, rest, callees);
  if (isArrayLiteralExpression(value)) return arrayElements(value.elements, formal, rest, callees);
  if (isConditionalExpression(value)) {
    const left = projection(value.whenTrue, formal, rest, callees);
    return joined(left, projection(value.whenFalse, formal, rest, callees));
  }
  if (isBinaryExpression(value)) return binaryProjection(value, formal, rest, callees);
  return isFresh(value, callees) ? NONE : ANY;
}

/** What an object literal holds across its properties, prototype setters, spreads and accessors. */
function objectMembers(
  members: readonly ObjectLiteralElementLike[],
  formal: ParameterDeclaration | undefined,
  rest: Keys,
  callees: Callees,
): Projection {
  let merged = NONE;
  for (const member of members) {
    const each = memberProjection(member, formal, rest, callees);
    if (each.any) return ANY;
    merged = joined(merged, each);
  }
  return merged;
}

/** What one member of an object literal contributes to its projection. */
function memberProjection(
  member: ObjectLiteralElementLike,
  formal: ParameterDeclaration | undefined,
  rest: Keys,
  callees: Callees,
): Projection {
  if (isSpreadAssignment(member)) {
    const source = unwrapped(member.expression);
    if (isObjectLiteralExpression(source))
      return objectMembers(source.properties, formal, rest, callees);
    return spreadProjection(member.expression, formal, rest, callees);
  }
  if (isPropertyAssignment(member) && isPrototypeSetter(member))
    return isNone(projection(member.initializer, formal, rest, callees)) ? NONE : ANY;
  const named = namedMember(member);
  if (named !== undefined) return within(named.key, projection(named.value, formal, rest, callees));
  if (!isPropertyAssignment(member)) return ANY;
  return isNone(projection(member.initializer, formal, rest, callees)) ? NONE : ANY;
}

/** A member written as an own data property by a known name, and the value it holds. */
function namedMember(
  member: ObjectLiteralElementLike,
): { readonly key: string; readonly value: Expression } | undefined {
  if (isShorthandPropertyAssignment(member)) {
    if (!isIdentifier(member.name) || member.objectAssignmentInitializer !== undefined)
      return undefined;
    return { key: member.name.text, value: member.name };
  }
  if (!isPropertyAssignment(member)) return undefined;
  const key = memberName(member.name);
  return key === undefined ? undefined : { key, value: member.initializer };
}

/** What an array literal holds across its elements, holes and spreads. */
function arrayElements(
  elements: readonly Expression[],
  formal: ParameterDeclaration | undefined,
  rest: Keys,
  callees: Callees,
): Projection {
  let merged = NONE;
  for (const element of elements) {
    if (isOmittedExpression(element)) continue;
    const each = isSpreadElement(element)
      ? spreadProjection(element.expression, formal, rest, callees)
      : within(undefined, projection(element, formal, rest, callees));
    if (each.any) return ANY;
    merged = joined(merged, each);
  }
  return merged;
}

/** A literal array spread keeps the same element paths. Other spread sources can supply arbitrary keys. */
function spreadProjection(
  value: Expression,
  formal: ParameterDeclaration | undefined,
  rest: Keys,
  callees: Callees,
): Projection {
  const spread = unwrapped(value);
  if (isArrayLiteralExpression(spread))
    return arrayElements(spread.elements, formal, rest, callees);
  return isFresh(value, callees) ? NONE : ANY;
}

/** What a binary expression holds: its reachable operand(s), none of a primitive operator, else any. */
function binaryProjection(
  value: BinaryExpression,
  formal: ParameterDeclaration | undefined,
  rest: Keys,
  callees: Callees,
): Projection {
  const kind = value.operatorToken.kind;
  if (kind === SyntaxKind.CommaToken) return projection(value.right, formal, rest, callees);
  if (
    kind === SyntaxKind.AmpersandAmpersandToken ||
    kind === SyntaxKind.BarBarToken ||
    kind === SyntaxKind.QuestionQuestionToken
  ) {
    const left = projection(value.left, formal, rest, callees);
    return joined(left, projection(value.right, formal, rest, callees));
  }
  return PRIMITIVE_BINARY.has(kind) ? NONE : ANY;
}

/**
 * What a member chain off the mapper's first formal — directly or through unchanged `const`
 * bindings — holds of the element at `rest`; `undefined` where `value` does not reach `formal`.
 */
function formalProjection(
  value: Expression,
  formal: ParameterDeclaration | undefined,
  rest: Keys,
): Projection | undefined {
  if (formal === undefined) return undefined;
  const seen = new Set<Node>();
  const suffix: (string | undefined)[] = [];
  let at = value;
  for (;;) {
    const { root, keys } = rootAndKeys(at);
    suffix.unshift(...keys);
    if (!isIdentifier(root)) return undefined;
    const declared = frameDeclarationOf(root);
    if (declared === formal) return onFormal(root, formal, suffix, rest);
    const next = constStep(root, declared, seen);
    if (next === undefined) return undefined;
    suffix.unshift(...next.keys);
    at = next.value;
  }
}

/** One step backward through an unmutated `const` binding to its initializer and pattern keys. */
function constStep(
  name: Identifier,
  declared: Node | undefined,
  seen: Set<Node>,
): { readonly value: Expression; readonly keys: readonly string[] } | undefined {
  if (declared === undefined || !isVariableDeclaration(declared) || seen.has(declared))
    return undefined;
  if (declared.initializer === undefined || !isUnchangedConst(declared, name)) return undefined;
  const binding = frameBindingOf(name);
  if (binding?.binding !== declared) return undefined;
  seen.add(declared);
  return { value: unwrapped(declared.initializer), keys: binding.keys };
}

/** Whether `declared` is a `const` declaration whose bindings have no defaults, writes or member writes. */
function isUnchangedConst(declared: VariableDeclaration, name: Identifier): boolean {
  const list = declared.parent;
  if (!isVariableDeclarationList(list) || !/^const\b/u.test(list.getText(list.getSourceFile())))
    return false;
  return bindingsUntouched(declared, name);
}

/** What `suffix` read off `root`, bound by `formal`, holds of the element at `rest`. */
function onFormal(
  root: Identifier,
  formal: ParameterDeclaration,
  suffix: Keys,
  rest: Keys,
): Projection {
  if (!formalUnchanged(formal, root)) return ANY;
  const binding = frameBindingOf(root);
  if (binding?.binding !== formal) return ANY;
  const keys = [...binding.keys, ...suffix];
  return formal.dotDotDotToken === undefined ? selected(keys, rest) : restSelected(keys, rest);
}

/** Whether `formal` and its bindings have no defaults, reassignments, member writes or prototype writes. */
function formalUnchanged(formal: ParameterDeclaration, root: Identifier): boolean {
  return formal.initializer === undefined && bindingsUntouched(formal, root);
}

/** Whether `declaration` and its bound names have no loop assignments, defaults on `root`, or writes. */
function bindingsUntouched(
  declaration: ParameterDeclaration | VariableDeclaration,
  root: Identifier,
): boolean {
  if (loopAssigned(declaration)) return false;
  if (takenApart(declaration.name, root.text).defaults.length > 0) return false;
  return bindingIdentifiers(declaration.name).every((bound) => {
    return (
      assignedTo(declaration, bound).length === 0 &&
      membersGiven(bound).length === 0 &&
      prototypesGiven(bound).length === 0
    );
  });
}

/** What `keys` read off a rest formal `[element, index]` holds of the element at `rest`. */
function restSelected(keys: Keys, rest: Keys): Projection {
  if (keys.length === 0) return { keys: ['0', ...rest], any: false };
  const [first, ...after] = keys;
  if (first === '0') return selected(after, rest);
  return first === '1' || first === 'length' ? NONE : ANY;
}

/**
 * Where what the walk reads, at `rest` of the element, lies within what reads `keys` off it:
 * past them; none where they read another member; the answer itself where they read within it —
 * and where a key of `rest` stands for any member (`isWild`), an unreadable one or an object
 * spread's, whatever `keys` read.
 */
function selected(keys: Keys, rest: Keys): Projection {
  for (const [index, key] of keys.entries()) {
    if (index >= rest.length) return { keys: [], any: false };
    const at = rest[index];
    if (key !== at && !isWild(key) && !isWild(at)) return NONE;
  }
  return { keys: rest.slice(keys.length), any: false };
}

/** Whether an unnamed `undefined` step in `write-handed-climb.ts` skips `key`: `length` or a container method (`diverges`). */
function wildcardExcludes(key: string | undefined): boolean {
  return diverges([undefined], key);
}

/**
 * Two keys' common reading: as long as the shorter, a wildcard where they differ — of an object
 * spread's (`SPREAD_KEY`), which stands for every member, where either is one; else an unnamed one
 * — or stopping before a key that an unnamed wildcard would skip (`length`, a container method).
 */
function common(first: Keys, second: Keys): Keys {
  const length = Math.min(first.length, second.length);
  const shared: (string | undefined)[] = [];
  for (let index = 0; index < length; index += 1) {
    const left = first[index];
    const right = second[index];
    if (left === right) {
      shared.push(left);
      continue;
    }
    if (left === SPREAD_KEY || right === SPREAD_KEY) {
      shared.push(SPREAD_KEY);
      continue;
    }
    if (wildcardExcludes(left) || wildcardExcludes(right)) return shared;
    shared.push(undefined);
  }
  return shared;
}
