import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isConstructorDeclaration,
  isIdentifier,
  isNewExpression,
  isTemplateExpression,
  type NewExpression,
  type Node,
  type ParameterDeclaration,
  type TaggedTemplateExpression,
} from 'typescript/ast';

import { isAnswering, parametersOf } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { borrowedCallsOf } from './cross-calls.ts';
import { constructedMemberDispatch } from './cross-dispatch-constructions.ts';
import { containedFunctionSources } from './cross-functions.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';
import { unfoldCallArguments } from './framed-template-argument-spreads.ts';
import { framedCallReturns } from './framed-values.ts';
import { methodsOf } from './held-methods.ts';
import { methodBodies } from './method-bodies.ts';
import type { Given } from './write-declarations.ts';
import { readsArguments } from './write-handed-formals.ts';
import { referencesOf } from './write-handed-references.ts';

interface InputUses {
  readonly positions: Set<number>;
  tail: number;
}

type FactoryFunctions = (value: Given) => readonly Node[] | undefined;

/** Callback values in runtime argument positions read by at least one possible helper or constructor. */
export function dispatchArgumentFunctions(
  call: CallExpression | NewExpression,
  targets: readonly Node[],
  factoryFunctions: FactoryFunctions,
): readonly Node[] | undefined {
  const uses = usedPositions(targets);
  if (uses.tail === Infinity && uses.positions.size === 0) return [];
  const expanded = unfoldCallArguments(call.arguments, call.getSourceFile());
  const values = expanded.resolved
    ? [...expanded.slots].flatMap(([index, options]) =>
        index >= uses.tail || uses.positions.has(index) ? options : [],
      )
    : usedPrefix(call, uses);
  return values === undefined
    ? undefined
    : callbackFunctions(values, factoryFunctions, explicitReceivers(call));
}

/** The receivers a native `call` or `apply` names; the callee runs on them, which `forwardedSteps` follows. */
function explicitReceivers(call: CallExpression | NewExpression): ReadonlySet<Expression> {
  const borrowed = isCallExpression(call) ? borrowedCallsOf(call) : [];
  return new Set(borrowed.map((entry) => entry.receiver));
}

/** A template tag may call any callable among its substitutions, whatever formals it names. */
export function substitutionFunctions(
  tag: TaggedTemplateExpression,
  factoryFunctions: FactoryFunctions,
): readonly Node[] | undefined {
  if (!isTemplateExpression(tag.template)) return [];
  const values = tag.template.templateSpans.map((span) => span.expression);
  return callbackFunctions(values, factoryFunctions);
}

/** An unknown spread only obscures inputs that can still reach a read formal. */
function usedPrefix(
  call: CallExpression | NewExpression,
  uses: InputUses,
): Expression[] | undefined {
  if (uses.tail !== Infinity) return undefined;
  const limit = Math.max(...uses.positions) + 1;
  const prefix = framedArgumentPrefix(call, call.arguments ?? [], limit);
  const values: Expression[] = [];
  for (const index of uses.positions) {
    if (prefix.unknown && (index >= prefix.values.length || prefix.alternatives !== undefined))
      return undefined;
    const value = prefix.values[index];
    if (value !== undefined) values.push(value);
  }
  return values;
}

/** A rest formal covers its entire suffix; an arguments read or an unknown target can use any slot. */
function usedPositions(targets: readonly Node[]): InputUses {
  const uses: InputUses = { positions: new Set(), tail: targets.length === 0 ? 0 : Infinity };
  for (const fn of targets) {
    if ((!isAnswering(fn) && !isConstructorDeclaration(fn)) || readsArguments(fn)) {
      uses.tail = 0;
      break;
    }
    const formals = isConstructorDeclaration(fn) ? fn.parameters : parametersOf(fn);
    recordFormals(fn, formals, uses);
  }
  return uses;
}

/** A named formal contributes its runtime slot; a rest binding contributes all remaining slots. */
function recordFormals(fn: Node, formals: readonly ParameterDeclaration[], uses: InputUses): void {
  for (const [index, formal] of formals.entries()) {
    if (!formalRead(formal, fn)) continue;
    if (formal.dotDotDotToken === undefined) uses.positions.add(index);
    else uses.tail = Math.min(uses.tail, index);
  }
}

/** Pattern initializers may consume their input even when no bound name is later read. */
function formalRead(formal: ParameterDeclaration, fn: Node): boolean {
  return (
    !isIdentifier(formal.name) ||
    referencesOf({ declaration: formal, name: formal.name, scope: fn }).length > 0
  );
}

/**
 * A reachable local factory contributes the callable it returns, as well as functions stored in data,
 * and a member of a constructed instance the method it selects, or an unresolved answer; an instance
 * itself contributes every method of its class.
 */
function callbackFunctions(
  values: Expression[],
  factoryFunctions: FactoryFunctions,
  receivers: ReadonlySet<Expression> = new Set(),
): readonly Node[] | undefined {
  const found = new Set<Node>();
  const seen = new Set<Expression>();
  for (let next = values.pop(); next !== undefined; next = values.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    const handed = containedFunctionSources(next);
    if (handed.imports.length > 0) return undefined;
    for (const fn of handed.functions) found.add(fn);
    const value = constantOrigin(next) ?? unwrapped(next);
    if (!memberMethods(value, found)) return undefined;
    if (!receivers.has(next)) instanceMethods(value, found);
    const sources = isCallExpression(value)
      ? factoryCallbacks(value, found, factoryFunctions)
      : (framedSourceValues(value) ?? []);
    if (sources === undefined) return undefined;
    values.push(...sources);
  }
  return [...found];
}

/** The methods a member of a constructed instance selects, added to `found`; false where they are unknown. */
function memberMethods(value: Expression, found: Set<Node>): boolean {
  const method = constructedMemberDispatch(value, {});
  if (method === undefined) return false;
  if (method === null) return true;
  for (const step of method) found.add(step.node);
  return true;
}

/** A constructed instance handed on may have any of its methods called by what reads it. */
function instanceMethods(value: Expression, found: Set<Node>): void {
  if (!isNewExpression(value)) return;
  for (const method of methodsOf(value).values())
    for (const body of methodBodies(method)) found.add(body);
}

/** A synchronous source factory keeps its argument frame; unresolved sources use the installed callable proof. */
function factoryCallbacks(
  call: CallExpression,
  found: Set<Node>,
  factoryFunctions: FactoryFunctions,
): readonly Expression[] | undefined {
  const returned = framedCallReturns(call, frameDeclarationOf);
  if (returned !== undefined) return returned;
  const targets = factoryFunctions({ value: call, keys: [] });
  if (targets === undefined) return undefined;
  for (const fn of targets) found.add(fn);
  return [];
}
