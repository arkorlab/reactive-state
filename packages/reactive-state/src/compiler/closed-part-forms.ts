import {
  type ArrayLiteralExpression,
  type BinaryExpression,
  type BindingElement,
  type CallExpression,
  type ExportAssignment,
  type Expression,
  type ForOfStatement,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isConditionalExpression,
  isExportAssignment,
  isForOfStatement,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTemplateSpan,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  type PropertyAssignment,
  type ShorthandPropertyAssignment,
  type SpreadElement,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { GIVING, isMember, type Member, memberName } from './closed-kept-carried.ts';
import { DRIZZLE_CHANGING } from './closed-kept-lists.ts';
import { functionOf } from './closed-kept-names.ts';
import { answerSteps } from './closed-part-answers.ts';
import { callSteps, constructionSteps, spreadSteps, templateSteps } from './closed-part-calls.ts';
import { methodSteps } from './closed-part-methods.ts';
import {
  ANY,
  type Held,
  type Placed,
  placed,
  placeNamed,
  placeRead,
  placesOf,
  reaches,
  spreadInto,
} from './closed-part-places.ts';
import { given, goes, kept, names, READ, type Steps, written } from './closed-part-steps.ts';
import { type Parts } from './closed-parts.ts';
import { givesPrototype } from './closed-whole.ts';
import { isBuiltInPlace } from './drizzle-built.ts';
import { runsPerCall } from './kept-code.ts';
import { insideOf, isTarget, useOf } from './uses.ts';

/**
 * What the code around a value does with what it holds of a constant, by the form it stands in, as
 * the closed rule of what a module keeps between calls follows it (`closed-part-uses.ts`): each form
 * the rule knows says where it takes it (`FORMS`, `PASSES`), or only reads it (`READS_ALONE`), and
 * **any other keeps the constant** (`stepsOf`) — a `throw`, a `yield`, a class's field, and whatever
 * the language writes that no list here names.
 */

/** A value: the node it stands in, its own, and what it holds. */
interface Use<Form extends Node> {
  readonly at: Node;
  readonly form: Form;
  readonly held: readonly Held[];
}

/** What a form does with a value that stands in it. */
type Reader<Form extends Node> = (use: Use<Form>, parts: Parts) => Steps;

/** The forms that answer the value within them as it is: of a promise, what it settles to. */
const PASSES: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AsExpression,
  SyntaxKind.AwaitExpression,
  SyntaxKind.NonNullExpression,
  SyntaxKind.ParenthesizedExpression,
  SyntaxKind.SatisfiesExpression,
  SyntaxKind.TypeAssertionExpression,
]);

/**
 * The forms that only read the value within them, whatever it is: a condition, a key, an operand of
 * a number's, a statement; and what an element of React's is given, as React's components write no
 * prop (`closed-kept-declared.ts`, the known limits).
 */
const READS_ALONE: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.CaseClause,
  SyntaxKind.ComputedPropertyName,
  SyntaxKind.DeleteExpression,
  SyntaxKind.DoStatement,
  SyntaxKind.ExpressionStatement,
  SyntaxKind.ForInStatement,
  SyntaxKind.ForStatement,
  SyntaxKind.IfStatement,
  SyntaxKind.JsxClosingElement,
  SyntaxKind.JsxExpression,
  SyntaxKind.JsxOpeningElement,
  SyntaxKind.JsxSelfClosingElement,
  SyntaxKind.JsxSpreadAttribute,
  SyntaxKind.PostfixUnaryExpression,
  SyntaxKind.PrefixUnaryExpression,
  SyntaxKind.SwitchStatement,
  SyntaxKind.TypeOfExpression,
  SyntaxKind.VoidExpression,
  SyntaxKind.WhileStatement,
]);

/** The operators that answer their right operand: a part is no falsy value. */
const ANSWERS_RIGHT: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.CommaToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The operators that answer their left operand, where it is a part of a constant. */
const ANSWERS_LEFT: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** Of an operator: an operand it answers, and what an assignment gives its target. */
function operatorSteps({ at, form, held }: Use<BinaryExpression>): Steps {
  const { left, operatorToken, right } = form;
  const operator = operatorToken.kind;
  if (right !== at) {
    // The target of `=` is a name given another value: the constant is as it was.
    return ANSWERS_LEFT.has(operator) ? goes(form, held) : READ;
  }
  if (GIVING.has(operator)) {
    return [...given(left, form, held), ...goes(form, held)];
  }
  return ANSWERS_RIGHT.has(operator) ? goes(form, held) : READ;
}

/**
 * Whether `value`, written in a literal, is what a builder of Drizzle's made, by its name, `COUNTED`,
 * or as a member of a module's whole by a name or a key the code writes, `fragments.COUNTED`,
 * `fragments['COUNTED']` (`Parts.isBuilt`), not by a key it computes; or written there,
 * `integer('created_at')` (`isBuiltInPlace`).
 */
function isBuiltValue(value: Expression, parts: Parts): boolean {
  const named = insideOf(value);
  if (isIdentifier(named)) {
    return parts.isBuilt(named);
  }
  if (isBuiltInPlace(named)) {
    return true;
  }
  if (!isMember(named)) {
    return false;
  }
  const key = memberName(named);
  const whole = insideOf(named.expression);
  return key !== undefined && isIdentifier(whole) && parts.isBuilt(whole, key);
}

/**
 * What `literal` holds at each place, as `placesOf` says, but of a list each element at its index
 * where nothing is spread before it, as the parts hold it (`Parts.#listed`): `entries[1]` of
 * `[COUNTED, { … }]` is no fragment. What a spread gives it is none of these.
 */
function slotsOf(literal: ArrayLiteralExpression | ObjectLiteralExpression): readonly Placed[] {
  if (!isArrayLiteralExpression(literal)) {
    return placesOf(literal);
  }
  const spread = literal.elements.findIndex((each) => isSpreadElement(each));
  return literal.elements.flatMap((value, index) => {
    const place = spread === -1 || index < spread ? String(index) : ANY.index;
    return isSpreadElement(value) ? [] : [{ place, value }];
  });
}

/**
 * The call of a method of a builder's that changes the value it is called on (`DRIZZLE_CHANGING`),
 * each time a function is called, where that value is `member`, read off what holds `held`, and a
 * literal of the constant itself writes there what a builder made (`isBuiltValue`):
 * `groups.COUNTED.append(…)` of `const groups = { COUNTED }`, and
 * `timestamps.createdAt.notNull()` of `const timestamps = { createdAt: integer('created_at') }`.
 * The parts hold no value of such a name, as no other code changes it, and hold one written there
 * as itself (`Parts`), whatever method is called of it; and such a call as the module loads runs
 * once.
 */
function builtChanged(
  member: Member,
  held: readonly Held[],
  parts: Parts,
): CallExpression | undefined {
  const { at: receiver, parent: method } = useOf(member);
  const name = isMember(method) && method.expression === receiver ? memberName(method) : undefined;
  const { at: callee, parent: call } = useOf(method);
  const isCalled = isCallExpression(call) && call.expression === callee && runsPerCall(call);
  if (!isCalled || !DRIZZLE_CHANGING.has(name ?? '')) {
    return undefined;
  }
  const read = placeRead(member);
  const isBuiltAt = ({ place, value }: Placed): boolean =>
    place !== undefined && reaches(place, read) && isBuiltValue(value, parts);
  const holdsBuilt = ({ at, part }: Held): boolean => {
    const isLiteral =
      typeof part !== 'string' &&
      (isObjectLiteralExpression(part) || isArrayLiteralExpression(part));
    return at.length === 0 && isLiteral && slotsOf(part).some((each) => isBuiltAt(each));
  };
  return held.some((each) => holdsBuilt(each)) ? call : undefined;
}

/**
 * Of a member: one of the value written, called or read; and the value at a member a literal holds
 * of what a builder made, changed by a method of a builder's (`builtChanged`), writes the constant.
 */
function memberSteps({ at, form: member, held }: Use<Member>, parts: Parts): Steps {
  if (member.expression !== at) {
    return READ;
  }
  const { at: whole, parent } = useOf(member);
  if (isTarget(whole)) {
    // `(columns[status] ??= []).push(title)`: what the member holds is answered where it holds any.
    const isAnswered = isBinaryExpression(parent) && ANSWERS_LEFT.has(parent.operatorToken.kind);
    const each = isAnswered ? parts.read(held, placeRead(member)) : [];
    return [...written(member, held), ...goes(member, each)];
  }
  if (isTaggedTemplateExpression(parent) && parent.tag === whole) {
    // A method called as a template's tag, `box.push\`${id}\``, is called of the value: kept, as the
    // rule reads no call so written.
    return kept(parent, held);
  }
  if (isCallExpression(parent) && parent.expression === whole) {
    return methodSteps({ call: parent, held, name: memberName(member) }, parts);
  }
  const changed = builtChanged(member, held, parts);
  return [
    ...(changed === undefined ? READ : written(changed, held)),
    ...goes(member, parts.read(held, placeRead(member))),
  ];
}

/** Of a list written: an element of it, unless the list is a pattern, which gives a name a value. */
function listSteps({ at, form: list, held }: Use<ArrayLiteralExpression>): Steps {
  return isTarget(at) ? READ : goes(list, placed(ANY.index, held));
}

/** Of a list spread into another, or into a call. */
function spreadListSteps({ at, form: spread, held }: Use<SpreadElement>, parts: Parts): Steps {
  const { parent } = spread;
  const each = parts.read(held, ANY.index);
  if (isArrayLiteralExpression(parent)) {
    return isTarget(at) ? READ : goes(parent, placed(ANY.index, each));
  }
  return spreadSteps(parent, each, parts);
}

/** Of a member written, `{ plans: PLANS }`; kept, of one that gives the object its prototype. */
function propertySteps({ at, form: member, held }: Use<PropertyAssignment>): Steps {
  if (isTarget(at)) {
    return READ;
  }
  return givesPrototype(member)
    ? kept(member, held)
    : goes(member.parent, placed(placeNamed(member.name), held));
}

/** Of a member written by its name alone, `{ plans }`; or of the default a pattern gives that name. */
function shorthandSteps({ at, form, held }: Use<ShorthandPropertyAssignment>): Steps {
  const { name, parent } = form;
  if (name !== at) {
    return given(name, form, held);
  }
  return isTarget(at) ? READ : goes(parent, placed(placeNamed(name), held));
}

/** Of a loop: each element of the value, which its variable or its target is given. */
function loopSteps({ at, form: loop, held }: Use<ForOfStatement>, parts: Parts): Steps {
  const { expression, initializer } = loop;
  if (expression !== at) {
    return READ;
  }
  const each = parts.read(held, ANY.index);
  return isVariableDeclarationList(initializer)
    ? names(initializer.declarations[0]?.name, each)
    : given(initializer, loop, each);
}

/** Of the default of a parameter or of a pattern's element: what its name may hold. */
function defaultSteps({ form, held }: Use<BindingElement | ParameterDeclaration>): Steps {
  // `constructor(private items = ITEMS)` gives a member of its class the value too.
  const isMemberToo = isParameterDeclaration(form) && (form.modifiers?.length ?? 0) > 0;
  return isMemberToo ? kept(form, held) : names(form.name, held);
}

/**
 * Of a variable's declaration, or of the default a module exports: of one whose declaration tells
 * all it holds (`Parts.tells`), each use is read of its own name; of any other, of the names here.
 */
function declarationSteps(
  { form, held }: Use<ExportAssignment | VariableDeclaration>,
  parts: Parts,
): Steps {
  if (parts.tells(form)) {
    return READ;
  }
  return isVariableDeclaration(form) ? names(form.name, held) : kept(form, held);
}

/** What `read` does with a value that stands in a form `is` tells; none of any other form. */
function readBy<Form extends Node>(
  is: (node: Node) => node is Form,
  read: Reader<Form>,
): (use: Use<Node>, parts: Parts) => Steps | undefined {
  return (use, parts) =>
    is(use.form) ? read({ at: use.at, form: use.form, held: use.held }, parts) : undefined;
}

/** What each form that takes a value somewhere does with it. */
const FORMS = [
  readBy(isMember, memberSteps),
  readBy(isCallExpression, ({ at, form: call, held }: Use<CallExpression>, parts) =>
    callSteps(at, call, held, parts),
  ),
  readBy(isBinaryExpression, operatorSteps),
  readBy(isConditionalExpression, ({ at, form: either, held }) =>
    either.condition === at ? READ : goes(either, held),
  ),
  readBy(isVariableDeclaration, declarationSteps),
  readBy(isExportAssignment, declarationSteps),
  readBy(isParameterDeclaration, defaultSteps),
  readBy(isBindingElement, defaultSteps),
  readBy(isArrayLiteralExpression, listSteps),
  readBy(isSpreadElement, spreadListSteps),
  readBy(isPropertyAssignment, propertySteps),
  readBy(isShorthandPropertyAssignment, shorthandSteps),
  readBy(isSpreadAssignment, ({ at, form: spread, held }, parts) =>
    isTarget(at) ? READ : goes(spread.parent, spreadInto(spread, parts.opened(held))),
  ),
  readBy(isForOfStatement, loopSteps),
  readBy(isArrowFunction, ({ at, form: fn, held }, parts) => answerSteps(fn, at, held, parts)),
  readBy(isReturnStatement, ({ form: answer, held }, parts) => {
    const fn = functionOf(answer);
    return fn === undefined ? kept(answer, held) : answerSteps(fn, answer, held, parts);
  }),
  readBy(isNewExpression, ({ at, form: made, held }, parts) =>
    constructionSteps(at, made, held, parts),
  ),
  readBy(isTemplateSpan, ({ form: span, held }, parts) => templateSteps(span, held, parts)),
];

/** What the form the value `at` stands in does with what it holds (see above). */
export function stepsOf(at: Node, held: readonly Held[], parts: Parts): Steps {
  const { parent } = at;
  if (PASSES.has(parent.kind)) {
    return goes(parent, held);
  }
  if (READS_ALONE.has(parent.kind)) {
    return READ;
  }
  for (const read of FORMS) {
    const steps = read({ at, form: parent, held }, parts);
    if (steps !== undefined) {
      return steps;
    }
  }
  return kept(parent, held);
}
