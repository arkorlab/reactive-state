import {
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isConditionalExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxExpression,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { unwrapped } from './bounded.ts';
import { namesHook } from './browser-only.ts';
import { bindingsOf } from './component-bindings.ts';

/**
 * The `ref`s a render calls (`boundary-legality-inert.ts`, `boundary-legality-renders.ts`): React
 * calls the function an element's `ref` is as it commits the element, where it is another than the
 * last it was handed. So a `ref` is work of each render, which a plan may not skip, but where its
 * value is told to be kept from a render to the next (`keptValue`): whatever holds a function the
 * component makes — the attribute itself, a constant, a member of an object — it is another at
 * each render.
 */

/** React's hook of a value it keeps whatever it is called with. */
const REFS: ReadonlySet<string> = new Set(['useRef']);

/** React's hooks of a value they keep while the list they are called with second is the same. */
const MEMOS: ReadonlySet<string> = new Set(['useCallback', 'useMemo']);

/** React's hooks of a state and of the function that changes it, which they keep. */
const STATES: ReadonlySet<string> = new Set(['useReducer', 'useState']);

/** The operators whose value is one of their operands'. */
const CHOOSING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/**
 * What else `value` is kept as: none where it is kept by itself; undefined where it is not told to
 * be kept. A value of the call of one of React's hooks is kept by it; with no list of dependencies
 * it is another at each render. What a list holds is not asked: no plan skips a statement that
 * calls such a hook (`inertnessViolations`).
 */
function keptBy(value: Expression): readonly Expression[] | undefined {
  if (value.kind === SyntaxKind.NullKeyword) return [];
  if (isConditionalExpression(value)) return [value.whenTrue, value.whenFalse];
  if (isBinaryExpression(value) && CHOOSING.has(value.operatorToken.kind)) {
    return [value.left, value.right];
  }
  if (!isCallExpression(value)) return undefined;
  const listed = value.arguments.length > 1;
  const kept = namesHook(value.expression, REFS) || (listed && namesHook(value.expression, MEMOS));
  return kept ? [] : undefined;
}

/**
 * What `name`, a binding of `component`'s, is kept as, as `keptBy` answers: kept by itself are an
 * import, a prop — no render of the component's own hands it another — and what React's own hook of
 * a state declares; a constant, as its value is.
 */
function keptBinding(component: Component, name: Identifier): readonly Expression[] | undefined {
  const definition = bindingsOf(component).definitions.get(name);
  if (definition === undefined) return [];
  if (component.props.some((prop) => prop.element === definition)) return [];
  if (!isVariableStatement(definition)) return undefined;
  const { parent } = name;
  if (isVariableDeclaration(parent)) {
    return parent.initializer === undefined ? undefined : [parent.initializer];
  }
  if (!isBindingElement(parent) || !isArrayBindingPattern(parent.parent)) return undefined;
  const declaration = parent.parent.parent;
  const call = isVariableDeclaration(declaration) ? declaration.initializer : undefined;
  const state = call && unwrapped(call);
  const tells = state !== undefined && isCallExpression(state);
  return tells && namesHook(state.expression, STATES) ? [] : undefined;
}

/**
 * Whether `value`, read as `component` renders, is told to be the value of the render before:
 * `null`, `undefined`, an import, a prop, what React's `useRef`, `useState` and `useReducer`
 * answer, what its `useCallback` and `useMemo` do of a list of dependencies, and a choice among
 * such.
 */
function keptValue(component: Component, value: Expression): boolean {
  const { bindingAt } = bindingsOf(component);
  const pending = [value];
  const seen = new Set<Node>();
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const read = unwrapped(each);
    if (seen.has(read)) continue;
    seen.add(read);
    const name = isIdentifier(read) ? bindingAt.get(read) : undefined;
    if (name === undefined && isIdentifier(read) && read.text === 'undefined') continue;
    const kept = name === undefined ? keptBy(read) : keptBinding(component, name);
    if (kept === undefined) return false;
    pending.push(...kept);
  }
  return true;
}

/**
 * Whether `node` is a `ref` attribute React calls again at each render of `component`: of a value
 * not told to be kept (`keptValue`).
 */
export function calledRef(component: Component, node: Node): boolean {
  if (!isJsxAttribute(node) || !isIdentifier(node.name) || node.name.text !== 'ref') return false;
  const { initializer } = node;
  if (initializer === undefined || !isJsxExpression(initializer)) return false;
  const { expression } = initializer;
  return expression !== undefined && !keptValue(component, expression);
}
