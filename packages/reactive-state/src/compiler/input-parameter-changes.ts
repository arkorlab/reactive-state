import {
  type Identifier,
  type Node,
  type ParameterDeclaration,
  isCallExpression,
  isIdentifier,
  isNewExpression,
  isSignatureDeclaration,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { metadataCallee } from './input-callees.ts';
import { targetsOf } from './kept-code.ts';
import { includesApplication } from './written-evaluation.ts';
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
    if (isSignatureDeclaration(at)) continue;
    if (writes(at)) return true;
    if ((isCallExpression(at) || isNewExpression(at)) && capturedWrite(parameter, name, writes)) {
      const target = metadataCallee(at.expression);
      if (
        target === undefined ||
        !isAnswering(target) ||
        includesApplication(target) ||
        containsWrite(target, writes)
      )
        return true;
    }
    at.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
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
    if (at !== parameter.parent && isSignatureDeclaration(at)) captured = containsWrite(at, writes);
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
