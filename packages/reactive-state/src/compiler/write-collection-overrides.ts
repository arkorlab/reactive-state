import {
  type Expression,
  type CallExpression,
  type Node,
  isIdentifier,
  isParameterDeclaration,
  isArrowFunction,
  isGetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { type Answering, parametersOf } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedDefiniteOwnMember } from './framed-held-members.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { constantOrigin } from './framed-sources.ts';
import { framedLocalCallable } from './framed-values.ts';
import { callableThisWrites } from './function-this-writes.ts';
import { immediateBody } from './immediate-body.ts';
import { definedArgument, type MetadataSource } from './input-bindings.ts';
import { answersOf } from './kept-code.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';

const NO_BINDINGS: MetadataSource['bindings'] = new Map();

export type CollectionOverride = readonly Answering[];

interface BoundInputs {
  readonly call: CallExpression;
  readonly args: readonly Expression[];
  readonly extra: readonly Expression[];
}

/** Proven own functions captured from a collection at its method read. */
export function collectionOverrides(
  receiver: Expression,
  method: string,
  point: Node,
): CollectionOverride | undefined {
  const holder = unwrapped(receiver);
  if (!isIdentifier(holder)) return undefined;
  const own = framedDefiniteOwnMember(holder, method, point);
  const functions = own?.map((value) => framedLocalCallable(value, frameDeclarationOf));
  return functions?.every((fn): fn is Answering => fn?.body !== undefined) === true
    ? functions
    : undefined;
}

/** Inputs an ordinary source replacement writes onto its bound receiver. */
export function overrideWrite(
  functions: CollectionOverride,
  frame: BoundInputs,
): { values: readonly Expression[]; returnsReceiver: boolean } {
  const values = new Set<Expression>();
  let returnsReceiver = false;
  for (const fn of functions) {
    if (
      fn.body === undefined ||
      isArrowFunction(fn) ||
      isGetAccessorDeclaration(fn) ||
      fn.asteriskToken !== undefined
    )
      continue;
    const roots = immediateBody(fn.body, 'possible');
    const reaches = (value: Expression): boolean =>
      roots.some((at) => at.pos <= value.pos && value.end <= at.end);
    returnsReceiver ||= answersOf(fn).some(
      (answer) => reaches(answer) && unwrapped(answer).kind === SyntaxKind.ThisKeyword,
    );
    const writes = callableThisWrites(fn, () => [], new Set());
    for (const { value } of writes.assignments) {
      if (!reaches(value)) continue;
      for (const input of assignedValues(fn, value, frame)) values.add(input);
    }
  }
  return { values: [...values], returnsReceiver };
}

/** A direct formal write takes its supplied value or the default evaluated in the method. */
function assignedValues(
  fn: Answering,
  rhs: Expression,
  { call, args, extra }: BoundInputs,
): readonly Expression[] {
  const value = constantOrigin(rhs) ?? rhs;
  const declared = isIdentifier(value) ? frameDeclarationOf(value) : undefined;
  if (declared === undefined || !isParameterDeclaration(declared)) return [value];
  const slot = parametersOf(fn).indexOf(declared);
  if (slot === -1) return [value];
  const selected = nativeArgumentAt(call, args, slot);
  const prefix = framedArgumentPrefix(call, args, slot + 1);
  const known = prefix.knownLength ?? prefix.values.length;
  const inputs = slot < known ? [...selected] : [...selected, ...extra];
  if (
    declared.initializer !== undefined &&
    (selected.length === 0 || selected.some((item) => !definedArgument(item, NO_BINDINGS)))
  )
    inputs.push(declared.initializer);
  return inputs;
}
