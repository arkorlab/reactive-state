import {
  type CallExpression,
  type Expression,
  type Identifier,
  isCallExpression,
  isIdentifier,
  isParameterDeclaration,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { frameDeclarationOf } from './framed-bindings.ts';
import { framedCallReturns } from './framed-values.ts';

/** Only original call syntax is cached; no caller-dependent or program-native answer is stored. */
const CALLS = new WeakMap<SourceFile, readonly CallExpression[]>();

/** Existing bounded source-factory frames project this same callee's original fixed formal read. */
export function eventParameterInputs(name: Identifier): readonly Expression[] {
  const declared = frameDeclarationOf(name);
  if (declared === undefined || !isParameterDeclaration(declared) || !isIdentifier(declared.name))
    return [];
  const answers: Expression[] = [];
  for (const call of eventSourceCalls(name.getSourceFile())) {
    const values = framedCallReturns(call, frameDeclarationOf, () => [name]);
    if (values === undefined) continue;
    for (const value of values) {
      if (value !== name) answers.push(value);
    }
  }
  return answers;
}

/** A finite original syntax walk retains calls inside runtime class heritage and ordinary bodies. */
export function eventSourceCalls(source: SourceFile): readonly CallExpression[] {
  const existing = CALLS.get(source);
  if (existing !== undefined) return existing;
  const calls: CallExpression[] = [];
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isCallExpression(node)) calls.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  CALLS.set(source, calls);
  return calls;
}
