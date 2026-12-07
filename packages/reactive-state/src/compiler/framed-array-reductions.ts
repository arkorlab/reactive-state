import {
  type CallExpression,
  type ArrowFunction,
  type FunctionExpression,
  type FunctionDeclaration,
  type Expression,
  type ParameterDeclaration,
  isArrayLiteralExpression,
  isArrowFunction,
  isElementAccessExpression,
  isFunctionExpression,
  isIdentifier,
  isOmittedExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { writtenArrayPositionsKept } from './framed-array-elements.ts';
import { selectedError } from './framed-array-selections.ts';
import { literalArrayElements, literalArraySlots } from './framed-array-slots.ts';
import { arrayMethodMayBeOverridden } from './framed-arrays.ts';
import { framedAtMethod } from './framed-at-methods.ts';
import { frameBindingOf, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedDeclaredResult } from './framed-copied-inputs.ts';
import { framedMemberAdmitted } from './framed-error-admission.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { parameterDefaults } from './framed-mapper-defaults.ts';
import { quietMapperFunction } from './framed-mapper-quiet.ts';
import { mapperReplacementViews } from './framed-mapper-replacements.ts';
import { framedWrittenSource } from './framed-native-evaluation.ts';
import { framedOriginCoowned } from './framed-origin-ownership.ts';
import { framedReductionAlias, framedReductionAliasesQuiet } from './framed-reduction-aliases.ts';
import { reductionDefaults } from './framed-reduction-defaults.ts';
import { framedSourceValues } from './framed-sources.ts';

/** Native reductions retain initial accumulators, uncalled sole elements and written callback results. */

interface Reduction {
  readonly receiver: Expression;
  readonly method: string;
  readonly given: readonly Expression[];
  readonly borrowed: boolean;
  readonly expanded: boolean;
  /** An unresolved spread supplies the reducer or the initial value: neither can be read. */
  readonly unknown: boolean;
}

type ElementProof = Parameters<typeof selectedError>[2];

/** The first element's index, and the last's from the end, where a receiver's slots are not read. */
const ENDS = { first: 0, last: -1 } as const;

/** The index of the first and of the last present element of an array; none where not established. */
interface Ends {
  readonly first: number | undefined;
  readonly last: number | undefined;
}

/**
 * The ends of an array held by a name: its first element at `0`, its last at `-1`, where the
 * literal written for it (`framedWrittenSource`) shows each one present. Native reduction skips a
 * hole, so with one at an end the first or last present element is another, and no index is given
 * there: the reduction is read over every element. So it is where a native call that moves or
 * removes elements (`reverse`, `sort`, `shift`, `pop`, `splice`, `copyWithin`) can have run before
 * the reduction: the written ends are then not the array's. None of an array no literal is written
 * for.
 */
function namedEnds(receiver: Expression, call: CallExpression): Ends {
  const written = framedWrittenSource(receiver);
  const literal = written === undefined ? undefined : unwrapped(written);
  if (
    literal === undefined ||
    !isArrayLiteralExpression(literal) ||
    !writtenArrayPositionsKept(receiver, call)
  )
    return { first: undefined, last: undefined };
  const present = (element: Expression | undefined): boolean =>
    element !== undefined && !isOmittedExpression(element) && !isSpreadElement(element);
  return {
    first: present(literal.elements[0]) ? ENDS.first : undefined,
    last: present(literal.elements.at(-1)) ? ENDS.last : undefined,
  };
}

/** The native reduction's possible final accumulator, preserving own method implementations. */
export function framedArrayReduction(
  call: CallExpression,
  proof: ElementProof,
  sources?: (
    callback: Expression,
  ) => readonly (ArrowFunction | FunctionExpression | FunctionDeclaration)[],
  options: { readonly projectMembers?: boolean; readonly awaited?: boolean } = {},
): boolean | undefined {
  const selected = arrayReductionCall(call);
  if (selected === undefined) return undefined;
  const settled = settledReduction(selected, call, proof.writerOrigins === true);
  if (settled !== undefined) return settled.answer;
  const carried = reductionProof(selected, call, proof);
  if (carried === undefined) return undefined;
  const initial = selected.given[1];
  const slots = literalArraySlots(selected.receiver);
  // The element the accumulator starts at, and the one a reducer that returns its current one
  // returns last: by the present slots of an array written in the call, by index for a named one.
  const ends: Ends =
    slots === undefined
      ? namedEnds(selected.receiver, call)
      : { first: slots[0], last: slots.at(-1) };
  const reverse = selected.method === 'reduceRight';
  const first = reverse ? ends.last : ends.first;
  const last = reverse ? ends.first : ends.last;
  const accumulator = () => {
    return initial === undefined
      ? selectedError(selected.receiver, first, carried, call)
      : carried.error(initial);
  };
  const omitted = initial === undefined ? 1 : 0;
  const count = slots === undefined ? undefined : Math.max(0, slots.length - omitted);
  if (count === 0) return accumulator();
  if (count === undefined && accumulator()) return true;
  const callback = selected.given[0];
  if (callback === undefined) return undefined;
  const functions = reducerFunctions(callback, sources);
  if (functions.length === 0) return unreadReducerResult(selected, call, carried);
  return reductionResults(functions, {
    selected,
    call,
    carried,
    initial,
    first,
    last,
    projectMembers: options.projectMembers ?? false,
    awaited: options.awaited ?? false,
  });
}

type Reducer = ArrowFunction | FunctionExpression | FunctionDeclaration;

/**
 * A reducer not read (one passed by name, where the caller reads none) may return any element: an
 * unseeded reduction of an array whose slots are not read stays read over every element, as it was
 * before the endpoints were read. None where the reduction is seeded or the slots are written in
 * the call.
 */
function unreadReducerResult(
  selected: Reduction,
  call: CallExpression,
  carried: ElementProof,
): true | undefined {
  const open =
    selected.given[1] === undefined && literalArraySlots(selected.receiver) === undefined;
  return open && selectedError(selected.receiver, undefined, carried, call) ? true : undefined;
}

function reducerFunctions(
  callback: Expression,
  sources: ((callback: Expression) => readonly Reducer[]) | undefined,
): readonly Reducer[] {
  if (sources !== undefined) return sources(callback);
  const direct = unwrapped(callback);
  return isArrowFunction(direct) || isFunctionExpression(direct) ? [direct] : [];
}
interface ReductionContext {
  readonly selected: Reduction;
  readonly call: CallExpression;
  readonly carried: ElementProof;
  readonly initial: Expression | undefined;
  readonly first: number | undefined;
  readonly last: number | undefined;
  readonly projectMembers: boolean;
  readonly awaited: boolean;
}

/** Evaluate original callable nodes without changing existing callers' proof defaults. */
function reductionResults(
  functions: readonly Reducer[],
  context: ReductionContext,
): boolean | undefined {
  const { selected, call, carried, initial, first, last, projectMembers, awaited } = context;
  const results = new Set(
    functions.map((fn) => {
      const parameters = runtimeParameters(fn);
      const aliases =
        (isArrowFunction(fn) || isFunctionExpression(fn)) &&
        framedReductionAliasesQuiet(fn, call, selected.receiver);
      return framedAtMethod(
        fn,
        (answer) => {
          const outputs = callbackOutputs(answer, aliases);
          const carries =
            returnsParameter(outputs, parameters[0]) && returnsParameter(outputs, parameters[1]);
          const defaulted = (
            candidate: Expression,
            incoming: readonly Expression[] | undefined,
          ) => {
            const selection = reductionParameter(candidate, projectMembers);
            if (selection === undefined) return false;
            const { name } = selection;
            const declaration = frameBindingOf(name)?.binding;
            if (declaration === undefined || !isParameterDeclaration(declaration)) return false;
            const read = { call, receiver: selected.receiver, incoming };
            const replaced = mapperReplacementViews(
              name,
              declaration,
              { receiver: selected.receiver, capture: call },
              true,
            );
            const possible =
              projectMembers && selection.keys.length > 0
                ? parameterDefaults(name, declaration, ['unknown'])
                : [];
            return [...reductionDefaults(name, declaration, read), ...replaced, ...possible].some(
              (each) => carried.error(each.value, [...(each.keys ?? []), ...selection.keys]),
            );
          };
          return callbackError(outputs, {
            parameter: (candidate) => {
              const selection = reductionParameter(candidate, projectMembers);
              const declaration = selection?.declaration;
              const keys = selection?.keys ?? [];
              const projected: ElementProof = {
                ...carried,
                error: (source, more = []) => carried.error(source, [...more, ...keys]),
              };
              const projectedAccumulator = () => {
                return initial === undefined
                  ? selectedError(selected.receiver, first, projected, call)
                  : projected.error(initial);
              };
              if (declaration === undefined || !isParameterDeclaration(declaration)) return;
              if (declaration === parameters[0])
                return (
                  projectedAccumulator() ||
                  (carries && selectedError(selected.receiver, undefined, projected, call)) ||
                  defaulted(candidate, incomingAccumulators(selected, first, outputs, fn))
                );
              if (declaration !== parameters[1]) return;
              return (
                selectedError(selected.receiver, carries ? undefined : last, projected, call) ||
                defaulted(
                  candidate,
                  literalArrayElements(selected.receiver)?.filter((each) => each !== undefined),
                )
              );
            },
            error: carried.error,
          });
        },
        awaited,
      );
    }),
  );
  if (results.has(true)) return true;
  return results.has(undefined) ? undefined : false;
}

/** Project a returned formal's source-written member path only when explicitly requested. */
function reductionParameter(value: Expression, project: boolean) {
  let current = unwrapped(value);
  const keys: string[] = [];
  if (!project)
    return isIdentifier(current)
      ? { declaration: frameDeclarationOf(current), name: current, keys }
      : undefined;
  while (isPropertyAccessExpression(current) || isElementAccessExpression(current)) {
    const key = frameMemberName(current);
    if (key === undefined) return;
    keys.unshift(key);
    current = unwrapped(current.expression);
  }
  return isIdentifier(current)
    ? { declaration: frameDeclarationOf(current), name: current, keys }
    : undefined;
}

/**
 * What a reduction answers before the native's own reading: anything where the file may give the
 * array a method of that name of its own (`arrayMethodMayBeOverridden`), as it is then no native
 * reduction (a reader of origins goes on reading the native one); or, where an unresolved spread
 * supplies the reducer or the initial value, an Error the declared result type
 * (`framedDeclaredResult`) admits. None where the native reads on.
 */
function settledReduction(
  selected: Reduction,
  call: CallExpression,
  origins: boolean,
): { readonly answer: boolean | undefined } | undefined {
  if (!origins && !selected.borrowed && arrayMethodMayBeOverridden(call, selected.method))
    return { answer: true };
  if (!selected.unknown) return undefined;
  const declared = framedDeclaredResult(call, selected.borrowed);
  return { answer: framedMemberAdmitted(declared, []) ? true : undefined };
}

/** TypeScript's leading this declaration consumes no runtime accumulator or current-value slot. */
function runtimeParameters(fn: {
  readonly parameters: readonly ParameterDeclaration[];
}): readonly ParameterDeclaration[] {
  const parameters = fn.parameters;
  const [first, ...rest] = parameters;
  return first !== undefined && isIdentifier(first.name) && first.name.text === 'this'
    ? rest
    : parameters;
}

/** Added spread origins retain original argument effects, callback work and selected input owners. */
function reductionProof(
  selected: Reduction,
  call: CallExpression,
  proof: ElementProof,
): ElementProof | undefined {
  if (!selected.expanded) return proof;
  const callback = selected.given[0];
  if (callback === undefined) return undefined;
  const fn = unwrapped(callback);
  if (!isArrowFunction(fn) && !isFunctionExpression(fn)) return undefined;
  const evaluated = framedArgumentPrefix(call, call.arguments, Infinity, false);
  if (
    evaluated.unknown ||
    !framedOriginCoowned(selected.receiver, call) ||
    !quietMapperFunction(fn, call, selected.receiver, {
      direct: true,
      evaluated: evaluated.values,
    })
  )
    return undefined;
  return {
    ...proof,
    error: (value, keys) => framedOriginCoowned(value, call) && proof.error(value, keys),
  };
}

/**
 * The accumulators a reducer may receive: the initial value, or the first element without one,
 * and each returned value other than a parameter of the reducer.
 */
function incomingAccumulators(
  selected: Reduction,
  first: number | undefined,
  outputs: readonly Expression[],
  fn: { readonly parameters: readonly ParameterDeclaration[] },
): readonly Expression[] | undefined {
  const initial = selected.given[1];
  const start =
    initial ?? (first === undefined ? undefined : literalArrayElements(selected.receiver)?.[first]);
  if (start === undefined) return undefined;
  const returned = outputs.filter((each) => {
    const actual = unwrapped(each);
    const declared = isIdentifier(actual) ? frameBindingOf(actual)?.binding : undefined;
    return declared === undefined || fn.parameters.every((parameter) => parameter !== declared);
  });
  return [start, ...returned];
}

/** Branch-valued callback expressions retain the original parameter bindings at each returned node. */
function callbackError(
  values: readonly Expression[],
  proof: {
    readonly parameter: (value: Expression) => boolean | undefined;
    readonly error: (value: Expression) => boolean;
  },
): boolean {
  return values.some((value) => {
    const parameter = proof.parameter(unwrapped(value));
    return parameter ?? proof.error(value);
  });
}

/** Existing branch selection retains the original returned nodes and stops lexical alias cycles. */
function callbackOutputs(value: Expression, aliases: boolean): readonly Expression[] {
  const pending = [value];
  const seen = new Set<Expression>();
  const values: Expression[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const actual = unwrapped(next);
    if (seen.has(actual)) continue;
    seen.add(actual);
    const alias = aliases ? framedReductionAlias(actual) : undefined;
    const sources = alias === undefined ? framedSourceValues(actual) : [alias];
    if (sources === undefined) values.push(next);
    else pending.push(...sources);
  }
  return values;
}

/** Only callbacks that may retain both accumulator and current can carry a middle element onward. */
function returnsParameter(
  values: readonly Expression[],
  parameter: ParameterDeclaration | undefined,
): boolean {
  if (parameter === undefined) return false;
  return values.some((value) => {
    const actual = unwrapped(value);
    const declared = isIdentifier(actual) ? frameDeclarationOf(actual) : undefined;
    return declared !== undefined && isParameterDeclaration(declared) && declared === parameter;
  });
}

/** Direct and borrowed native reductions retain only callback and initial accumulator positions. */
export function arrayReductionCall(
  call: CallExpression,
  keepUnknown = false,
): Reduction | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.slice(0, -1).join('.') === 'Array.prototype') {
    const method = borrowed.path.at(-1) ?? '';
    if (method !== 'reduce' && method !== 'reduceRight') return undefined;
    const given =
      borrowed.applied === undefined
        ? borrowed.given
        : framedAppliedArguments(call, borrowed.applied);
    return reductionArguments(
      call,
      { receiver: borrowed.receiver, method, borrowed: true },
      given,
      keepUnknown,
    );
  }
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const method = frameMemberName(member);
  if (method !== 'reduce' && method !== 'reduceRight') return undefined;
  return reductionArguments(
    call,
    { receiver: member.expression, method, borrowed: false },
    call.arguments,
    keepUnknown,
  );
}

/** A caller tracing possible origins can retain an unread argument list conservatively. */
function reductionArguments(
  call: CallExpression,
  target: Pick<Reduction, 'receiver' | 'method' | 'borrowed'>,
  given: readonly Expression[] | undefined,
  keepUnknown: boolean,
): Reduction | undefined {
  const args = given ?? [];
  const expanded = target.borrowed
    ? framedArgumentPrefix(call, args)
    : framedArgumentPrefix(call, args, 2, false);
  const opaque = given === undefined || expanded.alternatives !== undefined;
  if (opaque && !keepUnknown) return undefined;
  return {
    ...target,
    given: expanded.values,
    expanded: args.slice(0, 2).some((each) => isSpreadElement(each)),
    unknown: opaque || expanded.unknown,
  };
}
