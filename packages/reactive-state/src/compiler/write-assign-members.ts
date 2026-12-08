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
  return [...copiedLiteralFields(source)].flatMap(([key, field]) =>
    key === undefined ? [] : field.values.map((value) => ({ target, key, ...value })),
  );
}

/**
 * The sources a native assign copies own fields of that the compile reads nothing of, as a spread
 * of one is read: an imported object, a spread of one in a literal, another call's answer; and the
 * values of the fields a literal gives a computed key, each of which is a single field value (not
 * `unread`) that may sit under any key. A later source that is a literal naming `key` as data, with
 * no spread of its own that could name it first, replaces what an earlier source holds under that
 * key.
 */
export function assignedUnreadSources(
  call: CallExpression,
  key: string | undefined,
): readonly CopiedValue[] {
  const [, ...sources] = assignArguments(call) ?? [];
  const copied = sources.map((source) => copiedLiteralFields(source, assignSource));
  return copied.flatMap((fields, index) => {
    const replaced =
      key !== undefined &&
      copied.slice(index + 1).some((later) => later.has(key) && !later.has(undefined));
    return replaced ? [] : (fields.get(undefined)?.values ?? []);
  });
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
  /** An unread spread supplies an object of possible fields, not a single field value. */
  readonly unread?: true;
}

interface CopiedField {
  readonly values: readonly CopiedValue[];
  readonly getter?: readonly CopiedValue[];
}

type Fields = ReadonlyMap<string | undefined, CopiedField>;
type ReadSource = (value: Expression) => Expression | undefined;

interface Copies {
  readonly active: Set<Node>;
  readonly cached: Map<Node, Fields>;
  readonly read: ReadSource | undefined;
}

/** Literal own data and lexical getter answers retain final own-field and shallow-copy order. */
export function copiedLiteralFields(expression: Expression, read?: ReadSource): Fields {
  return dataMembers(expression, { read, active: new Set(), cached: new Map() });
}

function dataMembers(expression: Expression, copies: Copies): Fields {
  const value = copies.read === undefined ? assignSource(expression) : copies.read(expression);
  const fields = new Map<string | undefined, CopiedField>();
  if (value === undefined || !isObjectLiteralExpression(value) || copies.active.has(value)) {
    if (copies.read !== undefined)
      fields.set(undefined, { values: [{ value: expression, unread: true }] });
    return fields;
  }
  const known = copies.cached.get(value);
  if (known !== undefined) return known;
  copies.active.add(value);
  const unread = new Set<CopiedValue>();
  for (const property of value.properties) copyMember(property, fields, unread, copies);
  if (unread.size > 0) fields.set(undefined, { values: [...unread] });
  copies.active.delete(value);
  copies.cached.set(value, fields);
  return fields;
}

function copyMember(
  property: ObjectLiteralElementLike,
  fields: Map<string | undefined, CopiedField>,
  unread: Set<CopiedValue>,
  copies: Copies,
): void {
  if (isSpreadAssignment(property)) {
    copySpread(dataMembers(property.expression, copies), fields, unread);
    return;
  }
  if (literalPrototype(property)) return;
  const key = memberName(property.name);
  if (key !== undefined) fields.set(key, copiedField(property, fields.get(key)));
  else if (copies.read !== undefined)
    for (const value of copiedField(property, undefined).values) unread.add(value);
}

/** Known spread entries replace their exact keys. Unread entries add possible values. */
function copySpread(
  from: Fields,
  fields: Map<string | undefined, CopiedField>,
  unread: Set<CopiedValue>,
): void {
  for (const [key, field] of from) {
    if (key === undefined) for (const value of field.values) unread.add(value);
    else fields.set(key, { values: field.values });
  }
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
