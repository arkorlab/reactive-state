import {
  type CallExpression,
  type TaggedTemplateExpression,
  type Expression,
  type Identifier,
  type NewExpression,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isClassExpression,
  isFunctionExpression,
  isConditionalExpression,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isBindingElement,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNewExpression,
  isObjectBindingPattern,
  isParameterDeclaration,
  isSpreadElement,
  isPropertyAccessExpression,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
  isSignatureDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { receiverSources } from './receiver-sources.ts';
import { bindingIdentifiers, isTypeOnly, readsBinding } from './scope.ts';
import { knownKeys, takenApart } from './write-binding-paths.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';
import { implicitReturnedArgument } from './write-implicit-argument-returns.ts';
import { restReturnSelection } from './write-rest-return-paths.ts';
import { methodOf } from './written.ts';

/** The borrowing members that list the actuals after the receiver, rather than in an array. */
const LISTED: ReadonlySet<string | undefined> = new Set(['bind', 'call']);

/** The original invocation frame, separate from an own native caller's dispatch check. */
export interface ReturnCall {
  readonly call: CallExpression | TaggedTemplateExpression;
  readonly borrowed: boolean;
  readonly given?: readonly Expression[];
  /** The member each given actual hands its formal, where the formal takes a member of it. */
  readonly givenPaths?: readonly (readonly string[])[];
}

interface ReturnedArgument {
  readonly value: Expression;
  readonly path: readonly string[];
  readonly consumed?: number;
  readonly contained?: true;
  readonly uncertain?: true;
  /** An argument a returned construction is handed, which its instance may keep (`kept`). */
  readonly kept?: true;
}

interface ReturnedParameter {
  readonly index: number;
  readonly path: readonly string[];
  readonly consumed?: number;
  readonly rest?: true;
  readonly allArguments?: boolean;
  readonly opaque?: boolean;
  readonly contained?: true;
}

/** Comma sequences and plain assignments return the original right-hand expression. */
function returnedRhs(answer: Expression): Expression {
  let value = unwrapped(answer);
  while (
    isBinaryExpression(value) &&
    (value.operatorToken.kind === SyntaxKind.CommaToken ||
      value.operatorToken.kind === SyntaxKind.EqualsToken)
  )
    value = unwrapped(value.right);
  return value;
}

/** Each conditional or logical answer retains its original formal and selected members. */
function returnedSelections(
  answer: Expression,
): readonly { readonly name: Identifier; readonly path: readonly (string | undefined)[] }[] {
  const pending: { readonly value: Expression; readonly path: readonly (string | undefined)[] }[] =
    [{ value: answer, path: [] }];
  const selections: {
    readonly name: Identifier;
    readonly path: readonly (string | undefined)[];
  }[] = [];
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === undefined) continue;
    let value = returnedRhs(next.value);
    while (isAwaitExpression(value)) value = returnedRhs(value.expression);
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      pending.push({ value: value.expression, path: [frameMemberName(value), ...next.path] });
    } else if (isConditionalExpression(value)) {
      pending.push(
        { value: value.whenTrue, path: next.path },
        { value: value.whenFalse, path: next.path },
      );
    } else if (
      isBinaryExpression(value) &&
      [
        SyntaxKind.AmpersandAmpersandToken,
        SyntaxKind.BarBarToken,
        SyntaxKind.QuestionQuestionToken,
      ].includes(value.operatorToken.kind)
    ) {
      pending.push({ value: value.left, path: next.path }, { value: value.right, path: next.path });
    } else if (isIdentifier(value)) selections.push({ name: value, path: next.path });
  }
  return selections;
}

/** Whether `node` is a direct call of the native `Reflect.construct`. */
function reflectedConstruction(node: Expression): node is CallExpression {
  return (
    isCallExpression(node) &&
    globalPathOf(unwrapped(node.expression))?.join('.') === 'Reflect.construct'
  );
}

/** The constructions `value` may be — a `new`, a native `Reflect.construct` — through local names. */
function constructionsOf(
  value: Expression,
  seen: Set<Node>,
): readonly (NewExpression | CallExpression)[] {
  const node = unwrapped(value);
  if (isNewExpression(node) || reflectedConstruction(node)) return [node];
  const variable = isIdentifier(node) ? declaringOf(node)?.variable : undefined;
  if (
    variable === undefined ||
    isParameterDeclaration(variable) ||
    !isIdentifier(variable.name) ||
    seen.has(variable)
  )
    return [];
  seen.add(variable);
  const given = [
    ...(variable.initializer === undefined ? [] : [variable.initializer]),
    ...assignedTo(variable).map((each) => each.value),
  ];
  return given.flatMap((each) => constructionsOf(each, seen));
}

/**
 * The class or the function `value` names where the code declares it, through constant names: what
 * a construction of it runs, whose code may read the formals of a function around it.
 */
function constructedDeclaration(value: Expression | undefined): Node | undefined {
  const seen = new Set<Node>();
  for (let node = value === undefined ? undefined : unwrapped(value); node !== undefined;) {
    if (isClassExpression(node) || isFunctionExpression(node)) return node;
    if (!isIdentifier(node) || seen.has(node)) return undefined;
    seen.add(node);
    const declared = declaringOf(node);
    if (declared?.own !== undefined) return declared.own;
    const initializer = declared?.variable?.initializer;
    node = initializer === undefined ? undefined : unwrapped(initializer);
  }
  return undefined;
}

/** What a construction hands, and the code of what it constructs, which reads either. */
function constructedReading(call: NewExpression | CallExpression): readonly Node[] | undefined {
  if (isNewExpression(call)) {
    if (globalPathOf(unwrapped(call.expression)) !== undefined) return undefined;
    const declared = constructedDeclaration(call.expression);
    return [...(call.arguments ?? []), ...(declared === undefined ? [] : [declared])];
  }
  const declared = constructedDeclaration(call.arguments[0]);
  return [...call.arguments, ...(declared === undefined ? [] : [declared])];
}

/**
 * Of a construction of no native class, each name its arguments read, and the code of what it
 * constructs where the code declares it — a class a factory declares, whose fields read the
 * factory's formals — whole: what the instance keeps of them, the reader of a returned value does
 * not follow (`write-constructor-actuals.ts`).
 */
function constructedSelections(
  candidate: Expression,
  consumed: number,
): readonly {
  readonly name: Identifier;
  readonly path: readonly string[];
  readonly consumed: number;
  readonly kept: true;
}[] {
  return constructionsOf(candidate, new Set()).flatMap((call) => {
    const read = constructedReading(call);
    if (read === undefined) return [];
    const found: Identifier[] = [];
    const pending: Node[] = [...read];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isTypeOnly(node)) continue;
      if (isIdentifier(node)) {
        if (readsBinding(node)) found.push(node);
        continue;
      }
      node.forEachChild((child) => {
        pending.push(child);
      });
    }
    return found.map((name) => ({ name, path: [], consumed, kept: true as const }));
  });
}

/** `found`, marked as what a returned construction is handed where `selected` is of one. */
function keptWhere(
  selected: { readonly kept?: true },
  found: readonly ReturnedArgument[],
): readonly ReturnedArgument[] {
  return selected.kept === true ? found.map((each) => ({ ...each, kept: true as const })) : found;
}

/**
 * Literal result members and source-local aliases keep possible selected formal values; and, where
 * `kept` — a query of what a write reaches — what a returned construction's arguments read.
 */
function projectedSelections(answer: Expression, selectedPath: readonly string[], kept: boolean) {
  const projected: {
    readonly name: Identifier;
    readonly path: readonly (string | undefined)[];
    readonly consumed: number;
    readonly kept?: true;
  }[] = returnedSelections(answer).map((selection) => ({ ...selection, consumed: 0 }));
  for (let consumed = 0; consumed <= selectedPath.length; consumed += 1) {
    const candidates = receiverSources(answer, selectedPath.slice(0, consumed));
    for (const candidate of candidates) {
      if (!isExpression(candidate)) continue;
      const selections = returnedSelections(candidate);
      for (const selection of selections) projected.push({ ...selection, consumed });
      if (kept) projected.push(...constructedSelections(candidate, selectedPath.length));
    }
  }
  return projected;
}

/** A fixed formal binding and finite selected member path of this same callable. */
function returnedParameter(
  fn: Node,
  selection: { readonly name: Identifier; readonly path: readonly (string | undefined)[] },
  selectedPath: readonly string[],
  elements: boolean,
): ReturnedParameter | undefined {
  const implicit = implicitReturnedArgument(fn, selection.name, selection.path);
  if (implicit !== undefined) return implicit;
  const declared = declaringOf(selection.name)?.variable;
  if (declared === undefined || !isParameterDeclaration(declared)) return undefined;
  if (!isSignatureDeclaration(fn)) return undefined;
  const runtime = fn.parameters.filter(
    (parameter) => !isIdentifier(parameter.name) || parameter.name.text !== 'this',
  );
  const index = runtime.indexOf(declared);
  const parameter = runtime[index];
  if (parameter === undefined) return undefined;
  const rest = restReturnSelection(parameter, selection.name, selection.path, {
    selected: selectedPath,
    contents: elements,
  });
  if (rest !== undefined)
    return {
      index: index + rest.argumentOffset,
      path: rest.path,
      consumed: rest.consumed,
      rest: true,
      allArguments: rest.allArguments,
      opaque: rest.opaque,
      ...(rest.contained === true && { contained: true as const }),
    };
  if (
    parameter.dotDotDotToken !== undefined ||
    selection.path.includes(undefined) ||
    copiedBinding(parameter, selection.name, selection.path.length + selectedPath.length)
  )
    return undefined;
  const { keys } = takenApart(parameter.name, selection.name.text);
  return keys.includes(undefined)
    ? undefined
    : { index, path: knownKeys([...keys, ...selection.path]) };
}

/** Whether the selected result is a fresh rest shell rather than a retained object-rest child. */
function copiedBinding(
  parameter: ParameterDeclaration,
  name: Identifier,
  selectedCount: number,
): boolean {
  const bound = bindingIdentifiers(parameter.name).find((each) => each.text === name.text);
  if (bound === undefined) return true;
  for (let at: Node = bound; at !== parameter.name; at = at.parent) {
    if (!isBindingElement(at) || at.dotDotDotToken === undefined) continue;
    if (selectedCount === 0 || !isObjectBindingPattern(at.parent)) return true;
  }
  return false;
}

/** A proven fixed argument prefix, preserving each value's original lexical source node. */
function fixedPrefix(
  call: CallExpression | NewExpression,
  given: readonly Expression[],
  limit: number,
): readonly Expression[] | undefined {
  const prefix = framedArgumentPrefix(call, given, limit);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values;
}

/**
 * A native call/apply frame supplies only its original finite actual argument positions: `call`'s
 * and `bind`'s listed past the receiver, `apply`'s in its array.
 */
function borrowedArguments(call: CallExpression, count: number): readonly Expression[] | undefined {
  const reflected = globalPathOf(unwrapped(call.expression))?.join('.') === 'Reflect.apply';
  if (!reflected && LISTED.has(methodOf(call)))
    return fixedPrefix(call, call.arguments, count + 1)?.slice(1);
  const appliedSlot = reflected ? 2 : 1;
  const wrapper = fixedPrefix(call, call.arguments, appliedSlot + 1);
  const applied = wrapper?.[appliedSlot];
  if (applied === undefined) return undefined;
  const given = framedAppliedArguments(call, applied);
  return given === undefined ? undefined : fixedPrefix(call, given, count);
}

/** An unresolved argument list retains its original source values without synthesizing a rest array. */
function unresolvedArguments(frame: ReturnCall): readonly Expression[] {
  const { call } = frame;
  if (isTaggedTemplateExpression(call))
    return isTemplateExpression(call.template)
      ? call.template.templateSpans.map((span) => span.expression)
      : [];
  if (!frame.borrowed)
    return call.arguments.map((value) => (isSpreadElement(value) ? value.expression : value));
  const reflected = globalPathOf(unwrapped(call.expression))?.join('.') === 'Reflect.apply';
  if (!reflected && LISTED.has(methodOf(call)))
    return call.arguments.map((value) => (isSpreadElement(value) ? value.expression : value));
  const slot = reflected ? 2 : 1;
  const applied = fixedPrefix(call, call.arguments, slot + 1)?.[slot];
  return applied === undefined
    ? call.arguments.map((value) => (isSpreadElement(value) ? value.expression : value))
    : [applied];
}

/**
 * The actuals a call hands, as written, where the list it hands them in cannot be read by place —
 * an `apply` list the code does not show, a spread — and none where it can.
 */
export function unreadArguments(frame: ReturnCall): readonly Expression[] | undefined {
  const { call } = frame;
  if (frame.given !== undefined || isTaggedTemplateExpression(call)) return undefined;
  const listed = frame.borrowed
    ? borrowedArguments(call, Infinity)
    : fixedPrefix(call, call.arguments, Infinity);
  return listed === undefined ? unresolvedArguments(frame) : undefined;
}

/** Whether a value a function answers or throws is a formal of it, whole or by a member path. */
export function selectsFormal(fn: Node, answer: Expression): boolean {
  return returnedSelections(answer).some(
    (selected) => returnedParameter(fn, selected, [], false) !== undefined,
  );
}

/** A selected opaque rest position keeps all possible retained actuals; the shell itself stays fresh. */
function restArguments(
  frame: ReturnCall,
  selection: ReturnedParameter,
  selectedPath: readonly string[],
): readonly ReturnedArgument[] {
  const { call } = frame;
  if (isTaggedTemplateExpression(call)) {
    if (frame.borrowed || !isTemplateExpression(call.template)) return [];
    if (selection.index === 0 && selection.allArguments !== true) return [];
    const values = call.template.templateSpans.map((span) => span.expression);
    const selected =
      selection.allArguments === true
        ? values.slice(Math.max(0, selection.index - 1))
        : values.slice(selection.index - 1, selection.index);
    return selected.map((value) => {
      return {
        value,
        path: [],
        consumed: selectedPath.length,
        ...(selection.contained === true && { contained: true as const }),
      };
    });
  }
  const given =
    frame.given ??
    (frame.borrowed
      ? borrowedArguments(call, Infinity)
      : fixedPrefix(call, call.arguments, Infinity));
  let values: readonly Expression[];
  if (given === undefined) values = unresolvedArguments(frame);
  else
    values =
      selection.allArguments === true
        ? given.slice(selection.index)
        : given.slice(selection.index, selection.index + 1);
  return values.map((value) => {
    return {
      value,
      path: [],
      consumed: selectedPath.length,
      ...(selection.contained === true && { contained: true as const }),
    };
  });
}

/** The original actual and member path of a returned formal, beside lexical return origins. */
export function returnedArguments(
  fn: Node,
  answer: Expression,
  frame: ReturnCall | undefined,
  query: {
    readonly path?: readonly string[];
    readonly elements?: boolean;
    readonly kept?: boolean;
  } = {},
): readonly ReturnedArgument[] {
  if (frame === undefined) return [];
  const { path: selectedPath = [], elements = false, kept = false } = query;
  return projectedSelections(answer, selectedPath, kept).flatMap((selected) => {
    const selection = returnedParameter(
      fn,
      selected,
      selectedPath.slice(selected.consumed),
      elements,
    );
    return selection === undefined
      ? []
      : keptWhere(
          selected,
          argumentsForSelection(
            frame,
            { ...selection, consumed: (selection.consumed ?? 0) + selected.consumed },
            selectedPath,
          ),
        );
  });
}

/**
 * What `frame` hands the formal of `fn` that `read.name` reads, of the keys `read.path` reads off
 * it: the actual at the formal's place, past what a pattern takes apart, a rest from its place on.
 */
export function formalArguments(
  fn: Node,
  read: { readonly name: Identifier; readonly path: readonly string[]; readonly elements: boolean },
  frame: ReturnCall,
): readonly ReturnedArgument[] {
  const { name, path, elements } = read;
  const selection = returnedParameter(fn, { name, path: [] }, path, elements);
  return selection === undefined ? [] : argumentsForSelection(frame, selection, path);
}

function argumentsForSelection(
  frame: ReturnCall,
  selection: ReturnedParameter,
  selectedPath: readonly string[],
): readonly ReturnedArgument[] {
  if (selection.opaque === true) return restArguments(frame, selection, selectedPath);
  const { index, path, consumed = 0 } = selection;
  if (isTaggedTemplateExpression(frame.call)) {
    if (index === 0 || frame.borrowed || !isTemplateExpression(frame.call.template)) return [];
    const actual = frame.call.template.templateSpans[index - 1]?.expression;
    return actual === undefined ? [] : [{ value: actual, path, consumed }];
  }
  const given =
    frame.given ??
    (frame.borrowed
      ? borrowedArguments(frame.call, index + 1)
      : fixedPrefix(frame.call, frame.call.arguments, index + 1));
  if (given === undefined && selection.rest === true)
    return restArguments(frame, { ...selection, allArguments: true }, selectedPath);
  return givenActual(frame, given?.[index], { index, path, consumed });
}

/** The actual a fixed formal takes, and the member of it the frame hands, where it hands one. */
function givenActual(
  frame: ReturnCall,
  actual: Expression | undefined,
  selection: {
    readonly index: number;
    readonly path: readonly string[];
    readonly consumed: number;
  },
): readonly ReturnedArgument[] {
  if (actual === undefined) return [];
  const within = frame.givenPaths?.[selection.index] ?? [];
  return [{ value: actual, path: [...within, ...selection.path], consumed: selection.consumed }];
}

/** A construction selects original fixed formal arguments without inventing call or receiver syntax. */
export function returnedConstructionArguments(
  fn: Node,
  answer: Expression,
  call: NewExpression,
  query: { readonly path: readonly string[]; readonly elements: boolean; readonly kept?: boolean },
): readonly ReturnedArgument[] {
  return projectedSelections(answer, query.path, query.kept === true).flatMap((selected) => {
    const selection = returnedParameter(
      fn,
      selected,
      query.path.slice(selected.consumed),
      query.elements,
    );
    return selection === undefined
      ? []
      : keptWhere(
          selected,
          constructionArgumentsForSelection(
            call,
            { ...selection, consumed: (selection.consumed ?? 0) + selected.consumed },
            query.path,
          ),
        );
  });
}

function constructionArgumentsForSelection(
  call: NewExpression,
  selection: ReturnedParameter,
  selectedPath: readonly string[],
): readonly ReturnedArgument[] {
  const given = fixedPrefix(
    call,
    call.arguments ?? [],
    selection.rest === true ? Infinity : selection.index + 1,
  );
  if (given === undefined) {
    return (call.arguments ?? []).map((value) => {
      return {
        value: isSpreadElement(value) ? value.expression : value,
        path: [],
        consumed: selectedPath.length,
        uncertain: true as const,
      };
    });
  }
  const { index, path, consumed = 0 } = selection;
  const values =
    selection.allArguments === true ? given.slice(index) : given.slice(index, index + 1);
  return values.map((value) => {
    return {
      value,
      path: selection.opaque === true ? [] : path,
      consumed: selection.opaque === true ? selectedPath.length : consumed,
      ...(selection.contained === true && { contained: true as const }),
      ...(selection.opaque === true && { uncertain: true as const }),
    };
  });
}
