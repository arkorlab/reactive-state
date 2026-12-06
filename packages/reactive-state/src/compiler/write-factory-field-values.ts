import {
  type Expression,
  type CallExpression,
  type Identifier,
  isIdentifier,
  isSpreadElement,
  type ParameterDeclaration,
} from 'typescript/ast';

import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { framedParameterInputs } from './framed-factory-arguments.ts';
import type { FactoryInvocation } from './framed-factory-calls.ts';
import { framedHeldValues, framedOwnMemberValues } from './framed-held-members.ts';
import { ANY_FIELD } from './framed-pattern-members.ts';
import { selectedValues } from './framed-selected-sources.ts';
import {
  boundParameterSources,
  metadataArguments,
  metadataParameters,
  type MetadataSource,
} from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { type LiteralSelection, selected, UNKNOWN_SELECTION } from './input-selections.ts';
import { argumentValues, nativeArgumentAt } from './native-call-arguments.ts';
import { takenApart } from './write-binding-paths.ts';
import type { CallFrame } from './write-call-frames.ts';
import { writtenInputs } from './write-constructor-inputs.ts';
import type { FactoryResult } from './write-instance-receivers.ts';
import { restReturnSelection } from './write-rest-return-paths.ts';
import type { UntracedValue } from './write-untraced-arguments.ts';

/** Returning invocations from the outermost result back to the factory that evaluated a field. */
export interface FactoryFieldPath {
  readonly factory: FactoryResult;
  readonly inner: FactoryFieldPath | undefined;
}

type FactoryCall = FactoryInvocation & Pick<FactoryResult, 'call'>;

const FRAMES = new WeakMap<FactoryFieldPath, CallFrame>();
const FACTORIES = new WeakMap<CallFrame, FactoryCall>();
const BINDINGS = new WeakMap<CallFrame, MetadataSource['bindings']>();
const DEFAULTS = new WeakMap<CallFrame, ReadonlySet<Expression>>();

export function alreadyProjected(
  path: FactoryFieldPath | undefined,
  factory: FactoryResult,
): boolean {
  for (let each = path; each !== undefined; each = each.inner)
    if (each.factory.call === factory.call) return true;
  return false;
}

/** A compound value is evaluated in the original factory, with forwarded inputs in its callers. */
export function factoryFieldFrame(path: FactoryFieldPath | undefined): CallFrame | undefined {
  if (path === undefined) return undefined;
  const known = FRAMES.get(path);
  if (known !== undefined) return known;
  let frame: CallFrame | undefined;
  for (let each: FactoryFieldPath | undefined = path; each !== undefined; each = each.inner) {
    if (each.factory.given !== null) frame = factoryCallFrame(each.factory, frame);
  }
  if (frame !== undefined) FRAMES.set(path, frame);
  return frame;
}

/** A returned value can be observed later, in the lexical inputs of its particular creation. */
export function factoryCallFrame(factory: FactoryCall, outer: CallFrame | undefined): CallFrame {
  const { fn, call, given } = factory;
  const frame = {
    fn,
    call: { call, borrowed: false, ...(given !== null && { given }) },
    held: () => [],
    ...(outer !== undefined && { outer }),
  };
  FACTORIES.set(frame, factory);
  return frame;
}

/** Supplied values belong to the caller. A default runs inside the returning factory. */
export function factoryFieldInputs(
  frame: CallFrame,
  formal: ParameterDeclaration,
  name: Identifier,
  contents = false,
): readonly UntracedValue[] | undefined {
  const factory = FACTORIES.get(frame);
  if (factory === undefined) return undefined;
  if (formal.dotDotDotToken !== undefined && isIdentifier(formal.name)) {
    if (!contents) return [];
    if (factory.given !== null) {
      const slot = metadataParameters(factory.fn).indexOf(formal);
      return restContents(factory.call, factory.given, slot).map((value) =>
        factoryValue(value, factory, frame),
      );
    }
  }
  if (factory.given === null) {
    const possible = possibleFactoryArguments(factory);
    if (formal.initializer !== undefined) possible.push(formal.initializer);
    for (const each of takenApart(formal.name, name.text).defaults) possible.push(each.value);
    return possible.map((value) => factoryValue(value, factory, frame));
  }
  if (!isIdentifier(formal.name)) return patternInputs(frame, factory, formal, name);
  const values = framedParameterInputs(factory.call, factory.fn, formal, factory.given);
  return values?.map((value) => {
    const frames = value === formal.initializer ? frame : frame.outer;
    return { value, frames };
  });
}

/** An unread wrapper still captures its possible bound arguments as well as its invocation arguments. */
function possibleFactoryArguments({ call, bindings }: FactoryCall): Expression[] {
  const possible = [...argumentValues(call.arguments)];
  if (bindings === undefined) return possible;
  for (const binding of bindings) {
    const first = binding.arguments[0];
    const tail =
      first !== undefined && isSpreadElement(first)
        ? binding.arguments
        : binding.arguments.slice(1);
    possible.push(...argumentValues(tail));
  }
  return possible;
}

/** An unresolved spread can fill the remaining fixed positions, leaving every later argument for rest. */
function restContents(
  call: CallExpression,
  given: readonly Expression[],
  slot: number,
): readonly Expression[] {
  const inputs = writtenInputs(call, given);
  const tail = inputs.given.slice(slot).filter((value) => value !== undefined);
  if (inputs.unknownFrom === undefined) return tail;
  const possible = new Set(tail);
  let known = inputs.unknownFrom;
  for (const argument of given) {
    if (known > 0) {
      const part = writtenInputs(call, [argument]);
      if (part.unknownFrom === undefined && part.given.length <= known) {
        known -= part.given.length;
        continue;
      }
      known = 0;
    }
    possible.add(isSpreadElement(argument) ? argument.expression : argument);
  }
  return [...possible];
}

/** Build argument bindings only when a destructuring pattern needs its enclosing invocations. */
function bindingsAt(frame: CallFrame): MetadataSource['bindings'] {
  const pending: CallFrame[] = [];
  let outer: CallFrame | undefined = frame;
  while (outer !== undefined && !BINDINGS.has(outer)) {
    pending.push(outer);
    outer = outer.outer;
  }
  let bindings: MetadataSource['bindings'] =
    (outer === undefined ? undefined : BINDINGS.get(outer)) ?? new Map();
  for (const each of pending.toReversed()) {
    const factory = FACTORIES.get(each);
    if (factory === undefined || factory.given === null) continue;
    bindings = metadataArguments(
      factory.fn,
      writtenInputs(factory.call, factory.given).given,
      bindings,
    );
    BINDINGS.set(each, bindings);
  }
  return bindings;
}

/** A pattern can read a caller member or a binding default evaluated in the returning invocation. */
function patternInputs(
  frame: CallFrame,
  factory: FactoryCall,
  formal: ParameterDeclaration,
  name: Identifier,
): readonly UntracedValue[] | undefined {
  if (factory.given === null) return undefined;
  const bindings = bindingsAt(frame);
  const inputs = writtenInputs(factory.call, factory.given);
  const slot = metadataParameters(factory.fn).indexOf(formal);
  const rest =
    inputs.unknownFrom === undefined || formal.dotDotDotToken === undefined
      ? undefined
      : restReturnSelection(formal, name, [], { selected: [] });
  const exactSlot =
    inputs.unknownFrom === undefined || slot + (rest?.argumentOffset ?? 0) < inputs.unknownFrom;
  const exact = exactSlot
    ? boundParameterSources(name, formal, { value: name, bindings }, factoryMembers(factory))
    : undefined;
  if (exact?.present !== true && exact?.sources !== undefined)
    return exact.sources.map(({ value }) => factoryValue(value, factory, frame));
  const defaults =
    DEFAULTS.get(frame) ??
    new Set(
      metadataDefaults(factory.fn, bindings, {
        unknownFrom: inputs.unknownFrom,
        provesMembers: (read, literal) => read === literal || accessorLiteralArgument(read),
      }),
    );
  DEFAULTS.set(frame, defaults);
  const path = takenApart(formal.name, name.text, 'unknown');
  const values =
    rest === undefined || rest.opaque
      ? (framedParameterInputs(factory.call, factory.fn, formal, factory.given) ?? factory.given)
      : nativeArgumentAt(factory.call, factory.given, slot + rest.argumentOffset);
  const result = values.flatMap((value) =>
    selectedInputs(value, rest?.path ?? path.keys, factory, frame),
  );
  for (const fallback of path.defaults)
    if (defaults.has(fallback.value))
      result.push(...selectedInputs(fallback.value, fallback.keys, factory, frame));
  return result;
}

/** A literal can contain a saved holder whose members change before this invocation. */
function factoryMembers({ call }: FactoryCall): typeof selected {
  let owners: { name: Identifier; path: string[] }[] = [];
  let previous: Expression | undefined;
  return (value, key): LiteralSelection => {
    if (value === undefined || key === undefined) return selected(value, key);
    if (value !== previous) owners = [];
    const read = unwrapped(value);
    if (isIdentifier(read)) owners.push({ name: read, path: [] });
    let result = selected(value, key);
    for (const owner of owners) {
      owner.path.push(key);
      const held = framedOwnMemberValues(owner.name, owner.path, call);
      if (held === undefined) return UNKNOWN_SELECTION;
      if (held.held.length === 0) continue;
      const [one] = held.held;
      if (one === undefined || held.initial !== undefined || held.held.length !== 1)
        return UNKNOWN_SELECTION;
      let replacement: LiteralSelection = { value: one.value, unknown: false };
      for (const part of one.keys) {
        replacement = selected(replacement.value, part);
        if (replacement.unknown) return replacement;
      }
      result = replacement;
    }
    previous = result.value;
    return result;
  };
}

function selectedInputs(
  value: Expression,
  keys: readonly (string | undefined)[],
  factory: FactoryCall,
  frame: CallFrame,
): UntracedValue[] {
  const path = keys.map((key) => key ?? ANY_FIELD);
  const name = unwrapped(value);
  const held =
    isIdentifier(name) && keys.length > 0 && !keys.includes(undefined)
      ? framedHeldValues(name, path, factory.call)
      : undefined;
  const alternatives =
    held === undefined || held.held.length === 0
      ? [{ value, keys: path }]
      : [...(held.initial === undefined ? [] : [held.initial]), ...held.held];
  const sources = alternatives.flatMap((entry) =>
    selectedValues(entry.value, entry.keys, factory.call),
  );
  return sources.map((entry) => factoryValue(entry.value, factory, frame));
}

function factoryValue(value: Expression, { fn }: FactoryCall, frame: CallFrame): UntracedValue {
  return { value, frames: fn.pos <= value.pos && value.end <= fn.end ? frame : frame.outer };
}
