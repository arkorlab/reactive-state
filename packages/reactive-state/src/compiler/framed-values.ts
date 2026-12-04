import {
  type BindingName,
  type CallExpression,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isCatchClause,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionLikeDeclaration,
  isIdentifier,
  isModuleBlock,
  isModuleDeclaration,
  isNonNullExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isTypeAssertion,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  SyntaxKind,
  type TypeNode,
  type VariableDeclarationList,
  type VariableStatement,
} from 'typescript/ast';

import { type Answering, answersLater, isAnswering, returnedBy } from './answers.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedFactoryArguments } from './framed-factory-arguments.ts';
import { framedFactoryCall } from './framed-factory-calls.ts';
import { framedFactoryReturns } from './framed-factory-returns.ts';

/** Written assertion types and synchronous local results, without a runtime type checker. */

interface Assertion {
  readonly type: TypeNode;
  readonly keys: readonly string[];
}
type Resolve = (name: Identifier) => Node | undefined;

/** Transparent wrappers retain an assertion's written type before the receiver is unwrapped. */
export function framedValueShape(node: Expression): {
  readonly value: Expression;
  readonly assertions: readonly Assertion[];
} {
  let value = node;
  while (transparent(value)) value = value.expression;
  const assertions: Assertion[] = [];
  let selected = node;
  let keys: readonly string[] = [];
  for (;;) {
    if (isAsExpression(selected) || isTypeAssertion(selected)) {
      assertions.push({ keys, type: selected.type });
      selected = selected.expression;
    } else if (transparent(selected)) {
      selected = selected.expression;
    } else if (isPropertyAccessExpression(selected) || isElementAccessExpression(selected)) {
      const key = frameMemberName(selected);
      if (key === undefined) break;
      keys = [key, ...keys];
      selected = selected.expression;
    } else break;
  }
  return { assertions, value };
}

/** A proven source factory retains its original callable, finite input frame and returned syntax. */
interface SourceCall {
  readonly fn: Answering;
  readonly given: readonly Expression[] | null;
  readonly returned: readonly Expression[];
}

/** Original source frames share their existing body, callable and native-invoker restrictions. */
export function framedCallSource(call: CallExpression, resolve: Resolve): SourceCall | undefined {
  const invocation = framedFactoryCall(call, (callee) => localFactory(callee, resolve), resolve);
  if (invocation === undefined) return undefined;
  const { fn } = invocation;
  if (answersLater(fn) || fn.body === undefined) return undefined;
  const returned = isBlock(fn.body)
    ? framedFactoryReturns(fn.body, constantStatement)
    : returnedBy(fn);
  return returned === undefined ? undefined : { ...invocation, returned };
}

/** Source-written synchronous factories, excluding imported, async and generator results. */
export function framedCallReturns(
  call: CallExpression,
  resolve: Resolve,
  select?: (returned: Expression) => readonly Expression[] | undefined,
): readonly Expression[] | undefined {
  const invocation = framedCallSource(call, resolve);
  if (invocation === undefined) return undefined;
  const { fn, given, returned } = invocation;
  const projected = returned.flatMap((value) =>
    framedFactoryArguments(value, call, fn, { resolve, given }),
  );
  if (select === undefined) return projected;
  const selected: Expression[] = [];
  for (const value of projected) {
    const members = select(value);
    if (members === undefined) return undefined;
    for (const member of members)
      selected.push(...framedFactoryArguments(member, call, fn, { resolve, given }));
  }
  return selected;
}

/** An unchanged local callable retains its original declaration without constructing an invocation. */
export function framedLocalCallable(value: Expression, resolve: Resolve): Answering | undefined {
  return localFactory(value, resolve);
}

/** Lexical function declarations and constant aliases, with repeated value syntax left opaque. */
function localFactory(callee: Expression, resolve: Resolve): Answering | undefined {
  const written = writtenCallee(callee, resolve);
  return written !== undefined && isFunctionDeclaration(written)
    ? unchangedFactory(written, resolve)
    : written;
}

/** The source function a callee names through constant aliases, before its binding is judged. */
function writtenCallee(callee: Expression, resolve: Resolve): Answering | undefined {
  const seen = new Set<Node>();
  let value = framedValueShape(callee).value;
  while (!seen.has(value)) {
    seen.add(value);
    if (isAnswering(value)) return value;
    if (!isIdentifier(value)) return undefined;
    const declared = resolve(value);
    if (declared === undefined) return undefined;
    if (isFunctionDeclaration(declared)) return declared;
    if (!isVariableDeclaration(declared) || declared.initializer === undefined) return undefined;
    const statement = declared.parent.parent;
    if (!isVariableStatement(statement) || !constantStatement(statement)) return undefined;
    value = framedValueShape(declared.initializer).value;
  }
  return undefined;
}

/**
 * Whether `call` names a source function declaration whose body the reader declined to pick
 * because a write, a `var` or another implementation of its name may replace it: its returns are
 * then unknown, where a call of what the code does not show answers nothing the reader follows.
 */
export function framedCallReplaced(call: CallExpression, resolve: Resolve): boolean {
  const written = writtenCallee(call.expression, resolve);
  return (
    written !== undefined &&
    isFunctionDeclaration(written) &&
    written.body !== undefined &&
    unchangedFactory(written, resolve) === undefined
  );
}

const FACTORY_STABILITY = new WeakMap<FunctionDeclaration, WeakMap<Resolve, boolean>>();

/** Named declarations retain their body only while no source write can replace that lexical binding. */
function unchangedFactory(
  declared: FunctionDeclaration,
  resolve: Resolve,
): FunctionDeclaration | undefined {
  const byResolver = FACTORY_STABILITY.get(declared) ?? new WeakMap<Resolve, boolean>();
  const prior = byResolver.get(resolve);
  if (prior !== undefined) return prior ? declared : undefined;
  const unchanged = stableBinding(declared, resolve);
  byResolver.set(resolve, unchanged);
  FACTORY_STABILITY.set(declared, byResolver);
  return unchanged ? declared : undefined;
}

/** The candidate redeclarations and assignments are fixed for this source tree and lexical resolver. */
function stableBinding(declared: FunctionDeclaration, resolve: Resolve): boolean {
  const name = declared.name?.text;
  if (name === undefined || redeclaredFactory(declared, name)) return false;
  const pending: Node[] = [declared.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isIdentifier(node) && node.text === name && reassignedName(node)) {
      const target = resolve(node);
      if (target === declared || (target !== undefined && sameVarBinding(target, declared)))
        return false;
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}

/** Whether a hoisted `var` write or second function implementation replaces `declared`. */
function redeclaredFactory(declared: FunctionDeclaration, name: string): boolean {
  const scope = factoryVarScope(declared);
  const pending: Node[] = [scope];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node !== scope && isFunctionDeclaration(node)) {
      if (node !== declared && node.body !== undefined && node.name?.text === name) return true;
      continue;
    }
    if (node !== scope && opensOwnVarScope(node, name)) continue;
    if (isIdentifier(node) && node.text === name && varInitializedName(node)) return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Whether `node` keeps its own `var` bindings or catches `name` before `var` initializers run. */
function opensOwnVarScope(node: Node, name: string): boolean {
  if (
    isFunctionLikeDeclaration(node) ||
    isClassDeclaration(node) ||
    isClassExpression(node) ||
    isModuleDeclaration(node)
  )
    return true;
  return (
    isCatchClause(node) &&
    node.variableDeclaration !== undefined &&
    bindsPatternName(node.variableDeclaration.name, name)
  );
}

/** Whether `pattern` declares an identifier named `name`. */
function bindsPatternName(pattern: BindingName, name: string): boolean {
  if (isIdentifier(pattern)) return pattern.text === name;
  return pattern.elements.some((element) => {
    return (
      isBindingElement(element) &&
      element.name !== undefined &&
      bindsPatternName(element.name, name)
    );
  });
}

/** Whether `name` is bound by an initialized or loop-head `var` declaration. */
function varInitializedName(name: Identifier): boolean {
  let at: BindingName = name;
  while (isBindingElement(at.parent) && at.parent.name === at) {
    const pattern: Node = at.parent.parent;
    if (!isObjectBindingPattern(pattern) && !isArrayBindingPattern(pattern)) return false;
    at = pattern;
  }
  const declaration = at.parent;
  if (!isVariableDeclaration(declaration) || declaration.name !== at) return false;
  const list = declaration.parent;
  if (!isVariableDeclarationList(list) || !varDeclarationList(list)) return false;
  return (
    declaration.initializer !== undefined ||
    isForInStatement(list.parent) ||
    isForOfStatement(list.parent)
  );
}

/** Whether `target` is a `var` declaration sharing `declared`'s runtime function-scope binding. */
function sameVarBinding(target: Node, declared: FunctionDeclaration): boolean {
  return (
    isVariableDeclaration(target) &&
    isVariableDeclarationList(target.parent) &&
    varDeclarationList(target.parent) &&
    factoryVarScope(target) === factoryVarScope(declared)
  );
}

/** The function body, static block, namespace or source file that owns `node`'s `var` bindings. */
function factoryVarScope(node: Node): Node {
  for (let at = node.parent; ; at = at.parent) {
    if (isSourceFile(at) || isModuleBlock(at)) return at;
    if (isClassStaticBlockDeclaration(at)) return at.body;
    if (isFunctionLikeDeclaration(at) && at.body !== undefined) return at.body;
  }
}

/** A direct, destructured, unary or loop write to the name itself, excluding its object's fields. */
function reassignedName(name: Identifier): boolean {
  let target: Node = name;
  while (assignmentContainer(target)) target = target.parent;
  const parent = target.parent;
  if (isBinaryExpression(parent) && parent.left === target) {
    const kind = parent.operatorToken.kind;
    return kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment;
  }
  if (isForInStatement(parent) || isForOfStatement(parent)) return parent.initializer === target;
  return (
    (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) &&
    (parent.operator === SyntaxKind.PlusPlusToken || parent.operator === SyntaxKind.MinusMinusToken)
  );
}

/** Wrappers and assignment patterns preserve their selected target; member and key reads do not. */
function assignmentContainer(target: Node): boolean {
  const parent = target.parent;
  return (
    (transparent(parent) && parent.expression === target) ||
    isArrayLiteralExpression(parent) ||
    isObjectLiteralExpression(parent) ||
    isSpreadElement(parent) ||
    isSpreadAssignment(parent) ||
    (isPropertyAssignment(parent) && parent.initializer === target) ||
    (isShorthandPropertyAssignment(parent) && parent.name === target)
  );
}

/** Parentheses, assertions, non-null markers and satisfies preserve the underlying value. */
function transparent(node: Node): node is Expression & { readonly expression: Expression } {
  return (
    isParenthesizedExpression(node) ||
    isAsExpression(node) ||
    isTypeAssertion(node) ||
    isNonNullExpression(node) ||
    isSatisfiesExpression(node)
  );
}

/** A constant declaration, read directly to keep this leaf out of the admission module graph. */
function constantStatement(statement: VariableStatement): boolean {
  return /^const\s/u.test(statement.declarationList.getText(statement.getSourceFile()));
}

/** A `var` declaration list, read directly to keep this leaf out of the admission module graph. */
function varDeclarationList(list: VariableDeclarationList): boolean {
  return /^var\b/u.test(list.getText(list.getSourceFile()));
}
