import type { Identifier, Node } from 'typescript/ast';

import type { Component } from './analyze.ts';
import { bindingsOf } from './component-bindings.ts';
import { inferredQueryType, typeAtReads } from './inferred-capture-type.ts';
import type { Space } from './scope.ts';
import { propType } from './types.ts';

/** What one side reads of the component's top-level names. */
export interface Reads {
  /** Each name read at run time, at every place it is read, in order. */
  readonly values: ReadonlyMap<string, readonly Identifier[]>;
  /** Each name a type of the side's names. */
  readonly types: ReadonlySet<string>;
  /** Type-only reads do not require a runtime prop. */
  readonly queries?: ReadonlyMap<Node, string>;
  /** Types at the browser boundary after guards on the server, by prop binding. */
  readonly refinements?: ReadonlyMap<Identifier, string>;
}

/** All destructured props may be correlated. A guard on one can refine another, but a prefix
 * that reads no prop leaves them all as declared, without needing a checker snapshot. */
function readsPropInPrefix(component: Component): boolean {
  const last = component.server.at(-1);
  if (last === undefined) return false;
  const { reads } = bindingsOf(component);
  return component.props.some(({ local }) => {
    const first = reads.get(local)?.values().next().value;
    return first !== undefined && first.pos < last.end;
  });
}

function addRead(index: Map<string, Identifier[]>, key: string, read: Identifier): void {
  const reads = index.get(key);
  if (reads) reads.push(read);
  else index.set(key, [read]);
}

/** Reads, as a walk collects them. */
export class Collected implements Reads {
  readonly #typeReads = new Map<string, Identifier[]>();
  readonly values = new Map<string, Identifier[]>();
  readonly types = new Set<string>();
  readonly refinements = new Map<Identifier, string>();
  readonly queries = new Map<Node, string>();

  /** A type query can precede a guard that narrows every runtime use. Preserve its own
   * type at that point. Only queries that still name the binding constrain its new type. */
  #resolveQueries(component: Component, local: Identifier, used: boolean): Identifier[] {
    const retained: Identifier[] = [];
    const references = this.#typeReads.get(local.text);
    if (!references) return retained;
    const { typeAt, typeReferenceAt } = bindingsOf(component);
    for (const read of references) {
      if (typeAt.get(read) !== local) continue;
      const query = typeReferenceAt.get(read);
      const type = query && inferredQueryType(query);
      if (query === undefined || type === undefined) {
        if (!used)
          return component.fail(
            'Give this client declaration a type it can name without the prop.',
            read,
          );
        retained.push(read);
        continue;
      }
      this.queries.set(query, `(${type})`);
      if (!used) this.types.delete(read.text);
    }
    return retained;
  }

  /** Resolve types after collecting every browser use, before considering any placement.
   * A binding that keeps its declaration can also keep its original type queries. */
  finishBrowser(component: Component): void {
    const refine = readsPropInPrefix(component);
    for (const { local, name } of component.props) {
      const reads = this.values.get(local.text);
      if (!reads) {
        this.#resolveQueries(component, local, false);
        continue;
      }
      if (!refine) continue;
      const annotation = propType(component.propsType, name, component);
      let type = typeAtReads(reads, 'refinement', annotation);
      if (type === undefined) continue;
      const retained = this.#resolveQueries(component, local, true);
      if (retained.length > 0)
        type = typeAtReads([...reads, ...retained], 'refinement', annotation);
      if (type !== undefined) this.refinements.set(local, type);
    }
  }

  add(identifier: Identifier, space: Space): void {
    if (space === 'type') {
      addRead(this.#typeReads, identifier.text, identifier);
      this.types.add(identifier.text);
      return;
    }
    addRead(this.values, identifier.text, identifier);
  }
}
