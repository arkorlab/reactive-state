import {
  type CallExpression,
  type Expression,
  type Identifier,
  isBinaryExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isOmittedExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { arrayWritesUnfollowed, literalArrayBinding } from './framed-array-elements.ts';
import { framedWrittenArray } from './framed-array-factories.ts';
import { selectedRunItems } from './framed-array-flatten-runs.ts';
import {
  expandedReturnRun,
  flatMappedSourceIndex,
  returnedArrays,
} from './framed-array-flatten.ts';
import { executionOwner } from './framed-array-mutations.ts';
import type { ArrayElementView } from './framed-array-rest.ts';
import { literalArraySlots } from './framed-array-slots.ts';
import { frameMemberName } from './framed-bindings.ts';
import { flatMapWrittenArray } from './framed-flat-map-guards.ts';
import type { framedHeldValues } from './framed-held-members.ts';
import { constantOrigin } from './framed-sources.ts';

interface SourceMapping {
  readonly receiver: Expression;
  readonly capture: CallExpression;
  readonly index: number | undefined;
  readonly unique: boolean;
  readonly fixedReceiver: boolean;
  readonly stable: (source: Expression) => boolean;
  readonly heldValues?: typeof framedHeldValues | undefined;
}

interface ReturnedSlots {
  readonly length: number;
  readonly entries: (at: number | undefined) => readonly Expression[] | undefined;
}

/** Returning the third argument, or its replacement, contributes one array run per visited input. */
export function flatMapSourceViews(
  source: Expression,
  mapping: SourceMapping,
  project: (entry: Expression, input: number | undefined) => readonly ArrayElementView[],
): readonly ArrayElementView[] {
  const { receiver, capture, index, unique, fixedReceiver, stable } = mapping;
  const proven = (value: Expression) =>
    stable(value) && framedWrittenArray(value, true) !== undefined;
  // The expansion stops at the first array it cannot expand, so every written array the source is or
  // spreads is checked for the writes the compile does not follow: one after it could hold an Error unseen.
  const unfollowed = (value: Expression) => {
    return (
      !proven(value) &&
      (literalArrayBinding(value) === undefined ||
        arrayWritesUnfollowed(value, value === source ? capture : value))
    );
  };
  const run = expandedReturnRun(source, proven);
  const unread = run === undefined && returnedArrays(source).some((value) => unfollowed(value));
  const slots =
    run === undefined
      ? editedSlots(source, mapping)
      : { length: run.length, entries: (at: number | undefined) => selectedRunItems(run, at) };
  if (slots === undefined) return unresolvedSourceViews(source, mapping, unread);
  const size = slots.length;
  const visits = source === receiver ? size : expandedReturnRun(receiver, proven)?.length;
  if (size === 0 || visits === 0) return [];
  const fixed = unique && index !== undefined && index >= 0;
  const ordinal = fixed ? Math.floor(index / size) : undefined;
  if (visits !== undefined && ordinal !== undefined && ordinal >= visits) return [];
  const entries = slots.entries(fixed ? index % size : undefined);
  if (entries === undefined) return [{ value: source, index: undefined, capture, unread: true }];
  const input = fixedReceiver ? flatMappedSourceIndex(receiver, ordinal) : undefined;
  return entries.flatMap((entry) => (isOmittedExpression(entry) ? [] : project(entry, input)));
}

/** A known array keeps its element reads; an opaque replacement may also contribute its own identity. */
function unresolvedSourceViews(
  source: Expression,
  { receiver, capture }: SourceMapping,
  unread: boolean,
): readonly ArrayElementView[] {
  const view = { value: source, index: undefined, capture };
  if (isObjectLiteralExpression(constantOrigin(source) ?? unwrapped(source)))
    return [{ ...view, element: true }];
  const array = { ...view, unread };
  return source === receiver ||
    framedWrittenArray(source) !== undefined ||
    flatMapWrittenArray(source)
    ? [array]
    : [array, { ...view, element: true }];
}

/** Assigning to an existing slot preserves the run length and every other position. */
function editedSlots(
  source: Expression,
  { capture, heldValues }: SourceMapping,
): ReturnedSlots | undefined {
  if (heldValues === undefined) return undefined;
  const name = unwrapped(source);
  const array = framedWrittenArray(source);
  if (array === undefined) return undefined;
  const slots = literalArraySlots(array);
  if (slots === undefined || !isIdentifier(name)) return undefined;
  const present = new Set(slots.map(String));
  if (framedWrittenArray(source, (use) => writesPresentSlot(use, present)) === undefined)
    return undefined;
  return {
    length: slots.length,
    entries(at): readonly Expression[] | undefined {
      if (at === undefined) return undefined;
      const slot = slots[at];
      if (slot === undefined) return [];
      const point = executionOwner(array) === executionOwner(capture) ? capture : name;
      const values = heldValues(name, [String(slot)], point);
      if (values === undefined || values.held.some((held) => held.keys.length > 0))
        return undefined;
      const initial = values.initial === undefined ? undefined : array.elements[slot];
      return [
        ...(initial === undefined ? [] : [initial]),
        ...values.held.map((held) => held.value),
      ];
    },
  };
}

function writesPresentSlot(name: Identifier, present: ReadonlySet<string>): boolean {
  const member = useOf(name).parent;
  if (!isElementAccessExpression(member) || unwrapped(member.expression) !== name) return false;
  const assignment = useOf(member).parent;
  if (
    !isBinaryExpression(assignment) ||
    unwrapped(assignment.left) !== member ||
    assignment.operatorToken.kind !== SyntaxKind.EqualsToken
  )
    return false;
  const key = frameMemberName(member);
  return key !== undefined && present.has(key);
}
