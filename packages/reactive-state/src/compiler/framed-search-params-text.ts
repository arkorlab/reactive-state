import {
  type CallExpression,
  type Expression,
  type Identifier,
  type NewExpression,
  type ObjectLiteralExpression,
  type SpreadAssignment,
  isComputedPropertyName,
  isGetAccessorDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  isParenthesizedTypeNode,
  isPropertyAssignment,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTypeAliasDeclaration,
  isTypeReferenceNode,
  isUnionTypeNode,
  SyntaxKind,
  type Node,
  type TypeNode,
  type TypeReferenceNode,
} from 'typescript/ast';

import { returnedBy } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { selectedError } from './framed-array-selections.ts';
import { arrayError } from './framed-arrays.ts';
import { frameTypeOf, type FrameBinding } from './framed-bindings.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { framedPrimitiveParameterIterable } from './framed-parameter-iterables.ts';
import { framedPatternDefaults } from './framed-pattern-defaults.ts';
import {
  framedChangedRecord,
  framedFormRecord,
  type RecordFields,
} from './framed-record-changes.ts';
import { formInitializer, isForm } from './framed-record-merges.ts';
import { framedRecordOrigin } from './framed-record-origins.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedConsumedArguments } from './framed-text-arguments.ts';
import { localTypeBinding } from './local-type-aliases.ts';
import { qualifiedBuiltinName } from './local-type-builtins.ts';
import { namedMemberTypes } from './local-type-members.ts';
import { localArrayIterationKeys } from './local-type-reading.ts';

/** Native query parameters and headers convert each written entry key and value, or record value. */

const PARAMS = new Set(['Headers', 'URLSearchParams']);

interface RecordField {
  readonly property: ObjectLiteralExpression['properties'][number];
  readonly ancestors: ReadonlySet<Node>;
}

/** A record's entries so far: each name's possible values, its own getters, and unnamed values. */
interface RecordEntries {
  readonly fields: Map<string, readonly Expression[]>;
  readonly getters: Map<string, { readonly literal: Node; readonly values: readonly Expression[] }>;
  readonly unknown: Expression[];
}

/** How a record's fields are read: the records around it, and its spreads no written literal resolves. */
interface FieldReading {
  readonly outer: ReadonlySet<Node>;
  readonly opaque: Set<Expression>;
}

interface ParameterWords {
  readonly error: (value: Expression, keys?: readonly string[]) => boolean;
  readonly typed: (value: Expression) => boolean;
}

interface ParameterReading {
  readonly call: CallExpression | NewExpression;
  readonly input: Expression | undefined;
  readonly words: ParameterWords;
}

/** Only the first argument of a known native constructor contributes parameter words. */
export function framedSearchParamsText(call: NewExpression, words: ParameterWords): boolean {
  if (!framedNativeConstructor(call.expression, PARAMS)) return false;
  return framedSearchParamsInputs(call, call.arguments ?? [], words);
}

/** The consumed input after its caller proves a native parameter construction. */
export function framedSearchParamsInputs(
  call: CallExpression | NewExpression,
  args: readonly Expression[],
  words: ParameterWords,
): boolean {
  const reading = { call, input: args.length === 1 ? args[0] : undefined, words };
  return framedConsumedArguments(call, args, 1).some((value) => {
    return isSpreadElement(value)
      ? selectedError(
          value.expression,
          0,
          {
            error: (each) => parameterInput(each, reading),
            typed: () => false,
          },
          call,
        )
      : parameterInput(value, reading);
  });
}

/** A written record contributes its values; an iterable contributes both fields of each entry. */
function parameterInput(value: Expression, reading: ParameterReading): boolean {
  const { call, words } = reading;
  const record = recordWords(value, reading);
  if (record !== undefined) return record;
  return selectedError(
    value,
    undefined,
    {
      error: (entry, keys = []) => entryWords(entry, keys, call, words),
      typed: (array) => typedEntries(array, words),
    },
    call,
  );
}

/**
 * Literal record aliases retain source values without converting the whole record to text; a record
 * possibly changed since keeps what may still be in it and what was written into it. An opaque
 * spread that may still be there may copy Error-valued fields the code does not show.
 */
function recordWords(
  expression: Expression,
  { call, input, words }: ParameterReading,
): boolean | undefined {
  const origin = framedRecordOrigin(expression, call, true);
  if (origin === undefined) return formWords(expression, call, words);
  if (origin.unchanged && framedPrimitiveParameterIterable(expression, origin.record, call, input))
    return false;
  const opaque = new Set<Expression>();
  const fieldsOf = (record: ObjectLiteralExpression) =>
    recordFields(record, { outer: new Set(), opaque });
  const fields = fieldsOf(origin.record);
  const settled = origin.unchanged
    ? fields
    : framedChangedRecord(expression, fields, call, fieldsOf);
  return fieldValues(settled).some((value) => recordValueWords(value, opaque, call, words));
}

/**
 * A record a native call builds or copies, or a conditional chooses, holds what any value it is made
 * of may; where none is an Error the form is read as no record, and its entries are read on.
 */
function formWords(
  expression: Expression,
  call: CallExpression | NewExpression,
  words: ParameterWords,
): true | undefined {
  const opaque = new Set<Expression>();
  const form = framedFormRecord(expression, call, (record) =>
    recordFields(record, { outer: new Set(), opaque }),
  );
  return form !== undefined &&
    fieldValues(form).some((value) => recordValueWords(value, opaque, call, words))
    ? true
    : undefined;
}

/** A spread of a written native string record contributes only string fields. */
function recordValueWords(
  value: Expression,
  opaque: ReadonlySet<Expression>,
  call: CallExpression | NewExpression,
  words: ParameterWords,
): boolean {
  return (opaque.has(value) && !stringRecord(value)) || converted(value, [], call, words);
}

function stringRecord(value: Expression): boolean {
  const selection = frameTypeOf(value, quietRecordDefaults);
  if (selection === undefined) return false;
  let memberType = selection.type;
  for (const key of selection.keys) {
    const members = namedMemberTypes(memberType, key);
    const member = members?.length === 1 ? members[0] : undefined;
    if (member === undefined) return false;
    memberType = member;
  }
  const written = unparenthesizedType(memberType);
  if (!isTypeReferenceNode(written)) return false;
  const type = unparenthesizedType(localRecordAlias(written) ?? written);
  if (!isTypeReferenceNode(type)) return false;
  const name = type.typeName;
  const builtin = isIdentifier(name)
    ? name.text === 'Record' && localTypeBinding(name) === undefined
    : qualifiedBuiltinName(name) === 'Record';
  const [keys, values] = type.typeArguments ?? [];
  return (
    builtin && keys !== undefined && hasStringKey(keys) && values?.kind === SyntaxKind.StringKeyword
  );
}

/** A binding default can replace the annotated field with independently supplied values. */
function quietRecordDefaults(name: Identifier, binding: FrameBinding): boolean {
  return (
    framedPatternDefaults(name, binding)?.every((value) => {
      const record = unwrapped(value);
      return (
        isObjectLiteralExpression(record) &&
        record.properties.every((field) => {
          return (
            isPropertyAssignment(field) &&
            !isComputedPropertyName(field.name) &&
            framedQuietPrimitive(field.initializer)
          );
        })
      );
    }) === true
  );
}

/** A local nongeneric alias can directly name the same native record type. */
function localRecordAlias(reference: TypeReferenceNode): TypeNode | undefined {
  if (reference.typeArguments !== undefined || !isIdentifier(reference.typeName)) return undefined;
  const alias = localTypeBinding(reference.typeName);
  return alias !== undefined &&
    alias !== null &&
    isTypeAliasDeclaration(alias) &&
    alias.typeParameters === undefined
    ? alias.type
    : undefined;
}

/** A written union covers all strings when one of its members is the string keyword. */
function hasStringKey(written: TypeNode): boolean {
  const type = unparenthesizedType(written);
  return (
    type.kind === SyntaxKind.StringKeyword ||
    (isUnionTypeNode(type) && type.types.some((member) => member.kind === SyntaxKind.StringKeyword))
  );
}

function unparenthesizedType(written: TypeNode): TypeNode {
  let type = written;
  while (isParenthesizedTypeNode(type)) type = type.type;
  return type;
}

/** Whether a spread's source is a native form, or a name that holds one, which `formWords` reads. */
function followedForm(expression: Expression): boolean {
  const value = unwrapped(expression);
  return isIdentifier(value) ? formInitializer(value) !== undefined : isForm(value);
}

/** A spread no written literal and no native form resolves may copy Error-valued fields it hides. */
function opaqueSpread(
  property: SpreadAssignment,
  record: { readonly entries: RecordEntries; readonly opaque: Set<Expression> },
): void {
  record.opaque.add(property.expression);
  record.entries.unknown.push(property.expression);
}

/** Every value a record's fields may hold. */
function fieldValues(fields: RecordFields): readonly Expression[] {
  return [...[...fields.named.values()].flat(), ...fields.unknown];
}

/** Definite later string fields replace earlier record entries, including literal spreads. */
function recordFields(record: ObjectLiteralExpression, reading: FieldReading): RecordFields {
  const pending: RecordField[] = record.properties.toReversed().map((property) => {
    const ancestors = new Set<Node>([...reading.outer, record]);
    return { property, ancestors };
  });
  const entries: RecordEntries = { fields: new Map(), getters: new Map(), unknown: [] };
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const { property, ancestors } = at;
    if (isSpreadAssignment(property)) {
      spreadRecord(property, ancestors, { pending, entries, opaque: reading.opaque });
      continue;
    }
    const values = recordFieldValues(property, entries);
    if (values === undefined) continue;
    const name = writtenArrayKey(property.name);
    if (name === undefined) entries.unknown.push(...values);
    else entries.fields.set(name, values);
  }
  return { named: entries.fields, unknown: entries.unknown };
}

/**
 * A saved literal spread contributes its fields at its copy position: an unchanged one as written,
 * a possibly changed one as it may be there (`framedChangedRecord`). An unresolved or cyclic source
 * is opaque: it stays among the record's values, which no later field replaces.
 */
function spreadRecord(
  property: SpreadAssignment,
  ancestors: ReadonlySet<Node>,
  record: {
    readonly pending: RecordField[];
    readonly entries: RecordEntries;
    readonly opaque: Set<Expression>;
  },
): void {
  const source = framedRecordOrigin(property.expression, property);
  if (source === undefined) {
    const form = framedFormRecord(property.expression, property, (each) => {
      return ancestors.has(each)
        ? { named: new Map(), unknown: [] }
        : recordFields(each, { outer: ancestors, opaque: record.opaque });
    });
    if (form !== undefined) record.entries.unknown.push(...form.unknown);
    if (form === undefined || !followedForm(property.expression)) opaqueSpread(property, record);
    return;
  }
  if (ancestors.has(source.record)) {
    opaqueSpread(property, record);
    return;
  }
  const next = new Set([...ancestors, source.record]);
  if (source.unchanged) {
    for (const child of source.record.properties.toReversed())
      record.pending.push({ property: child, ancestors: next });
    return;
  }
  const fieldsOf = (each: ObjectLiteralExpression) =>
    recordFields(each, { outer: next, opaque: record.opaque });
  const copied = framedChangedRecord(
    property.expression,
    fieldsOf(source.record),
    property,
    fieldsOf,
  );
  for (const [key, values] of copied.named) {
    record.entries.fields.set(key, values);
    record.entries.getters.delete(key);
  }
  record.entries.unknown.push(...copied.unknown);
}

/**
 * What an entry supplies the record's conversion: direct values and shorthand fields their own; a
 * getter, which the native constructor invokes, each value it returns; a setter the getter of its
 * name it pairs with in the same literal, or nothing, alone.
 */
function recordFieldValues(
  property: Exclude<ObjectLiteralExpression['properties'][number], SpreadAssignment>,
  entries: RecordEntries,
): readonly Expression[] | undefined {
  if (prototypeSetter(property)) return undefined;
  const name = writtenArrayKey(property.name);
  const paired = name === undefined ? undefined : entries.getters.get(name);
  if (name !== undefined) entries.getters.delete(name);
  if (isPropertyAssignment(property)) return [property.initializer];
  if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
    return [property.name];
  if (isGetAccessorDeclaration(property)) {
    const values = returnedBy(property);
    if (name !== undefined) entries.getters.set(name, { literal: property.parent, values });
    return values;
  }
  if (!isSetAccessorDeclaration(property)) return undefined;
  if (paired?.literal !== property.parent) return [];
  if (name !== undefined) entries.getters.set(name, paired);
  return paired.values;
}

/**
 * Whether an entry is `__proto__: value` written by name, which sets the literal's prototype and holds
 * no own entry; a computed `['__proto__']` key and a shorthand `__proto__` are own entries.
 */
function prototypeSetter(property: ObjectLiteralExpression['properties'][number]): boolean {
  return (
    isPropertyAssignment(property) &&
    !isComputedPropertyName(property.name) &&
    writtenArrayKey(property.name) === '__proto__'
  );
}

/** Required tuple positions and homogeneous array entries retain their written member paths. */
function typedEntries(value: Expression, words: ParameterWords): boolean {
  const selected = frameTypeOf(value);
  if (selected === undefined) return false;
  const indices = localArrayIterationKeys(selected.type, selected.keys) ?? ['0'];
  return indices.some(
    (index) => words.error(value, [index, '0']) || words.error(value, [index, '1']),
  );
}

/** Entry fields stay selected through literal arrays, aliases and source-visible array writes. */
function entryWords(
  value: Expression,
  keys: readonly string[],
  call: CallExpression | NewExpression,
  words: ParameterWords,
): boolean {
  if (keys.length > 0)
    return (
      converted(value, [...keys, '0'], call, words) || converted(value, [...keys, '1'], call, words)
    );
  return [0, 1].some((index) => {
    return selectedError(
      value,
      index,
      {
        error: (field, selected = []) => converted(field, selected, call, words),
        typed: (entry) => words.error(entry, [String(index)]),
      },
      call,
    );
  });
}

/** Values converted to USVString retain supplied words and the text of any written array elements. */
function converted(
  value: Expression,
  keys: readonly string[],
  call: CallExpression | NewExpression,
  words: ParameterWords,
): boolean {
  return words.error(value, keys) || (keys.length === 0 && arrayError(value, words, call));
}
