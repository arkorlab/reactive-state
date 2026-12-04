import {
  type Expression,
  type Identifier,
  isIdentifier,
  isParameterDeclaration,
  type Node,
  type ParameterDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { ANY_FIELD } from './framed-pattern-members.ts';
import { selectedValues } from './framed-selected-sources.ts';
import { constantInitializer } from './framed-sources.ts';
import { metadataParameters } from './input-bindings.ts';
import { restElementOf } from './middleware-rest-copies.ts';
import { bindingIdentifiers } from './scope.ts';
import { takenApart } from './write-binding-paths.ts';
import { assignedTo } from './write-declarations.ts';
import { helperFieldValues, type InstanceHelper } from './write-instance-helper-inputs.ts';
import { type MemberGiven, membersGiven } from './write-members.ts';

interface StaticInput {
  readonly value: Expression;
  readonly frame: InstanceHelper | undefined;
  readonly site: Node | undefined;
  readonly keys: readonly string[];
}

interface Formal {
  readonly name: Identifier;
  readonly parameter: ParameterDeclaration;
  readonly scope: InstanceHelper;
}

/** Select stored data in its invocation, carrying binding and descriptor paths to the caller. */
export function staticWriteInputs(
  write: MemberGiven,
  frame?: InstanceHelper,
  call?: Node,
): readonly MemberGiven[] {
  const pending: StaticInput[] = [
    {
      value: write.value,
      frame,
      site: write.definedAt ?? write.writtenAt ?? call,
      keys: write.rest === true ? [] : write.keys.map((key) => key ?? ANY_FIELD),
    },
  ];
  const found: MemberGiven[] = [];
  const seen = new Map<InstanceHelper, Set<Expression>>();
  for (let input = pending.pop(); input !== undefined; input = pending.pop()) {
    const sources = nextInputs(input, seen);
    if (sources !== undefined) {
      pending.push(...sources);
      continue;
    }
    const { value, keys, site } = input;
    if (keys.length === 0) {
      found.push({ ...write, value, keys: write.rest === true ? write.keys : [] });
      continue;
    }
    for (const item of selectedValues(value, keys, site)) {
      if (input.frame === undefined || item.value === value) {
        found.push({ ...write, value: item.value, keys: item.keys });
      } else {
        pending.push({ ...input, value: item.value, keys: item.keys });
      }
    }
  }
  return found;
}

function nextInputs(
  input: StaticInput,
  seen: Map<InstanceHelper, Set<Expression>>,
): readonly StaticInput[] | undefined {
  const formal = supplyingFormal(input.value, input.frame);
  if (formal === undefined) return undefined;
  const values = seen.get(formal.scope) ?? new Set<Expression>();
  if (values.has(input.value)) return [];
  seen.set(formal.scope, values.add(input.value));
  return forwardedInputs(input, formal);
}

function forwardedInputs(input: StaticInput, formal: Formal): readonly StaticInput[] | undefined {
  const { value, keys } = input;
  const { scope, parameter } = formal;
  if (!isIdentifier(parameter.name)) return patternInputs(input, formal);
  const supplied = helperFieldValues(value, scope);
  if (supplied.some((item) => item.value === value && !item.omitted)) return undefined;
  return supplied.flatMap((item) => {
    if (item.omitted === true) return [];
    const local = item.setter === scope.setter;
    return [
      {
        value: item.value,
        keys,
        site: local ? item.value : scope.site,
        frame: local ? scope : scope.caller,
      },
    ];
  });
}

/** A named pattern binding first selects its own path; only reached defaults supply other values. */
function patternInputs(
  { keys }: StaticInput,
  { scope, parameter, name }: Formal,
): readonly StaticInput[] | undefined {
  const slot = metadataParameters(scope.fn).indexOf(parameter);
  if (
    slot === -1 ||
    parameter.dotDotDotToken !== undefined ||
    (scope.inputs.unknownFrom !== undefined && slot >= scope.inputs.unknownFrom) ||
    assignedTo(parameter, name).length > 0 ||
    membersGiven(name).length > 0
  )
    return undefined;
  const binding = bindingIdentifiers(parameter.name).find((id) => id.text === name.text);
  if (binding === undefined || restElementOf(binding) !== undefined) return undefined;
  const path = takenApart(parameter.name, name.text, 'unknown');
  const actual = scope.inputs.given[slot];
  const result: StaticInput[] = [];
  const selected = [...path.keys.map((key) => key ?? ANY_FIELD), ...keys];
  if (actual !== undefined)
    result.push({ value: actual, keys: selected, frame: scope.caller, site: scope.site });
  if (parameter.initializer !== undefined && scope.defaults.includes(parameter.initializer))
    result.push({
      value: parameter.initializer,
      keys: selected,
      frame: scope,
      site: parameter.initializer,
    });
  for (const fallback of path.defaults) {
    if (scope.defaults.includes(fallback.value))
      result.push({
        value: fallback.value,
        keys: [...fallback.keys.map((key) => key ?? ANY_FIELD), ...keys],
        frame: scope,
        site: fallback.value,
      });
  }
  return result;
}

function supplyingFormal(value: Expression, frame: InstanceHelper | undefined): Formal | undefined {
  if (frame === undefined) return undefined;
  const seen = new Set<Expression>();
  for (let at = unwrapped(value); isIdentifier(at) && !seen.has(at);) {
    seen.add(at);
    const parameter = frameDeclarationOf(at);
    if (parameter !== undefined && isParameterDeclaration(parameter)) {
      for (let scope: InstanceHelper | undefined = frame; scope !== undefined; scope = scope.caller)
        if (scope.fn === parameter.parent) return { name: at, parameter, scope };
      return undefined;
    }
    const alias = constantInitializer(at);
    if (alias === undefined) return undefined;
    at = unwrapped(alias);
  }
  return undefined;
}
