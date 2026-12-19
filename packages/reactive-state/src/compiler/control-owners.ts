/** Assign each browser statement and authorized input to the client root that reaches it. */
import type {
  Identifier,
  JsxElement,
  JsxSelfClosingElement,
  Node,
  VariableStatement,
} from 'typescript/ast';

import type { ComponentDependencies } from './component-dependencies.ts';
import type { ControlProp, IndependentControls } from './independent-controls.ts';

type Element = JsxElement | JsxSelfClosingElement;

interface Owner {
  readonly element: Element;
  readonly statements: VariableStatement[];
  readonly props: ControlProp[];
}

/** A browser binding may move only if a single control reaches it. */
function ownersOf(
  controls: readonly Owner[],
  sources: ReadonlySet<Node>,
  graph: ComponentDependencies,
): ReadonlyMap<Node, Owner> | undefined {
  const owners = new Map<Node, Owner>();
  for (const owner of controls) {
    for (const source of graph.dependenciesOf(owner.element, 'browser')) {
      if (!sources.has(source)) continue;
      if (owners.has(source)) return undefined;
      owners.set(source, owner);
    }
  }
  return owners;
}

/** Partition the admitted declarations in source order and assign the scalar props they need. */
export function partition(
  locals: {
    readonly statements: readonly VariableStatement[];
    readonly hooks: ReadonlySet<VariableStatement>;
  },
  elements: readonly Element[],
  props: ReadonlyMap<Identifier, Omit<ControlProp, 'key'>>,
  inputs: {
    readonly reactive: ReadonlySet<VariableStatement>;
    readonly sources: ReadonlySet<Node>;
    readonly getGraph: () => ComponentDependencies;
  },
): IndependentControls | undefined {
  const controls: Owner[] = elements.map((element) => ({ element, props: [], statements: [] }));
  const owners = ownersOf(controls, inputs.sources, inputs.getGraph());
  if (owners === undefined) return undefined;
  const withHook = new Set<Owner>();
  for (const statement of locals.statements) {
    const owner = owners.get(statement);
    if (owner === undefined) return undefined;
    owner.statements.push(statement);
    if (locals.hooks.has(statement)) withHook.add(owner);
  }
  if (withHook.size !== controls.length) return undefined;
  // Browser-local framework hooks keep zero inputs; only native owners can project a prop.
  const frameworkOwners = new Set([...inputs.reactive].map((statement) => owners.get(statement)));
  for (const [binding, prop] of props) {
    const owner = owners.get(binding);
    if (owner === undefined || frameworkOwners.has(owner)) return undefined;
    owner.props.push({ ...prop, key: `p${String(owner.props.length)}` });
  }
  return { kind: 'independent', controls };
}
