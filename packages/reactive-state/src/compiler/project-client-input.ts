/** The inputs the dependency graph proves a selected client owner still needs. */
import {
  isIdentifier,
  isMethodSignatureDeclaration,
  isPropertySignatureDeclaration,
  isQualifiedName,
  isTypeQueryNode,
  type Node,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import type { ClientExtraction, ClientSubtree, PrivateClient } from './client-subtree.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import { type ControlProp, scalarClientProp } from './independent-controls.ts';
import { retainedClientProps } from './jsx-text-props.ts';
import { declaredWithin, isTypeOnly, readsBinding } from './scope.ts';
import type { Sides } from './sides.ts';
import { writeOf } from './write-targets.ts';

type Extraction = ClientExtraction | PrivateClient | undefined;
type Prop = Component['props'][number];
type PropType = ControlProp['type'];

/** The wire fields of this view's existing client reference, and the erased types it still uses. */
export interface RetainedClientProps {
  readonly retained: readonly ControlProp[];
  readonly typeOnly: ReadonlyMap<Node, PropType>;
  readonly states: boolean;
}

/** React-reserved fields and the fields the generated state readers interpret on their argument. */
const RESERVED = new Set([
  '__self',
  '__source',
  'children',
  'instance',
  'key',
  'part',
  'props',
  'reads',
  'ref',
  'sites',
  'slots',
  'states',
  'then',
  'toJSON',
]);

/** Only forward an own, uniquely named, immutable scalar of the original wire representation. */
function scalarProp(component: Component, sides: Sides, prop: Prop): ControlProp | undefined {
  const { name, local } = prop;
  if (
    RESERVED.has(name) ||
    !/^[A-Za-z_]\w*$/u.test(name) ||
    sides.browser.values.get(local.text)?.some((read) => writeOf(read) !== undefined) === true
  )
    return undefined;
  const scalar = scalarClientProp(component, prop);
  return scalar === undefined ? undefined : { ...scalar, key: name };
}

/** Each retained reference to an omitted binding in a type must be a bare query of its value. */
function query(
  node: Node,
  owner: string,
  omitted: ReadonlyMap<string, PropType>,
  queries: Map<Node, PropType>,
): boolean {
  if (!isIdentifier(node) || !readsBinding(node)) return true;
  const { parent, text } = node;
  if (
    ((isPropertySignatureDeclaration(parent) || isMethodSignatureDeclaration(parent)) &&
      parent.name === node) ||
    (isQualifiedName(parent) && parent.right === node)
  )
    return true;
  // Even an erased computed binding name can inspect the owner's signature or its `part` parameter.
  if (text === owner || text === 'part') return false;
  const type = omitted.get(text);
  if (type === undefined) return true;
  if (!isTypeQueryNode(parent) || parent.exprName !== node || parent.typeArguments !== undefined)
    return false;
  queries.set(parent, type);
  return true;
}

/** A removed runtime binding can still name a primitive in a bare `typeof` query. Other type
 * contexts, including a nested parameter of the same name, keep their original lexical environment. */
function typeSubstitutions(
  component: Component,
  roots: readonly Node[],
  omitted: ReadonlyMap<string, PropType>,
): ReadonlyMap<Node, PropType> | undefined {
  const queries = new Map<Node, PropType>();
  const body = component.declaration.body;
  if (body === undefined) return undefined;
  const declared = declaredWithin(body);
  for (const name of omitted.keys()) {
    if (declared.has(name)) return undefined;
  }
  const visit = (node: Node, inType: boolean): boolean => {
    const erased = inType || isTypeOnly(node);
    if (erased && !query(node, component.name, omitted, queries)) return false;
    return node.forEachChild((child) => !visit(child, erased) || undefined) !== true;
  };
  return roots.every((root) => visit(root, false)) ? queries : undefined;
}

/** Inputs already omitted from the old Flight reference cannot count as savings. */
function projectProps(
  component: Component,
  sides: Sides,
  subtree: ClientSubtree,
  cut: {
    readonly roots: readonly Node[];
    readonly dependencies: ReadonlySet<Node>;
    readonly current: ReturnType<typeof retainedClientProps>;
  },
): RetainedClientProps | undefined {
  const { current, dependencies, roots } = cut;
  const wire = new Set(current.values);
  for (const prop of current.types) wire.add(prop);
  const kept = new Set(current.values.filter((prop) => dependencies.has(prop.local)));
  if (
    kept.size === 0 ||
    kept.size === wire.size ||
    component.props.some((prop) => dependencies.has(prop.local) && !kept.has(prop))
  )
    return undefined;
  // A runtime use may disappear only at a position the view actually took over. Compiler-
  // generated inputs, which have no corresponding text replacement, must retain their binding.
  const moved = new Set(subtree.textProps?.flatMap((prop) => prop.reads));
  for (const prop of current.values) {
    if (
      !kept.has(prop) &&
      sides.browser.values.get(prop.local.text)?.some((read) => !moved.has(read)) === true
    )
      return undefined;
  }
  const retained: ControlProp[] = [];
  const omitted = new Map<string, PropType>();
  for (const prop of wire) {
    const scalar = scalarProp(component, sides, prop);
    if (scalar === undefined) return undefined;
    if (kept.has(prop)) retained.push(scalar);
    else if (sides.browser.types.has(scalar.local)) omitted.set(scalar.local, scalar.type);
  }
  const typeOnly = typeSubstitutions(component, roots, omitted);
  return typeOnly === undefined
    ? undefined
    : { retained, states: sides.evaluated.length > 0, typeOnly };
}

/** Original statements and JSX kept on the client, including the closures those statements create. */
function retainedRoots(
  component: Component,
  sides: Sides,
  subtree: ClientSubtree,
): readonly Node[] {
  return [
    ...component.states.map((state) => state.statement),
    ...component.effects,
    ...component.constants.filter((statement) => !sides.dropped.has(statement)),
    ...(subtree.kind === 'element' ? [subtree.element] : subtree.children),
  ];
}

/** Flattening a shared props object can repeat large scalar values across sibling references.
 * Only replace the existing rest copy: its view took at least one complete text prop out of the
 * map, and there are also keys left in it. The printer honors direct input contracts first. */
function copiesProps(component: Component, subtree: ClientSubtree): boolean {
  return (
    subtree.textProps?.some((prop) => prop.viewOnly) === true &&
    subtree.disclosure === undefined &&
    subtree.heading === undefined &&
    subtree.filteredList === undefined &&
    !/@ts-(?:expect-error|ignore)/u.test(component.declaration.getFullText())
  );
}

/** A single existing view owns all its slots and has no generated dynamic-site or custom-hook input. */
function ownsInput(
  component: Component,
  sides: Sides,
  subtree: Extraction,
): subtree is ClientSubtree {
  return (
    (subtree?.kind === 'element' || subtree?.kind === 'siblings') &&
    subtree.input === undefined &&
    sides.sites.length === 0 &&
    sides.slots.length === (subtree.slots?.length ?? 0) &&
    component.states.every((state) => state.kind === 'state')
  );
}

/** Project the input only for a selected synchronous view. The authority's result and the source
 * order of every initializer, handler, hook and descriptor remain available to their original owners. */
export function projectClientInput(
  component: Component,
  sides: Sides,
  subtree: Extraction,
  getGraph: () => ComponentDependencies,
): Extraction {
  if (!ownsInput(component, sides, subtree)) return subtree;
  const current = retainedClientProps(component, sides.browser, subtree.textProps);
  const empty = current.values.length === 0 && current.types.length === 0;
  if (empty && sides.evaluated.length > 0) return subtree;
  if (!empty && !copiesProps(component, subtree)) return subtree;
  const roots = retainedRoots(component, sides, subtree);
  const graph = getGraph();
  if (graph.hasOpaqueScope(roots)) return subtree;
  if (empty && component.props.length === 0) return { ...subtree, input: 'none' };
  const dependencies = graph.dependenciesOf(roots, 'browser');
  if (empty)
    return component.props.some((prop) => dependencies.has(prop.local))
      ? subtree
      : { ...subtree, input: 'none' };
  const projection = projectProps(component, sides, subtree, { current, roots, dependencies });
  return projection === undefined ? subtree : { ...subtree, projection };
}
