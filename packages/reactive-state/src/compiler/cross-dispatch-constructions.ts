import {
  type Expression,
  type NewExpression,
  type Node,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isElementAccessExpression,
  isFunctionDeclaration,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { candidatesOf, extendedValues } from './class-candidates.ts';
import { frameMemberName } from './framed-bindings.ts';
import { methodsOf } from './held-methods.ts';
import { isInstanceField } from './kept-code.ts';
import { methodBodies } from './method-bodies.ts';
import { unknownMethod } from './method-uncertainty.ts';

/** Construction runs instance initializers and constructor code along the possible heritage chains. */
export function constructedDispatch(call: NewExpression): readonly Node[] | undefined {
  const choices = candidatesOf(call.expression);
  if (choices.unresolved || choices.values.length === 0) return undefined;
  const pending = [...choices.values];
  const seen = new Set<Node>();
  const found: Node[] = [];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (seen.has(value)) continue;
    seen.add(value);
    if (isFunctionDeclaration(value)) {
      found.push(value);
      continue;
    }
    if (!isClassExpression(value) && !isClassDeclaration(value)) return undefined;
    found.push(
      ...value.members.filter(
        (member) => isConstructorDeclaration(member) || isInstanceField(member),
      ),
    );
    pending.push(...extendedValues(value));
  }
  return found;
}

/** A locally constructed receiver selects its own or inherited method, including instance fields. */
export function constructedMemberDispatch(callee: Expression): readonly Node[] | undefined | null {
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return null;
  const choices = candidatesOf(callee.expression);
  const instances = choices.values.filter((value) => isNewExpression(value));
  if (instances.length === 0) return null;
  const key = frameMemberName(callee);
  if (key === undefined || choices.unresolved || instances.length !== choices.values.length)
    return undefined;
  const found: Node[] = [];
  for (const instance of instances) {
    const methods = methodsOf(instance);
    const method = methods.get(key);
    if (method === undefined || unknownMethod(methods, key)) return undefined;
    found.push(...methodBodies(method));
  }
  return found;
}
