import {
  type BinaryExpression,
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isExpressionStatement,
  isIdentifier,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTemplateSpan,
  isTypeAssertion,
  isVariableDeclaration,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { ownsThis } from './class-member-entries.ts';
import { type ConstructorLike, copiedOntoThis, directlyIn, thisFields } from './instance-fields.ts';
import { bindingIdentifiers, isTypeOnly, readsBinding } from './scope.ts';
import { declaringOf } from './write-declarations.ts';
import { declaredValues } from './write-origin-values.ts';

/**
 * Which reads of a constructor's code — a class's constructor, or a function a `new` runs — are of
 * what a call hands it — a formal, its own `arguments`, or a local name the code gives either — and
 * whether one stands where the instance may keep what it reads by a form
 * `write-constructor-actuals.ts` does not follow. That reader follows a value through parentheses
 * and casts, members, branches, `&&`, `||`, `??`, the right of a comma, an assignment's value, and
 * the members and elements of an object or an array written there, into a field of `this`
 * (`instance-fields.ts`), `Object.assign(this, …)`, `super(…)`, a local name or a default; what
 * the constructor's own `return` answers, the reader of a construction's answer follows
 * (`write-construction-returns.ts`). A read stands where nothing keeps it — a condition, a
 * comparison, an operator's operand, a computed key, an untagged template, a statement of its own,
 * a target written into — or where a reader follows it; anywhere else — handed to a call, a
 * construction or a tag, called upon for an answer the code reads, iterated, put where `this` is
 * not, read in a function within, as a closure the instance may keep — the instance may keep it as
 * the reader cannot tell, and every argument the constructor is handed is taken for kept
 * (`unfollowedReads`).
 */

/** What a name read in a constructor's code is of what a call hands the constructor. */
export type FormalRead =
  | { readonly kind: 'arguments' }
  | { readonly kind: 'parameter'; readonly declaration: ParameterDeclaration }
  | { readonly kind: 'alias'; readonly declaration: VariableDeclaration };

/** Where a read stands, one step up: on through what holds it, settled, or where it may be kept. */
type Step = 'up' | 'settled' | 'loose';

/** The operators whose value is either operand. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The operators that give the target on their left what stands on their right. */
const GIVING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** What reads a value without keeping it: a key, a template, an operand, a test, a statement. */
const SETTLING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.CaseClause,
  SyntaxKind.ComputedPropertyName,
  SyntaxKind.DeleteExpression,
  SyntaxKind.DoStatement,
  SyntaxKind.ExpressionStatement,
  SyntaxKind.ForStatement,
  SyntaxKind.IfStatement,
  SyntaxKind.PostfixUnaryExpression,
  SyntaxKind.PrefixUnaryExpression,
  SyntaxKind.SwitchStatement,
  SyntaxKind.TemplateSpan,
  SyntaxKind.ThrowStatement,
  SyntaxKind.TypeOfExpression,
  SyntaxKind.VoidExpression,
  SyntaxKind.WhileStatement,
]);

/** Each constructor's answer of `unfollowedReads`, read once. */
const UNFOLLOWED = new WeakMap<ConstructorLike, boolean>();

/** Whether `node` is within `ctor`, at any depth. */
function within(node: Node, ctor: ConstructorLike): boolean {
  for (let at = node.parent; !isSourceFile(at); at = at.parent) if (at === ctor) return true;
  return false;
}

/** The function whose own `arguments` a read of the name is: the nearest of a `this` of its own. */
function argumentsOwner(name: Identifier): Node | undefined {
  for (let at = name.parent; !isSourceFile(at); at = at.parent) if (ownsThis(at)) return at;
  return undefined;
}

/** What `name`, read in `ctor`'s code, is of what a call hands it; none of anything else. */
export function formalRead(name: Identifier, ctor: ConstructorLike): FormalRead | undefined {
  const declared = declaringOf(name);
  if (declared === undefined)
    return name.text === 'arguments' && argumentsOwner(name) === ctor
      ? { kind: 'arguments' }
      : undefined;
  const variable = declared.variable;
  if (variable !== undefined && isParameterDeclaration(variable))
    return variable.parent === ctor ? { kind: 'parameter', declaration: variable } : undefined;
  return variable !== undefined && isVariableDeclaration(variable) && within(variable, ctor)
    ? { kind: 'alias', declaration: variable }
    : undefined;
}

/** Whether `name` is a read of a binding, not a declaration's own name. */
function isRead(name: Identifier): boolean {
  const { parent } = name;
  const declares =
    (isVariableDeclaration(parent) || isParameterDeclaration(parent) || isBindingElement(parent)) &&
    parent.name === name;
  return !declares && readsBinding(name);
}

/** The reads within `root` of names, but those in types. */
function readsIn(root: Node): readonly Identifier[] {
  const found: Identifier[] = [];
  const pending: Node[] = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    if (isIdentifier(node)) {
      if (isRead(node)) found.push(node);
      continue;
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/**
 * Whether the read `name` is of what a call hands `ctor`: a formal, its `arguments`, or a local
 * name a value of which reads either. `checked` holds the names whose values are being read, or
 * were read without reaching either: a name reached again is not read again (locals that each read
 * the one before twice would be read once per path to the first, 2^n of them), and a cycle of
 * names is cut short. After an answer of `true` it holds names that do read one, and a caller
 * starts over with a new set.
 */
function readsFormal(name: Identifier, ctor: ConstructorLike, checked: Set<Node>): boolean {
  const read = formalRead(name, ctor);
  if (read === undefined) return false;
  if (read.kind !== 'alias') return true;
  const { declaration } = read;
  const bound =
    bindingIdentifiers(declaration.name).find((each) => each.text === name.text) ?? declaration;
  if (checked.has(bound)) return false;
  checked.add(bound);
  return declaredValues(declaration, name.text, bound).some(({ value }) =>
    readsIn(value).some((each) => readsFormal(each, ctor, checked)),
  );
}

/** Whether the target `left` is one the reader follows a value into: a field of `this`, a local name. */
function followedTarget(left: Expression, ctor: ConstructorLike): boolean {
  if (thisFields(left) !== undefined) return true;
  const target = unwrapped(left);
  if (!isIdentifier(target)) return false;
  const read = formalRead(target, ctor);
  return read !== undefined && read.kind !== 'arguments';
}

/** One step up through a binary expression from its operand `child`. */
function binaryStep(binary: BinaryExpression, child: Node, ctor: ConstructorLike): Step {
  const kind = binary.operatorToken.kind;
  if (EITHER.has(kind)) return 'up';
  if (kind === SyntaxKind.CommaToken) return binary.right === child ? 'up' : 'settled';
  if (!GIVING.has(kind)) return 'settled';
  // A logical assignment's value may be its target's: read on, as a branch is.
  if (binary.left === child) return kind === SyntaxKind.EqualsToken ? 'settled' : 'up';
  return followedTarget(binary.left, ctor) && directlyIn(binary, ctor) ? 'up' : 'loose';
}

/** One step up through a call from `child`: an argument it is handed, or what it is called upon. */
function callStep(call: CallExpression, child: Node, ctor: ConstructorLike): Step {
  if (!call.arguments.some((each) => each === child))
    return isExpressionStatement(call.parent) ? 'settled' : 'loose';
  const followed =
    call.expression.kind === SyntaxKind.SuperKeyword ||
    copiedOntoThis(call).some((each) => each === child);
  return followed && directlyIn(call, ctor) ? 'settled' : 'loose';
}

/** Whether `parent` holds `child` as a part of what it is: a cast's, a member's, a literal's. */
function holdsAsPart(parent: Node, child: Node): boolean {
  if (isElementAccessExpression(parent)) return parent.expression === child;
  if (isConditionalExpression(parent)) return parent.condition !== child;
  return (
    isParenthesizedExpression(parent) ||
    isAsExpression(parent) ||
    isSatisfiesExpression(parent) ||
    isNonNullExpression(parent) ||
    isTypeAssertion(parent) ||
    isPropertyAccessExpression(parent) ||
    isObjectLiteralExpression(parent) ||
    isArrayLiteralExpression(parent) ||
    isPropertyAssignment(parent) ||
    isShorthandPropertyAssignment(parent) ||
    isSpreadAssignment(parent) ||
    isSpreadElement(parent)
  );
}

/** Where a declaration, a default or a constructor's own `return` that holds `child` leaves it. */
function givenStep(parent: Node, child: Node, ctor: ConstructorLike): Step | undefined {
  if (isVariableDeclaration(parent) || isBindingElement(parent))
    return isExpression(child) && parent.initializer === child && directlyIn(parent, ctor)
      ? 'settled'
      : 'loose';
  if (isParameterDeclaration(parent)) return parent.parent === ctor ? 'settled' : 'loose';
  if (isReturnStatement(parent)) return directlyIn(parent, ctor) ? 'settled' : 'loose';
  return undefined;
}

/** One step up from `child` to `parent`, as a read held there is followed. */
function stepOf(parent: Node, child: Node, ctor: ConstructorLike): Step {
  if (holdsAsPart(parent, child)) return 'up';
  if (isElementAccessExpression(parent) || isConditionalExpression(parent)) return 'settled';
  if (isBinaryExpression(parent)) return binaryStep(parent, child, ctor);
  if (isCallExpression(parent)) return callStep(parent, child, ctor);
  // A tag is handed what its template reads.
  if (isTemplateSpan(parent) && isTaggedTemplateExpression(parent.parent.parent)) return 'loose';
  return givenStep(parent, child, ctor) ?? (SETTLING.has(parent.kind) ? 'settled' : 'loose');
}

/** Whether the read `name`, in `ctor`'s code, stands where the instance may keep it unfollowed. */
function loose(name: Identifier, ctor: ConstructorLike): boolean {
  let child: Node = name;
  for (let parent = name.parent; parent !== ctor; child = parent, parent = parent.parent) {
    const step = stepOf(parent, child, ctor);
    if (step !== 'up') return step === 'loose';
  }
  return false;
}

/**
 * Whether a read in `ctor`'s code of what a call hands it stands where the instance may keep it by
 * a form the reader does not follow: then the instance may hold any argument it is handed.
 */
export function unfollowedReads(ctor: ConstructorLike): boolean {
  const known = UNFOLLOWED.get(ctor);
  if (known !== undefined) return known;
  let checked = new Set<Node>();
  let found = false;
  for (const name of readsIn(ctor)) {
    if (!readsFormal(name, ctor, checked)) continue;
    if (loose(name, ctor)) {
      found = true;
      break;
    }
    checked = new Set();
  }
  UNFOLLOWED.set(ctor, found);
  return found;
}
