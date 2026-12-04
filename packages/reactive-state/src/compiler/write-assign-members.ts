import {
  type CallExpression,
  type Expression,
  isIdentifier,
  isGetAccessorDeclaration,
  isSetAccessorDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type ObjectLiteralElementLike,
} from 'typescript/ast';

import { returnedBy } from './answers.ts';
import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { declaringOf, memberName } from './write-declarations.ts';

/** Native assignment copies own literal data and getter-returned values into its explicit target. */

const ASSIGN = new Set(['Object.assign']);

interface CopiedMember {
  readonly target: Expression;
  readonly key: string;
  readonly value: Expression;
  readonly returned?: true;
}

/** Fixed native argument frames retain their original receiver and source AST nodes. */
export function assignArguments(call: CallExpression): readonly Expression[] | undefined {
  const native = framedNativeArguments(call, ASSIGN);
  if (native !== undefined && !native.constructed && native.args !== undefined)
    return argumentPrefix(call, native.args);
  const bound = boundCallOf(call);
  if (bound === undefined || !framedNativeConstructor(bound.source, ASSIGN)) return undefined;
  const captured = argumentPrefix(bound.binding, bound.binding.arguments);
  const supplied = argumentPrefix(call, call.arguments);
  return captured === undefined || supplied === undefined
    ? undefined
    : [...captured.slice(1), ...supplied];
}

/** Unknown spread positions establish no new explicit assignment target. */
function argumentPrefix(
  call: CallExpression,
  given: readonly Expression[],
): readonly Expression[] | undefined {
  const prefix = framedArgumentPrefix(call, given, Infinity);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values;
}

/** Separate native sources remain possible writes; one literal's final own field wins. */
export function assignedCopyMembers(call: CallExpression): readonly CopiedMember[] {
  const [target, ...sources] = assignArguments(call) ?? [];
  if (target === undefined) return [];
  return sources.flatMap((source) => assignedSourceMembers(target, source));
}

/** A single source's own fields are copied before advancing to the next source. */
export function assignedSourceMembers(
  target: Expression,
  source: Expression,
): readonly CopiedMember[] {
  return [...dataMembers(source, new Set())].flatMap(([key, field]) =>
    field.values.map((value) => ({ target, key, ...value })),
  );
}

/** Whole constant aliases retain original literal syntax without evaluating application code. */
export function assignSource(value: Expression): Expression {
  let current = unwrapped(value);
  const seen = new Set<Node>();
  while (isIdentifier(current) && !seen.has(current)) {
    seen.add(current);
    const variable = declaringOf(current)?.variable;
    if (
      variable === undefined ||
      !isVariableDeclaration(variable) ||
      !isIdentifier(variable.name) ||
      !isVariableDeclarationList(variable.parent) ||
      variable.initializer === undefined ||
      !/^const\b/u.test(variable.parent.getText(variable.getSourceFile()))
    )
      break;
    current = unwrapped(variable.initializer);
  }
  return current;
}

interface CopiedValue {
  readonly value: Expression;
  readonly returned?: true;
}

interface CopiedField {
  readonly values: readonly CopiedValue[];
  readonly getter?: readonly CopiedValue[];
}

/** Literal own data and lexical getter answers retain final own-field and shallow-copy order. */
function dataMembers(expression: Expression, seen: Set<Node>): ReadonlyMap<string, CopiedField> {
  const value = assignSource(expression);
  const fields = new Map<string, CopiedField>();
  if (!isObjectLiteralExpression(value) || seen.has(value)) return fields;
  const following = new Set([...seen, value]);
  for (const property of value.properties) {
    if (isSpreadAssignment(property)) {
      for (const [key, field] of dataMembers(property.expression, following))
        fields.set(key, { values: field.values });
      continue;
    }
    if (literalPrototype(property)) continue;
    const key = memberName(property.name);
    if (key !== undefined) fields.set(key, copiedField(property, fields.get(key)));
  }
  return fields;
}

/** An accessor pair keeps its getter; data, methods and spread copies replace that pairing state. */
function copiedField(
  property: ObjectLiteralElementLike,
  previous: CopiedField | undefined,
): CopiedField {
  if (isGetAccessorDeclaration(property)) {
    const values = returnedBy(property).map((value) => ({ value, returned: true as const }));
    return { values, getter: values };
  }
  if (isSetAccessorDeclaration(property)) {
    const getter = previous?.getter ?? [];
    return { values: getter, getter };
  }
  let value: Expression | undefined;
  if (isPropertyAssignment(property)) value = property.initializer;
  else if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
    value = property.name;
  return { values: value === undefined ? [] : [{ value }] };
}

/** The literal prototype test as a boolean, preserving the other property-assignment variants. */
function literalPrototype(property: Node): boolean {
  return isPrototypeEntry(property);
}
