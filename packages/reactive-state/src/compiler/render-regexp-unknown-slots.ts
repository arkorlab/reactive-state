import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMetaProperty,
  isNewExpression,
  isOmittedExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  isTypeAssertion,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { globalOf, unwrapped } from './bounded.ts';
import { globalPathOf, useOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { answersOf, runsPerCall } from './kept-code.ts';
import { memberWriteSelections } from './native-proto-member-writes.ts';
import { hasFunctionRedeclaration, numericKey } from './native-prototype-numeric-keys.ts';
import { prototypeFieldNames, prototypeSlotsQuiet } from './native-prototype-slots.ts';
import { regexpMemberSelection } from './render-regexp-member-selection.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { assignedTo, declaringOf, initializedBy } from './write-declarations.ts';

/**
 * What an awaited selection by an index the compile cannot read may answer, where that index is a
 * number — of an operator that answers one, `items[id.length % 2]`, or of a name proven from
 * runtime values to hold one, `const slot = id.length % 2` (`numericKey`) — and what it is read
 * off is an array written fresh, there or as
 * each answer of every function a call of it may run: any element, read on by the keys after it.
 * An array is written fresh of its elements, `[a, b]`, or of what `Array(…)` or `new Array(…)` is
 * given, where `Array` is the global's: a number alone gives holes, whose reads are what the array
 * inherits. A number selects an element or what the array inherits at its key, which holds nothing
 * where no module writes such a key there (`prototypeSlotsQuiet`) — nor replaces `Array`, which
 * that check counts as handing on what reaches its prototype; a name read on past it — within the
 * await, or after it where every read is seen — what the element holds of it, but where a module
 * writes that name on a prototype the element may inherit (`prototypeFieldNames`), and `then` too,
 * which awaiting an element runs; and a fresh array holds what is written in it alone — of a
 * helper's, none of what one call of it is handed or sees, which a read at the call does not
 * follow (`holdsFrame`). None of another selection.
 */

/** The operators whose result is one of their operands: `&&`, `||`, `??`. */
const CHOOSING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The keywords that read what a call is made on, which a helper's answer may hold. */
const RECEIVERS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.SuperKeyword,
  SyntaxKind.ThisKeyword,
]);

/**
 * The name an awaited value runs where it holds a function there, own or inherited, which answers
 * what the await does: a module that writes it on a prototype gives every element one.
 */
const THEN: readonly string[] = ['then'];

/**
 * How many helper answers a fresh array is looked for through, how many values a callee is followed
 * through to the functions it may be, and how many nodes of what an answer runs are read.
 */
const LIMIT = { answers: 32, callees: 16, nodes: 4096 } as const;

/** What an array written fresh is written of, and the function whose call answers it, if one. */
interface FreshArray {
  readonly elements: readonly Expression[];
  readonly owner?: Node;
}

/** The element access nearest the root of the member chain `value` reads, where it ends in one. */
function rootAccess(value: Expression): Node | undefined {
  let at = unwrapped(value);
  let last: Node | undefined;
  for (;;) {
    if (isTypeAssertion(at)) at = unwrapped(at.expression);
    else if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
      last = at;
      at = unwrapped(at.expression);
    } else return last;
  }
}

/** Whether a source function answers what it is called for at once: not async, no generator. */
function plainFunction(fn: Node): boolean {
  const callable = fn as Node & {
    readonly asteriskToken?: Node;
    readonly modifiers?: readonly Node[];
  };
  return (
    callable.asteriskToken === undefined &&
    callable.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) !== true
  );
}

/**
 * Each function `callee` may be, every one: a function written there, through the operands a
 * conditional or a logical operator answers and the names that hold one — a function declared that
 * nothing reassigns, a variable each value it is given of which is followed alike. None where a
 * value it may be is another: what a call answers, a parameter, an import, a member.
 */
function closedFunctions(callee: Expression): readonly Node[] | undefined {
  const found = new Set<Node>();
  const seen = new Set<Node>();
  const pending: Node[] = [callee];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = isExpression(next) ? unwrapped(next) : next;
    if (seen.has(value)) continue;
    seen.add(value);
    if (seen.size > LIMIT.callees) return undefined;
    if (isFunctionDeclaration(value) || isFunctionExpression(value) || isArrowFunction(value)) {
      found.add(value);
      continue;
    }
    const values = isExpression(value) ? calleeValues(value) : undefined;
    if (values === undefined) return undefined;
    pending.push(...values);
  }
  return [...found];
}

/** What a callee that is no function written there may be: the operands it answers, a name's. */
function calleeValues(value: Expression): readonly Node[] | undefined {
  if (isConditionalExpression(value)) return [value.whenTrue, value.whenFalse];
  if (isBinaryExpression(value) && CHOOSING.has(value.operatorToken.kind))
    return [value.left, value.right];
  if (isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.CommaToken)
    return [value.right];
  return isIdentifier(value) ? heldCallees(value) : undefined;
}

/**
 * What a name a callee reads holds: the function it declares, which nothing reassigns, or each
 * value a variable written whole is given, its initializer first. None of a parameter, an import,
 * a pattern, a function's name within it, a variable a pattern assigns.
 */
function heldCallees(name: Identifier): readonly Node[] | undefined {
  const declared = declaringOf(name);
  const own = declared?.own;
  if (own !== undefined) {
    return isFunctionDeclaration(own) &&
      assignedTo(own).length === 0 &&
      !hasFunctionRedeclaration(own, name.text)
      ? [own]
      : undefined;
  }
  const variable = declared?.variable;
  if (
    variable === undefined ||
    !isVariableDeclaration(variable) ||
    !isIdentifier(variable.name) ||
    variable.initializer === undefined ||
    hasFunctionRedeclaration(variable, name.text)
  )
    return undefined;
  const given = assignedTo(variable);
  return given.some((each) => each.keys.length > 0)
    ? undefined
    : [variable.initializer, ...given.map((each) => each.value)];
}

/**
 * What `node` writes an array of where it makes one there: the elements written, `[a, b]`, or what
 * `Array(…)` or `new Array(…)` is given, of the global — a number alone gives holes. None of
 * another value, nor of an `Array` the module declares.
 */
function writtenElements(node: Expression): readonly Expression[] | undefined {
  const value = unwrapped(node);
  if (isArrayLiteralExpression(value)) return value.elements;
  if (!isCallExpression(value) && !isNewExpression(value)) return undefined;
  if (globalPathOf(unwrapped(value.expression))?.join('.') !== 'Array') return undefined;
  const args = value.arguments ?? [];
  const [first] = args;
  return first !== undefined && args.length === 1 && numericKey(first) ? [] : args;
}

/**
 * The arrays written fresh that `root` is: an array written there (`writtenElements`), or each
 * answer of every function a call of it may run (`closedFunctions`), each one an array written
 * there. None where any is another.
 */
function freshArrays(root: Expression): readonly FreshArray[] | undefined {
  const written = writtenElements(root);
  if (written !== undefined) return [{ elements: written }];
  const value = unwrapped(root);
  if (!isCallExpression(value)) return undefined;
  const functions = closedFunctions(value.expression);
  if (functions === undefined || functions.some((fn) => !plainFunction(fn))) return undefined;
  const found: FreshArray[] = [];
  for (const fn of functions) {
    for (const answer of answersOf(fn)) {
      const elements = writtenElements(answer);
      if (elements === undefined || found.length >= LIMIT.answers) return undefined;
      found.push({ elements, owner: fn });
    }
  }
  return found.length === 0 ? undefined : found;
}

/** Whether `node` is written within `owner`'s code. */
function within(node: Node, owner: Node): boolean {
  return (
    node.getSourceFile() === owner.getSourceFile() && node.pos >= owner.pos && node.end <= owner.end
  );
}

/**
 * What a name read by what a helper's answer runs holds, to read on through: nothing of a global,
 * an import, or what the module declares once; what a variable the helper declares is given, or
 * the code of a function or a class it declares. None of what one call is handed or sees: a
 * formal, `arguments`, what a loop's pass or a `catch` binds, what a function around it declares.
 */
function heldOfName(name: Identifier, owner: Node): readonly Node[] | undefined {
  const declared = declaringOf(name);
  if (declared === undefined)
    return name.text === 'arguments' || globalOf(name) === undefined ? undefined : [];
  const binding = declared.variable ?? declared.own;
  // A declaration's own name reads nothing; what it is given is read where it is.
  if (binding === undefined || (binding as { readonly name?: Node }).name === name) return [];
  if (!within(binding, owner)) return runsPerCall(binding) ? undefined : [];
  if (isParameterDeclaration(binding) || hasFunctionRedeclaration(binding, name.text))
    return undefined;
  if (isFunctionDeclaration(binding) || isClassDeclaration(binding))
    return [binding, ...assignedTo(binding, name).map((given) => given.value)];
  if (!isVariableDeclaration(binding)) return [binding];
  // A loop's hoisted variable is still visible after the loop.
  const list = binding.parent;
  if (
    isVariableDeclarationList(list) &&
    (isForInStatement(list.parent) || isForOfStatement(list.parent))
  )
    return undefined;
  return [
    ...initializedBy(binding, name.text).map((given) => given.value),
    ...assignedTo(binding, name).map((given) => given.value),
  ];
}

/**
 * Whether what a helper's answer runs or reads (`value`) may hold what one call of the helper
 * (`owner`) is handed or sees, which a read at the call does not follow (`heldOfName`) — through
 * what the names it declares hold, its `this` among them.
 */
function holdsFrame(value: Expression, owner: Node): boolean {
  const pending: Node[] = [value];
  const seen = new Set<Node>();
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (seen.has(node) || isTypeOnly(node)) continue;
    seen.add(node);
    if (seen.size > LIMIT.nodes || RECEIVERS.has(node.kind)) return true;
    if (isMetaProperty(node) && node.keywordToken === SyntaxKind.NewKeyword) return true;
    const held = isIdentifier(node) && readsBinding(node) ? heldOfName(node, owner) : [];
    if (held === undefined) return true;
    const writes = writtenValues(node);
    if (writes === undefined) return true;
    pending.push(...held, ...writes);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** A returned object can acquire call-specific data through an alias after allocation. */
function writtenValues(node: Node): readonly Expression[] | undefined {
  if (
    !isObjectLiteralExpression(node) &&
    !isArrayLiteralExpression(node) &&
    !isCallExpression(node) &&
    !isNewExpression(node)
  )
    return [];
  const writes = memberWriteSelections(node, [undefined]);
  return writes.some((write) => write.unreadGetter === true)
    ? undefined
    : writes.map((write) => write.value);
}

/**
 * What each element of a fresh array answers, read on by `keys`: none where an element spreads
 * what it holds, a key reads on through what it cannot follow, or one of a helper's holds what one
 * call of it is handed or sees (`holdsFrame`).
 */
function elementInputs(
  { elements, owner }: FreshArray,
  keys: readonly string[],
  point: Node,
): readonly Expression[] | undefined {
  const found: Expression[] = [];
  for (const element of elements) {
    if (isOmittedExpression(element)) continue;
    if (isSpreadElement(element)) return undefined;
    for (const source of framedSelectedValues(element, keys, point)) {
      if (source.keys.length > 0 || (owner !== undefined && holdsFrame(source.value, owner)))
        return undefined;
      found.push(source.value);
    }
  }
  return found;
}

/**
 * The names read on what awaiting `value` answers, where it is awaited there and what the await
 * answers is read on by names the compile reads up to a member a plain assignment writes, which
 * reads nothing of it: `(await items[index]).inner.current = id` reads `inner`. None where what it
 * answers is used otherwise — held, handed on, returned, called on, read by a key the compile
 * cannot read — whose reads this cannot see.
 */
function awaitedKeys(value: Expression): readonly string[] | undefined {
  const awaited = useOf(value);
  if (!isAwaitExpression(awaited.parent) || awaited.parent.expression !== awaited.at)
    return undefined;
  const keys: string[] = [];
  let { at, parent } = useOf(awaited.parent);
  while (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) {
    const key = parent.expression === at ? frameMemberName(parent) : undefined;
    if (key === undefined) return undefined;
    keys.push(key);
    ({ at, parent } = useOf(parent));
  }
  const written =
    keys.length > 0 &&
    isBinaryExpression(parent) &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken &&
    parent.left === at;
  return written ? keys.slice(0, -1) : undefined;
}

/**
 * Whether a name read on past the slot — of `keys`, or any where not every read is seen
 * (`awaitedKeys`) — may be one an element inherits for want of its own: one a module writes on a
 * prototype, or any where one may write a name the compile cannot read.
 */
function inheritedField(keys: readonly string[] | undefined, point: Node): boolean {
  if (keys?.length === 0) return false;
  const written = prototypeFieldNames(point.getSourceFile());
  if (written === undefined) return true;
  return keys === undefined ? written.size > 0 : keys.some((key) => written.has(key));
}

/**
 * What the awaited selection `value` may answer where its first key is an index the compile cannot
 * read that answers a number, and the rest are keys it reads, off arrays written fresh
 * (`freshArrays`): each element, read on by those keys (`elementInputs`). None where the selection
 * is another, what arrays inherit may hold a number's key (`prototypeSlotsQuiet`), a name read on
 * past the slot, within the await or after it, may be inherited (`inheritedField`), or so may a
 * `then`, which awaiting an element runs (`THEN`): every other route to a prototype — a define,
 * `Reflect`, `__proto__`, a key the compile cannot read — fails the prototype-slot check.
 */
export function unknownSlotInputs(
  value: Expression,
  point: Node,
): readonly Expression[] | undefined {
  const selected = regexpMemberSelection(value);
  const [first, ...rest] = selected.keys;
  const access = rootAccess(value);
  if (
    first !== undefined ||
    access === undefined ||
    !isElementAccessExpression(access) ||
    !numericKey(access.argumentExpression) ||
    !prototypeSlotsQuiet(point.getSourceFile()) ||
    inheritedField(THEN, point)
  )
    return undefined;
  const keys = rest.filter((key): key is string => key !== undefined);
  if (keys.length !== rest.length) return undefined;
  const after = awaitedKeys(value);
  if (inheritedField(after === undefined ? undefined : [...keys, ...after], point))
    return undefined;
  const arrays = freshArrays(selected.value);
  if (arrays === undefined) return undefined;
  const found: Expression[] = [];
  for (const array of arrays) {
    const inputs = elementInputs(array, keys, point);
    if (inputs === undefined) return undefined;
    found.push(...inputs);
  }
  return found;
}
