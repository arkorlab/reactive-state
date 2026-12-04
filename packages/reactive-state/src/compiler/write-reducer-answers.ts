import {
  type CallExpression,
  type Expression,
  factory,
  isArrowFunction,
  isIdentifier,
  isOmittedExpression,
  type Node,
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
import { type MetadataArgument, metadataArguments, metadataParameters } from './input-bindings.ts';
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
  const current =
    items.unknown || items.alternatives !== undefined
      ? undefined
      : items.values.filter((entry) => !isOmittedExpression(entry));
  if (reduction.method === 'reduceRight') current?.reverse();
  return { receiver, start: reduction.given[1] ?? current?.shift(), current };
}

/** The final accumulator is a callback answer, or the initial accumulator when no call ran. */
export function reducerAnswers(
  call: CallExpression,
  source: Source,
  callees: Callees,
  read: (fn: Node, context: AnswerContext) => Reached,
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
    read: (fn: Node, context: AnswerContext) => Reached;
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
    const reached = read(fn, { receiver, defaults: reducerDefaults(fn, fold, slot) });
    if (reached === 'formal') return UNREAD;
    if (reached === 'own') sources.push(...returnedInputs(slot, fold, source.deep));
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
    const last = fold.current?.at(-1);
    return [last === undefined ? elementSource(fold.receiver) : elementSource(last, deep)];
  }
  return slot === RECEIVER_SLOT ? [elementSource(fold.receiver, deep)] : [];
}
