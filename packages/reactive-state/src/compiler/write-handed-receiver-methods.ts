import {
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isConditionalExpression,
  isNewExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  isStringLiteral,
  isTemplateExpression,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
  type ParameterDeclaration,
  type PropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer, framedSourceValues } from './framed-sources.ts';
import { selected } from './input-selections.ts';
import { TYPED_ARRAY_CONSTRUCTORS } from './native-constructor-ancestors.ts';
import { isListingMethod } from './native-member-values.ts';
import { bindingIdentifiers } from './scope.ts';
import { takenApart } from './write-binding-paths.ts';
import { callableAnswers } from './write-call-returns.ts';
import type { Given, Keys } from './write-declarations.ts';
import { boundActuals } from './write-handed-bound.ts';
import { type Callees, formalsOf, isCallable } from './write-handed-formals.ts';
import { objectCallbackMayWrite } from './write-handed-object-callbacks.ts';
import { rootAndKeys } from './write-handed-syntax.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';

const ARRAY_LISTINGS: ReadonlySet<string> = new Set([
  'Object.entries',
  'Object.getOwnPropertyNames',
  'Object.getOwnPropertySymbols',
  'Object.keys',
  'Object.values',
  'Reflect.ownKeys',
]);
const ARRAY_COPIES: ReadonlySet<string> = new Set([
  'concat',
  'filter',
  'flat',
  'flatMap',
  'map',
  'slice',
  'toReversed',
  'toSorted',
  'toSpliced',
  'with',
]);

/**
 * How many paths one walk reads. Which field a helper is handed makes a path of its own, so helpers
 * that each hand the next two fields of objects that share their members give twice as many paths
 * at every level, though they reach the same few objects; past this the walk ends as written.
 */
const WALK_PATHS = 4096;

/** A callback method may be supplied by application code with a writing receiver. */
export function callbackMethodMayWrite(member: Node, name: string, callees: Callees): boolean {
  if (!isExpression(member)) return true;
  const at = unwrapped(member);
  if (!isElementAccessExpression(at) && !isPropertyAccessExpression(at)) return true;
  const seen = new Set<Expression>();
  const pending = [at.expression];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const receiver = unwrapped(next);
    if (seen.has(receiver)) continue;
    seen.add(receiver);
    const inputs = callbackReceiverInputs(receiver, name, callees);
    if (inputs === undefined) return true;
    pending.push(...inputs);
  }
  return false;
}

/** The receiver's alternatives, empty for a settled reader and unknown when its method may write. */
function callbackReceiverInputs(
  receiver: Expression,
  name: string,
  callees: Callees,
): readonly Expression[] | undefined {
  const alternatives = receiverAlternatives(receiver);
  if (alternatives !== undefined) return alternatives;
  if (unboundNativeReceiver(receiver, callees))
    return openCallbackPrototype(name, callees) ? undefined : [];
  if (receiverReference(receiver)) return projectedReceiverInputs(receiver, name, callees);
  return literalMethodMayWrite(receiver, name, callees) ? undefined : [];
}

/** The values a condition, a logical operand or a comma picks among, each read as the receiver. */
function receiverAlternatives(value: Expression): readonly Expression[] | undefined {
  return isConditionalExpression(value) || isBinaryExpression(value)
    ? framedSourceValues(value)
    : undefined;
}

/** Whether a native prototype that implements this callback method may have been changed. */
function openCallbackPrototype(name: string, callees: Callees): boolean {
  return (
    callees.nativeOpen('Array') ||
    (name === 'forEach' && (callees.nativeOpen('Map') || callees.nativeOpen('Set'))) ||
    [...TYPED_ARRAY_CONSTRUCTORS].some((native) => callees.nativeOpen(native))
  );
}

/**
 * What the calls a walk followed into helpers handed each formal of the function they ran: the
 * arguments as written, and the formal's own default.
 */
type HandedFormals = Map<ParameterDeclaration, readonly Expression[]>;

type Handed = ReadonlyMap<ParameterDeclaration, readonly Expression[]>;

const UNHANDED: Handed = new Map();

/**
 * A method on an unbound formal follows the language's reading until its source shows a replacement;
 * a formal of a helper the walk followed is bound by that call (`handed`), and is not unbound.
 */
function unboundNativeReceiver(
  receiver: Expression,
  callees: Callees,
  handed: Handed = UNHANDED,
): boolean {
  let current = unwrapped(receiver);
  while (!isIdentifier(current)) {
    if (isCallExpression(current)) {
      const method = unwrapped(current.expression);
      if (!ARRAY_COPIES.has(frameMemberName(method) ?? '')) return false;
      current = method;
    }
    if (!isPropertyAccessExpression(current) && !isElementAccessExpression(current)) return false;
    current = unwrapped(current.expression);
  }
  const binding = frameDeclarationOf(current);
  return (
    binding !== undefined &&
    isParameterDeclaration(binding) &&
    !handed.has(binding) &&
    boundActuals(binding, callees) === undefined &&
    prototypesGiven(current).length === 0 &&
    membersGiven(current).length === 0
  );
}

/** Names and member paths can refer to actuals bound at the helper's call sites. */
function receiverReference(
  value: Expression,
): value is Identifier | PropertyAccessExpression | ElementAccessExpression {
  return (
    isIdentifier(value) || isPropertyAccessExpression(value) || isElementAccessExpression(value)
  );
}

/** Any replacement along this path can change the selected implementation. */
function changedReceiverPath(root: Expression, target: readonly (string | undefined)[]): boolean {
  const seen = new Set<Expression>();
  let value = unwrapped(root);
  while (isIdentifier(value)) {
    if (seen.has(value) || prototypesGiven(value).length > 0) return true;
    seen.add(value);
    if (
      membersGiven(value).some(({ path }) => {
        return (
          path.length <= target.length &&
          path.every(
            (key, index) =>
              key === undefined || target[index] === undefined || key === target[index],
          )
        );
      })
    )
      return true;
    const next = constantInitializer(value);
    if (next === undefined) return false;
    value = unwrapped(next);
  }
  return false;
}

/** Follow a closed member path on each actual bound to a formal receiver. */
function projectedReceiverInputs(
  receiver: Expression,
  name: string,
  callees: Callees,
  handed: Handed = UNHANDED,
): readonly Expression[] | undefined {
  return pathInputs(rootAndKeys(receiver), name, {
    callees,
    handed,
    entered: new Set(),
    done: new Map(),
    paths: { left: WALK_PATHS },
  });
}

/** A name and the keys of the members read off it. */
interface MemberPath {
  readonly root: Expression;
  readonly keys: Keys;
}

/**
 * What a walk of member paths reads by, and where it is: the names it is inside (`entered`: a walk
 * that meets one again is on a cycle of formals handed their own members, at whatever name a
 * pattern gave the member; one it has left is not), and what each path it has finished holds
 * (`done`), so a name reached by more than one way is read once.
 */
interface Walk {
  readonly callees: Callees;
  readonly handed: Handed;
  readonly entered: Set<Expression>;
  readonly done: Map<Expression, Map<string, readonly Expression[]>>;
  /** The paths the walk may still read (`WALK_PATHS`). */
  readonly paths: { left: number };
}

/**
 * The values a member path off a root may be: the root's own where the path is none, and what a
 * literal root holds at the path, whose members the compile reads where it can. A value that is
 * itself a name or a path, as the actual a formal is handed, is followed at the keys left.
 */
function pathInputs(path: MemberPath, name: string, walk: Walk): readonly Expression[] | undefined {
  const { root, keys } = path;
  if (keys.length === 0) return isIdentifier(root) ? receiverInputs(root, name, walk) : [root];
  if (!isIdentifier(root)) return memberValues(path, name, walk);
  const { entered, done } = walk;
  if (entered.has(root)) return undefined;
  const key = JSON.stringify([...keys, name]);
  const finished = done.get(root)?.get(key);
  if (finished !== undefined) return finished;
  if (walk.paths.left <= 0) return undefined;
  walk.paths.left -= 1;
  entered.add(root);
  const found = memberValues(path, name, walk);
  entered.delete(root);
  // A path that ends is the same wherever the walk reaches it; one that meets a name it is inside
  // ends on that cycle, which another way to it need not.
  if (found !== undefined) {
    const paths = done.get(root) ?? new Map<string, readonly Expression[]>();
    done.set(root, paths.set(key, found));
  }
  return found;
}

/** What a path off `root` holds, at each value its root may be and the keys left of the path. */
function memberValues(
  path: MemberPath,
  name: string,
  walk: Walk,
): readonly Expression[] | undefined {
  const { keys } = path;
  const inputs = rootInputs(path, name, walk);
  if (inputs === undefined) return undefined;
  const target = [...keys, name];
  const valuesAt = (value: Expression, index: number): readonly Expression[] | undefined => {
    if (index === keys.length) return [value];
    if (changedReceiverPath(value, target.slice(index))) return undefined;
    const member = selected(value, keys[index]);
    if (!member.unknown) return member.value && valuesAt(member.value, index + 1);
    const at = rootAndKeys(value);
    return isIdentifier(at.root)
      ? pathInputs({ root: at.root, keys: [...at.keys, ...keys.slice(index)] }, name, walk)
      : undefined;
  };
  const values = new Set<Expression>();
  for (const input of inputs) {
    const found = valuesAt(input, 0);
    if (found === undefined) return undefined;
    for (const value of found) values.add(value);
  }
  return [...values];
}

/**
 * What the root of a member path stands for: a literal is its own value, an unbound formal holds
 * the language's own values at every member (as `unboundNativeReceiver` reads a member of it, so a
 * name a pattern takes from it reads the same), and any other name has its inputs.
 */
function rootInputs(
  { root, keys }: MemberPath,
  name: string,
  walk: Walk,
): readonly Expression[] | undefined {
  if (!isIdentifier(root)) return [root];
  if (changedReceiverPath(root, [...keys, name])) return undefined;
  if (unboundNativeReceiver(root, walk.callees, walk.handed))
    return openCallbackPrototype(name, walk.callees) ? undefined : [];
  return receiverInputs(root, keys[0] ?? name, walk);
}

/** A receiver name keeps its inputs only while the chosen member has not been replaced. */
function receiverInputs(
  receiver: Identifier,
  name: string,
  walk: Walk,
): readonly Expression[] | undefined {
  const { callees, handed } = walk;
  if (prototypesGiven(receiver).length > 0) return undefined;
  const replaced = membersGiven(receiver).some(({ path }) => {
    const [key] = path;
    return key === name || key === undefined || key === '__proto__';
  });
  if (replaced) return undefined;
  const binding = frameDeclarationOf(receiver);
  if (binding !== undefined && isParameterDeclaration(binding)) {
    const actuals = handed.get(binding) ?? boundActuals(binding, callees);
    if (actuals !== undefined && actuals.length > 0) return actuals;
  }
  const constant = constantInitializer(receiver) ?? callees.importedReceiver?.(receiver, name);
  return constant === undefined ? patternInputs(receiver, name, walk) : [constant];
}

/**
 * What a name the pattern of a whole `const` takes apart holds: what each source of the pattern
 * holds at the keys it takes the name by. A source that is itself taken apart by a pattern is not
 * followed, which keeps a chain of patterns that names itself from looping.
 */
function patternInputs(
  receiver: Identifier,
  name: string,
  walk: Walk,
): readonly Expression[] | undefined {
  const sources = patternSources(receiver);
  if (sources === undefined) return undefined;
  const values: Expression[] = [];
  for (const { value, keys } of sources) {
    const at = rootAndKeys(value);
    if (isIdentifier(at.root) && patternSources(at.root) !== undefined) return undefined;
    const inputs = pathInputs({ root: at.root, keys: [...at.keys, ...keys] }, name, walk);
    if (inputs === undefined) return undefined;
    values.push(...inputs);
  }
  return values;
}

/**
 * Where a name the pattern of a whole `const` takes apart comes from: the initializer, with the keys
 * the pattern takes the name by, and each default along them, with the keys left below it. None of
 * another name, of one taken past a rest, or by a key the compile cannot read.
 */
function patternSources(name: Identifier): readonly Given[] | undefined {
  const declared = frameDeclarationOf(name);
  if (declared === undefined || !isVariableDeclaration(declared)) return undefined;
  const { initializer } = declared;
  const statement = declared.parent.parent;
  if (
    initializer === undefined ||
    isIdentifier(declared.name) ||
    !isVariableStatement(statement) ||
    !/^const\s/u.test(statement.declarationList.getText(statement.getSourceFile()))
  )
    return undefined;
  const taken = takenApart(declared.name, name.text);
  let at: Node | undefined = bindingIdentifiers(declared.name).find(
    (each) => each.text === name.text,
  )?.parent;
  for (; at !== undefined && at !== declared; at = at.parent)
    if (isBindingElement(at) && at.dotDotDotToken !== undefined) return undefined;
  if (at === undefined) return undefined;
  return taken.keys.includes(undefined)
    ? undefined
    : [{ value: initializer, keys: taken.keys }, ...taken.defaults];
}

function literalMethodMayWrite(receiver: Expression, name: string, callees: Callees): boolean {
  if (isArrayLiteralExpression(receiver))
    return callees.nativeOpen('Array') || !isListingMethod('Array', name);
  if (
    isStringLiteral(receiver) ||
    isNoSubstitutionTemplateLiteral(receiver) ||
    isTemplateExpression(receiver)
  )
    return callees.nativeOpen('String') || !isListingMethod('String', name);
  if (isCallExpression(receiver) || isNewExpression(receiver)) {
    const path = callees.nativePathOf(receiver.expression);
    if (path === undefined && isCallExpression(receiver))
      return !closedArrayCopy(receiver, name, callees);
    return !nativeCallbackReceiver(path, name, isNewExpression(receiver), callees);
  }
  if (!isObjectLiteralExpression(receiver)) return true;
  return objectCallbackMayWrite(receiver, name, callees);
}

interface MethodReceiver {
  readonly value: Expression;
  readonly name: string;
}

/** A copy retains native methods when all its possible inputs are closed native arrays. */
function closedArrayCopy(call: CallExpression, name: string, callees: Callees): boolean {
  const walk: CopyWalk = {
    callees,
    handed: new Map(),
    roots: new Set(),
    native: new Set(),
    methods: new Set(),
  };
  const { roots, native, methods } = walk;
  // A helper the walk follows twice hands its formal the arguments of the second call after the
  // walk has read the formal by those of the first, so the walk runs again until the calls it
  // follows hand nothing new.
  for (let known = -1; known !== handedCount(walk.handed);) {
    known = handedCount(walk.handed);
    if (!followCopy({ value: call, name }, walk)) return false;
  }
  return (
    roots.size > 0 &&
    [...roots].every((value) => {
      if (native.has(value) || unboundNativeReceiver(value, callees))
        return [...methods].every((method) => !openCallbackPrototype(method, callees));
      if (isArrayLiteralExpression(value))
        return (
          !callees.nativeOpen('Array') &&
          [...methods].every((method) => isListingMethod('Array', method))
        );
      if (!isCallExpression(value) && !isNewExpression(value)) return false;
      const path = callees.nativePathOf(value.expression);
      return [...methods].every((method) =>
        nativeCallbackReceiver(path, method, isNewExpression(value), callees),
      );
    })
  );
}

/**
 * What the walks over a copy collect: the roots they end on, among them the names (`native`) that
 * stand for the language's own values because they are taken from an unbound formal, and the
 * methods asked of them.
 */
interface CopyWalk {
  readonly callees: Callees;
  readonly handed: HandedFormals;
  readonly roots: Set<Expression>;
  readonly native: Set<Expression>;
  readonly methods: Set<string>;
}

/** One walk from a copy's call over the receivers it may stand for; false where one cannot be read. */
function followCopy(start: MethodReceiver, walk: CopyWalk): boolean {
  const { callees, handed, roots, methods } = walk;
  const pending: MethodReceiver[] = [start];
  const seen = new Map<Expression, Set<string>>();
  for (let source = pending.pop(); source !== undefined; source = pending.pop()) {
    const value = unwrapped(source.value);
    const checked = seen.get(value) ?? new Set<string>();
    if (checked.has(source.name)) continue;
    seen.set(value, checked.add(source.name));
    methods.add(source.name);
    if (unboundNativeReceiver(value, callees, handed)) {
      roots.add(value);
    } else if (receiverReference(value)) {
      const inputs = followReference(value, source.name, walk);
      if (inputs === undefined) return false;
      pending.push(...inputs);
    } else {
      const behind = receiversBehind(value, source.name, callees, handed);
      if (behind === undefined) roots.add(value);
      else pending.push(...behind);
    }
  }
  return true;
}

/**
 * The receivers a name or a member path stands for, each as the receiver of the method asked of it;
 * none where it holds the language's own values (a name taken from an unbound formal), which end
 * the walk as a root of their own. Unknown where the path cannot be read or its constructor changed.
 */
function followReference(
  value: Expression,
  name: string,
  { callees, handed, roots, native }: CopyWalk,
): readonly MethodReceiver[] | undefined {
  const inputs = projectedReceiverInputs(value, name, callees, handed);
  const { root, keys } = rootAndKeys(value);
  if (inputs === undefined || changedReceiverPath(root, [...keys, 'constructor'])) return undefined;
  if (inputs.length === 0) {
    roots.add(value);
    native.add(value);
  }
  return inputs.map((input) => ({ value: input, name }));
}

/** How many arguments and defaults the calls a walk followed have handed the formals so far. */
function handedCount(handed: HandedFormals): number {
  let count = 0;
  for (const values of handed.values()) count += values.length;
  return count;
}

/**
 * The receivers a value stands for where it passes another on: the one a native copying method was
 * called on, an alternative of a condition or a logical operand, or each answer of a function the
 * compile reads that is called with it. None where it is a receiver of its own.
 */
function receiversBehind(
  value: Expression,
  name: string,
  callees: Callees,
  handed: HandedFormals,
): readonly MethodReceiver[] | undefined {
  const input = copyInput(value);
  if (input !== undefined) return [input];
  const behind = receiverAlternatives(value) ?? helperAnswers(value, callees, handed);
  return behind?.map((each) => ({ value: each, name }));
}

/**
 * What a call of a function the compile reads, and reads alone, answers: each of its returns, where
 * the formals they name stand for what this call hands them (`handed`). None where the call spreads
 * its arguments, which hides what each formal is.
 */
function helperAnswers(
  value: Expression,
  callees: Callees,
  handed: HandedFormals,
): readonly Expression[] | undefined {
  if (!isCallExpression(value) || value.arguments.some((each) => isSpreadElement(each)))
    return undefined;
  const { functions, unread } = callees.functionsOf(value.expression, []);
  if (unread || functions.length === 0) return undefined;
  const answers = functions.flatMap((fn) => callableAnswers(fn, false));
  if (answers.length === 0) return undefined;
  for (const fn of functions) {
    if (!isCallable(fn)) continue;
    for (const [index, formal] of formalsOf(fn).entries()) {
      if (!isIdentifier(formal.name) || formal.dotDotDotToken !== undefined) continue;
      const known = handed.get(formal) ?? [];
      const given = [value.arguments[index], formal.initializer].filter(
        (each): each is Expression => each !== undefined && !known.includes(each),
      );
      if (given.length > 0 || !handed.has(formal)) handed.set(formal, [...known, ...given]);
    }
  }
  return answers;
}

/** Which receiver must supply the particular native copying method that produced this value. */
function copyInput(value: Expression): MethodReceiver | undefined {
  if (!isCallExpression(value)) return undefined;
  const member = unwrapped(value.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const name = frameMemberName(member);
  return name !== undefined && ARRAY_COPIES.has(name)
    ? { value: member.expression, name }
    : undefined;
}

/** A closed native constructor or its own factory gives an instance with that method. */
function nativeCallbackReceiver(
  path: string | undefined,
  name: string,
  constructed: boolean,
  callees: Callees,
): boolean {
  if (path === undefined) return false;
  const [owner, factory, ...rest] = path.split('.');
  if (owner === undefined || rest.length > 0 || callees.nativeOpen(owner)) return false;
  if (ARRAY_LISTINGS.has(path)) return closedListing(path, name, constructed, callees);
  if (factory !== undefined && (constructed || !['from', 'of'].includes(factory))) return false;
  if (owner === 'Array') return isListingMethod(owner, name);
  if (TYPED_ARRAY_CONSTRUCTORS.has(owner))
    return (
      (constructed || factory !== undefined) && name !== 'flatMap' && isListingMethod(owner, name)
    );
  return (
    constructed &&
    factory === undefined &&
    (owner === 'Map' || owner === 'Set') &&
    name === 'forEach'
  );
}

/** Calling an unchanged listing creates an ordinary array with native methods. */
function closedListing(
  path: string,
  name: string,
  constructed: boolean,
  callees: Callees,
): boolean {
  return (
    !constructed &&
    !callees.nativeOpen(path) &&
    !callees.nativeOpen('Array') &&
    isListingMethod('Array', name)
  );
}
