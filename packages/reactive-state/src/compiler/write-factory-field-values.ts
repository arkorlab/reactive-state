import {
  type Expression,
  type Identifier,
  isIdentifier,
  type ParameterDeclaration,
} from 'typescript/ast';

import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { framedParameterInputs } from './framed-factory-arguments.ts';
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
import { takenApart } from './write-binding-paths.ts';
import type { CallFrame } from './write-call-frames.ts';
import { writtenInputs } from './write-constructor-inputs.ts';
import type { FactoryResult } from './write-instance-receivers.ts';
import type { UntracedValue } from './write-untraced-arguments.ts';

/** Returning invocations from the outermost result back to the factory that evaluated a field. */
export interface FactoryFieldPath {
  readonly factory: FactoryResult;
  readonly inner: FactoryFieldPath | undefined;
}

type FactoryCall = Pick<FactoryResult, 'fn' | 'call' | 'given'>;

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
): readonly UntracedValue[] | undefined {
  const factory = FACTORIES.get(frame);
  if (factory === undefined) return undefined;
  if (factory.given === null) {
    const possible = [...factory.call.arguments];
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
  const exactSlot = inputs.unknownFrom === undefined || slot < inputs.unknownFrom;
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
    framedParameterInputs(factory.call, factory.fn, formal, factory.given) ?? factory.given;
  const result = values.flatMap((value) => selectedInputs(value, path.keys, factory, frame));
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
