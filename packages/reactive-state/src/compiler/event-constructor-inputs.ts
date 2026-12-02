import {
  type CallExpression,
  type ClassDeclaration,
  type ClassExpression,
  type Expression,
  type Node,
  type ParameterDeclaration,
  isBinaryExpression,
  isCallExpression,
  isConstructorDeclaration,
  isClassDeclaration,
  isClassExpression,
  isExpression,
  isSetAccessorDeclaration,
  isIdentifier,
  isNewExpression,
  isSpreadElement,
  isTypeNode,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { constructorDescriptorInputs } from './event-constructor-descriptors.ts';
import { framedSelectedMembers, framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { receiverSources } from './receiver-sources.ts';
import { membersOff } from './write-await-selections.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

type LocalClass = ClassDeclaration | ClassExpression;
const REFLECT: ReadonlySet<string> = new Set(['Reflect.construct']);
const ASSIGN: ReadonlySet<string> = new Set(['Object.assign']);
const WRITES: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);
const PARAMETER_PROPERTIES: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.PrivateKeyword,
  SyntaxKind.ProtectedKeyword,
  SyntaxKind.PublicKeyword,
  SyntaxKind.ReadonlyKeyword,
]);

/** A constructor-written instance field may retain source-written construction arguments. */
export function constructorFieldInputs(
  value: Expression,
  classes: readonly LocalClass[],
  name: string | undefined,
  rest: readonly (string | undefined)[] = [],
): readonly Expression[] {
  const constructors = classes.flatMap((owner) => owner.members.filter(isConstructorDeclaration));
  const matching = constructors.filter((ctor) => {
    const property = ctor.parameters.some((parameter) => parameterProperty(parameter, name));
    return property || (ctor.body !== undefined && fieldWritten(ctor.body, name));
  });
  if (matching.length === 0) return [];
  const argumentsList = [
    ...constructionArguments(value),
    ...constructors.flatMap((ctor) => (ctor.body === undefined ? [] : superArguments(ctor.body))),
  ];
  const defaults = matching.flatMap((ctor) =>
    ctor.parameters.flatMap((parameter) => parameterDefault(parameter)),
  );
  const written = matching.flatMap((ctor) =>
    ctor.body === undefined ? [] : fieldWriteInputs(ctor.body, [name, ...rest]),
  );
  const inputs = [...argumentsList, ...defaults];
  const selected =
    rest.length === 0
      ? []
      : inputs.flatMap((input) => receiverSources(input, rest).filter(isExpression));
  return [...inputs, ...selected, ...written];
}

/** Source-written constructor assignments may provide an instance callable. */
export function constructorWrittenFieldInputs(
  classes: readonly LocalClass[],
  keys: readonly (string | undefined)[],
): readonly Expression[] {
  return classes.flatMap((owner) => {
    return owner.members
      .filter(isConstructorDeclaration)
      .flatMap((ctor) => (ctor.body === undefined ? [] : fieldWriteInputs(ctor.body, keys)));
  });
}

/** A written parameter property supplies its matching instance field. */
function parameterProperty(parameter: ParameterDeclaration, name: string | undefined): boolean {
  return (
    isIdentifier(parameter.name) &&
    (name === undefined || parameter.name.text === name) &&
    parameter.modifiers?.some((modifier) => PARAMETER_PROPERTIES.has(modifier.kind)) === true
  );
}

/** A source default can supply an omitted construction argument. */
function parameterDefault(parameter: ParameterDeclaration): readonly Expression[] {
  return parameter.initializer === undefined ? [] : [parameter.initializer];
}

/** Direct and native reflected construction retain their written argument candidates. */
function constructionArguments(value: Expression): readonly Expression[] {
  let given: readonly Expression[] | undefined;
  if (isNewExpression(value)) given = value.arguments ?? [];
  else if (isCallExpression(value)) {
    const array = nativePrefixArguments(value, REFLECT, 2)?.[1];
    given = array === undefined ? undefined : framedAppliedArguments(value, array);
  }
  if (given === undefined || (!isNewExpression(value) && !isCallExpression(value))) return [];
  const prefix = framedArgumentPrefix(value, given, Infinity);
  const spread = given.flatMap((argument) => spreadValues(argument, value));
  return [...prefix.values, ...(prefix.alternatives ?? []), ...spread];
}

/** An opaque spread contributes each source-written element as a possible argument. */
function spreadValues(argument: Expression, point: Expression): readonly Expression[] {
  return isSpreadElement(argument)
    ? framedSelectedMembers(argument.expression, [], point).map((item) => item.value)
    : [];
}

/** Source-written super calls may forward values into a base constructor's fields. */
function superArguments(body: Node): readonly Expression[] {
  const pending: Node[] = [body];
  const found: Expression[] = [];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node !== body && deferred(node)) continue;
    if (isCallExpression(node) && node.expression.kind === SyntaxKind.SuperKeyword) {
      const prefix = framedArgumentPrefix(node, node.arguments, Infinity);
      found.push(
        ...prefix.values,
        ...(prefix.alternatives ?? []),
        ...node.arguments.flatMap((argument) => spreadValues(argument, node)),
      );
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/** Direct source-written constructor assignments may give the selected instance field. */
function fieldWritten(body: Node, name: string | undefined): boolean {
  const pending: Node[] = [body];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node !== body && deferred(node)) continue;
    if (isBinaryExpression(node) && WRITES.has(node.operatorToken.kind)) {
      const target = membersOff(node.left, []);
      if (
        target.of.kind === SyntaxKind.ThisKeyword &&
        target.keys.length > 0 &&
        (name === undefined || target.keys[0] === undefined || target.keys[0] === name)
      )
        return true;
    }
    if (
      isCallExpression(node) &&
      (assignInputs(node, [name]).length > 0 ||
        constructorDescriptorInputs(node, [name]).length > 0)
    )
      return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Source-written assignments retain their original RHS at the selected field path. */
function fieldWriteInputs(
  body: Node,
  keys: readonly (string | undefined)[],
): readonly Expression[] {
  const pending: Node[] = [body];
  const found: Expression[] = [];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node !== body && deferred(node)) continue;
    found.push(...binaryWriteInputs(node, keys));
    if (isCallExpression(node))
      found.push(...assignInputs(node, keys), ...constructorDescriptorInputs(node, keys));
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/** A written assignment retains its RHS at the selected instance field path. */
function binaryWriteInputs(
  node: Node,
  keys: readonly (string | undefined)[],
): readonly Expression[] {
  if (!isBinaryExpression(node) || !WRITES.has(node.operatorToken.kind)) return [];
  const target = membersOff(node.left, []);
  if (target.of.kind !== SyntaxKind.ThisKeyword || !pathsOverlap(target.keys, keys)) return [];
  const rest = keys.slice(target.keys.length);
  return rest.length === 0 ? [node.right] : receiverSources(node.right, rest).filter(isExpression);
}

/** A native Object.assign may copy a source-written member onto this instance. */
function assignInputs(
  call: CallExpression,
  keys: readonly (string | undefined)[],
): readonly Expression[] {
  const args = nativePrefixArguments(call, ASSIGN, Infinity);
  if (args === undefined || args[0]?.kind !== SyntaxKind.ThisKeyword) return [];
  return args.slice(1).flatMap((source) => {
    const values = receiverSources(source, keys).filter(isExpression);
    if (keys.includes(undefined)) return values;
    const selected = framedSelectedValues(source, keys as readonly string[], call);
    return [
      ...values,
      ...selected.filter((each) => each.keys.length === 0).map((each) => each.value),
    ];
  });
}

/** An unknown key conservatively overlaps either written or selected member. */
function pathsOverlap(
  written: readonly (string | undefined)[],
  selected: readonly (string | undefined)[],
): boolean {
  if (written.length === 0) return false;
  return written
    .slice(0, selected.length)
    .every(
      (key, index) => key === undefined || selected[index] === undefined || key === selected[index],
    );
}

/** Nested callable, class and type bodies do not run merely by entering a constructor. */
function deferred(node: Node): boolean {
  return (
    isAnswering(node) ||
    isClassDeclaration(node) ||
    isClassExpression(node) ||
    isSetAccessorDeclaration(node) ||
    isConstructorDeclaration(node) ||
    isTypeNode(node)
  );
}
