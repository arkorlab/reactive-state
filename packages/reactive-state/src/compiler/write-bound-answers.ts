import {
  type CallExpression,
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
  if (bound === undefined || bound.callee === call.expression) return undefined;
  const handed = boundSources(call, bound);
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

function boundSources(call: CallExpression, bound: Invocation): readonly Source[] {
  const selections = bound.resolved.functions.map((fn) => returnedInputs(fn));
  if (bound.resolved.unread || selections.includes(undefined)) {
    const handed = [...handedSources(call, bound)];
    if (bound.receiver !== undefined) handed.push(elementSource(bound.receiver));
    return handed;
  }
  const values = new Set(selections.flat());
  const sources: Source[] = [];
  if (values.has('receiver') && bound.receiver !== undefined)
    sources.push(elementSource(bound.receiver));
  let latest = -1;
  for (const slot of values) if (typeof slot === 'number') latest = Math.max(latest, slot);
  for (const { value, index, spread } of bound.actuals)
    if (values.has(index) || (spread && latest >= index)) sources.push(elementSource(value));
  return sources;
}
