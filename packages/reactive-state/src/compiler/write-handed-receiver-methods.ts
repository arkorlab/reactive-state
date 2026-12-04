import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isCallExpression,
  isNewExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isStringLiteral,
  isTemplateExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { constantInitializer } from './framed-sources.ts';
import { objectMethods } from './held-object-methods.ts';
import { methodBodies } from './method-bodies.ts';
import { unknownMethod } from './method-uncertainty.ts';
import { TYPED_ARRAY_CONSTRUCTORS } from './native-constructor-ancestors.ts';
import { isListingMethod } from './native-member-values.ts';
import { boundActuals } from './write-handed-bound.ts';
import type { Callees } from './write-handed-formals.ts';
import { changesReceiver } from './write-handed-natives.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';

/** A callback method may be supplied by application code with a writing receiver. */
export function callbackMethodMayWrite(member: Node, name: string, callees: Callees): boolean {
  if (!isExpression(member)) return true;
  const at = unwrapped(member);
  if (!isElementAccessExpression(at) && !isPropertyAccessExpression(at)) return true;
  const seen = new Set<Expression>();
  const pending = [at.expression];
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === undefined) break;
    const receiver = unwrapped(next);
    if (seen.has(receiver)) continue;
    seen.add(receiver);
    if (isIdentifier(receiver)) {
      const inputs = receiverInputs(receiver, name, callees);
      if (inputs === undefined) return true;
      pending.push(...inputs);
    } else if (literalMethodMayWrite(receiver, name, callees)) return true;
  }
  return false;
}

/** A receiver name keeps its inputs only while the chosen member has not been replaced. */
function receiverInputs(
  receiver: Identifier,
  name: string,
  callees: Callees,
): readonly Expression[] | undefined {
  if (prototypesGiven(receiver).length > 0) return undefined;
  const replaced = membersGiven(receiver).some(({ path }) => {
    const [key] = path;
    return key === name || key === undefined || key === '__proto__';
  });
  if (replaced) return undefined;
  const binding = frameDeclarationOf(receiver);
  if (binding !== undefined && isParameterDeclaration(binding)) {
    const actuals = boundActuals(binding, callees);
    if (actuals !== undefined && actuals.length > 0) return actuals;
  }
  const constant = constantInitializer(receiver);
  return constant === undefined ? undefined : [constant];
}

function literalMethodMayWrite(receiver: Expression, name: string, callees: Callees): boolean {
  if (isArrayLiteralExpression(receiver))
    return callees.nativeOpen('Array') || !isListingMethod('Array', name);
  if (
    isStringLiteral(receiver) ||
    isNoSubstitutionTemplateLiteral(receiver) ||
    isTemplateExpression(receiver)
  )
    return callees.nativeOpen('String') || !isListingMethod('String', name);
  if (isCallExpression(receiver) || isNewExpression(receiver)) {
    const path = callees.nativePathOf(receiver.expression);
    return !nativeCallbackReceiver(path, name, isNewExpression(receiver), callees);
  }
  if (!isObjectLiteralExpression(receiver)) return true;
  const methods = objectMethods(receiver);
  const member = methods.get(name);
  return (
    unknownMethod(methods, name) ||
    (member !== undefined && changesReceiver({ functions: methodBodies(member), unread: false }))
  );
}

/** A closed native constructor or its own factory gives an instance with that method. */
function nativeCallbackReceiver(
  path: string | undefined,
  name: string,
  constructed: boolean,
  callees: Callees,
): boolean {
  if (path === undefined) return false;
  const [owner, factory, ...rest] = path.split('.');
  if (owner === undefined || rest.length > 0 || callees.nativeOpen(owner)) return false;
  if (factory !== undefined && (constructed || (factory !== 'from' && factory !== 'of')))
    return false;
  if (owner === 'Array') return isListingMethod(owner, name);
  if (TYPED_ARRAY_CONSTRUCTORS.has(owner))
    return (
      (constructed || factory !== undefined) && name !== 'flatMap' && isListingMethod(owner, name)
    );
  return (
    constructed &&
    factory === undefined &&
    (owner === 'Map' || owner === 'Set') &&
    name === 'forEach'
  );
}
