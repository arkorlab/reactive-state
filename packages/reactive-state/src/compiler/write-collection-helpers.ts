import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering, parametersOf } from './answers.ts';
import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { functionSources } from './cross-functions.ts';
import { argumentArrayExposed, argumentArrayReached } from './framed-array-exposure.ts';
import { framedWrittenArray } from './framed-array-factories.ts';
import { writtenAsWhole } from './framed-array-identity.ts';
import {
  type FrameBinding,
  frameBindingOf,
  frameDeclarationOf,
  frameMemberName,
} from './framed-bindings.ts';
import { nativeInvokers } from './framed-factory-calls.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedHeldVariable, framedMemberWritesOf } from './framed-member-writes.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';
import { constantInitializer, constantOrigin } from './framed-sources.ts';
import { instanceMethods } from './held-class-methods.ts';
import { definedArgument, metadataArguments, type MetadataSource } from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { sourceKeepsNativeBind } from './native-bind-sight.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { type CallFrame, frameInto } from './write-call-frames.ts';
import { declaringOf, type Keys } from './write-declarations.ts';
import { factoryFieldInputs } from './write-factory-field-values.ts';
import {
  type CapturedInputs,
  capturedInputs,
  type ForwardedInputs,
  forwardedApply,
  forwardedCall,
} from './write-forwarded-inputs.ts';
import { formalArguments } from './write-return-arguments.ts';
import { spreadElements, spreadValues } from './write-spread-elements.ts';
import type { UntracedValue } from './write-untraced-arguments.ts';

export interface CollectionHelper {
  readonly actual: Identifier;
  readonly formal: Identifier;
  readonly fn: Node;
  readonly call: CallExpression;
}

/** Each collection handed whole to a written local helper, in its exact invocation. */
const HELPERS = new WeakMap<CallExpression, readonly CollectionHelper[]>();
const HELPER_FRAMES = new WeakSet<CallFrame>();
const PARAMETER_SLOTS = new WeakMap<ParameterDeclaration, number>();

interface HelperArguments {
  readonly fixed: readonly Expression[];
  readonly given: readonly Expression[];
  readonly unread: readonly Expression[];
  readonly borrowed: boolean;
  readonly unknown: boolean;
  readonly possible: Map<number, readonly Expression[]>;
  /** The default proof cache shares this weakly keyed call record’s lifetime. */
  defaultBindings?: MetadataSource['bindings'];
}
const HELPER_ARGUMENTS = new WeakMap<CallExpression, HelperArguments>();

export function collectionHelpers(call: CallExpression): readonly CollectionHelper[] {
  const found = HELPERS.get(call);
  if (found !== undefined) return found;
  const links = helperLinks(call);
  HELPERS.set(call, links);
  return links;
}

/** Actuals before an unresolved spread keep their positions across the helper boundary. */
function helperArguments(call: CallExpression, forwarded?: ForwardedInputs): HelperArguments {
  let known = HELPER_ARGUMENTS.get(call);
  if (known !== undefined) return known;
  const given = forwarded?.args ?? call.arguments;
  const prefix: ReturnType<typeof framedArgumentPrefix> = given.some((argument) =>
    isSpreadElement(argument),
  )
    ? framedArgumentPrefix(call, given, Infinity)
    : { values: given, unknown: false };
  const fixed =
    prefix.knownLength === undefined ? prefix.values : prefix.values.slice(0, prefix.knownLength);
  known = {
    fixed,
    given,
    unread: forwarded?.possible ?? [],
    borrowed: forwarded !== undefined,
    unknown: prefix.unknown || forwarded?.possible !== undefined,
    possible: new Map(),
  };
  HELPER_ARGUMENTS.set(call, known);
  return known;
}

function helperLinks(call: CallExpression): readonly CollectionHelper[] {
  const invocation = helperInvocation(call);
  if (invocation === undefined) return [];
  const given = helperArguments(call, invocation.forwarded).fixed.map((argument) =>
    unwrapped(argument),
  );
  if (given.every((argument) => !isIdentifier(argument))) return [];
  const links: CollectionHelper[] = [];
  for (const fn of invocation.functions) {
    if (
      !isAnswering(fn) ||
      fn.body === undefined ||
      (!isArrowFunction(fn) && !isGetAccessorDeclaration(fn) && fn.asteriskToken !== undefined)
    )
      continue;
    for (const [slot, formal] of parametersOf(fn).entries()) {
      PARAMETER_SLOTS.set(formal, slot);
      const actual = given[slot];
      if (
        actual !== undefined &&
        isIdentifier(actual) &&
        isIdentifier(formal.name) &&
        formal.dotDotDotToken === undefined
      ) {
        links.push({ actual, formal: formal.name, fn, call });
      }
    }
  }
  return links;
}

/** An ordinary source-owned caller method keeps its own arguments ahead of native wrapper lookup. */
interface HelperInvocation {
  readonly functions: readonly Node[];
  readonly forwarded?: ForwardedInputs;
}

interface BoundHelper {
  readonly functions: readonly Node[];
  readonly captured: CapturedInputs;
}

const BOUND_HELPERS = new WeakMap<CallExpression, BoundHelper | null>();

function helperInvocation(call: CallExpression): HelperInvocation | undefined {
  const callee = unwrapped(call.expression);
  const method = frameMemberName(callee);
  if (
    (method === 'call' || method === 'apply') &&
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee))
  )
    return wrappedHelperInvocation(call, callee.expression, method);
  const bound = boundHelper(callee);
  if (bound !== undefined)
    return {
      functions: bound.functions,
      forwarded: joinedHelperInputs(bound.captured, { args: call.arguments }),
    };
  const target = helperTarget(callee);
  if (
    target === undefined ||
    helperArguments(call).fixed.every((at) => !isIdentifier(unwrapped(at)))
  )
    return undefined;
  return { functions: helperFunctions(target.value, target.keys) };
}

function wrappedHelperInvocation(
  call: CallExpression,
  receiver: Expression,
  method: 'call' | 'apply',
): HelperInvocation | undefined {
  const callee = unwrapped(call.expression);
  const direct = helperTargets(callee);
  if (direct.length > 0) return { functions: direct };
  const reflected = globalPathOf(callee)?.join('.') === 'Reflect.apply';
  const source = reflected ? reflectedHelperTarget(call) : receiver;
  if (source === undefined) return undefined;
  const bound = boundHelper(source);
  const functions = bound?.functions ?? helperTargets(unwrapped(source));
  if (functions.length === 0) return undefined;
  const listSlot = reflected ? 2 : 1;
  const forwarded = method === 'call' ? forwardedCall(call) : forwardedApply(call, listSlot);
  return {
    functions,
    forwarded: bound === undefined ? forwarded : joinedHelperInputs(bound.captured, forwarded),
  };
}

function boundHelper(source: Expression): BoundHelper | undefined {
  const binding = constantOrigin(source) ?? unwrapped(source);
  if (!isCallExpression(binding)) return undefined;
  const known = BOUND_HELPERS.get(binding);
  if (known !== undefined) return known ?? undefined;
  const resolved = boundHelperSource(binding);
  BOUND_HELPERS.set(binding, resolved ?? null);
  return resolved;
}

/** Bind captures are read at their own calls, from the original binder toward the final alias. */
function boundHelperSource(binding: CallExpression): BoundHelper | undefined {
  const bindings = new Set<CallExpression>();
  let target: Expression = binding;
  let at: Expression = binding;
  while (isCallExpression(at)) {
    const next = boundCallOf({ expression: at });
    if (next === undefined || bindings.has(next.binding)) return undefined;
    if (!nativeHelperBinder(next.source)) return undefined;
    bindings.add(next.binding);
    target = unwrapped(next.source);
    at = constantOrigin(target) ?? target;
  }
  const functions = helperTargets(target);
  return functions.length === 0
    ? undefined
    : { functions, captured: capturedInputs([...bindings].toReversed()) };
}

/** A written function-valued member can have its own binder independently of the holder's. */
function nativeHelperBinder(target: Expression): boolean {
  if (!nativeInvokers(target, frameDeclarationOf)) return false;
  const value = constantOrigin(target) ?? unwrapped(target);
  if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) return true;
  const selected = helperTarget(value);
  if (selected === undefined) return false;
  const { value: holder, keys } = selected;
  if (isNewExpression(holder)) return sourceKeepsNativeBind(holder);
  if (!isIdentifier(holder)) return isObjectLiteralExpression(holder);
  const binding = frameDeclarationOf(holder);
  if (binding !== undefined && isClassDeclaration(binding)) return sourceKeepsNativeBind(holder);
  if (binding === undefined || !isVariableDeclaration(binding)) return false;
  const writes = framedMemberWritesOf(holder.getSourceFile(), framedHeldVariable(binding));
  return !writes.some(({ path }) => {
    if (path.length !== keys.length + 1) return false;
    const binder = path.at(-1);
    return (
      binder?.includes('bind') !== false &&
      keys.every((key, index) => key === undefined || path[index]?.includes(key) !== false)
    );
  });
}

function joinedHelperInputs(
  { fixed, possible, uncertain }: CapturedInputs,
  forwarded: ForwardedInputs,
): ForwardedInputs {
  if (!uncertain) return { ...forwarded, args: [...fixed, ...forwarded.args] };
  const later = forwarded.args.flatMap((argument) =>
    isSpreadElement(argument) ? spreadValues(argument.expression) : [argument],
  );
  return { args: fixed, possible: [...possible, ...later, ...(forwarded.possible ?? [])] };
}

function reflectedHelperTarget(call: CallExpression): Expression | undefined {
  const prefix = framedArgumentPrefix(call, call.arguments, 1, false);
  return prefix.unknown ? undefined : prefix.values[0];
}

function helperTargets(callee: Expression): readonly Node[] {
  if (isArrowFunction(callee) || isFunctionExpression(callee)) return [callee];
  const target = helperTarget(callee);
  return target === undefined ? [] : helperFunctions(target.value, target.keys);
}

/** A known freshly constructed holder selects the instance method and its ordinary own shadows. */
function helperFunctions(value: Expression, keys: Keys): readonly Node[] {
  if (keys.length === 1) {
    const holder = framedQuietSource(value, true);
    if (holder !== undefined && isNewExpression(holder)) {
      const methods = instanceMethods(holder);
      if (methods !== undefined) {
        const [key] = keys;
        return key === undefined ? [...methods.values()].flat() : (methods.get(key) ?? []);
      }
    }
  }
  return functionSources(value, keys, keys.length === 0 ? 'possible' : 'ordered').functions;
}

/** Each key in a local helper's holder path keeps its lexical constant selection. */
function helperTarget(
  callee: Expression,
): { readonly value: Expression; readonly keys: Keys } | undefined {
  const keys: (string | undefined)[] = [];
  let value = callee;
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    keys.push(frameMemberName(value));
    value = unwrapped(value.expression);
  }
  if (keys.length === 0 && !isIdentifier(value)) return undefined;
  return localHolder(value) ? { value, keys: keys.toReversed() } : undefined;
}

/** Exclude ambient native members before asking the source callable resolver. */
function localHolder(expression: Expression): boolean {
  let at = unwrapped(expression);
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at) || isNewExpression(at))
    at = unwrapped(at.expression);
  if (!isIdentifier(at)) return isObjectLiteralExpression(at) || isClassExpression(at);
  const declared = declaringOf(at);
  return declared?.own !== undefined || declared?.variable?.initializer !== undefined;
}

/** Each frame keeps the listed actuals at this site, including payloads in other formals. */
export function helperFrame(
  helper: CollectionHelper,
  outer: CallFrame | undefined,
): CallFrame | undefined {
  for (let active = outer; active !== undefined; active = active.outer) {
    if (active.fn === helper.fn && active.call.call === helper.call) return undefined;
  }
  const info = helperArguments(helper.call);
  const frame: CallFrame = {
    fn: helper.fn,
    call: {
      call: helper.call,
      borrowed: info.borrowed,
      ...(info.borrowed && !info.unknown && { given: info.fixed }),
    },
    held: outer?.held ?? (() => []),
    ...(outer !== undefined && { outer }),
  };
  HELPER_FRAMES.add(frame);
  return frame;
}

const FRAME_DEFAULTS = new WeakMap<CallFrame, ReadonlySet<Expression>>();

/** Earlier exact helper inputs let a forwarding formal retain a definitely present value. */
function outerCollectionBindings(outer: CallFrame | undefined): MetadataSource['bindings'] {
  const contexts: CallFrame[] = [];
  for (let frame = outer; frame !== undefined && HELPER_FRAMES.has(frame); frame = frame.outer)
    contexts.push(frame);
  let bindings: MetadataSource['bindings'] = new Map();
  for (const frame of contexts.toReversed()) {
    if (!isAnswering(frame.fn) || !isCallExpression(frame.call.call)) continue;
    const info = helperArguments(frame.call.call);
    if (!info.unknown) bindings = metadataArguments(frame.fn, info.fixed, bindings);
  }
  return bindings;
}

/** Default expressions run only for the argument positions that can be missing in this call. */
export function runsCollectionDefault(
  frame: CallFrame | undefined,
  initializer: Expression,
): boolean {
  if (
    frame === undefined ||
    !HELPER_FRAMES.has(frame) ||
    !isAnswering(frame.fn) ||
    !isCallExpression(frame.call.call)
  )
    return true;
  let defaults = FRAME_DEFAULTS.get(frame);
  if (defaults === undefined) {
    const info = helperArguments(frame.call.call);
    const bindings = metadataArguments(frame.fn, info.fixed, outerCollectionBindings(frame.outer));
    defaults = new Set(
      metadataDefaults(frame.fn, bindings, {
        unknownFrom: info.unknown ? info.fixed.length : undefined,
        provesMembers: collectionArgumentMembers,
      }),
    );
    FRAME_DEFAULTS.set(frame, defaults);
  }
  return defaults.has(initializer);
}

/** A literal assigned to a forwarded formal keeps its members until another use can alter them. */
function collectionArgumentMembers(read: Expression, literal: Expression): boolean {
  if (accessorLiteralArgument(read)) return true;
  const value = unwrapped(read);
  const write = literal.parent;
  if (
    !isIdentifier(value) ||
    !isBinaryExpression(write) ||
    write.right !== literal ||
    write.operatorToken.kind !== SyntaxKind.EqualsToken ||
    !isIdentifier(write.left) ||
    !accessorLiteralArgument(literal)
  )
    return false;
  const binding = frameBindingOf(value)?.binding;
  const call = value.parent;
  return (
    binding !== undefined &&
    write.left.text === value.text &&
    frameBindingOf(write.left)?.binding === binding &&
    isCallExpression(call) &&
    call.arguments.every((arg) => isIdentifier(arg) || accessorLiteralArgument(arg)) &&
    !argumentArrayExposed(value, new Set([binding]), (use) => use === write.left, true)
  );
}

/** Direct named forwarding preserves a quiet array until a use can alter the receiver. */
export function forwardedNativeArray(
  receiver: Expression,
  frames: CallFrame | undefined,
  links: ReadonlyMap<CallFrame, CollectionHelper>,
): boolean {
  let value = receiver;
  for (let each = frames; each !== undefined; each = each.outer) {
    const link = links.get(each);
    if (link === undefined || !quietForwarding(link, value)) return false;
    value = link.actual;
    if (framedWrittenArray(value, true) !== undefined) return true;
  }
  return false;
}

/** Each alias must still denote the linked formal where the helper uses the receiver. */
function quietForwarding(link: CollectionHelper, receiver: Expression): boolean {
  if (
    !isIdentifier(unwrapped(link.call.expression)) ||
    !framedQuietInputs(link.call.arguments, new Set())
  )
    return false;
  const aliases = new Set<FrameBinding>();
  let value = unwrapped(receiver);
  while (isIdentifier(value)) {
    const { binding, keys } = frameBindingOf(value) ?? {};
    if (binding === undefined || keys?.length !== 0 || aliases.has(binding)) return false;
    aliases.add(binding);
    if (binding.name === link.formal)
      return !writtenAsWhole(binding) && !argumentArrayReached(receiver, aliases);
    const initial = constantInitializer(value);
    if (initial === undefined) return false;
    value = unwrapped(initial);
  }
  return false;
}

/** Preserve the uncertain slot's original carriers and any values written past its known prefix. */
function possibleArguments(
  call: CallExpression,
  info: HelperArguments,
  slot: number,
): readonly Expression[] {
  if (!info.unknown) return [];
  let found = info.possible.get(slot);
  if (found === undefined) {
    const sources = new Set<Expression>(info.unread);
    for (const value of nativeArgumentAt(call, info.given, slot)) {
      sources.add(value);
      if (isSpreadElement(value.parent)) {
        for (const element of spreadElements(value)) sources.add(element);
      }
    }
    found = [...sources];
    info.possible.set(slot, found);
  }
  return found;
}

/** Retain every written positional candidate where a collection helper loses its exact frame. */
export function collectionHelperActuals(call: CallExpression): readonly Expression[] {
  const info = helperArguments(call);
  const values = new Set(info.fixed);
  for (const unread of info.unread) values.add(unread);
  for (const input of info.given) {
    if (isSpreadElement(input)) {
      values.add(input.expression);
      for (const element of spreadElements(input.expression)) values.add(element);
    } else values.add(input);
  }
  return [...values];
}

/** Helper defaults run in the callee; an actual expression belongs to its caller. */
function helperFormalValues(
  frame: CallFrame,
  formal: ParameterDeclaration,
): readonly UntracedValue[] | undefined {
  if (
    !HELPER_FRAMES.has(frame) ||
    !isIdentifier(formal.name) ||
    formal.dotDotDotToken !== undefined
  )
    return undefined;
  const slot = PARAMETER_SLOTS.get(formal);
  const { call } = frame.call;
  if (slot === undefined || !isCallExpression(call)) return undefined;
  const info = helperArguments(call);
  const actual = info.fixed[slot];
  const supplied = actual === undefined ? possibleArguments(call, info, slot) : [actual];
  const values = supplied.map((value) => ({ value, frames: frame.outer }));
  const { initializer } = formal;
  if (initializer === undefined) return values;
  info.defaultBindings ??= new Map();
  if (!definedArgument(actual, info.defaultBindings))
    values.push({ value: initializer, frames: frame });
  return values;
}

/** What one formal read stands for in the frame that called its source callable. */
export function framedFormalValues(
  name: Identifier,
  frames: CallFrame,
  elements = false,
): readonly UntracedValue[] {
  const variable = declaringOf(name)?.variable;
  if (variable === undefined || !isParameterDeclaration(variable)) return [];
  const frame = frameInto(frames, variable.parent);
  if (frame === undefined) return [];
  const helper =
    factoryFieldInputs(frame, variable, name, elements) ?? helperFormalValues(frame, variable);
  if (helper !== undefined) return helper;
  const actuals = formalArguments(variable.parent, { name, path: [], elements }, frame.call);
  return actuals.map((actual) => ({ value: actual.value, frames: frame.outer }));
}
