import {
  type BindingName,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBindingElement,
  isBinaryExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isExpression,
  isFunctionDeclaration,
  isIdentifier,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAssignment,
  isPropertyDeclaration,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { arrayIndex } from './array-indexes.ts';
import { unwrapped } from './bounded.ts';
import { initializerOf } from './framed-declarations.ts';
import { framedOwnObjectSources } from './framed-object-members.ts';
import { isPrimitiveNonObjectLeaf } from './primitive-assign-sources.ts';
import { bindingIdentifiers } from './scope.ts';
import { excludedObjectKeys, takenApart } from './write-binding-paths.ts';
import {
  assignedTo,
  declaringOf,
  initiallyUndefinedLocal,
  type Keys,
  memberName,
} from './write-declarations.ts';
import { type MemberGiven, membersGiven } from './write-members.ts';

interface ReceiverWalk {
  readonly active: Map<Node, number[]>;
  readonly opaqueHolders: boolean;
  sawValue: boolean;
  readonly seen: Set<string>;
}

/**
 * Source-written member and whole-binding replacements of the same lexical receiver: a variable's,
 * and a JavaScript class or function declaration's, whose binding an assignment replaces too.
 */
function receiverGivens(name: Identifier): readonly MemberGiven[] {
  const declared = declaringOf(name);
  const own = declared?.own;
  const binding =
    declared?.variable ??
    (own !== undefined && (isClassDeclaration(own) || isFunctionDeclaration(own))
      ? own
      : undefined);
  const replacements =
    binding === undefined ? [] : assignedTo(binding, name).map((given) => ({ ...given, path: [] }));
  return [...membersGiven(name), ...replacements];
}

/** Source-written receivers found below `value` at `path`, through lexical names and own members. */
function receiversOf(value: Node, path: Keys, walk: ReceiverWalk): readonly Node[] {
  const at = isExpression(value) ? unwrapped(value) : value;
  const lengths = walk.active.get(at) ?? [];
  const previous = lengths.at(-1);
  if (previous !== undefined && path.length >= previous) return opaqueHolder(at, walk);
  const asked = `${at.getSourceFile().fileName}:${String(at.pos)}:${String(at.end)}:${JSON.stringify(path)}`;
  if (walk.seen.has(asked)) return [];
  walk.seen.add(asked);
  lengths.push(path.length);
  walk.active.set(at, lengths);
  const found = selectedReceivers(at, path, walk);
  lengths.pop();
  return found;
}

/** A distinct path can select the same source node again after the current branch ends. */
function selectedReceivers(at: Node, path: Keys, walk: ReceiverWalk): readonly Node[] {
  if (isIdentifier(at)) return namedReceivers(at, path, walk);
  const branches = receiverBranches(at);
  if (branches !== undefined) {
    return branches.flatMap((each) => receiversOf(each, path, walk));
  }
  walk.sawValue = true;
  if (path.length === 0) {
    return [at];
  }
  const [key, ...rest] = path;
  if (isObjectLiteralExpression(at)) {
    if (key !== undefined) {
      return framedOwnObjectSources(at, key).flatMap(({ value: source, keys }) =>
        receiversOf(source, [...keys, ...rest], walk),
      );
    }
    return at.properties.flatMap((member): readonly Node[] => {
      if (isSpreadAssignment(member)) {
        return receiversOf(member.expression, path, walk);
      }
      if (isPropertyAssignment(member)) {
        return receiversOf(member.initializer, rest, walk);
      }
      return isShorthandPropertyAssignment(member) ? receiversOf(member.name, rest, walk) : [];
    });
  }
  if (isArrayLiteralExpression(at)) {
    // This walk proves no slot stability, so mutations may select any source element.
    return at.elements.flatMap((member): readonly Node[] => {
      return isSpreadElement(member)
        ? receiversOf(member.expression, [undefined, ...rest], walk)
        : receiversOf(member, rest, walk);
    });
  }
  if (isClassDeclaration(at) || isClassExpression(at)) {
    return at.members.flatMap((member) => {
      return isPropertyDeclaration(member) &&
        member.initializer !== undefined &&
        (key === undefined || memberName(member.name) === key)
        ? receiversOf(member.initializer, rest, walk)
        : [];
    });
  }
  return opaqueHolder(at, walk);
}

/** An unproven member may belong to this holder even when a sibling branch supplies a member. */
function opaqueHolder(at: Node, walk: ReceiverWalk): readonly Node[] {
  return walk.opaqueHolders && isExpression(at) && !isPrimitiveNonObjectLeaf(at) ? [at] : [];
}

/** The possible receivers of one lexical name, across its binding and subsequent writes. */
function namedReceivers(at: Identifier, path: Keys, walk: ReceiverWalk): readonly Node[] {
  const assigned = receiverGivens(at).flatMap(({ path: member, value: given, keys }) => {
    const matches =
      member.length <= path.length &&
      member.every(
        (key, index) => key === undefined || path[index] === undefined || key === path[index],
      );
    return matches ? receiversOf(given, [...keys, ...path.slice(member.length)], walk) : [];
  });
  const apart = bindingReceivers(at, path, walk);
  if (apart !== undefined) return [...apart, ...assigned];
  if (path.length === 0) {
    return [at, ...branchedReceivers(at, path, walk), ...assigned];
  }
  const initial = initializerOf(at);
  if (initial === undefined && walk.opaqueHolders && initiallyUndefinedLocal(at)) return assigned;
  const values = initial === undefined ? opaqueHolder(at, walk) : receiversOf(initial, path, walk);
  return [...values, ...assigned];
}

const LOGICAL_RECEIVERS = new Set<SyntaxKind>([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** Written branches retain possible receivers; a comma selects only its right operand. */
function receiverBranches(value: Node): readonly Expression[] | undefined {
  if (isConditionalExpression(value)) return [value.whenTrue, value.whenFalse];
  if (isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.CommaToken)
    return [value.right];
  return isBinaryExpression(value) && LOGICAL_RECEIVERS.has(value.operatorToken.kind)
    ? [value.left, value.right]
    : undefined;
}

/** Branched receivers through whole lexical aliases, without evaluating call results. */
function branchedReceivers(name: Identifier, path: Keys, walk: ReceiverWalk): readonly Node[] {
  let value: Expression = name;
  const aliases = new Set<Expression>();
  while (isIdentifier(value) && !aliases.has(value)) {
    aliases.add(value);
    const initial = initializerOf(value);
    if (initial === undefined) return [];
    value = unwrapped(initial);
  }
  return receiverBranches(value) === undefined ? [] : receiversOf(value, path, walk);
}

/** A pattern selects written inputs and defaults; a supplied binding may also hold an unread member. */
function bindingReceivers(
  name: Identifier,
  path: Keys,
  walk: ReceiverWalk,
): readonly Node[] | undefined {
  const declared = declaringOf(name)?.variable;
  if (declared === undefined || isIdentifier(declared.name)) return undefined;
  if (walk.opaqueHolders && absentRestMember(declared.name, name, path[0])) return [];
  const { keys, defaults } = takenApart(declared.name, name.text);
  const initial = declared.initializer === undefined ? [] : [{ keys, value: declared.initializer }];
  const selected = [...initial, ...defaults].flatMap((given) =>
    receiversOf(given.value, [...given.keys, ...path], walk),
  );
  const supplied =
    walk.opaqueHolders &&
    (isParameterDeclaration(declared) ||
      (declared.initializer === undefined && !initiallyUndefinedLocal(name)));
  return supplied || path.length === 0 ? [name, ...selected] : selected;
}

/** Object rest omits earlier keys, and a fresh array rest has only its indexed and built-in members. */
function absentRestMember(
  binding: BindingName,
  name: Identifier,
  key: string | undefined,
): boolean {
  if (key === undefined) return false;
  const element = bindingIdentifiers(binding).find((each) => each.text === name.text)?.parent;
  if (element === undefined || !isBindingElement(element) || element.dotDotDotToken === undefined)
    return false;
  if (isObjectBindingPattern(element.parent)) return excludedObjectKeys(element)?.has(key) === true;
  return (
    arrayIndex(key) === undefined &&
    !Object.hasOwn(Array.prototype, key) &&
    !Object.hasOwn(Object.prototype, key)
  );
}

/** Source-written receiver values at a selected path, with lexical cycles and calls left opaque. */
export function receiverSources(
  value: Node,
  path: Keys,
  { opaqueHolders = false } = {},
): readonly Node[] {
  const walk: ReceiverWalk = { active: new Map(), opaqueHolders, sawValue: false, seen: new Set() };
  const found = receiversOf(value, path, walk);
  // Preserve a supplied holder when none of its written members resolves the whole selection.
  return opaqueHolders && found.length === 0 && walk.sawValue ? [value] : found;
}
