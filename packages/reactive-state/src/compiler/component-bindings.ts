import {
  type Identifier,
  isIdentifier,
  isVariableDeclaration,
  isVariableStatement,
  type VariableDeclaration,
  type Node,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { nearestDeclarationOf } from './nearest-declarations.ts';
import { blockNodes } from './render-flow.ts';
import { bindingIdentifiers, freeReads, isTypeOnly, referenceOf } from './scope.ts';

/**
 * The component and its lexical render scopes, indexed once before its sides are told apart.
 * Only component-wide names have a unique spelling. Edges use the declaring identifier.
 */

const IMPLICIT_OWNER = new Set(['eval', 'part']);

/** The bindings of one component, what defines each, and the reads of each. */
export interface ComponentBindings {
  /** The identifier that declares each top-level name. */
  readonly names: ReadonlyMap<string, Identifier>;
  /** The prop element or the complete body statement that defines a binding; an import has none. */
  readonly definitions: ReadonlyMap<Identifier, Node>;
  /** The binding each free read in the body names. */
  readonly bindingAt: ReadonlyMap<Identifier, Identifier>;
  /** Each read in a type, including a reference to a value erased before execution. */
  readonly typeAt: ReadonlyMap<Identifier, Identifier>;
  /** The full type node resolved at each such read, including the complete selected path. */
  readonly typeReferenceAt: ReadonlyMap<Identifier, Node>;
  /** References in the declarations of a lexical scope, outside the global writer table. */
  readonly storedLocally: ReadonlySet<Identifier>;
  /** The runtime references to those bindings, which stay in the browser. */
  readonly localReads: ReadonlySet<Identifier>;
  /** Explicit value uses of each binding, and of all the bindings a statement or prop defines. */
  readonly reads: ReadonlyMap<Node, ReadonlySet<Identifier>>;
  /** The free reads of `eval` and `part` that name no binding, which make a region opaque. */
  readonly implicit: ReadonlySet<Node>;
}

/** The tables as the reads fill them. */
interface Filling {
  readonly names: ReadonlyMap<string, Identifier>;
  readonly definitions: Map<Identifier, Node>;
  readonly bindingAt: Map<Identifier, Identifier>;
  readonly reads: Map<Node, Set<Identifier>>;
  readonly typeAt: Map<Identifier, Identifier>;
  readonly typeReferenceAt: Map<Identifier, Node>;
  readonly locals: Set<Node>;
  readonly storedLocally: Set<Identifier>;
  readonly localReads: Set<Identifier>;
  readonly scoped: Map<VariableDeclaration, ReadonlyMap<string, Identifier>>;
  readonly implicit: Set<Node>;
}

/**
 * The table of each reading of a component, by the `declaring` set `analyzeComponent` makes once:
 * a placement of its constants (`clientConstantPlacement`, `fieldConstantPlacement`) answers a
 * component of the same declaration, props, body and set, which reads the same table.
 */
const tables = new WeakMap<ReadonlySet<Node>, ComponentBindings>();

/** Imports are leaves. Body bindings are kept with the complete original statement, in source order. */
function enclosingStatement(
  name: Identifier,
  statements: ReadonlySet<Node>,
  component: Component,
): Node | undefined {
  for (let at: Node = name; at !== component.sourceFile; at = at.parent) {
    if (statements.has(at)) return at;
  }
  return undefined;
}

function recordRead(reads: Map<Node, Set<Identifier>>, binding: Node, read: Identifier): void {
  const known = reads.get(binding);
  if (known === undefined) reads.set(binding, new Set([read]));
  else known.add(read);
}

/** Top-level names cannot be shadowed. Sibling local declarations may have the same name. */
function bindingOf(read: Identifier, filling: Filling): Identifier | undefined {
  const top = filling.names.get(read.text);
  if (top !== undefined || filling.scoped.size === 0) return top;
  const declaration = nearestDeclarationOf(read);
  return declaration && isVariableDeclaration(declaration)
    ? filling.scoped.get(declaration)?.get(read.text)
    : undefined;
}

function indexRead(read: Identifier, filling: Filling): void {
  const binding = bindingOf(read, filling);
  if (binding === undefined) {
    if (IMPLICIT_OWNER.has(read.text)) filling.implicit.add(read);
    return;
  }
  filling.bindingAt.set(read, binding);
  recordRead(filling.reads, binding, read);
  const definition = filling.definitions.get(binding);
  if (definition === undefined) return;
  recordRead(filling.reads, definition, read);
  if (filling.locals.has(definition)) filling.localReads.add(read);
}

function indexTypes(node: Node, filling: Filling): void {
  const read = isTypeOnly(node) ? referenceOf(node) : undefined;
  const binding = read && bindingOf(read, filling);
  if (read && binding) {
    filling.typeAt.set(read, binding);
    filling.typeReferenceAt.set(read, node);
  }
  node.forEachChild((child) => {
    indexTypes(child, filling);
  });
}

function indexLocals(node: Node, filling: Filling): void {
  if (!isVariableStatement(node)) return;
  filling.locals.add(node);
  for (const declaration of node.declarationList.declarations) {
    const names = bindingIdentifiers(declaration.name);
    filling.scoped.set(declaration, new Map(names.map((name) => [name.text, name])));
    for (const name of names) filling.definitions.set(name, node);
  }
}

/** A block is already a sequence of expressions and declarations. Scan each once, so a
 * continuation shared by many branches contributes one set of uses in its own scope. */
function indexBody(component: Component, statements: ReadonlySet<Node>, filling: Filling): void {
  const tail = new Set<Node>(component.render?.statements);
  for (const statement of statements) {
    if (tail.has(statement)) continue;
    for (const read of freeReads(statement)) indexRead(read, filling);
  }
  if (!component.render) return;
  const roots = component.render.blocks.toReversed().flatMap((block) => blockNodes(block));
  for (const node of roots) if (!statements.has(node)) indexLocals(node, filling);
  for (const root of roots) {
    for (const read of freeReads(root)) {
      indexRead(read, filling);
      if (filling.locals.has(root)) filling.storedLocally.add(read);
    }
  }
}

function readBindings(component: Component): ComponentBindings {
  const names = new Map<string, Identifier>();
  const definitions = new Map<Identifier, Node>();
  const props = new Map(component.props.map((prop) => [prop.local, prop.element]));
  const statements = new Set<Node>(component.declaration.body?.statements);
  for (const name of component.declaring) {
    if (!isIdentifier(name)) continue;
    names.set(name.text, name);
    const definition = props.get(name) ?? enclosingStatement(name, statements, component);
    if (definition !== undefined) definitions.set(name, definition);
  }
  const filling: Filling = {
    bindingAt: new Map(),
    definitions,
    implicit: new Set(),
    locals: new Set(),
    storedLocally: new Set(),
    localReads: new Set(),
    scoped: new Map(),
    typeAt: new Map(),
    typeReferenceAt: new Map(),
    names,
    reads: new Map(),
  };
  // Scan each statement in its original scopes. A nested parameter, a property name or an erased
  // type is never a read of the like-named component binding. Callback captures are included.
  indexBody(component, statements, filling);
  indexTypes(component.declaration, filling);
  return filling;
}

/** The bindings of `component`, read once of each reading of it, its placements' too. */
export function bindingsOf(component: Component): ComponentBindings {
  const known = tables.get(component.declaring);
  if (known !== undefined) return known;
  const bindings = readBindings(component);
  tables.set(component.declaring, bindings);
  return bindings;
}
