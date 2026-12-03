import {
  type Expression,
  isArrayBindingPattern,
  isBindingElement,
  isExpression,
  isIdentifier,
  isObjectBindingPattern,
  isParameterDeclaration,
  isSourceFile,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { ANY_FIELD } from './framed-pattern-members.ts';
import { selectedValues } from './framed-selected-sources.ts';
import { constantInitializer } from './framed-sources.ts';
import { helperFieldValues, type InstanceHelper } from './write-instance-helper-inputs.ts';
import type { MemberGiven } from './write-members.ts';

/** The written parameter or binding default that can execute this projected call site. */
export function staticDefaultAt(site: Node, owner: Node): Expression | undefined {
  for (let at = site; at !== owner && !isSourceFile(at); at = at.parent) {
    const parent = at.parent;
    if (
      isExpression(at) &&
      (isParameterDeclaration(parent) || isBindingElement(parent)) &&
      parent.initializer === at &&
      inParameters(parent, owner)
    )
      return at;
  }
  return undefined;
}

function inParameters(declaration: Node, owner: Node): boolean {
  let at = declaration;
  while (isBindingElement(at) || isArrayBindingPattern(at) || isObjectBindingPattern(at))
    at = at.parent;
  return isParameterDeclaration(at) && at.parent === owner;
}

interface StaticInput {
  readonly value: Expression;
  readonly frame: InstanceHelper | undefined;
  readonly site: Node | undefined;
}

/** Select the stored member from a descriptor or pattern in the invocation that supplied it. */
export function staticWriteInputs(
  write: MemberGiven,
  frame?: InstanceHelper,
  call?: Node,
): readonly MemberGiven[] {
  const keys = write.keys.map((key) => key ?? ANY_FIELD);
  const inputs = staticInputs({
    value: write.value,
    frame,
    site: write.definedAt ?? write.writtenAt ?? call,
  });
  return inputs.flatMap(({ value, frame: scope, site }) => {
    if (keys.length === 0 || write.rest === true) return [{ ...write, value }];
    return selectedValues(value, keys, site).flatMap((selected) => {
      if (scope === undefined || selected.value === value) {
        return [{ ...write, value: selected.value, keys: selected.keys }];
      }
      return staticInputs({ value: selected.value, frame: scope, site }).map((input) => {
        const retained = input.value;
        return { ...write, value: retained, keys: selected.keys };
      });
    });
  });
}

/** Follow direct forwarded formals in the invocation that supplied each written expression. */
function staticInputs(first: StaticInput): readonly StaticInput[] {
  const pending = [first];
  const found: StaticInput[] = [];
  const seen = new Map<InstanceHelper, Set<Expression>>();
  for (let input = pending.pop(); input !== undefined; input = pending.pop()) {
    const { value, frame } = input;
    const scope = supplyingFrame(value, frame);
    if (scope === undefined) {
      found.push(input);
      continue;
    }
    const values = seen.get(scope) ?? new Set<Expression>();
    if (values.has(value)) continue;
    seen.set(scope, values.add(value));
    expandInput(input, scope, pending, found);
  }
  return found;
}

function expandInput(
  { value, site }: StaticInput,
  scope: InstanceHelper,
  pending: StaticInput[],
  found: StaticInput[],
): void {
  for (const selected of helperFieldValues(value, scope)) {
    if (selected.omitted === true) continue;
    if (selected.setter !== scope.setter) {
      pending.push({ value: selected.value, frame: scope.caller, site: scope.site });
      continue;
    }
    if (selected.value === value) {
      found.push({ value, frame: scope, site });
      continue;
    }
    pending.push({ value: selected.value, frame: scope, site: selected.value });
  }
}

function supplyingFrame(
  value: Expression,
  frame: InstanceHelper | undefined,
): InstanceHelper | undefined {
  if (frame === undefined) return undefined;
  const seen = new Set<Expression>();
  for (let at = unwrapped(value); isIdentifier(at) && !seen.has(at);) {
    seen.add(at);
    const parameter = frameDeclarationOf(at);
    if (parameter !== undefined && isParameterDeclaration(parameter)) {
      for (
        let current: InstanceHelper | undefined = frame;
        current !== undefined;
        current = current.caller
      )
        if (current.fn === parameter.parent) return current;
      return undefined;
    }
    const alias = constantInitializer(at);
    if (alias === undefined) return undefined;
    at = unwrapped(alias);
  }
  return undefined;
}
