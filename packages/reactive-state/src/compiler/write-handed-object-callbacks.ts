import { type Expression, isCallExpression, type ObjectLiteralExpression } from 'typescript/ast';

import { frameDeclarationOf } from './framed-bindings.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';
import { framedCallReturns } from './framed-values.ts';
import { objectMethods, objectMethodValue } from './held-object-methods.ts';
import { methodBodies } from './method-bodies.ts';
import { unknownMethod } from './method-uncertainty.ts';
import type { Callees } from './write-handed-formals.ts';
import { changesReceiver } from './write-handed-natives.ts';

/** A data field may hold a method returned by a factory; methods and accessors use the object method map. */
export function objectCallbackMayWrite(
  receiver: ObjectLiteralExpression,
  name: string,
  callees: Callees,
): boolean {
  const methods = objectMethods(receiver);
  if (unknownMethod(methods, name)) return true;
  const member = methods.get(name);
  if (member === undefined) return false;
  const field = objectMethodValue(member);
  return field === undefined
    ? changesReceiver({ functions: methodBodies(member), unread: false })
    : fieldMayWrite(field, callees);
}

/** Follow the original returned expressions and leave unread factory results uncertain. */
function fieldMayWrite(field: Expression, callees: Callees): boolean {
  const pending = [field];
  const seen = new Set<Expression>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = constantOrigin(next) ?? next;
    if (seen.has(value)) continue;
    seen.add(value);
    if (isCallExpression(value)) {
      const returned = framedCallReturns(value, frameDeclarationOf);
      if (returned === undefined) return true;
      pending.push(...returned);
    } else {
      const sources = framedSourceValues(value);
      if (sources !== undefined) pending.push(...sources);
      else if (changesReceiver(callees.functionsOf(value, []))) return true;
    }
  }
  return false;
}
