import {
  type CallExpression,
  type Expression,
  factory,
  isArrowFunction,
  isIdentifier,
  isOmittedExpression,
  type Node,
  type ParameterDeclaration,
  TokenFlags,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { thisOwner } from './class-member-entries.ts';
import { framedWrittenArray } from './framed-array-factories.ts';
import { arrayReductionCall } from './framed-array-reductions.ts';
import { arrayMethodMayBeOverridden } from './framed-arrays.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedAppliedPrefix } from './framed-keys.ts';
import { constantInitializer } from './framed-sources.ts';
import {
  definedArgument,
  type MetadataArgument,
  metadataArguments,
  metadataParameters,
} from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { answersOf } from './kept-code.ts';
import { nonCallableWritten } from './throw-collections.ts';
import { assignedTo } from './write-declarations.ts';
import type { Callees } from './write-handed-formals.ts';
import { elementSource, type Source } from './write-origin-values.ts';
import type { AnswerContext, Reached } from './write-recursive-answers.ts';

const INDEX = factory.createNumericLiteral('0', TokenFlags.None);
const UNREAD = { reached: 'formal', sources: [] } as const;
const RECEIVER_SLOT = 3;
type CallbackRead = (fn: Node, context: AnswerContext, value?: Expression) => Reached;

interface Fold {
  readonly receiver: Expression;
  readonly start: Expression | undefined;
  readonly current: readonly Expression[] | undefined;
}

/** A reduction skips absent slots. Without a seed the first present element is its accumulator. */
function inputs(
  call: CallExpression,
  reduction: NonNullable<ReturnType<typeof arrayReductionCall>>,
): Fold {
  const receiver = reduction.receiver;
  const items = framedAppliedPrefix(call, receiver, Infinity);
  if (items.unknown || items.alternatives !== undefined)
    return { receiver, start: reduction.given[1], current: undefined };
  const literal: Node | undefined = framedWrittenArray(receiver);
  const current = items.values.flatMap((entry) => {
    if (!isOmittedExpression(entry)) return [entry];
    // A spread reads each missing slot as undefined; only the receiver's own holes stay absent.
    return entry.parent === literal ? [] : [factory.createVoidExpression(INDEX)];
  });
  if (reduction.method === 'reduceRight') current.reverse();
  return { receiver, start: reduction.given[1] ?? current.shift(), current };
}

/** The final accumulator is a callback answer, or the initial accumulator when no call ran. */
export function reducerAnswers(
  call: CallExpression,
  source: Source,
  callees: Callees,
  read: CallbackRead,
): { readonly reached: 'formal' | 'none'; readonly sources: readonly Source[] } | undefined {
  const reduction = arrayReductionCall(call, true);
  if (reduction === undefined) return undefined;
  if (
    !reduction.borrowed &&
    (framedWrittenArray(reduction.receiver, true) === undefined ||
      arrayMethodMayBeOverridden(call, reduction.method))
  ) {
    const target = callees.functionsOf(call.expression, []);
    return !target.unread && target.functions.length > 0 ? undefined : UNREAD;
  }
  if (reduction.unknown) return UNREAD;
  const [callback] = reduction.given;
  if (callback === undefined || nonCallableWritten(callback, constantInitializer))
    return { reached: 'none', sources: [] };
  const fold = inputs(call, reduction);
  const sources =
    fold.current === undefined || fold.current.length === 0
      ? initialSources(fold, source.deep)
      : [];
  if (fold.current?.length === 0) return { reached: 'none', sources };
  return callbackAnswers(call, { callees, read, source, callback, fold }, sources);
}

/** Read the callback at the reduction's site, keeping captures in its own lexical scope. */
function callbackAnswers(
  call: CallExpression,
  {
    callees,
    read,
    source,
    callback,
    fold,
  }: {
    callees: Callees;
    read: CallbackRead;
    source: Source;
    callback: Expression;
    fold: Fold;
  },
  sources: Source[],
): { readonly reached: 'formal' | 'none'; readonly sources: readonly Source[] } {
  const targets = callees.functionsOf(callback, []);
  if (targets.unread || targets.functions.length === 0) return UNREAD;
  for (const fn of targets.functions) {
    if (!isAnswering(fn)) return UNREAD;
    const receiver =
      isArrowFunction(fn) && thisOwner(fn) === thisOwner(call) ? source.receiver : undefined;
    const slot = returnedSlot(fn);
    const defaults = reducerDefaults(fn, fold, slot);
    const context = { receiver, defaults };
    const reached = read(fn, context);
    if (reached === 'formal') return UNREAD;
    if (reached !== 'own') continue;
    const parameter = metadataParameters(fn)[slot];
    const fallback = parameter?.initializer;
    const selected =
      fallback !== undefined && defaults.includes(fallback)
        ? defaultedInputs(fn, slot, fold, {
            deep: source.deep,
            reads: (value) => read(fn, context, value) !== 'none',
          })
        : returnedInputs(slot, fold, source.deep);
    sources.push(...selected);
  }
  return { reached: 'none', sources };
}

/** A later accumulator is the preceding callback's answer, while the positional arguments stay supplied. */
function reducerDefaults(fn: Answering, fold: Fold, slot: number): readonly Expression[] {
  if (
    metadataParameters(fn).every(
      (parameter) => parameter.initializer === undefined && isIdentifier(parameter.name),
    )
  )
    return [];
  const defaults = new Set<Expression>();
  const values = fold.current ?? (['unknown'] as const);
  for (const [index, value] of values.entries()) {
    const first: MetadataArgument =
      (index === 0 || slot === 0) && fold.current !== undefined ? fold.start : 'unknown';
    const bindings = metadataArguments(fn, [first, value, INDEX, fold.receiver], new Map());
    const selected = metadataDefaults(fn, bindings, {
      provesMembers: (read, literal) => read === literal || accessorLiteralArgument(read),
    });
    for (const initializer of selected) defaults.add(initializer);
  }
  return [...defaults];
}

/** The initial accumulator is the seed or a present element of a receiver of unknown length. */
function initialSources(fold: Fold, deep: boolean): Source[] {
  if (fold.start !== undefined) return [elementSource(fold.start, deep)];
  return fold.current === undefined ? [elementSource(fold.receiver)] : [];
}

/** A single unchanged parameter returned directly preserves its slot and iteration direction. */
function returnedSlot(fn: Answering): number {
  const answers = answersOf(fn);
  const answer =
    answers.length === 1 && answers[0] !== undefined ? unwrapped(answers[0]) : undefined;
  const binding =
    answer !== undefined && isIdentifier(answer) ? frameDeclarationOf(answer) : undefined;
  return metadataParameters(fn).findIndex((parameter) => {
    return (
      parameter === binding &&
      isIdentifier(parameter.name) &&
      parameter.dotDotDotToken === undefined &&
      assignedTo(parameter).length === 0
    );
  });
}

/** A returned accumulator or item traces only its surviving source, while a compound answer may keep either. */
function returnedInputs(slot: number, fold: Fold, deep: boolean): readonly Source[] {
  if (slot === -1) return [...initialSources(fold, true), elementSource(fold.receiver)];
  if (slot === 0) return initialSources(fold, deep);
  if (slot === 1) {
    return [currentSource(fold.current?.at(-1), fold.receiver, deep)];
  }
  return slot === RECEIVER_SLOT ? [elementSource(fold.receiver, deep)] : [];
}

/** A known current value keeps its depth; an unknown item can be any member of its receiver. */
function currentSource(item: MetadataArgument, receiver: Expression, deep: boolean): Source {
  return item === undefined || item === 'unknown'
    ? elementSource(receiver)
    : elementSource(item, deep);
}

/** Walk back from the final invocation while its selected default can forward the preceding answer. */
function defaultedInputs(
  fn: Answering,
  slot: number,
  fold: Fold,
  { deep, reads }: { readonly deep: boolean; readonly reads: (value: Expression) => boolean },
): readonly Source[] {
  const parameters = metadataParameters(fn);
  const sources: Source[] = [];
  const items = fold.current ?? (['unknown'] as const);
  let carry = true;
  for (let index = items.length - 1; carry && index >= 0; index--) {
    const item = items[index];
    const acc = index === 0 && fold.current !== undefined ? fold.start : 'unknown';
    const slots = suppliedSlots(slot, parameters, [acc, item, INDEX, fold.receiver], reads);
    if (slots === undefined) return returnedInputs(-1, fold, true);
    if (slots.has(1)) sources.push(currentSource(item, fold.receiver, deep));
    if (slots.has(RECEIVER_SLOT)) sources.push(elementSource(fold.receiver, deep));
    carry = slots.has(0);
  }
  if (carry) {
    sources.push(...initialSources(fold, deep));
    if (fold.current === undefined) sources.push(elementSource(fold.receiver));
  }
  return sources;
}

/** A missing or possibly undefined argument can fall back through other callback parameters. */
function suppliedSlots(
  slot: number,
  parameters: readonly ParameterDeclaration[],
  given: readonly MetadataArgument[],
  reads: (value: Expression) => boolean,
): ReadonlySet<number> | undefined {
  const slots = new Set<number>();
  for (let index = slot; index >= 0;) {
    const value = given[index];
    if (value !== undefined) slots.add(index);
    const initializer = parameters[index]?.initializer;
    if (initializer === undefined || (value !== 'unknown' && definedArgument(value, new Map())))
      break;
    const fallback = unwrapped(initializer);
    const binding = isIdentifier(fallback) ? frameDeclarationOf(fallback) : undefined;
    const forwarded = parameters.findIndex(
      (parameter) => parameter === binding && isIdentifier(parameter.name),
    );
    if (forwarded === -1) return reads(fallback) ? undefined : slots;
    // Parameter defaults can only read bindings already initialized at an earlier position.
    if (forwarded >= index) break;
    index = forwarded;
  }
  return slots;
}
