import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectLiteralExpression,
} from 'typescript/ast';

import type { Answering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedMembers, framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldFields } from './framed-held-members.ts';
import { framedQuietData, framedQuietSource } from './framed-native-evaluation.ts';
import { constantOrigin } from './framed-sources.ts';
import { getterReturnBranches } from './write-getter-return-branches.ts';
import type { Source } from './write-origin-values.ts';
import { type Origin, FRESH, UNKNOWN, alternative, combined } from './write-promise-origins.ts';
import type { Reached } from './write-recursive-answers.ts';
import { returnedArguments } from './write-return-arguments.ts';

interface Forward {
  readonly fn: Answering;
  readonly call: CallExpression;
  readonly input: Origin;
  readonly source: Source;
  readonly reached: Reached;
  readonly values: readonly Expression[];
  readonly field: NonNullable<Origin['field']>;
  readonly level: number;
}
const MAX_MEMBER_FRAMES = 32;

/** A callback may forward an input, store it unchanged inside a fresh result, or return one member. */
export function forwardedPromiseInput(read: Forward): Origin | undefined {
  if (read.values.length === 0) return undefined;
  if (read.level >= MAX_MEMBER_FRAMES) return UNKNOWN;
  const branches: Expression[] = [];
  for (const value of read.values) {
    const arms = getterReturnBranches(value);
    if (arms === undefined) return undefined;
    branches.push(...arms);
  }
  if (branches.length === 1) {
    const [only] = branches;
    return only === undefined ? undefined : forwardedArm(only, read);
  }
  let result: Origin | undefined;
  for (const arm of branches) {
    const part =
      forwardedArm(arm, read) ?? read.field(arm, read.source.awaited === true, read.level + 1);
    result = alternative(result, part);
  }
  return result;
}

function forwardedArm(value: Expression, read: Forward): Origin | undefined {
  const { fn, call, input, source, reached } = read;
  const shape = constantOrigin(value) ?? unwrapped(value);
  if (isArrayLiteralExpression(shape) || isObjectLiteralExpression(shape)) {
    if (unwrapped(value) !== shape && framedQuietSource(value, true) !== shape)
      return changedShell(value, read);
    return shell(shape, read);
  }
  if (framedQuietData(shape)) return { ...FRESH, argument: shape };
  if (reached === 'formal' || typeof input.argument !== 'object') return undefined;
  const frame = { call, borrowed: false, given: [input.argument] };
  const actuals = returnedArguments(fn, shape, frame);
  if (actuals.length === 0) {
    if (
      reached !== 'own' ||
      !isElementAccessExpression(shape) ||
      frameMemberName(shape) !== undefined
    )
      return undefined;
    return {
      ...input,
      sources: input.sources.map((part) => ({ ...part, deep: true, awaited: false })),
    };
  }
  let result: Origin | undefined;
  for (const actual of actuals) {
    const whole = source.awaited === true ? (input.adopted ?? input) : input;
    const selected = actual.path.length === 0 ? whole : member(actual.value, actual.path, read);
    result = combined(result, selected);
  }
  return result;
}

/** A mutated literal still has fresh identity; its members are read from the binding at return. */
function changedShell(value: Expression, read: Forward): Origin {
  let kept: Origin = FRESH;
  if (read.source.deep) {
    if (read.reached === 'formal') kept = UNKNOWN;
    else if (read.reached === 'own') kept = read.input;
    for (const field of changedValues(value)) {
      kept = combined(kept, read.field(field, false, read.level + 1)) ?? kept;
    }
  }
  return {
    ...kept,
    argument: value,
    changedShell: value,
    field: read.field,
    adopted: undefined,
    alternatives: undefined,
  };
}

/** The reaching values of a shell's written members, including writes under an unknown name. */
function* changedValues(value: Expression): Generator<Expression> {
  const alias = unwrapped(value);
  if (!isIdentifier(alias)) return;
  const fields = framedHeldFields(alias, alias);
  if (fields === undefined) return;
  for (const key of fields.names) {
    const entries = framedSelectedValues(value, [key], value);
    for (const entry of entries) yield entry.value;
  }
  for (const field of fields.unknown) yield field.value;
}

/** A returned shell retains its members as they were evaluated in the creation callback's frame. */
function shell(shape: Expression, read: Forward): Origin {
  let kept: Origin | undefined;
  if (read.source.deep && read.reached !== 'none') {
    for (const part of framedSelectedMembers(shape, [], read.call)) {
      if (part.keys.length > 0 || part.value === shape)
        return { ...read.input, argument: shape, field: read.field };
      kept = combined(kept, read.field(part.value, false, read.level + 1));
    }
  }
  return {
    ...(kept ?? FRESH),
    argument: shape,
    field: read.field,
    adopted: undefined,
    alternatives: undefined,
  };
}

function member(value: Expression, keys: readonly string[], read: Forward): Origin {
  let result: Origin | undefined;
  const selections = framedSelectedValues(value, keys, read.input.changedShell ?? read.call);
  for (const selected of selections) {
    const deferred = read.input.field;
    const part =
      deferred !== undefined && selected.keys.length === 0
        ? deferred(selected.value, read.source.awaited === true, read.level + 1)
        : {
            reached: 'none' as const,
            argument: selected.value,
            sources: [
              {
                ...read.source,
                node: selected.value,
                deep: read.source.deep || selected.keys.length > 0,
              },
            ],
          };
    result = combined(result, part);
  }
  return result ?? FRESH;
}
