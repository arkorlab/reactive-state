import {
  type Identifier,
  type Node,
  type PropertyName,
  type ParameterDeclaration,
  SyntaxKind,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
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
import { metadataCallee } from './input-callees.ts';
import { targetsOf } from './kept-code.ts';
import { evaluatesApplication, includesApplication } from './written-evaluation.ts';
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
      const nameNode = (at as Node & { readonly name?: PropertyName }).name;
      if (nameNode !== undefined && isComputedPropertyName(nameNode))
        pending.push(nameNode.expression);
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
        const body = deferredField(member) ? member.initializer : undefined;
        const executed = isConstructorDeclaration(member) ? member.body : body;
        return (
          executed !== undefined &&
          (includesApplication(executed) || containsWrite(executed, writes))
        );
      });
    }
    return callableMayWrite(target, writes);
  }
  if (isTaggedTemplateExpression(node)) return callableMayWrite(metadataCallee(node.tag), writes);
  return true;
}

function potentialInvocation(node: Node): boolean {
  return (
    evaluatesApplication(node) ||
    isTemplateExpression(node) ||
    (isPrefixUnaryExpression(node) && node.operator !== SyntaxKind.ExclamationToken)
  );
}

function callableMayWrite(target: Node | undefined, writes: (at: Node) => boolean): boolean {
  return (
    target === undefined ||
    !isAnswering(target) ||
    includesApplication(target) ||
    containsWrite(target, writes)
  );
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
