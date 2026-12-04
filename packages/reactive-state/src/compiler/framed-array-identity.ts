import {
  type ArrayLiteralExpression,
  type BinaryExpression,
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBlock,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  type Identifier,
  isIdentifier,
  isParameterDeclaration,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  type SourceFile,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { arrayRestBinding } from './framed-array-rest.ts';
import {
  frameBindingOf,
  frameDeclarationOf,
  frameMemberName,
  type FrameBinding,
} from './framed-bindings.ts';
import { soleTarget } from './framed-mutator-calls.ts';
import { framedWrittenTargets } from './framed-written-targets.ts';
import { bindingIdentifiers, isBlockScoped } from './scope.ts';
import { referencesOf } from './write-handed-references.ts';

/**
 * The declaration whose array value a name or a chain of lexical aliases denotes; none where a name
 * of the chain is written as a whole elsewhere, and may hold another array than it was given.
 */
export function arrayIdentity(value: Expression): FrameBinding | undefined {
  const followed = followedIdentity(value);
  return followed.written ? undefined : followed.root;
}

/**
 * A local literal used only to select one row cannot change the row's identity or its initial slots.
 * A selection may execute again with the same row when its outer allocation survives a loop or call.
 */
export function savedArrayRow(
  initializer: Expression,
):
  | { readonly row: ArrayLiteralExpression; readonly allocation: FrameBinding | undefined }
  | undefined {
  const access = unwrapped(initializer);
  if (!isElementAccessExpression(access)) return undefined;
  const owner = unwrapped(access.expression);
  let outer = owner;
  let allocation: FrameBinding | undefined;
  if (isIdentifier(owner)) {
    const declaration = frameDeclarationOf(owner);
    if (
      declaration === undefined ||
      !isVariableDeclaration(declaration) ||
      !isIdentifier(declaration.name) ||
      declaration.initializer === undefined ||
      !isVariableDeclarationList(declaration.parent)
    )
      return undefined;
    const statement = declaration.parent.parent;
    if (
      !isVariableStatement(statement) ||
      !isBlock(statement.parent) ||
      !/^const\s/u.test(declaration.parent.getText())
    )
      return undefined;
    const uses = referencesOf({ name: declaration.name, declaration, scope: statement.parent });
    if (uses.length !== 1 || uses[0] !== owner) return undefined;
    allocation = declaration;
    outer = unwrapped(declaration.initializer);
  }
  const key = frameMemberName(access);
  if (
    key === undefined ||
    !/^(?:0|[1-9]\d*)$/u.test(key) ||
    !isArrayLiteralExpression(outer) ||
    outer.elements.some((entry) => isSpreadElement(entry))
  )
    return undefined;
  const entry = outer.elements[Number(key)];
  const row = entry === undefined ? undefined : unwrapped(entry);
  return row !== undefined && isArrayLiteralExpression(row) ? { row, allocation } : undefined;
}

/** Whether a file writes the binding as a whole, so that it may hold another array than it was given. */
export function writtenAsWhole(binding: FrameBinding): boolean {
  return wholeWrites(binding.getSourceFile()).has(binding);
}

/**
 * Whether a mutation that may reach any of the expressions may write the array `root`: or, as
 * `sure`, whether it reaches that array and nothing else.
 */
export function reachesArray(
  targets: readonly Expression[],
  root: FrameBinding,
  sure: boolean,
): boolean {
  if (!sure)
    return targets.some((target) => mayBeArray(target, root) || isRootLiteral(target, root));
  const [only] = targets;
  return (
    targets.length === 1 &&
    only !== undefined &&
    (arrayIdentity(only) === root || isRootLiteral(only, root))
  );
}

/**
 * Whether an expression is the literal a binding was initialized with, written inline in the
 * initializer: the `[]` of `const list = Object.assign([], { 0: error })`, which the call writes and
 * hands back, and which the binding then holds.
 */
export function isRootLiteral(expression: Expression, root: FrameBinding): boolean {
  const value = unwrapped(expression);
  return (
    isArrayLiteralExpression(value) &&
    root.initializer !== undefined &&
    soleTarget(unwrapped(root.initializer)) === value
  );
}

/**
 * Whether a write to a member of `value` may write the array `root`: a name of its chain that is
 * written as a whole elsewhere may hold any array, and so may its member be one of the array's.
 */
export function mayBeArray(value: Expression, root: FrameBinding): boolean {
  const followed = followedIdentity(value);
  return followed.written || followed.root === root;
}

interface FollowedIdentity {
  readonly root: FrameBinding | undefined;
  /** Whether a name of the chain is written as a whole. */
  readonly written: boolean;
}

/** The chain of lexical aliases a value follows to an array's declaration, and what it passes. */
function followedIdentity(value: Expression): FollowedIdentity {
  let each = unwrapped(value);
  const rest = arrayRestBinding(each);
  if (rest !== undefined) return { root: rest, written: false };
  const seen = new Set<FrameBinding>();
  let root: FrameBinding | undefined;
  let written = false;
  while (isIdentifier(each)) {
    const selected = frameBindingOf(each);
    if (selected === undefined || selected.keys.length > 0 || seen.has(selected.binding))
      return { root: undefined, written };
    root = selected.binding;
    written ||= wholeWrites(root.getSourceFile()).has(root);
    seen.add(root);
    if (root.initializer === undefined) return { root, written };
    each = soleTarget(unwrapped(root.initializer));
  }
  return {
    root: isArrayLiteralExpression(each) || savedArrayRow(each) !== undefined ? root : undefined,
    written,
  };
}

/** The value a whole write gives, none known where a pattern, a loop head or an operator that is no assignment of it does. */
type WholeValue = Expression | undefined;

const WHOLE_WRITES = new WeakMap<SourceFile, ReadonlyMap<FrameBinding, readonly WholeValue[]>>();

/**
 * The bindings a file writes as a whole — by an assignment, a destructuring target, a loop head or
 * a `var` that declares a name again — each with the values it is given, found in one walk of the
 * file. An arithmetic assignment, an increment and a `for…in` head give a number or a text: no value
 * is kept for them, and the binding is among those written.
 */
function wholeWrites(file: SourceFile): ReadonlyMap<FrameBinding, readonly WholeValue[]> {
  const known = WHOLE_WRITES.get(file);
  if (known !== undefined) return known;
  const found = new Map<FrameBinding, WholeValue[]>();
  const record = (binding: FrameBinding, ...given: readonly WholeValue[]): void => {
    const values = found.get(binding);
    if (values === undefined) found.set(binding, [...given]);
    else values.push(...given);
  };
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const targets = framedWrittenTargets(node);
    for (const target of targets) writtenBy(node, targets.length, unwrapped(target), record);
    if (isVariableDeclaration(node))
      for (const binding of redeclared(node)) record(binding, ...redeclaredValue(node));
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  WHOLE_WRITES.set(file, found);
  return found;
}

/** Records what a node that writes a target gives the name it is, under the declaration of the name. */
function writtenBy(
  node: Node,
  count: number,
  name: Node,
  record: (binding: FrameBinding, ...given: readonly WholeValue[]) => void,
): void {
  if (!isIdentifier(name)) return;
  const selected = frameBindingOf(name);
  if (selected?.keys.length === 0) record(selected.binding, ...givenBy(node, count, name));
  else {
    const part = declaredByPattern(name);
    if (part !== undefined) record(part, undefined);
  }
}

/** The assignments that keep the old value or give the right: a logical one. */
const LOGICAL_ASSIGNMENTS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/**
 * What a node that writes a name as a whole gives it: none kept for a number or a text, none known for
 * a pattern, but for the swap `[a, b] = [b, a]`, which gives each name the element of the list on the
 * right at its own place.
 */
function givenBy(node: Node, count: number, name: Node): readonly WholeValue[] {
  if (isForInStatement(node)) return [];
  if (!isBinaryExpression(node)) return [undefined];
  const { kind } = node.operatorToken;
  if (kind === SyntaxKind.EqualsToken)
    return count === 1 && isIdentifier(unwrapped(node.left))
      ? [node.right]
      : [patternGiven(node, name)];
  return LOGICAL_ASSIGNMENTS.has(kind) ? [node.right] : [];
}

/**
 * The element a list written on the right of an assignment to a list of names gives a name, none
 * known where a spread, a hole or a name with a default comes before it, or the right is no list.
 */
function patternGiven(assignment: BinaryExpression, name: Node): Expression | undefined {
  const { left, right } = assignment;
  const pattern = unwrapped(left);
  const list = unwrapped(right);
  if (!isArrayLiteralExpression(pattern) || !isArrayLiteralExpression(list)) return undefined;
  for (const [index, element] of pattern.elements.entries()) {
    const target = unwrapped(element);
    if (!isIdentifier(target) || isSpreadElement(list.elements[index] ?? element)) return undefined;
    if (target === name) return list.elements[index];
  }
  return undefined;
}

/** What a declaration of a name again gives it: its initializer, none known for a loop head or a pattern, which selects a part. */
function redeclaredValue(declaration: VariableDeclaration): readonly WholeValue[] {
  const loop = declaration.parent.parent;
  if (isForInStatement(loop)) return [];
  const whole = !isForOfStatement(loop) && isIdentifier(declaration.name);
  return [whole ? declaration.initializer : undefined];
}

/**
 * The values a name is given where it is written as a whole elsewhere than its declaration: the right
 * of an assignment, none known (`undefined`) where a pattern or a loop head gives it one.
 */
export function givenValues(binding: FrameBinding): readonly WholeValue[] {
  return wholeWrites(binding.getSourceFile()).get(binding) ?? [];
}

/**
 * The bindings a declaration writes as a whole where an earlier declaration binds the same name, as
 * a `var` may: one with a value, an initializer or a for-in or for-of head, assigns it (`var a;`
 * alone does not), and a block-scoped declaration only ever binds its own.
 */
function redeclared(declaration: VariableDeclaration): readonly FrameBinding[] {
  const { parent } = declaration;
  if (!isVariableDeclarationList(parent) || isBlockScoped(parent)) return [];
  const head = isForInStatement(parent.parent) || isForOfStatement(parent.parent);
  if (!head && declaration.initializer === undefined) return [];
  const bound: FrameBinding[] = [];
  for (const name of bindingIdentifiers(declaration.name)) {
    const earlier = frameBindingOf(name)?.binding ?? declaredByPattern(name);
    if (earlier !== undefined && earlier !== declaration) bound.push(earlier);
  }
  return bound;
}

/**
 * The declaration a pattern gives a name, a part of it (a field, an element, a rest): the declaration
 * stands for every name of its pattern, so a write of one of them is a write it cannot tell from another's.
 */
function declaredByPattern(name: Identifier): FrameBinding | undefined {
  const declared = frameDeclarationOf(name);
  const bound =
    declared !== undefined && (isVariableDeclaration(declared) || isParameterDeclaration(declared));
  return bound && !isIdentifier(declared.name) ? declared : undefined;
}
