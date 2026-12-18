import {
  type BindingName,
  type Block,
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrowFunction,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxExpression,
  isJsxOpeningElement,
  isOmittedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  type Statement,
  SyntaxKind,
  type VariableStatement,
} from 'typescript/ast';

import { unwrapExpression } from './bounded.ts';
import { isReactUseState, namesHook, reactRenderHook, reactStateOrigin } from './browser-only.ts';
import { isFunctionLike } from './called-functions.ts';
import type { Fail } from './errors.ts';
import { isJsx } from './jsx.ts';
import { needsCompiledCall, usesNativeState } from './native-state-wrappers.ts';
import { isTypeOnly } from './scope.ts';
import { isConstant } from './statements.ts';
import { useOf } from './uses.ts';

/** A native tuple binding without a default or nested pattern that might run application code. */
export function simpleTuple(name: BindingName): boolean {
  if (isIdentifier(name)) return true;
  return (
    isArrayBindingPattern(name) &&
    name.elements.length <= 2 &&
    name.elements.every((element) => {
      return (
        isOmittedExpression(element) ||
        (isBindingElement(element) &&
          element.name !== undefined &&
          isIdentifier(element.name) &&
          element.initializer === undefined &&
          element.dotDotDotToken === undefined)
      );
    })
  );
}

/**
 * A direct React tuple, or (in member mode) the call providing a browser value, including a
 * custom hook and selections from its result. Only direct React calls promise a state tuple.
 */
export function nativeStateCall(
  expression: Expression | undefined,
  through?: 'members',
): CallExpression | undefined {
  if (expression === undefined) {
    return undefined;
  }
  let current = unwrapExpression(expression);
  if (through === 'members') {
    while (isPropertyAccessExpression(current) || isElementAccessExpression(current)) {
      current = unwrapExpression(current.expression);
    }
  }
  if (!isCallExpression(current)) return undefined;
  return isReactUseState(current.expression) ||
    (through === 'members' && usesNativeState(current.expression))
    ? current
    : undefined;
}

/** The top-level const that holds the native tuple or selects an item from it. */
function declarationOf(call: CallExpression, body: Block): VariableStatement | undefined {
  let use = useOf(call);
  while (
    (isElementAccessExpression(use.parent) || isPropertyAccessExpression(use.parent)) &&
    use.parent.expression === use.at
  ) {
    use = useOf(use.parent);
  }
  return constantOf(use.at, body);
}

function constantOf(at: Node, body: Block): VariableStatement | undefined {
  const declaration = at.parent;
  if (!isExpression(at) || !isVariableDeclaration(declaration) || declaration.initializer !== at) {
    return undefined;
  }
  const list = declaration.parent;
  if (!isVariableDeclarationList(list)) {
    return undefined;
  }
  const statement = list.parent;
  return isVariableStatement(statement) && statement.parent === body && isConstant(statement)
    ? statement
    : undefined;
}

const COMPONENT_WRAPPERS = new Set(['forwardRef', 'memo']);
const CALLBACK = new Set(['useCallback']);
const STANDALONE_EFFECT = new Set(['useEffect']);
const OWNER_NAME = /^(?:[A-Z]|use[A-Z\d])/u;

const SHORT_CIRCUIT = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

function receivingCall(at: Node, parent: Node): CallExpression | undefined {
  return isCallExpression(parent) && isExpression(at) && parent.arguments[0] === at
    ? parent
    : undefined;
}

function firstArgumentOf(at: Node, parent: Node, hooks: ReadonlySet<string>): boolean {
  const call = receivingCall(at, parent);
  return call !== undefined && namesHook(call.expression, hooks);
}

/** A branch may supply the function directly, as can React's useCallback. */
function functionPosition(node: Node) {
  let { at, parent } = useOf(node);
  while (
    (isConditionalExpression(parent) && parent.condition !== at) ||
    (isBinaryExpression(parent) && SHORT_CIRCUIT.has(parent.operatorToken.kind)) ||
    firstArgumentOf(at, parent, CALLBACK)
  ) {
    ({ at, parent } = useOf(parent));
  }
  return { at, parent };
}

/** Only an inline memo calculation or lazy state initializer can yield a separate hook owner. */
function returnedValue(parent: Node, body: Block): boolean {
  let owner = parent;
  while (owner !== body && !isFunctionLike(owner)) owner = owner.parent;
  if (!isArrowFunction(owner) && !isFunctionExpression(owner)) return false;
  const position = useOf(owner);
  const call = receivingCall(position.at, position.parent);
  if (call === undefined || optionalCall(call)) return false;
  const hook = reactRenderHook(call.expression);
  return hook === 'useMemo' || hook === 'useState';
}

/** Decide from the declaration site alone. Never follow a local function to its callers. */
function ownsHooks(node: Node, body: Block): boolean {
  if (isFunctionDeclaration(node)) {
    return node.name !== undefined && OWNER_NAME.test(node.name.text);
  }
  if (!isFunctionExpression(node) && !isArrowFunction(node)) return false;
  const { at, parent } = functionPosition(node);
  if (isReturnStatement(parent) || (isArrowFunction(parent) && parent.body === at)) {
    return returnedValue(parent, body);
  }
  if (isVariableDeclaration(parent) && isExpression(at) && parent.initializer === at) {
    return isIdentifier(parent.name) && OWNER_NAME.test(parent.name.text);
  }
  return firstArgumentOf(at, parent, COMPONENT_WRAPPERS);
}

/** The final return of a compiled hook may forward the React tuple unchanged. */
function directlyReturned(call: CallExpression, body: Block): boolean {
  const { parent } = useOf(call);
  return isReturnStatement(parent) && parent === body.statements.at(-1);
}

function optionalCall(call: CallExpression): boolean {
  const callee = unwrapExpression(call.expression);
  return (
    call.questionDotToken !== undefined ||
    ((isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
      callee.questionDotToken !== undefined)
  );
}

interface HookContext {
  readonly isCompiledHook?: (callee: Identifier) => boolean;
  readonly returnedTuple?: boolean;
}

function nativeCall(call: CallExpression, context: HookContext | undefined, fail: Fail): boolean {
  const callee = call.expression;
  const state = reactStateOrigin(callee);
  if (state === 'ambiguous') {
    fail(
      "This call has an ambiguous re-export of React's `useState`. Explicitly re-export or import the intended binding.",
      call,
    );
  } else if (state === 'native') return true;
  if (!usesNativeState(callee)) return false;
  if (isIdentifier(callee) && context?.isCompiledHook?.(callee) === true) return false;
  if (needsCompiledCall(callee)) {
    fail(
      'Import the mixed hook directly by name and call it in a top-level state declaration so its reactive states use the compiled hook.',
      call,
    );
  }
  return true;
}

function stateDeclaration(
  call: CallExpression,
  body: Block,
  options: HookContext | undefined,
  fail: Fail,
): VariableStatement | undefined {
  if (optionalCall(call)) {
    fail(
      "Call React's `useState` or its wrapper unconditionally at the top level, without optional chaining.",
      call,
    );
  }
  const statement = declarationOf(call, body);
  if (
    statement !== undefined ||
    (options?.returnedTuple === true && directlyReturned(call, body))
  ) {
    return statement;
  }
  return fail(
    "Call React's `useState` unconditionally in a `const` declaration at the top level of the component or custom hook.",
    call,
  );
}

/** The only positions that can carry an inline ref out to a client expression. */
function refContainer(value: Node): Node | undefined {
  const { at, parent } = useOf(value);
  if (isConditionalExpression(parent) && parent.condition === at) return parent;
  if (isPropertyAssignment(parent) && parent.initializer === at) return parent.parent;
  const jsx = isJsxExpression(parent) ? parent.parent : parent;
  if (isJsxAttribute(jsx)) {
    const opening = jsx.parent.parent;
    return isJsxOpeningElement(opening) ? opening.parent : opening;
  }
  return isJsx(value) && isJsx(jsx) ? jsx : undefined;
}

/** An inline ref must reach a top-level const or return. It never starts the client. */
function inlineRef(call: CallExpression, body: Block): boolean {
  let value: Node = call;
  for (let outer = refContainer(call); outer !== undefined; outer = refContainer(outer)) {
    value = outer;
  }
  if (value === call) return false;
  const { at, parent } = useOf(value);
  return (
    (isReturnStatement(parent) && parent.parent === body) || constantOf(at, body) !== undefined
  );
}

const REF = new Set(['useRef']);

/** Only a direct effect statement or a top-level hook declaration can start a component's client. */
function clientHook(call: CallExpression, body: Block, fail: Fail): Statement | undefined {
  const effect = namesHook(call.expression, STANDALONE_EFFECT);
  if (!effect && !namesHook(call.expression, REF)) return;
  if (!optionalCall(call)) {
    const { at, parent } = useOf(call);
    if (effect && isExpressionStatement(parent) && parent.parent === body) return parent;
    const statement = constantOf(at, body);
    if (statement !== undefined) return statement;
    if (!effect && inlineRef(call, body)) return;
  }
  return fail(
    effect
      ? "Call React's `useEffect` unconditionally at the top level of the component."
      : "Call React's `useRef` unconditionally in a `const` declaration at the top level of the component.",
    call,
  );
}

/** Only state declarations can supply native initial values. Effects and refs also start the client. */
export function checkNativeHooks(
  body: Block,
  fail: Fail,
  options?: HookContext,
): { readonly native: ReadonlySet<VariableStatement>; readonly client: ReadonlySet<Statement> } {
  const native = new Set<VariableStatement>();
  const client = new Set<Statement>();
  const pending: Node[] = [body];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node) || ownsHooks(node, body)) {
      continue;
    }
    if (isCallExpression(node) && nativeCall(node, options, fail)) {
      const statement = stateDeclaration(node, body, options, fail);
      if (statement !== undefined) {
        native.add(statement);
        client.add(statement);
      }
    } else if (isCallExpression(node) && options?.returnedTuple !== true) {
      const statement = clientHook(node, body, fail);
      if (statement !== undefined) client.add(statement);
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return { native, client };
}
