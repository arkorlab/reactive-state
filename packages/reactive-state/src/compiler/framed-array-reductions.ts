import {
  type CallExpression,
  type ArrowFunction,
  type FunctionExpression,
  type FunctionDeclaration,
  type Expression,
  type Identifier,
  type ParameterDeclaration,
  isArrowFunction,
  isDeleteExpression,
  isElementAccessExpression,
  isFunctionExpression,
  isIdentifier,
  isParameterDeclaration,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { receivesArray } from './framed-array-callbacks.ts';
import { selectedError } from './framed-array-selections.ts';
import { literalArrayElements, literalArraySlots } from './framed-array-slots.ts';
import { arrayMethodMayBeOverridden } from './framed-arrays.ts';
import { framedAtMethod } from './framed-at-methods.ts';
import { frameBindingOf, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedDeclaredResult } from './framed-copied-inputs.ts';
import { framedMemberAdmitted } from './framed-error-admission.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { bindingUses } from './framed-local-uses.ts';
import { quietMapperFunction } from './framed-mapper-quiet.ts';
import { mapperReplacementViews } from './framed-mapper-replacements.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { framedOriginCoowned } from './framed-origin-ownership.ts';
import { framedReductionAlias, framedReductionAliasesQuiet } from './framed-reduction-aliases.ts';
import { reductionDefaults } from './framed-reduction-defaults.ts';
import { framedSourceValues } from './framed-sources.ts';
import { isWrittenMember } from './framed-written-members.ts';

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
  const callback = selected.given[0];
  const functions = callback === undefined ? [] : reducerFunctions(callback, sources);
  const slots = reductionSlots(
    selected.receiver,
    call,
    functions.some((fn) => receivesArray(fn, selected.method)),
  );
  const reverse = selected.method === 'reduceRight';
  const first = reverse ? slots?.at(-1) : slots?.[0];
  const accumulator = () => {
    return initial === undefined
      ? selectedError(selected.receiver, first, carried, call)
      : carried.error(initial);
  };
  const omitted = initial === undefined ? 1 : 0;
  const count = slots === undefined ? undefined : Math.max(0, slots.length - omitted);
  if (count === 0) return accumulator();
  if (count === undefined && accumulator()) return true;
  if (functions.length === 0) return undefined;
  return reductionResults(functions, {
    selected,
    call,
    carried,
    initial,
    first,
    last: reverse ? slots?.[0] : slots?.at(-1),
    projectMembers: options.projectMembers ?? false,
    awaited: options.awaited ?? false,
  });
}

/**
 * The receiver's present slots remain exact only if its aliases survive argument evaluation
 * unchanged, and a reducer that is `handed` the array cannot truncate or reorder a named one.
 */
function reductionSlots(
  receiver: Expression,
  call: CallExpression,
  handed: boolean,
): readonly number[] | undefined {
  const written = literalArraySlots(receiver);
  if (written !== undefined || handed) return written;
  const source = framedQuietSource(receiver, readsLength, call.end);
  return source === undefined ? undefined : literalArraySlots(source);
}

/** An immutable alias used only for native length reads also leaves the present slots unchanged. */
function readsLength(name: Identifier): boolean {
  const { parent } = useOf(name);
  if (
    isVariableDeclaration(parent) &&
    parent.initializer !== undefined &&
    unwrapped(parent.initializer) === name &&
    isIdentifier(parent.name) &&
    isVariableDeclarationList(parent.parent) &&
    /^const\b/u.test(parent.parent.getText(parent.getSourceFile()))
  ) {
    return bindingUses(name.getSourceFile(), parent).every((use) => lengthMemberRead(use));
  }
  return lengthMemberRead(name);
}

function lengthMemberRead(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (
    (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
    parent.expression !== at ||
    frameMemberName(parent) !== 'length' ||
    isWrittenMember(parent)
  )
    return false;
  const { parent: usage } = useOf(parent);
  if (isDeleteExpression(usage) || isPostfixUnaryExpression(usage)) return false;
  return (
    !isPrefixUnaryExpression(usage) ||
    (usage.operator !== SyntaxKind.PlusPlusToken && usage.operator !== SyntaxKind.MinusMinusToken)
  );
}

type Reducer = ArrowFunction | FunctionExpression | FunctionDeclaration;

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
      const aliases = framedReductionAliasesQuiet(fn, call, selected.receiver);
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
            const read = {
              call,
              receiver: selected.receiver,
              incoming: projectMembers && selection.keys.length > 0 ? undefined : incoming,
            };
            const replaced = mapperReplacementViews(
              name,
              declaration,
              { receiver: selected.receiver, capture: call },
              true,
            );
            return [...reductionDefaults(name, declaration, read), ...replaced].some((each) =>
              carried.error(each.value, [...(each.keys ?? []), ...selection.keys]),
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
