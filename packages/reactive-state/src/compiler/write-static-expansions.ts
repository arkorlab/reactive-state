import type { ClassLikeDeclaration, Expression, Node, ParameterDeclaration } from 'typescript/ast';

import { metadataParameters } from './input-bindings.ts';
import type { InstanceHelper } from './write-instance-helper-inputs.ts';
import { staticWriteInputs } from './write-static-inputs.ts';

type Origins = Map<ParameterDeclaration, Set<Expression | undefined>>;
interface Expansion {
  readonly first: InstanceHelper;
  origins?: Origins;
}

/** Each reachable call keeps the input origins it has already propagated on this receiver. */
export function staticExpansions() {
  const sites = new Map<ClassLikeDeclaration | undefined, Map<Node, Expansion>>();
  return (owner: ClassLikeDeclaration | undefined, site: Node, frame: InstanceHelper): boolean => {
    const calls = sites.get(owner) ?? new Map<Node, Expansion>();
    const previous = calls.get(site);
    if (previous === undefined) {
      sites.set(owner, calls.set(site, { first: frame }));
      return true;
    }
    if (previous.first === frame) return false;
    if (previous.origins === undefined) {
      previous.origins = new Map();
      retainInputs(previous.origins, previous.first);
    }
    return retainInputs(previous.origins, frame);
  };
}

function retainInputs(known: Origins, frame: InstanceHelper): boolean {
  let added = false;
  for (
    let current: InstanceHelper | undefined = frame;
    current !== undefined;
    current = current.caller
  ) {
    for (const [slot, parameter] of metadataParameters(current.fn).entries()) {
      const values = known.get(parameter) ?? new Set<Expression | undefined>();
      const actual = current.inputs.given[slot];
      const size = values.size;
      if (actual === undefined) values.add(undefined);
      else {
        const inputs = staticWriteInputs(
          { value: actual, path: [], keys: [] },
          current.caller,
          current.site,
        );
        for (const input of inputs) values.add(input.value);
      }
      added ||= !known.has(parameter) || values.size !== size;
      known.set(parameter, values);
    }
  }
  return added;
}
