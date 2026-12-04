import {
  type Identifier,
  type ConstructorDeclaration,
  type Expression,
  type NewExpression,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
  isObjectBindingPattern,
  isArrayBindingPattern,
  isVariableDeclaration,
  isBinaryExpression,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isDecorator,
  isConstructorDeclaration,
  isPrefixUnaryExpression,
  isPropertyDeclaration,
  isTaggedTemplateExpression,
  isTemplateExpression,
  type PropertyDeclaration,
  isIdentifier,
  isNewExpression,
  isSignatureDeclaration,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { originalParameterDefaults } from './framed-mapper-defaults.ts';
import { mapperSlotAbsent, mapperSlotValues, type MapperSlot } from './framed-mapper-slots.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { metadataCallee } from './input-callees.ts';
import { targetsOf } from './kept-code.ts';
import { bindingIdentifiers } from './scope.ts';
import { forEachDecorator, forEachHeaderNode, isDeferredMember } from './statement-call-scopes.ts';
import { evaluatesApplication } from './written-evaluation.ts';
import { writtenBy } from './written.ts';

type ParameterOf = (node: Identifier) => ParameterDeclaration | undefined;
const CAPTURED_WRITES = new WeakMap<ParameterDeclaration, Map<string, boolean>>();

/** A source expression can only rebind a lexical parameter directly or through a closure that writes it. */
export function mayReassignParameter(
  node: Node,
  parameter: ParameterDeclaration,
  name: string,
  resolve: ParameterOf,
): boolean {
  const writes = (at: Node) => writesBinding(at, name, parameter, resolve);
  const pending = [node];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (isSignatureDeclaration(at) || deferredField(at)) {
      appendHeader(at, pending);
      continue;
    }
    if (writes(at)) return true;
    if (
      potentialInvocation(at) &&
      capturedWrite(parameter, name, writes) &&
      canRunWriter(at, writes)
    )
      return true;
    at.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

function appendHeader(node: Node, pending: Node[]): void {
  const collect = (part: Node) => {
    pending.push(part);
  };
  if (isDeferredMember(node)) forEachHeaderNode(node, collect);
  else if (isPropertyDeclaration(node)) {
    forEachDecorator(node.modifiers, collect);
    if (isComputedPropertyName(node.name)) pending.push(node.name.expression);
  }
}

function deferredField(node: Node): node is PropertyDeclaration {
  return (
    isPropertyDeclaration(node) &&
    node.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) !== true
  );
}

/** A resolved source call can leave the parameter intact even when a different closure writes it. */
function canRunWriter(node: Node, writes: (at: Node) => boolean): boolean {
  if (isCallExpression(node) || isNewExpression(node)) {
    const target = metadataCallee(node.expression);
    if (
      target !== undefined &&
      isNewExpression(node) &&
      (isClassDeclaration(target) || isClassExpression(target))
    ) {
      if (target.heritageClauses !== undefined) return true;
      return target.members.some((member) => {
        if (isConstructorDeclaration(member) && constructionDefaultsWrite(node, member, writes))
          return true;
        const field = deferredField(member) ? member.initializer : undefined;
        const executed = isConstructorDeclaration(member) ? member.body : field;
        return executed !== undefined && executesWriter(executed, writes);
      });
    }
    return callableMayWrite(target, writes);
  }
  if (isDecorator(node)) return callableMayWrite(metadataCallee(node.expression), writes);
  if (isTaggedTemplateExpression(node)) return callableMayWrite(metadataCallee(node.tag), writes);
  return true;
}

/** Check only defaults selected by the supplied constructor arguments, including binding patterns. */
function constructionDefaultsWrite(
  call: NewExpression,
  constructor: ConstructorDeclaration,
  writes: (at: Node) => boolean,
): boolean {
  const prefix = framedArgumentPrefix(call, call.arguments ?? [], constructor.parameters.length);
  const mayWrite = (value: Expression) => executesWriter(value, writes);
  return constructor.parameters.some((parameter, index) => {
    const argument = prefix.values[index];
    const slots: MapperSlot[] = argument === undefined ? ['absent'] : mapperSlotValues(argument);
    if (prefix.alternatives !== undefined || (argument === undefined && prefix.unknown))
      slots.push('unknown');
    if (
      parameter.initializer !== undefined &&
      slots.some((slot) => mapperSlotAbsent(slot)) &&
      mayWrite(parameter.initializer)
    )
      return true;
    if (isIdentifier(parameter.name)) return false;
    const holder = argument ?? parameter.initializer;
    if (holder !== undefined && !framedQuietData(holder)) return true;
    return bindingIdentifiers(parameter.name).some((bound) =>
      originalParameterDefaults(bound, parameter, slots).some(({ value }) => mayWrite(value)),
    );
  });
}

/** Reading an object binding can invoke a getter; iterating an array binding can execute its source. */
function readsPattern(node: Node): boolean {
  if (isVariableDeclaration(node))
    return (
      (isArrayBindingPattern(node.name) || isObjectBindingPattern(node.name)) &&
      node.initializer !== undefined &&
      !framedQuietData(node.initializer)
    );
  if (!isBinaryExpression(node) || node.operatorToken.kind !== SyntaxKind.EqualsToken) return false;
  const left = unwrapped(node.left);
  return (
    (isArrayLiteralExpression(left) || isObjectLiteralExpression(left)) &&
    !framedQuietData(node.right)
  );
}

function potentialInvocation(node: Node): boolean {
  return (
    isDecorator(node) ||
    evaluatesApplication(node) ||
    readsPattern(node) ||
    isTemplateExpression(node) ||
    (isPrefixUnaryExpression(node) && node.operator !== SyntaxKind.ExclamationToken)
  );
}

function callableMayWrite(target: Node | undefined, writes: (at: Node) => boolean): boolean {
  return target === undefined || !isAnswering(target) || executesWriter(target, writes);
}

function executesWriter(executed: Node, writes: (at: Node) => boolean): boolean {
  return containsWrite(executed, (at) => writes(at) || potentialInvocation(at));
}

/** An opaque call cannot change this lexical binding unless a nested callable can write it. */
function capturedWrite(
  parameter: ParameterDeclaration,
  name: string,
  writes: (at: Node) => boolean,
): boolean {
  const known = CAPTURED_WRITES.get(parameter) ?? new Map<string, boolean>();
  const found = known.get(name);
  if (found !== undefined) return found;
  const pending: Node[] = [parameter.parent];
  let captured = false;
  for (let at = pending.pop(); at !== undefined && !captured; at = pending.pop()) {
    if (at !== parameter.parent && (isSignatureDeclaration(at) || deferredField(at)))
      captured = containsWrite(at, writes);
    else
      at.forEachChild((child) => {
        pending.push(child);
      });
  }
  known.set(name, captured);
  CAPTURED_WRITES.set(parameter, known);
  return captured;
}

function containsWrite(node: Node, writes: (at: Node) => boolean): boolean {
  const pending = [node];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (writes(at)) return true;
    at.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

function writesBinding(
  node: Node,
  name: string,
  parameter: ParameterDeclaration,
  resolve: ParameterOf,
): boolean {
  if (isCallExpression(node)) return false;
  const written = writtenBy(node);
  return (
    written !== undefined &&
    targetsOf(written).some(
      (target) => isIdentifier(target) && target.text === name && resolve(target) === parameter,
    )
  );
}
