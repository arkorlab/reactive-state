import {
  type CallExpression,
  isArrayBindingPattern,
  isParenthesizedExpression,
  isVariableStatement,
  type Node,
  type VariableStatement,
} from 'typescript/ast';

import { type Component, constantNames, stateNames } from './analyze.ts';
import { moveClientConstants } from './client-constant-placement.ts';
import { inferredQueryType } from './inferred-capture-type.ts';
import { nativeStateCall } from './native-state.ts';
import { referenceOf } from './scope.ts';
import { propPath } from './state-starts.ts';
import { isConstant, pairOf, type ReactState } from './statements.ts';

/** Resolve typeof at the call, after any narrowing. A type query alone never sends the prop. */
function propQueries(call: CallExpression, component: Component): ReadonlyMap<Node, string> {
  const queries = new Map<Node, string>();
  const visit = (node: Node): void => {
    const name = referenceOf(node);
    const entry = name && component.names.get(name.text);
    if (entry?.kind === 'prop') {
      const type = inferredQueryType(node);
      if (type === undefined) {
        component.fail('Give this React state a type the client can name without the prop.', node);
      } else queries.set(node, `(${type})`);
    }
    node.forEachChild(visit);
  };
  const types = call.typeArguments;
  if (types !== undefined) {
    for (const type of types) visit(type);
  }
  return queries;
}

/** A plain React tuple whose sole argument selects a server constant or a static path on it. */
function candidate(statement: VariableStatement, server: ReadonlySet<string>) {
  const [declaration, ...rest] = statement.declarationList.declarations;
  if (
    !declaration ||
    rest.length > 0 ||
    declaration.type ||
    !isArrayBindingPattern(declaration.name)
  )
    return;
  let initializer = declaration.initializer;
  while (initializer && isParenthesizedExpression(initializer))
    initializer = initializer.expression;
  const call = nativeStateCall(initializer);
  // An assertion on the callee can change the tuple type and introduce extra prop reads.
  if (!call || call !== initializer || propPath(call.expression)?.told !== true) return;
  const [input, ...more] = call.arguments;
  if (!input || more.length > 0) return;
  const path = propPath(input);
  if (path?.told !== true || !server.has(path.root)) return;
  const pair = pairOf(declaration.name);
  if (pair === null) return;
  return { root: path.root, tuple: { ...pair, call, input, statement } };
}

/** Only a const left on the server can supply an initial value. */
function serverConstants(component: Component): ReadonlySet<string> {
  const server = new Set<string>();
  for (const statement of component.server) {
    if (!isVariableStatement(statement) || !isConstant(statement)) continue;
    for (const [name] of constantNames(statement)) {
      if (name && component.names.get(name.text)?.kind === 'server') server.add(name.text);
    }
  }
  return server;
}

interface Placement {
  readonly kind: 'initial' | 'client';
  readonly component: Component;
}

/**
 * A direct tuple reads its argument on every render. A server binding there cannot compile
 * as a browser constant. First move what the browser can compute, including display constants
 * beside the selected input. Only the remaining server reads need entries in the states map.
 */
export function nativePlacement(component: Component): Placement | undefined {
  if (component.native.size === 0 || component.server.length === 0) return;
  const server = serverConstants(component);
  if (server.size === 0) return;
  const candidates = component.constants.flatMap((statement) => {
    if (!component.native.has(statement)) return [];
    const found = candidate(statement, server);
    return found ? [found] : [];
  });
  if (candidates.length === 0) return;
  const moved = moveClientConstants(component);
  const placed = moved ?? component;
  const inputs = candidates.filter(({ root }) => placed.names.get(root)?.kind === 'server');
  if (inputs.length === 0) return { kind: 'client', component: placed };

  const names = moved?.names ?? new Map(component.names);
  const states = [...component.states];
  const selected = new Set<VariableStatement>();
  for (const { tuple } of inputs) {
    const state: ReactState = {
      ...tuple,
      kind: 'state',
      api: 'react',
      typeQueries: propQueries(tuple.call, placed),
    };
    selected.add(tuple.statement);
    states.push(state);
    for (const [name, binding] of stateNames(state)) {
      if (name) names.set(name.text, binding);
    }
  }
  states.sort((left, right) => left.statement.pos - right.statement.pos);
  const constants = placed.constants.filter((statement) => !selected.has(statement));
  return { kind: 'initial', component: { ...placed, constants, names, states } };
}
