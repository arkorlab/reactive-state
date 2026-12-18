import { type Identifier, isIdentifier, type Node, SyntaxKind } from 'typescript/ast';

import type { Component } from './analyze.ts';
import { variableOf } from './binding-identifiers.ts';
import { bindingsOf, type ComponentBindings } from './component-bindings.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import type { Sides } from './sides.ts';
import type { Writes } from './updaters.ts';

/** A source dependency includes the inputs the authority evaluates for the browser. */
type Phase = 'source' | 'browser';

export interface ValueInputs {
  /** Binding declarations and individual arguments evaluated for a hook call. */
  readonly supplied: ReadonlySet<Node>;
  /** Definitions whose results have different dependencies, such as custom hook items. */
  readonly sources?: (binding: Identifier, read?: Node) => readonly Node[] | undefined;
}

interface Reach {
  readonly dependencies: ReadonlySet<Node>;
  readonly opaque: boolean;
}

function rootsOf(region: Node | readonly Node[]): readonly Node[] {
  return 'kind' in region ? [region] : region;
}

/** Whether `node` may observe the scope it stands in as a whole: `this`, `with`, `arguments`. */
export function implicitOwner(node: Node): boolean {
  return (
    node.kind === SyntaxKind.ThisKeyword ||
    node.kind === SyntaxKind.WithStatement ||
    (isIdentifier(node) && node.text === 'arguments' && readsBinding(node))
  );
}

/** The component-level bindings a region needs, including the statements and props that supply them. */
export class ComponentDependencies {
  readonly #cache = { source: new WeakMap<Node, Reach>(), browser: new WeakMap<Node, Reach>() };
  /** What the component's syntax says of its bindings, which a placement of its constants shares. */
  readonly #bindings: ComponentBindings;
  readonly #browserReads: ReadonlySet<Node>;
  /** Runtime uses introduced by emission, at their original slot, site or updater call. */
  readonly #generated = new Map<Node, readonly Node[]>();

  constructor(component: Component, sides: Sides, writes?: Writes) {
    this.#bindings = bindingsOf(component);
    const clientReads = new Set(this.#bindings.localReads);
    for (const reads of sides.browser.values.values())
      for (const read of reads) clientReads.add(read);
    this.#browserReads = clientReads;
    for (const slot of sides.slots) this.#generated.set(slot.unit, []);
    for (const site of sides.sites) {
      this.#generated.set(
        site.element,
        site.sent.map(({ browser }) =>
          browser.kind === 'name' ? browser.name : browser.call.statement,
        ),
      );
    }
    if (writes === undefined) return;
    for (const [call, { update }] of writes.calls) {
      const captures = update.captures.flatMap(({ name }) => {
        const binding = this.#bindings.names.get(name);
        return binding === undefined ? [] : [binding];
      });
      this.#generated.set(call, captures);
    }
  }

  /** Traverse each syntax node and each reachable definition at most once, even for recursive closures. */
  #reach(region: Node | readonly Node[], phase: Phase): Reach {
    const roots = rootsOf(region);
    const root = roots.length === 1 ? roots[0] : undefined;
    const cache = this.#cache[phase];
    const cached = root === undefined ? undefined : cache.get(root);
    if (cached !== undefined) return cached;
    const result = this.#scan(roots, phase);
    if (root !== undefined) cache.set(root, result);
    return result;
  }

  #targetOf(node: Node, phase: Phase): Identifier | undefined {
    if (!isIdentifier(node) || (phase === 'browser' && !this.#browserReads.has(node)))
      return undefined;
    return this.#bindings.bindingAt.get(node);
  }

  /** Placement moves a whole statement. A value depends only on its own declaration,
   * and tracing a client input stops at the value delivered to the browser. */
  #definitionOf(target: Node, inputs?: ValueInputs): Node | undefined {
    if (!isIdentifier(target)) return target;
    const statement = this.#bindings.definitions.get(target);
    if (!inputs) return statement;
    if (inputs.supplied.has(target)) return;
    return variableOf(target) ?? statement;
  }

  #scan(roots: readonly Node[], phase: Phase, inputs?: ValueInputs): Reach {
    const dependencies = new Set<Node>();
    const pending = [...roots];
    const seen = new Set<Node>();
    let opaque = false;
    const follow = (source: Node): void => {
      if (inputs?.supplied.has(source) === true) dependencies.add(source);
      else pending.push(source);
    };
    const include = (target: Node, read?: Node): void => {
      dependencies.add(target);
      const sources = isIdentifier(target) ? inputs?.sources?.(target, read) : undefined;
      if (sources) {
        for (const source of sources) follow(source);
        return;
      }
      const definition = this.#definitionOf(target, inputs);
      if (definition !== undefined) {
        dependencies.add(definition);
        pending.push(definition);
      }
    };
    while (pending.length > 0) {
      const node = pending.pop();
      if (node === undefined || seen.has(node) || isTypeOnly(node)) continue;
      seen.add(node);
      if (this.#bindings.implicit.has(node) || implicitOwner(node)) opaque = true;
      const target = this.#targetOf(node, phase);
      if (target !== undefined) {
        if (inputs) dependencies.add(node);
        include(target, node);
      }
      const generated = this.#generated.get(node);
      if (generated !== undefined) {
        dependencies.add(node);
        for (const input of generated) include(input);
      }
      node.forEachChild((child) => {
        pending.push(child);
      });
    }
    return { dependencies, opaque };
  }

  /** Original defining identifiers, their owning statements or prop elements, and runtime units. */
  dependenciesOf(node: Node | readonly Node[], phase: Phase = 'source'): ReadonlySet<Node> {
    return this.#reach(node, phase).dependencies;
  }

  /** Read sites as well as the declarations they reach, up to the supplied inputs. */
  valueDependenciesOf(region: Node | readonly Node[], inputs: ValueInputs): ReadonlySet<Node> {
    return this.#scan(rootsOf(region), 'browser', inputs).dependencies;
  }

  /** Explicit value uses of one component binding, or of all bindings defined by a statement. */
  readsOf(binding: Node, phase: Phase = 'source'): ReadonlySet<Identifier> {
    const reads = this.#bindings.reads.get(binding) ?? new Set<Identifier>();
    if (phase === 'source') return reads;
    return new Set([...reads].filter((read) => this.#browserReads.has(read)));
  }

  /** Whether code in or reached from the region may observe the original lexical owner implicitly. */
  hasOpaqueScope(node: Node | readonly Node[]): boolean {
    return this.#reach(node, 'source').opaque;
  }
}
