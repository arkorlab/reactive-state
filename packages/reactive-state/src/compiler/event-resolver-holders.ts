import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isFunctionLikeDeclaration,
  isPrefixUnaryExpression,
  isForStatement,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadElement,
  isTypeOfExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVoidExpression,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { tested as testedUse } from './framed-tested-uses.ts';

/**
 * Where a native Promise executor's resolver is held past its own name — a `const` given it whole
 * or a `.bind` of it, an object or array that stores it — and which reads of those holders the
 * settlement walk (`event-executor-reach.ts`) sees every call of.
 */

/** The operators that compare what they are given, which neither call nor hold it. */
const COMPARING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
]);

/** Whether what `parent` does of a value is only to test it: `typeof`, `void`, a comparison. */
export function tested(parent: Node, at?: Node): boolean {
  if (
    at !== undefined &&
    (testedUse(at) || (isForStatement(parent) && isExpression(at) && parent.condition === at))
  )
    return true;
  if (isPrefixUnaryExpression(parent) && parent.operator === SyntaxKind.ExclamationToken)
    return true;
  if (isTypeOfExpression(parent) || isVoidExpression(parent)) return true;
  return isBinaryExpression(parent) && COMPARING.has(parent.operatorToken.kind);
}

/** Whether `declaration` is a `const` given a resolver whole, whose reads read the resolver too. */
function constantAlias(declaration: Node): boolean {
  return (
    isVariableDeclaration(declaration) &&
    isIdentifier(declaration.name) &&
    isVariableDeclarationList(declaration.parent) &&
    /^const\b/u.test(declaration.parent.getText(declaration.getSourceFile()))
  );
}

/** Whether `parent` is a `const` initialized to `at`, which a read of it may then follow. */
export function constantHolding(parent: Node, at: Node): parent is VariableDeclaration {
  return (
    isVariableDeclaration(parent) &&
    isExpression(at) &&
    parent.initializer === at &&
    constantAlias(parent)
  );
}

/** How a resolver's uses are read: the resolvers the walk follows, and the helpers calls reach. */
export interface ResolverUses {
  /** The resolvers the walk follows: the executor's, and the formals of helpers handed one. */
  readonly resolvers: ReadonlySet<Node>;
  /** The executor function whose body the walk starts from: what a container must be declared in. */
  readonly executor: Node;
  /** The source functions `call` invokes, with the arguments it hands them. */
  readonly frames: (
    call: CallExpression,
  ) => readonly { readonly source: Node; readonly args: readonly Expression[] }[];
}

/** What the walk follows of a resolver besides its own name, each by the declaration holding it. */
export interface Followed {
  /** `const`s given a resolver whole: their reads read the resolver. */
  readonly aliases: Set<Node>;
  /** `const`s given a `.bind` of one: a call of theirs, or a further `.bind`, is what they are for. */
  readonly bounds: Set<Node>;
  /** `const`s and formals holding an object or array that stores one: their members are called. */
  readonly containers: Set<Node>;
  /** Whether a resolver was stored where the executor's own code does not reach, to be called later. */
  leaves: boolean;
}

/** How many declarations `followed` holds, which only grows. */
export function followedCount(followed: Followed): number {
  return followed.aliases.size + followed.bounds.size + followed.containers.size;
}

/** A formal whose reads read what is handed it whole: not a rest or a destructuring one. */
function plainFormal(formal: ParameterDeclaration): boolean {
  return formal.dotDotDotToken === undefined && isIdentifier(formal.name);
}

/** The formals, at its place, of the source helpers a call hands `at` to; none where any is not. */
export function handedFormals(
  call: CallExpression,
  at: Node,
  uses: ResolverUses,
): readonly ParameterDeclaration[] | undefined {
  const frames = uses.frames(call);
  if (frames.length === 0) return undefined;
  const handed: ParameterDeclaration[] = [];
  for (const { source, args } of frames) {
    if (!isAnswering(source)) return undefined;
    const index = args.indexOf(at as Expression);
    const formals = source.parameters.filter(
      (each) => !isIdentifier(each.name) || each.name.text !== 'this',
    );
    const formal = index === -1 ? undefined : formals[index];
    if (formal === undefined) return undefined;
    handed.push(formal);
  }
  return handed;
}

/** Whether a call hands the container `at` to source helpers, whose formals then hold it. */
function handedContainer(
  call: CallExpression,
  at: Node,
  uses: ResolverUses,
  followed: Followed,
): boolean {
  const formals = handedFormals(call, at, uses);
  if (formals?.every((formal) => plainFormal(formal)) !== true) return false;
  for (const formal of formals) followed.containers.add(formal);
  return true;
}

/** Whether `node` is called where it stands, `node(...)`, not with a spread of unknown length. */
function calledPlainly(at: Node, parent: Node): boolean {
  return (
    isCallExpression(parent) &&
    parent.expression === at &&
    !parent.arguments.some((argument) => isSpreadElement(argument))
  );
}

/**
 * Whether the `.bind` call `binding` of a resolver makes a function the walk reads every call of:
 * one called where it is made, or a `const` the walk then follows (`seenBoundUse`).
 */
export function seenBinding(binding: CallExpression, followed: Followed): boolean {
  const { at, parent } = useOf(binding);
  if (isCallExpression(parent) && parent.expression === at) return true;
  if (
    !constantHolding(parent, at) ||
    binding.arguments.some((argument) => isSpreadElement(argument))
  )
    return false;
  followed.bounds.add(parent);
  return true;
}

/** Whether a read of a `const` given a `.bind` of a resolver is a plain call, a `.bind`, or a test. */
export function seenBoundUse(name: Identifier, followed: Followed): boolean {
  const { at, parent } = useOf(name);
  if (tested(parent, at) || calledPlainly(at, parent)) return true;
  if (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) return false;
  const bound = useOf(parent);
  return (
    parent.expression === at &&
    frameMemberName(parent) === 'bind' &&
    isCallExpression(bound.parent) &&
    bound.parent.expression === bound.at &&
    seenBinding(bound.parent, followed)
  );
}

/** Whether the object or array `literal` storing a resolver is held where its reads are followed. */
function seenLiteral(literal: Node, uses: ResolverUses, followed: Followed): boolean {
  const { at, parent } = useOf(literal);
  if (constantHolding(parent, at)) {
    followed.containers.add(parent);
    return true;
  }
  return isCallExpression(parent) && handedContainer(parent, at, uses, followed);
}

/** Whether `declaration` lies within the code of `executor`, not an enclosing function or module. */
function declaredWithin(declaration: Node, executor: Node): boolean {
  for (let at = declaration.parent; ; at = at.parent) {
    if (at === executor) return true;
    if (isSourceFile(at) || isFunctionLikeDeclaration(at)) return false;
  }
}

/** Whether `declaration` is a `const` given an object or array literal, declared in the executor. */
function executorLiteral(
  declaration: Node | undefined,
  executor: Node,
): declaration is VariableDeclaration {
  if (
    declaration === undefined ||
    !isVariableDeclaration(declaration) ||
    declaration.initializer === undefined ||
    !constantAlias(declaration)
  )
    return false;
  const literal = unwrapped(declaration.initializer);
  return (
    (isObjectLiteralExpression(literal) || isArrayLiteralExpression(literal)) &&
    declaredWithin(declaration, executor)
  );
}

/** Whether the place `target` assigns to is outside the executor: an outer variable, `this`, a global. */
function leavesExecutor(target: Expression, executor: Node): boolean {
  let root = unwrapped(target);
  while (isPropertyAccessExpression(root) || isElementAccessExpression(root))
    root = unwrapped(root.expression);
  if (!isIdentifier(root)) return true;
  const declaration = frameDeclarationOf(root);
  return declaration === undefined || !declaredWithin(declaration, executor);
}

/**
 * Whether a resolver assigned to `target`, a member of a `const` holding a literal that the
 * executor itself declares, is followed. A container declared outside it — the deferred pattern's
 * `const deferred = {}` — may be called where the walk does not go.
 */
function seenAssigned(target: Expression, uses: ResolverUses, followed: Followed): boolean {
  const written = unwrapped(target);
  if (!isPropertyAccessExpression(written) && !isElementAccessExpression(written)) return false;
  const root = unwrapped(written.expression);
  const declaration = isIdentifier(root) ? frameDeclarationOf(root) : undefined;
  if (!executorLiteral(declaration, uses.executor)) return false;
  followed.containers.add(declaration);
  return true;
}

/**
 * Whether a resolver `at` assigned in `assignment` is stored in a container the walk follows. One
 * assigned outside the executor (`leaves`) is called by code the walk never reaches.
 */
function seenAssignment(
  assignment: Node,
  at: Node,
  uses: ResolverUses,
  followed: Followed,
): boolean {
  if (
    !isBinaryExpression(assignment) ||
    assignment.operatorToken.kind !== SyntaxKind.EqualsToken ||
    assignment.right !== at
  )
    return false;
  if (seenAssigned(assignment.left, uses, followed)) return true;
  if (leavesExecutor(assignment.left, uses.executor)) followed.leaves = true;
  return false;
}

/**
 * Whether a resolver `at` stored as a member — of an object or array literal, or assigned to a
 * member of a `const` — is held where the walk sees every call of what it stores (`seenContainerUse`).
 */
export function seenStored(
  at: Node,
  parent: Node,
  uses: ResolverUses,
  followed: Followed,
): boolean {
  if (isArrayLiteralExpression(parent)) return seenLiteral(parent, uses, followed);
  if (
    (isPropertyAssignment(parent) && parent.initializer === at) ||
    isShorthandPropertyAssignment(parent)
  )
    return seenLiteral(parent.parent, uses, followed);
  return seenAssignment(parent, at, uses, followed);
}

/**
 * Whether a read of a container storing a resolver is one the walk sees: a member of it called or
 * assigned, a hand-off to a source helper whose formal then holds it, a test. Any other — read
 * whole, a member held or handed on — may reach the resolver where its calls are not seen.
 */
export function seenContainerUse(
  name: Identifier,
  uses: ResolverUses,
  followed: Followed,
): boolean {
  const { at, parent } = useOf(name);
  if (tested(parent, at)) return true;
  if (isCallExpression(parent)) return handedContainer(parent, at, uses, followed);
  if (
    (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
    parent.expression !== at
  )
    return false;
  const member = useOf(parent);
  return (
    tested(member.parent, member.at) ||
    (isCallExpression(member.parent) && member.parent.expression === member.at) ||
    (isBinaryExpression(member.parent) &&
      member.parent.operatorToken.kind === SyntaxKind.EqualsToken &&
      member.parent.left === member.at)
  );
}
