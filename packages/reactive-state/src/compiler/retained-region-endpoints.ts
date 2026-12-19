import { isVariableStatement, type Node, type VariableStatement } from 'typescript/ast';

import type { ComponentDependencies } from './component-dependencies.ts';
import type { Jsx } from './jsx.ts';
import { regionHasToolDirective } from './region-tool-directives.ts';

export interface Endpoint {
  readonly node: Jsx;
  readonly index: number;
  readonly before: number;
  readonly after: number;
}

export interface AdjacentControls {
  readonly hooks: ReadonlySet<VariableStatement>;
  readonly verifyRuntime: () => boolean;
}

function readsRetained(dependencies: ReadonlySet<Node>, retained: ReadonlySet<Node>): boolean {
  for (const dependency of dependencies) {
    if (retained.has(dependency)) return true;
  }
  return false;
}

function onlyHook(
  dependencies: ReadonlySet<Node>,
  hooks: ReadonlySet<VariableStatement>,
): VariableStatement | undefined {
  let hook: VariableStatement | undefined;
  for (const dependency of dependencies) {
    if (!isVariableStatement(dependency) || !hooks.has(dependency)) continue;
    if (hook !== undefined) return undefined;
    hook = dependency;
  }
  return hook;
}

/** Two siblings reading the same hook cannot own it separately. Try one range in their place. */
export function retainedEndpoints(
  endpoints: readonly Endpoint[],
  graph: ComponentDependencies,
  retained: ReadonlySet<Node>,
  adjacent: AdjacentControls | undefined,
): [Endpoint, Endpoint][] {
  const ranges: [Endpoint, Endpoint][] = [];
  let previous: Endpoint | undefined;
  let previousHook: VariableStatement | undefined;
  for (const endpoint of endpoints) {
    const dependencies = graph.dependenciesOf(endpoint.node);
    // Includes the implicit state read at the generated sites.of call.
    if (readsRetained(dependencies, retained)) continue;
    const hook = adjacent === undefined ? undefined : onlyHook(dependencies, adjacent.hooks);
    if (previous !== undefined) {
      if (
        hook !== undefined &&
        hook === previousHook &&
        previous.after === endpoint.before &&
        !regionHasToolDirective([previous.node, endpoint.node]) &&
        adjacent?.verifyRuntime() === true
      ) {
        ranges.push([previous, endpoint]);
        previous = undefined;
        continue;
      }
      ranges.push([previous, previous]);
    }
    previous = endpoint;
    previousHook = hook;
  }
  if (previous !== undefined) ranges.push([previous, previous]);
  return ranges;
}
