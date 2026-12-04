import {
  type CallExpression,
  type Expression,
  isArrowFunction,
  isGetAccessorDeclaration,
  isIdentifier,
  isParameterDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { answersOf } from './kept-code.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { type ConstructorInputs, fixedInputs } from './write-constructor-inputs.ts';
import { assignedTo } from './write-declarations.ts';
import {
  boundInvocation,
  type Callees,
  formalsOf,
  type Invocation,
  type Resolved,
} from './write-handed-formals.ts';
import { elementSource, handedSources, type Source } from './write-origin-values.ts';

/** An invoked bound function receives the captured values before its later call arguments. */
export function boundAnswerInputs(
  call: CallExpression,
  callees: Callees,
):
  | (Resolved & {
      readonly handed: readonly Source[];
      readonly inputs: () => ConstructorInputs;
    })
  | undefined {
  const bound = boundInvocation(call, callees);
  if (bound?.binding === undefined) return undefined;
  const receivers =
    bound.receiver === undefined
      ? nativeArgumentAt(bound.binding, bound.binding.arguments, 0)
      : [bound.receiver];
  const handed = boundSources(call, bound, receivers);
  return { ...bound.resolved, handed, inputs: () => fixedInputs(call, bound.actuals) };
}

type Input = number | 'receiver';
const RETURNED_INPUTS = new WeakMap<Node, readonly Input[] | null>();

/** For a function that simply returns inputs, retain only the selected receiver or argument slots. */
function returnedInputs(fn: Node): readonly Input[] | undefined {
  const known = RETURNED_INPUTS.get(fn);
  if (known !== undefined) return known ?? undefined;
  const found = selectedInputs(fn);
  RETURNED_INPUTS.set(fn, found ?? null);
  return found;
}

function selectedInputs(fn: Node): readonly Input[] | undefined {
  if (
    !isAnswering(fn) ||
    (!isArrowFunction(fn) && !isGetAccessorDeclaration(fn) && fn.asteriskToken !== undefined)
  )
    return undefined;
  const inputs = formalsOf(fn);
  const selected = new Set<Input>();
  for (const answer of answersOf(fn)) {
    const value = unwrapped(answer);
    if (value.kind === SyntaxKind.ThisKeyword && !isArrowFunction(fn)) {
      selected.add('receiver');
      continue;
    }
    const formal = isIdentifier(value) ? frameDeclarationOf(value) : undefined;
    if (
      formal === undefined ||
      !isParameterDeclaration(formal) ||
      formal.parent !== fn ||
      !isIdentifier(formal.name) ||
      formal.initializer !== undefined ||
      formal.dotDotDotToken !== undefined ||
      assignedTo(formal).length > 0
    )
      return undefined;
    selected.add(inputs.indexOf(formal));
  }
  return [...selected];
}

function boundSources(
  call: CallExpression,
  bound: Invocation,
  receivers: readonly Expression[],
): readonly Source[] {
  const selections = bound.resolved.functions.map((fn) => returnedInputs(fn));
  if (bound.resolved.unread || selections.includes(undefined)) {
    return [...handedSources(call, bound), ...receivers.map((value) => elementSource(value))];
  }
  const values = new Set(selections.flat());
  const sources = values.has('receiver') ? receivers.map((value) => elementSource(value)) : [];
  let latest = -1;
  for (const slot of values) if (typeof slot === 'number') latest = Math.max(latest, slot);
  for (const { value, index, spread } of bound.actuals)
    if (values.has(index) || (spread && latest >= index)) sources.push(elementSource(value));
  return sources;
}
