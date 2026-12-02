import {
  type ArrayBindingPattern,
  type ArrayLiteralExpression,
  type BinaryExpression,
  type BindingElement,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isAssignmentOperator,
  isBinaryExpression,
  isBindingElement,
  isExpression,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclarationList,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { targetsOf } from './kept-code.ts';
import { memberName } from './write-member-names.ts';

/**
 * What a scope's code gives a name after it declares it, by the name (`assignedTo`, of
 * `write-declarations.ts`): what `=`, a logical assignment or a pattern an assignment takes apart
 * gives it, what a compound assignment or a count leaves it, and any member of what a loop of no
 * declaration runs over, each pass.
 */

/** The keys members are read by, or a pattern takes apart by, in turn: none of one the code computes. */
export type Keys = readonly (string | undefined)[];

/** A value a name may be given, and the keys it is taken by off it: `['box']` of `({ box: current } = state)`. */
export interface Given {
  readonly value: Expression;
  readonly keys: Keys;
  /**
   * The name is a rest of the loop's head, a fresh shell given the element only by its members: the
   * name is assigned, as every reader of what a name is given reads it, while the origins of what
   * it holds read it by the member selected (`heldByIterationRest`).
   */
  readonly rest?: true;
}

/**
 * The operators that may give a name what stands on their right, as `framed-writes.ts` reads them:
 * `=`, and the logical assignments.
 */
const GIVING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** An assignment that may give a name a value, and the name it gives where it writes it. */
interface Giving {
  readonly target: Identifier;
  /** What the write gives `target`, and the keys it is taken by off it. */
  readonly given: readonly Given[];
}

/** The names `assignment` gives: the name it assigns, or each a pattern it takes apart into gives. */
function givenBy(assignment: BinaryExpression): readonly Identifier[] {
  const left = unwrapped(assignment.left);
  if (isIdentifier(left)) {
    return [left];
  }
  const pattern =
    assignment.operatorToken.kind === SyntaxKind.EqualsToken &&
    (isObjectLiteralExpression(left) || isArrayLiteralExpression(left));
  return pattern ? namesTakenIn(left) : [];
}

/**
 * The names a pattern (`pattern`) takes apart into, each as the code writes it: in parentheses,
 * asserted not null, of a type said, `({ held: (local) } = state)`.
 */
function namesTakenIn(pattern: Node): readonly Identifier[] {
  return targetsOf(pattern).flatMap((each) => {
    const target = isExpression(each) ? unwrapped(each) : each;
    return isIdentifier(target) ? [target] : [];
  });
}

/** The assignments of each scope by the name each gives, as `assignmentsIn` reads them once. */
const ASSIGNMENTS = new WeakMap<Node, ReadonlyMap<string, readonly Giving[]>>();

/**
 * What `node` gives a name, by the name it gives: each name an assignment gives or a pattern it
 * takes apart into, what it assigns; a compound assignment's or a count's name, what it leaves
 * there, the expression itself; each name a loop of no declaration writes each pass, any member of
 * what it runs over.
 */
function givingsOf(node: Node): readonly Giving[] {
  if (isBinaryExpression(node) && GIVING.has(node.operatorToken.kind)) {
    return givenBy(node).map((target) => {
      const given =
        target === unwrapped(node.left)
          ? [{ keys: [], value: node.right }]
          : takenInto(target, node.left, node.right);
      return { target, given };
    });
  }
  const counted = countedName(node);
  if (counted !== undefined)
    return [{ target: counted.name, given: [{ keys: [], value: counted.write }] }];
  return loopGivings(node);
}

/** The name a compound assignment or a count writes, `current += 1`, `current++`, and the write. */
function countedName(
  node: Node,
): { readonly name: Identifier; readonly write: Expression } | undefined {
  let target: Expression | undefined;
  if (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) {
    if (node.operator === SyntaxKind.PlusPlusToken || node.operator === SyntaxKind.MinusMinusToken)
      target = node.operand;
  } else if (isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind))
    target = node.left;
  const name = target === undefined ? undefined : unwrapped(target);
  return name !== undefined && isIdentifier(name) && isExpression(node)
    ? { name, write: node }
    : undefined;
}

/**
 * What a `for … of` or a `for … in` of no declaration gives each name its head writes each pass:
 * any member of what it runs over, read by the keys a pattern takes it apart by after. A rest name
 * is given too, marked `rest` (`Given`).
 */
function loopGivings(node: Node): readonly Giving[] {
  if (!isForOfStatement(node) && !isForInStatement(node)) return [];
  const { initializer, expression: iterated } = node;
  if (isVariableDeclarationList(initializer) || !isExpression(initializer)) return [];
  const head = unwrapped(initializer);
  if (isIdentifier(head))
    return [{ target: head, given: [{ keys: [undefined], value: iterated }] }];
  return namesTakenIn(head).flatMap((target) => {
    const [taken, ...defaults] = takenInto(target, head, iterated);
    const rest = isForOfStatement(node) && restOf(target, head) ? { rest: true as const } : {};
    const element =
      taken === undefined ? [] : [{ ...taken, keys: [undefined, ...taken.keys], ...rest }];
    return [{ target, given: [...element, ...defaults] }];
  });
}

/** Whether a name itself receives a fresh rest shell before any member selection. */
export function restOf(target: Identifier, head: Node): boolean {
  for (let at: Node = target; at !== head; at = at.parent) {
    const { parent } = at;
    if (isSpreadElement(parent) || isSpreadAssignment(parent)) return true;
    if (isBindingElement(parent) && parent.dotDotDotToken !== undefined) return true;
    if (
      isArrayBindingPattern(parent) ||
      isArrayLiteralExpression(parent) ||
      isObjectBindingPattern(parent) ||
      isObjectLiteralExpression(parent)
    )
      return false;
  }
  return false;
}

/** The assignments anywhere within `scope` that may give a name a value, by the name: read once. */
export function assignmentsIn(scope: Node): ReadonlyMap<string, readonly Giving[]> {
  let assignments = ASSIGNMENTS.get(scope);
  if (assignments === undefined) {
    const found = new Map<string, Giving[]>();
    const visit = (node: Node): void => {
      for (const giving of givingsOf(node)) {
        const known = found.get(giving.target.text) ?? [];
        known.push(giving);
        found.set(giving.target.text, known);
      }
      node.forEachChild(visit);
    };
    scope.forEachChild(visit);
    assignments = found;
    ASSIGNMENTS.set(scope, assignments);
  }
  return assignments;
}

const PLACES = new WeakMap<Node, ReadonlyMap<Node, string>>();

/** The place `element` stands at among the elements of `array`, as text: `'1'` of `[a, element]`. */
function placeOf(array: ArrayLiteralExpression | ArrayBindingPattern, element: Node): string {
  let places = PLACES.get(array);
  if (places === undefined) {
    places = new Map(array.elements.map((each, index) => [each, String(index)]));
    PLACES.set(array, places);
  }
  return places.get(element) ?? '-1';
}

/** A selected member of a fresh rest array does not keep its exact source position. */
function arrayStep(
  array: ArrayLiteralExpression | ArrayBindingPattern,
  child: Node,
  below: (string | undefined)[],
): void {
  if (isSpreadElement(child) || (isBindingElement(child) && child.dotDotDotToken !== undefined)) {
    if (below.length > 0) below[below.length - 1] = undefined;
    return;
  }
  below.push(placeOf(array, child));
}

/** A declaration binding selects its own key and retains every written default below it. */
function bindingStep(element: BindingElement, below: (string | undefined)[], given: Given[]): void {
  if (element.initializer !== undefined) {
    given.push({ keys: below.toReversed(), value: element.initializer });
  }
  if (element.dotDotDotToken === undefined && isObjectBindingPattern(element.parent)) {
    const key =
      element.propertyName ??
      (element.name !== undefined && isIdentifier(element.name) ? element.name : undefined);
    below.push(key === undefined ? undefined : memberName(key));
  }
}

/**
 * What an assignment that takes `pattern` apart gives `target`, of what it assigns: the keys it is
 * taken by, the first first — a member's name, an element's place, none of a rest — and the default
 * a member written by its name is given there, `({ current = fallback } = state)`. A default given by
 * `=` is an assignment of its own (`assignmentsIn`).
 */
export function takenInto(
  target: Identifier,
  pattern: Node,
  assigned: Expression | undefined,
): readonly Given[] {
  const below: (string | undefined)[] = [];
  const given: Given[] = [];
  let child: Node = target;
  while (child !== pattern) {
    const at = child.parent;
    if (isShorthandPropertyAssignment(at)) {
      if (at.objectAssignmentInitializer !== undefined) {
        given.push({ keys: below.toReversed(), value: at.objectAssignmentInitializer });
      }
      below.push(memberName(at.name));
    } else if (isPropertyAssignment(at)) {
      below.push(memberName(at.name));
    } else if (isBindingElement(at)) {
      bindingStep(at, below, given);
    } else if (isArrayLiteralExpression(at) || isArrayBindingPattern(at)) {
      arrayStep(at, child, below);
    }
    child = at;
  }
  return [
    ...(assigned === undefined ? [] : [{ keys: below.toReversed(), value: assigned }]),
    ...given,
  ];
}
