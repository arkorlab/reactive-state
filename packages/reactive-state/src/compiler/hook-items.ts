import {
  type ArrowFunction,
  type CallExpression,
  type Expression,
  type FunctionExpression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isExpression,
  isFunctionExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParenthesizedExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isStringLiteral,
  type Node,
  type ObjectLiteralElementLike,
  type ReturnStatement,
  type VariableDeclaration,
} from 'typescript/ast';

import type { HookCall, OwnedState, TopLevel } from './analyze.ts';
import type { Fail } from './errors.ts';
import type { Fed, Item } from './hooks.ts';
import { nativeStateCall } from './native-state.ts';
import { functionOf } from './statements.ts';
import { nativeCaptureType, nativeValueType, type TypeScope } from './types.ts';
import type { Setter, UpdaterSite, Uses, Writes } from './updaters.ts';

/**
 * What a custom hook returns, item by item, as its callers read it: the value of a state the
 * authority may hold, the setter of one, a function that writes one, or anything else — and what
 * the code that calls the hook holds through it.
 */

/**
 * Whether an item is the value of a state a parameter feeds, its setter, or a function that writes
 * one: what a caller reads from a hook it binds whole must not do. A state the hook starts itself
 * is the hook's own; its setter and its functions are followed only where the caller names them
 * one by one, and a hook bound whole stays untracked, as it was.
 */
function holdsFed(item: Item, fed: ReadonlyMap<string, Fed>): boolean {
  if (item.value !== undefined || (item.setter !== undefined && fed.has(item.setter.key))) {
    return true;
  }
  for (const keys of item.uses.values()) {
    if (keys.some((key) => fed.has(key))) {
      return true;
    }
  }
  return false;
}

/** What each name a hook's call binds is, item by item. */
function boundItems(call: HookCall): ReadonlyMap<string, Item> {
  const found = new Map<string, Item>();
  const { binding, hook } = call;
  const fail: Fail = hook.module.fail;
  if (binding.kind === 'whole') {
    const whole = hook.items.get('whole');
    let writes = false;
    for (const item of hook.items.values()) {
      writes ||= holdsFed(item, hook.fed);
    }
    if (whole !== undefined) {
      found.set(binding.name.text, whole);
    } else if (writes) {
      fail(
        `What \`${hook.name}\` returns is named item by item where it is called — \`const [a, b] = ${hook.name}(…)\` — since some of it writes a state, or is one.`,
        binding.name,
      );
    }
    return found;
  }
  for (const [item, name] of binding.names) {
    const shape = hook.items.get(item);
    if (shape === undefined) {
      fail(`\`${hook.name}\` returns no item \`${item}\` for \`${name.text}\` to name.`, name);
    }
    found.set(name.text, shape);
  }
  return found;
}

/** `uses`, its keys as a caller whose call of the hook keys its states with `prefix` names them. */
function prefixed(uses: Uses, prefix: string): Uses {
  return new Map([...uses].map(([id, keys]) => [id, keys.map((key) => `${prefix}${key}`)]));
}

/** What a body holds through the custom hooks it calls. */
export interface Held {
  /** The setters it holds of states the authority may hold, by name. */
  readonly setters: Map<string, Setter>;
  /** The functions it holds that write, by name, with what they write. */
  readonly writing: Map<string, Uses>;
  /** The updaters of the hooks it calls, by id. */
  readonly sites: Map<string, UpdaterSite>;
}

/** What a body that declares `states` holds through the custom hooks among them. */
export function heldThroughHooks(states: readonly OwnedState[]): Held {
  const held: Held = { setters: new Map(), sites: new Map(), writing: new Map() };
  for (const state of states) {
    if (state.kind === 'state') {
      continue;
    }
    for (const [id, site] of state.hook.sites) {
      held.sites.set(id, site);
    }
    for (const [name, item] of boundItems(state)) {
      if (item.setter !== undefined) {
        const key = `${state.prefix}${item.setter.key}`;
        held.setters.set(name, { ...item.setter, key, site: key });
      }
      if (item.uses.size > 0) {
        held.writing.set(name, prefixed(item.uses, state.prefix));
      }
    }
  }
  return held;
}

/** Whether `node` is a function written as an item: `return [value, () => …]`. */
function isFunctionItem(node: Node): node is ArrowFunction | FunctionExpression {
  return isArrowFunction(node) || isFunctionExpression(node);
}

const BY_NAME =
  'A custom hook returns its items by name, each where its callers find it: `{ value, update }`.';

/** What a hook returns, past the parentheses, the `as const` and the `satisfies` around it. */
function returnedExpression(returned: ReturnStatement): Expression | undefined {
  let expression = returned.expression;
  while (
    expression !== undefined &&
    (isParenthesizedExpression(expression) ||
      isAsExpression(expression) ||
      isSatisfiesExpression(expression))
  ) {
    expression = expression.expression;
  }
  return expression;
}

/** The items of what a hook returns: an array's by index, an object's by name, or the one value whole. */
export function itemsOf(returned: ReturnStatement, fail: Fail): ReadonlyMap<string, Expression> {
  const expression = returnedExpression(returned);
  if (expression === undefined) {
    return new Map();
  }
  if (nativeStateCall(expression) !== undefined) {
    return new Map([
      ['0', expression],
      ['1', expression],
    ]);
  }
  if (isArrayLiteralExpression(expression)) {
    return new Map(
      expression.elements.map((element, index) => {
        if (isSpreadElement(element) || isOmittedExpression(element)) {
          fail(
            'A custom hook returns its items one by one, each where its callers find it: no spread, no hole.',
            element,
          );
        }
        return [String(index), unparenthesized(element)];
      }),
    );
  }
  if (!isObjectLiteralExpression(expression)) {
    return new Map([['whole', expression]]);
  }
  return new Map(expression.properties.map((property) => propertyItem(property, fail)));
}

/** An item a hook returns by name: `{ value }`, or `{ update: increase }`. */
function propertyItem(
  property: ObjectLiteralElementLike,
  fail: Fail,
): readonly [string, Expression] {
  if (isShorthandPropertyAssignment(property) && isIdentifier(property.name)) {
    return [property.name.text, property.name];
  }
  if (!isPropertyAssignment(property)) {
    return fail(BY_NAME, property);
  }
  const { name } = property;
  if (!isIdentifier(name) && !isStringLiteral(name)) {
    return fail(BY_NAME, property);
  }
  return [name.text, unparenthesized(property.initializer)];
}

function unparenthesized(expression: Expression): Expression {
  let node = expression;
  while (isParenthesizedExpression(node)) {
    node = node.expression;
  }
  return node;
}

/** What a hook's body holds, which its items are made of. */
export interface ItemContext {
  readonly scope: TypeScope;
  readonly fed: ReadonlyMap<string, Fed>;
  readonly names: ReadonlyMap<string, TopLevel>;
  readonly held: Held;
  readonly writes: Writes;
}

/** Slot zero when the hook returns the React tuple itself. */
function returnedState(key: string, node: Node): CallExpression | undefined {
  return key === '0' && isExpression(node) ? nativeStateCall(node) : undefined;
}

/** What an item a hook returns is to its callers. */
export function itemOf(key: string, node: Node, context: ItemContext): Item {
  const plain: Item = { node, setter: undefined, uses: new Map(), value: undefined };
  const native = returnedState(key, node);
  if (native !== undefined) {
    return {
      ...plain,
      get nativeType() {
        return nativeValueType(native, context.scope);
      },
    };
  }
  if (isFunctionItem(node)) {
    return { ...plain, uses: context.writes.usesOf(node) };
  }
  const entry = isIdentifier(node) ? context.names.get(node.text) : undefined;
  if (entry === undefined || !isIdentifier(node)) {
    return plain;
  }
  if (entry.kind === 'state') {
    return context.fed.has(entry.state.value.text)
      ? { ...plain, value: entry.state.value.text }
      : plain;
  }
  if (entry.kind === 'setter') {
    return { ...plain, setter: context.held.setters.get(node.text) };
  }
  if (entry.kind === 'hooked') {
    const item = entry.call.hook.items.get(entry.item);
    const value = item?.value;
    return {
      get nativeType() {
        return item?.nativeType;
      },
      node,
      setter: context.held.setters.get(node.text),
      uses: context.held.writing.get(node.text) ?? new Map(),
      value: value === undefined ? undefined : `${entry.call.prefix}${value}`,
    };
  }
  if (entry.kind !== 'constant') return plain;
  const fn = functionOf(entry.declaration);
  if (fn !== undefined) {
    return { ...plain, uses: context.writes.usesOf(fn) };
  }
  // A constant that is another name of a setter, or of a function that writes: `const reset = setCount`.
  const alias = aliasedName(entry.declaration, context.names);
  return {
    ...plain,
    ...(alias !== undefined && keptUnder(alias, context)),
    get nativeType() {
      return nativeCaptureType(entry.declaration, node.text, context.scope);
    },
  };
}

/**
 * What a name that another is a name of is held as: a setter, a function the hook holds that writes,
 * or a constant function of the hook's own, which writes what its body does.
 */
function keptUnder(name: Identifier, context: ItemContext): Pick<Item, 'setter' | 'uses'> {
  const entry = context.names.get(name.text);
  const fn = entry?.kind === 'constant' ? functionOf(entry.declaration) : undefined;
  return {
    setter: context.held.setters.get(name.text),
    uses:
      fn === undefined
        ? (context.held.writing.get(name.text) ?? new Map())
        : context.writes.usesOf(fn),
  };
}

/**
 * The name a constant is another name of, through parentheses and casts: `const reset = setCount`.
 * A pattern binds a part of what it is given, which is not another name of it.
 */
function aliasOf(declaration: VariableDeclaration): Identifier | undefined {
  let value = declaration.initializer;
  while (
    value !== undefined &&
    (isParenthesizedExpression(value) || isAsExpression(value) || isSatisfiesExpression(value))
  ) {
    value = value.expression;
  }
  return value !== undefined && isIdentifier(value) && isIdentifier(declaration.name)
    ? value
    : undefined;
}

/**
 * The name a chain of constants ends at, each another name of the next: `const a = setCount; const b
 * = a`. A name is followed once, so a chain that turns back on itself ends.
 */
function aliasedName(
  declaration: VariableDeclaration,
  names: ReadonlyMap<string, TopLevel>,
): Identifier | undefined {
  const seen = new Set<string>();
  let name = aliasOf(declaration);
  while (name !== undefined) {
    seen.add(name.text);
    const entry = names.get(name.text);
    const next = entry?.kind === 'constant' ? aliasOf(entry.declaration) : undefined;
    if (next === undefined || seen.has(next.text)) {
      break;
    }
    name = next;
  }
  return name;
}
