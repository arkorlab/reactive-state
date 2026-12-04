import {
  type BindingElement,
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isArrowFunction,
  isBindingElement,
  isCallExpression,
  isIdentifier,
  isNewExpression,
  isObjectBindingPattern,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSourceFile,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTemplateExpression,
  type NewExpression,
  type Node,
  type ParameterDeclaration,
  type TaggedTemplateExpression,
} from 'typescript/ast';

import { isFunctionLike } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { calleeBodies } from './returned-answers.ts';
import { bindingIdentifiers } from './scope.ts';
import { declaringOf } from './write-declarations.ts';
import { memberName } from './write-member-names.ts';
import {
  ANY,
  INDEX,
  inElement,
  isItself,
  type Path,
  pathKey,
  under,
  WITHIN,
} from './write-paths.ts';

/**
 * What a call of a function of the application's hands back of what it hands the function
 * (`written-aliases.ts`): where what the call answers is a parameter of the function's own —
 * `identity(viewer)` of `function identity(target) { return target; }` — the argument the call hands
 * at the parameter's place, read where the call stands; of a rest parameter, and of `arguments`, the
 * arguments from its place, by their places; of a name a parameter's pattern takes apart, the member
 * of its argument the pattern reads — of a rest element of an array's pattern, any element; of an
 * object's, the member of the same name; of a key the code computes, any member. What the call
 * answers comes closed over what the names it reaches hold (`returned-answers.ts`, `closedOver`):
 * a parameter a variable, a default or a loop's variable holds among it, `const held = target;
 * return held;`. A spread hands any of its elements at any place from its own, and makes the places
 * of the arguments after it any from theirs on — but a spread of an array's literal hands its
 * elements, each at its place;
 * TypeScript's `this` parameter takes no place. A call hands the functions it runs: what it calls,
 * its arguments; what it borrows by `call`, what follows `this`, and by `apply`, the elements of the
 * list — of an array's literal, each at its place; else any, at any — and a `bind` called at once,
 * what it binds, then the call's own; what `Reflect.apply` and `Promise.try` run, what they hand
 * it; and a tag of a template, the strings, then each substitution. Each argument is read once a
 * call however many names reach it.
 */

/** A name a write reaches, and where it lands in what the name holds. */
interface Reached {
  readonly name: Identifier;
  readonly path: Path;
}

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/** An argument as a call hands it: a value at its place, or a list spread there (`spread`). */
interface Argument {
  readonly value: Expression;
  readonly spread: boolean;
}

/** An argument a parameter reads, and where a write lands in it. */
interface Handed {
  readonly value: Expression;
  readonly path: Path;
}

/** The functions a call runs, and what it hands them. */
interface Run {
  readonly bodies: readonly Node[];
  readonly given: readonly Argument[];
}

/**
 * The arguments `list` writes, each a value or a spread list — of a spread of an array's literal,
 * each of its elements at its place.
 */
function argumentsOf(list: readonly Expression[]): readonly Argument[] {
  return list.flatMap((each): readonly Argument[] => {
    if (!isSpreadElement(each)) {
      return [{ spread: false, value: each }];
    }
    const spread = unwrapped(each.expression);
    return isArrayLiteralExpression(spread)
      ? argumentsOf(spread.elements)
      : [{ spread: true, value: each.expression }];
  });
}

/** What `list`, a list handed as arguments, hands: of an array's literal, its elements; else any. */
function listed(list: Expression | undefined): readonly Argument[] {
  if (list === undefined) {
    return [];
  }
  const at = unwrapped(list);
  return isArrayLiteralExpression(at) ? argumentsOf(at.elements) : [{ spread: true, value: list }];
}

/** The place `parameter` of `fn` is handed what a call hands: TypeScript's `this` takes none. */
function placeOf(fn: Node, parameter: ParameterDeclaration): number {
  const { parameters = [] } = fn as { readonly parameters?: readonly ParameterDeclaration[] };
  const [first] = parameters;
  const shift = first !== undefined && isIdentifier(first.name) && first.name.text === 'this';
  return parameters.indexOf(parameter) - Number(shift);
}

/** The key an element of an object's pattern (`element`) reads its member by; none it cannot name. */
function memberKeyOf({ name, propertyName }: BindingElement): string | undefined {
  if (propertyName !== undefined) {
    return memberName(propertyName);
  }
  return name !== undefined && isIdentifier(name) ? name.text : undefined;
}

/**
 * Where a write that lands at `path` of what `element`, a pattern's, binds lands in what the pattern
 * takes apart: under the key it reads — an element's place, a member's name; of a rest element of
 * an array's pattern, any element, and of an object's, the member of the same name; of a key the
 * code computes, any member; none of what a rest element makes itself.
 */
function patternPath(element: Node, path: Path): Path | undefined {
  if (!isBindingElement(element)) {
    return path;
  }
  const pattern = element.parent;
  if (element.dotDotDotToken !== undefined) {
    if (isItself(path)) {
      return undefined;
    }
    return isArrayBindingPattern(pattern) ? under(ANY, inElement(path)) : path;
  }
  if (isArrayBindingPattern(pattern)) {
    return under(String(pattern.elements.indexOf(element)), path);
  }
  return isObjectBindingPattern(pattern) ? under(memberKeyOf(element) ?? ANY, path) : undefined;
}

/**
 * Where a write that lands at `path` of `name`, a name `parameter` binds, lands in what the
 * parameter is handed: through each pattern around the name's binding, innermost first
 * (`patternPath`); none past one it cannot name.
 */
function pathOf(name: Identifier, parameter: ParameterDeclaration, path: Path): Path | undefined {
  const bound = bindingIdentifiers(parameter.name).find((each) => each.text === name.text);
  if (bound === undefined) {
    return undefined;
  }
  let at: Path | undefined = path;
  for (let node: Node = bound.parent; node !== parameter; node = node.parent) {
    at = patternPath(node, at);
    if (at === undefined) {
      return undefined;
    }
  }
  return at;
}

/** What `given` hands at `place`, where `path` lands in it (see above). */
function argumentsAt(given: readonly Argument[], place: number, path: Path): readonly Handed[] {
  const found: Handed[] = [];
  let at = 0;
  let loose = false;
  for (const { spread, value } of given) {
    if (spread) {
      if (at <= place) {
        loose = true;
        found.push({ path: under(ANY, path), value });
      }
      continue;
    }
    if (loose ? at <= place : at === place) {
      found.push({ path, value });
    }
    at += 1;
  }
  return found;
}

/** What `given` hands from `place` on, each where `path` lands in it: of a spread, any element. */
function argumentsFrom(given: readonly Argument[], place: number, path: Path): readonly Handed[] {
  const found: Handed[] = [];
  let at = 0;
  let loose = false;
  for (const { spread, value } of given) {
    if (spread) {
      loose = true;
      found.push({ path: under(ANY, path), value });
      continue;
    }
    if (loose || at >= place) {
      found.push({ path, value });
    }
    at += 1;
  }
  return found;
}

/**
 * What a rest parameter at `place`, an array made for the call, holds of `given` where `path` lands
 * in it: of an element by its place, the argument there; of any, or anywhere within, each from
 * `place` on; none of the array itself, nor of a member of it no argument is.
 */
function restAt(given: readonly Argument[], place: number, path: Path): readonly Handed[] {
  const [key] = path.keys;
  const rest = inElement(path);
  if (key !== undefined && INDEX.test(key)) {
    return argumentsAt(given, place + Number(key), rest);
  }
  return key === ANY || (key === undefined && path.below) ? argumentsFrom(given, place, rest) : [];
}

/** The function whose `arguments` a read of it (`name`) is: the nearest around it but an arrow. */
function argumentsOwnerOf(name: Node): Node | undefined {
  for (let at = name.parent; !isSourceFile(at); at = at.parent) {
    if (isFunctionLike(at) && !isArrowFunction(at)) {
      return at;
    }
  }
  return undefined;
}

/**
 * The function `name` reads a parameter of, and the parameter — of `arguments`, which no
 * declaration gives, the function it reads the arguments of, and none; none of another name.
 */
function parameterOf(
  name: Identifier,
): { readonly fn: Node; readonly parameter: ParameterDeclaration | undefined } | undefined {
  const declared = declaringOf(name);
  if (declared === undefined) {
    const fn = name.text === 'arguments' ? argumentsOwnerOf(name) : undefined;
    return fn === undefined ? undefined : { fn, parameter: undefined };
  }
  const parameter = declared.variable;
  return parameter !== undefined && isParameterDeclaration(parameter)
    ? { fn: parameter.parent, parameter }
    : undefined;
}

/**
 * What `given` hands `name` where a write lands at `path` of it: of a parameter of one of `bodies`,
 * by its place (see above); of `arguments` of one, all it is handed, from the first.
 */
function handedTo(name: Identifier, path: Path, { bodies, given }: Run): readonly Handed[] {
  const owner = parameterOf(name);
  if (owner === undefined || !bodies.includes(owner.fn)) {
    return [];
  }
  const { fn, parameter } = owner;
  if (parameter === undefined) {
    return restAt(given, 0, path);
  }
  const place = placeOf(fn, parameter);
  const at = place >= 0 ? pathOf(name, parameter, path) : undefined;
  if (at === undefined) {
    return [];
  }
  return parameter.dotDotDotToken === undefined
    ? argumentsAt(given, place, at)
    : restAt(given, place, at);
}

/** The functions `call` borrows or binds, and what it hands them (see above). */
function borrowedRuns(call: CallExpression, callee: Expression): readonly Run[] {
  const [, ...rest] = call.arguments;
  if (isPropertyAccessExpression(callee) && callee.name.text === 'call') {
    return [{ bodies: calleeBodies(callee.expression) ?? [], given: argumentsOf(rest) }];
  }
  if (isPropertyAccessExpression(callee) && callee.name.text === 'apply') {
    return [{ bodies: calleeBodies(callee.expression) ?? [], given: listed(rest[0]) }];
  }
  const made = isCallExpression(callee) ? unwrapped(callee.expression) : undefined;
  if (made === undefined || !isPropertyAccessExpression(made) || made.name.text !== 'bind') {
    return [];
  }
  const [, ...bound] = (callee as CallExpression).arguments;
  const given = [...argumentsOf(bound), ...argumentsOf(call.arguments)];
  return [{ bodies: calleeBodies(made.expression) ?? [], given }];
}

/** The functions `call`, a call or a tagged template, runs, and what it hands them (see above). */
function runBy(call: CallExpression | NewExpression | TaggedTemplateExpression): readonly Run[] {
  if (isNewExpression(call)) {
    // What a construction hands the constructors it runs.
    const runs = [
      {
        bodies: calleeBodies(unwrapped(call.expression)) ?? [],
        given: argumentsOf(call.arguments ?? []),
      },
    ];
    return runs.filter(({ bodies }) => bodies.length > 0);
  }
  if (isTaggedTemplateExpression(call)) {
    const { template } = call;
    const substitutions = isTemplateExpression(template)
      ? template.templateSpans.map((span) => span.expression)
      : [];
    const given = [{ spread: false, value: template }, ...argumentsOf(substitutions)];
    return [{ bodies: calleeBodies(call.tag) ?? [], given }].filter(
      ({ bodies }) => bodies.length > 0,
    );
  }
  const callee = unwrapped(call.expression);
  const [first, ...rest] = call.arguments;
  const runs: Run[] = [
    { bodies: calleeBodies(callee) ?? [], given: argumentsOf(call.arguments) },
    ...borrowedRuns(call, callee),
  ];
  const global = globalPathOf(callee)?.join('.');
  if (first !== undefined && global === 'Reflect.apply') {
    runs.push({ bodies: calleeBodies(first) ?? [], given: listed(rest[1]) });
  }
  if (first !== undefined && global === 'Promise.try') {
    runs.push({ bodies: calleeBodies(first) ?? [], given: argumentsOf(rest) });
  }
  return runs.filter(({ bodies }) => bodies.length > 0);
}

/**
 * What `call` hands `name` whole — a parameter of a function it runs, or its `arguments`: the
 * arguments at the parameter's place, of a rest from it on, of a spread the list (see above); none
 * of another name. What a promise a function answers rejects with reads it of a parameter
 * (`handed-invocations.ts`).
 */
export function argumentsTo(name: Identifier, call: CallExpression): readonly Expression[] {
  return runBy(call).flatMap((run) => handedTo(name, WITHIN, run).map(({ value }) => value));
}

/** `path` as text: what a name, or an argument, is read once by. */
function pathText(path: Path): string {
  return pathKey(path);
}

/** Whether `node` at `path` is new to `seen`, which it is added to. */
function added(seen: Map<Node, Set<string>>, node: Node, path: Path): boolean {
  const paths = seen.get(node) ?? new Set<string>();
  seen.set(node, paths);
  const text = pathText(path);
  if (paths.has(text)) {
    return false;
  }
  paths.add(text);
  return true;
}

/**
 * What `runs` hand the parameter `each` reaches — of a name of no function's parameter, nothing —
 * read by `parts`: each argument once a call (`values`).
 */
function argumentsHanded<Reach extends Reached>(
  each: Reach,
  runs: readonly Run[],
  values: Map<Node, Set<string>>,
  parts: Parts<Reach>,
): readonly Reach[] {
  const handed = runs.flatMap((run) => handedTo(each.name, each.path, run));
  return handed.flatMap(({ path, value }) =>
    added(values, value, path) ? parts(value, path) : [],
  );
}

/** Whether `name` reads a parameter of a function, or its `arguments` (see above). */
export function isParameterName(name: Identifier): boolean {
  return parameterOf(name) !== undefined;
}

/**
 * The parameter `name` reads — of `arguments`, the function whose arguments it reads; none of
 * another name.
 */
export function parameterRead(name: Identifier): Node | undefined {
  const owner = parameterOf(name);
  return owner === undefined ? undefined : (owner.parameter ?? owner.fn);
}

/**
 * What `call` hands back of what it hands the functions it runs (see above), of the names
 * `answered`, what the call answers, reached — closed over what they hold: each argument a parameter
 * of theirs reads, read by `parts` where the call stands, once.
 */
export function handedBack<Reach extends Reached>(
  call: CallExpression | NewExpression | TaggedTemplateExpression,
  answered: readonly Reach[],
  parts: Parts<Reach>,
): readonly Reach[] {
  const runs = answered.length === 0 ? [] : runBy(call);
  if (runs.length === 0) {
    return [];
  }
  const names = new Map<Node, Set<string>>();
  const values = new Map<Node, Set<string>>();
  return answered.flatMap((each) =>
    added(names, each.name, each.path) ? argumentsHanded(each, runs, values, parts) : [],
  );
}
