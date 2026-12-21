import {
  type CallExpression,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  isAsExpression,
  isCallExpression,
  isElementAccessExpression,
  isFunctionLikeDeclaration,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isObjectBindingPattern,
  isPropertyAccessExpression,
  isStringLiteral,
  isVariableDeclaration,
  type JsxAttribute,
  type JsxTagNameExpression,
  type Node,
  type PropertyAccessExpression,
  type SourceFile,
  type VariableDeclaration,
} from 'typescript/ast';

import { type Parameter, readParameter } from './boundary-parameter.ts';
import {
  compact,
  distinct,
  nameOf,
  nodesUnder,
  readsUnder,
  stateBinding,
  stateKeyOf,
  unknownConstruct,
} from './boundary-syntax.ts';

/**
 * What one function component of a client module does, read of its body: the states it subscribes
 * to (`useReactiveState`, a custom hook handed `stateOf`/`localOf`), those it resolves and hands on
 * (`<Child input={title} />`), the states it declares that the browser alone holds — the
 * framework's (`useReactiveState` of a value) and React's own — each by its binding, the props it
 * reads (`part.props`), the elements it writes, the slots (`slotOf`) and sites (`sites.of`,
 * `sites.item`) it renders, and the units it renders. A use of the framework's names, the part or a
 * state's input outside those forms throws.
 */

/** What a client module is read with: what it imports of the framework and React, its units. */
export interface ModuleScope {
  readonly file: string;
  readonly sourceFile: SourceFile;
  /** The framework's functions the module imports, by their local names. */
  readonly runtime: ReadonlyMap<string, string>;
  /** The local names of React's state hooks the module imports (`useNativeLocalState`). */
  readonly stateHooks: ReadonlySet<string>;
  /** The local names React's module is imported under whole (`React.useState`). */
  readonly reactNamespaces: ReadonlySet<string>;
  /** The function components the module declares, by name. */
  readonly units: ReadonlySet<string>;
}

/** What a unit does, before what the view or the host hands it is known. */
export interface ReadUnit {
  readonly name: string;
  readonly subscribes: readonly string[];
  readonly resolves: readonly string[];
  readonly locals: readonly string[];
  readonly natives: readonly string[];
  readonly props: readonly string[];
  readonly elements: readonly string[];
  readonly slots: readonly string[];
  readonly sites: readonly string[];
  readonly renders: readonly string[];
  /** What its parameter's type says it takes. */
  readonly takes: readonly string[];
  /** The members of its parameter handed one by one, by key: the component's props. */
  readonly keys: readonly string[];
}

/** React's hooks that declare a state. */
export const STATE_HOOKS: ReadonlySet<string> = new Set(['useReducer', 'useState']);

/** A hook's name, as React's rules of hooks spell it. */
const HOOK = /^use[A-Z\d]/u;

/** The part's maps a unit may be handed whole as an attribute: `states={part.states}`. */
const MAPS = new Set(['props', 'states']);

/** The members a unit reads where they stand: an element, a function that makes some, a value. */
const READ_MEMBERS = new Set(['element', 'render', 'value']);

/** The reading of one unit under way. */
interface Reading {
  readonly scope: ModuleScope;
  readonly parameter: Parameter;
  readonly parts: Set<string>;
  /** Each name a state's input is resolved into, with the state's key and its declaration. */
  readonly resolved: Map<string, { readonly key: string; readonly declaration: Node }>;
  readonly used: Set<string>;
  readonly consumed: Set<Node>;
  sites: string | undefined;
  readonly locals: string[];
  readonly natives: string[];
  readonly subscribes: string[];
  readonly handed: string[];
  readonly props: string[];
  readonly elements: string[];
  readonly slots: string[];
  readonly siteNames: string[];
  readonly renders: string[];
}

/** Whether `text` names what the reading follows: the framework's, the part, an input, the sites. */
function tracked(text: string, reading: Reading): boolean {
  const { parameter, scope } = reading;
  return (
    scope.runtime.has(text) ||
    reading.parts.has(text) ||
    parameter.holders.has(text) ||
    parameter.inputs.has(text) ||
    reading.resolved.has(text) ||
    text === parameter.union ||
    text === reading.sites
  );
}

/** The key of the state whose input `expression` is, a name or a member; none of another. */
function takenInput(expression: Expression, reading: Reading): string | undefined {
  if (isIdentifier(expression)) {
    const { text } = expression;
    const key = reading.resolved.get(text)?.key ?? reading.parameter.inputs.get(text);
    if (key !== undefined) {
      reading.consumed.add(expression);
      reading.used.add(text);
    }
    return key;
  }
  if (!isPropertyAccessExpression(expression) || !isIdentifier(expression.expression)) {
    return undefined;
  }
  const holder = reading.parameter.holders.get(expression.expression.text);
  const member = holder?.get(expression.name.text);
  if (member?.kind !== 'input') return undefined;
  reading.consumed.add(expression.expression);
  return member.key;
}

/** The text a call of the framework's names after the part it is handed: `slotOf(part, "s0")`. */
function partCall(call: CallExpression, reading: Reading, count: 1 | 2): string {
  const [part, named, ...more] = call.arguments;
  const text = named !== undefined && isStringLiteral(named) ? named.text : undefined;
  if (
    part === undefined ||
    !isIdentifier(part) ||
    !reading.parts.has(part.text) ||
    more.length > 0 ||
    (count === 2 ? text === undefined : named !== undefined)
  ) {
    return unknownConstruct(reading.scope.file, call, 'a call of the framework');
  }
  reading.consumed.add(part);
  return text ?? '';
}

/** Whether `expression` is a call of `stateOf` or `localOf`. */
function isInputCall(expression: Expression, reading: Reading): expression is CallExpression {
  if (!isCallExpression(expression) || !isIdentifier(expression.expression)) return false;
  const name = reading.scope.runtime.get(expression.expression.text);
  return name === 'stateOf' || name === 'localOf';
}

/** Whether `call` calls a hook, which subscribes to a state's input it is handed: `use…(…)`. */
function isHookCall(call: CallExpression): boolean {
  const { expression } = call;
  let name: string | undefined;
  if (isIdentifier(expression)) name = expression.text;
  else if (isPropertyAccessExpression(expression)) name = expression.name.text;
  return name !== undefined && HOOK.test(name);
}

/** `stateOf<States["k"]>(part, "k")`: a subscription where a hook is handed it, else resolved. */
function inputCall(call: CallExpression, reading: Reading): void {
  const key = partCall(call, reading, 2);
  if (stateKeyOf(call.typeArguments?.[0]) !== key) {
    unknownConstruct(reading.scope.file, call, 'a state input of another type');
  }
  const { parent } = call;
  if (isVariableDeclaration(parent) && parent.initializer === call) return;
  if (isCallExpression(parent) && parent.arguments.includes(call) && isHookCall(parent)) {
    reading.subscribes.push(key);
    return;
  }
  unknownConstruct(reading.scope.file, parent, 'a state input used');
}

/** `useReactiveState(input)`: a subscription; of anything but an input, a state the browser holds. */
function reactiveCall(call: CallExpression, reading: Reading): void {
  const [argument, ...more] = call.arguments;
  if (argument === undefined || more.length > 0) {
    unknownConstruct(reading.scope.file, call, 'a call of useReactiveState');
  }
  if (isInputCall(argument, reading)) return;
  const key = takenInput(argument, reading);
  if (key !== undefined) {
    reading.subscribes.push(key);
    return;
  }
  if (readsUnder(argument).some((identifier) => tracked(identifier.text, reading))) {
    unknownConstruct(reading.scope.file, call, 'a state of the framework');
  }
  reading.locals.push(stateBinding(call, reading.scope.file));
}

/** A call of a function the module imports of the framework. */
function runtimeCall(call: CallExpression, name: string, reading: Reading): void {
  switch (name) {
    case 'stateOf':
    case 'localOf': {
      inputCall(call, reading);
      return;
    }
    case 'useReactiveState': {
      reactiveCall(call, reading);
      return;
    }
    case 'slotOf': {
      reading.slots.push(partCall(call, reading, 2));
      return;
    }
    case 'useSites': {
      partCall(call, reading, 1);
      if (!isVariableDeclaration(call.parent)) {
        unknownConstruct(reading.scope.file, call.parent, 'a use of the sites');
      }
      return;
    }
    default: {
      unknownConstruct(reading.scope.file, call, 'a call of the framework');
    }
  }
}

/** `sites.of("d0", …)`, `sites.item("d1", …)`. */
function siteCall(call: CallExpression, access: PropertyAccessExpression, reading: Reading): void {
  const method = access.name.text;
  const [name] = call.arguments;
  if (name === undefined || (method !== 'of' && method !== 'item') || !isStringLiteral(name)) {
    unknownConstruct(reading.scope.file, call, 'a use of the sites');
  }
  reading.consumed.add(access.expression);
  reading.siteNames.push(name.text);
}

/** A call of a member: of the sites, or React's state hook of its whole module. */
function memberCall(
  node: CallExpression,
  access: PropertyAccessExpression,
  reading: Reading,
): void {
  const receiver = isIdentifier(access.expression) ? access.expression.text : undefined;
  if (receiver === undefined) return;
  if (receiver === reading.sites) siteCall(node, access, reading);
  else if (reading.scope.reactNamespaces.has(receiver) && STATE_HOOKS.has(access.name.text)) {
    reading.natives.push(stateBinding(node, reading.scope.file));
  }
}

/** A call: of the framework's, of React's state hooks, of the sites, or a hook handed an input. */
function readCall(node: CallExpression, reading: Reading): void {
  const { expression } = node;
  if (isIdentifier(expression)) {
    const runtime = reading.scope.runtime.get(expression.text);
    if (runtime !== undefined) {
      reading.consumed.add(expression);
      runtimeCall(node, runtime, reading);
      return;
    }
    if (reading.scope.stateHooks.has(expression.text)) {
      reading.natives.push(stateBinding(node, reading.scope.file));
    }
  } else if (isPropertyAccessExpression(expression)) {
    memberCall(node, expression, reading);
  }
  if (!isHookCall(node)) return;
  for (const argument of node.arguments) {
    const key = takenInput(argument, reading);
    if (key !== undefined) reading.subscribes.push(key);
  }
}

/** A name a unit hands a unit it renders: the part, or a state's input it resolves. */
function handedName(value: Identifier, reading: Reading): void {
  if (reading.parts.has(value.text)) reading.consumed.add(value);
  else if (takenInput(value, reading) !== undefined && reading.resolved.has(value.text)) {
    reading.handed.push(reading.resolved.get(value.text)?.key ?? '');
  }
}

/**
 * A property a unit hands a unit it renders: an input it is handed itself (`input0={inputs.input0}`),
 * which an ancestor resolves, or one of the part's maps (`states={part.states}`).
 */
function handedProperty(value: PropertyAccessExpression, reading: Reading): void {
  if (takenInput(value, reading) !== undefined) return;
  if (
    isIdentifier(value.expression) &&
    reading.parts.has(value.expression.text) &&
    MAPS.has(value.name.text)
  ) {
    reading.consumed.add(value.expression);
  }
}

/** An attribute of a unit's element: the part, a map of it, or a state's input, handed on. */
function readAttribute(node: JsxAttribute, reading: Reading): void {
  const element = node.parent.parent;
  const { scope } = reading;
  if (!isJsxOpeningElement(element) && !isJsxSelfClosingElement(element)) return;
  if (!scope.units.has(compact(element.tagName, scope.sourceFile))) return;
  const value =
    node.initializer !== undefined && isJsxExpression(node.initializer)
      ? node.initializer.expression
      : undefined;
  if (value === undefined) return;
  if (isIdentifier(value)) handedName(value, reading);
  else if (isPropertyAccessExpression(value)) handedProperty(value, reading);
}

/** `part.props` read: `const { a, b } = part.props as …`, or `part.props["a"]`. */
function propsRead(access: PropertyAccessExpression, reading: Reading): void {
  const { parent } = access;
  if (isElementAccessExpression(parent) && isStringLiteral(parent.argumentExpression)) {
    reading.props.push(parent.argumentExpression.text);
    reading.consumed.add(access.expression);
    return;
  }
  if (isPropertyAccessExpression(parent) && parent.expression === access) {
    reading.props.push(parent.name.text);
    reading.consumed.add(access.expression);
    return;
  }
  const declaration = isAsExpression(parent) ? parent.parent : undefined;
  if (declaration === undefined || !isVariableDeclaration(declaration)) return;
  if (!isObjectBindingPattern(declaration.name)) return;
  for (const element of declaration.name.elements) {
    const name = nameOf(element.propertyName) ?? nameOf(element.name);
    if (name === undefined) unknownConstruct(reading.scope.file, element, 'a prop read');
    reading.props.push(name);
  }
  reading.consumed.add(access.expression);
}

/** A member read: of the part's props, or of an element, a function or a value the unit takes. */
function readMember(access: PropertyAccessExpression, reading: Reading): void {
  const { expression, name } = access;
  if (!isIdentifier(expression)) return;
  if (reading.parts.has(expression.text) && name.text === 'props') {
    propsRead(access, reading);
    return;
  }
  const taken = reading.parameter.holders.get(expression.text)?.get(name.text);
  if (taken !== undefined && READ_MEMBERS.has(taken.kind)) reading.consumed.add(expression);
}

/** `const { value0: completed } = inputs;`, `const { suffix: end } = part;` */
function readDestructuring(declaration: VariableDeclaration, reading: Reading): void {
  const { initializer, name } = declaration;
  if (initializer === undefined || !isObjectBindingPattern(name) || !isIdentifier(initializer)) {
    return;
  }
  const members = reading.parameter.holders.get(initializer.text);
  if (members === undefined) return;
  for (const element of name.elements) {
    const taken = members.get(nameOf(element.propertyName) ?? nameOf(element.name) ?? '');
    if (taken?.kind !== 'value' && taken?.kind !== 'key') {
      unknownConstruct(reading.scope.file, element, 'a member taken of a parameter');
    }
  }
  reading.consumed.add(initializer);
}

/** An element the unit writes, or a unit it renders. */
function readElement(tagName: JsxTagNameExpression, reading: Reading): void {
  const tag = compact(tagName, reading.scope.sourceFile);
  if (reading.scope.units.has(tag)) reading.renders.push(tag);
  else reading.elements.push(tag);
}

/** What `node` is, of the forms the reading knows. */
function recognize(node: Node, reading: Reading): void {
  if (isCallExpression(node)) readCall(node, reading);
  else if (isJsxAttribute(node)) readAttribute(node, reading);
  else if (isPropertyAccessExpression(node)) readMember(node, reading);
  else if (isVariableDeclaration(node)) readDestructuring(node, reading);
  else if (isJsxElement(node)) readElement(node.openingElement.tagName, reading);
  else if (isJsxSelfClosingElement(node)) readElement(node.tagName, reading);
}

/** A declaration of what later code reads: the part of a union, an input resolved, the sites. */
function declare(node: Node, reading: Reading): void {
  if (!isVariableDeclaration(node) || !isIdentifier(node.name) || node.initializer === undefined) {
    return;
  }
  const { initializer } = node;
  const { union } = reading.parameter;
  const local = node.name.text;
  if (
    union !== undefined &&
    compact(initializer, reading.scope.sourceFile) === `'part'in${union}?${union}.part:${union}`
  ) {
    reading.parts.add(local);
    for (const identifier of readsUnder(initializer)) reading.consumed.add(identifier);
    return;
  }
  if (!isCallExpression(initializer) || !isIdentifier(initializer.expression)) return;
  const name = reading.scope.runtime.get(initializer.expression.text);
  if (name === 'useSites') reading.sites = local;
  if (isInputCall(initializer, reading)) {
    const [, key] = initializer.arguments;
    const text = key !== undefined && isStringLiteral(key) ? key.text : '';
    reading.resolved.set(local, { declaration: node, key: text });
  }
}

/**
 * Whether a parameter of a function inside the unit's body `body`, around `identifier`, is named
 * as it is: what it reads is that parameter, none the reading follows (`(part: string) => part`).
 */
function hidden(identifier: Identifier, body: Node): boolean {
  const { text } = identifier;
  for (let node = identifier.parent; node !== body; node = node.parent) {
    const declares =
      isFunctionLikeDeclaration(node) && node.parameters.some((each) => nameOf(each.name) === text);
    if (declares) return true;
  }
  return false;
}

/** Throws at a use of what the reading follows that no form it knows took. */
function check(body: Node, reading: Reading): void {
  for (const identifier of readsUnder(body)) {
    const followed = tracked(identifier.text, reading) && !hidden(identifier, body);
    if (followed && !reading.consumed.has(identifier)) {
      const { parent } = identifier;
      const context = isJsxExpression(parent) ? parent.parent : parent;
      unknownConstruct(reading.scope.file, context, `a use of \`${identifier.text}\``);
    }
  }
  for (const [name, { declaration }] of reading.resolved) {
    if (!reading.used.has(name)) {
      unknownConstruct(reading.scope.file, declaration, 'a state input no unit takes');
    }
  }
}

/** What `declaration`, a function component of the module, does. */
export function readUnit(declaration: FunctionDeclaration, scope: ModuleScope): ReadUnit {
  const name = declaration.name?.text ?? '';
  const { body } = declaration;
  if (body === undefined) return unknownConstruct(scope.file, declaration, 'a function of no body');
  const parameter = readParameter(declaration, scope);
  const reading: Reading = {
    consumed: new Set(),
    elements: [],
    handed: [],
    locals: [],
    natives: [],
    parameter,
    parts: new Set(parameter.parts),
    props: [],
    renders: [],
    resolved: new Map(),
    scope,
    siteNames: [],
    sites: undefined,
    slots: [],
    subscribes: [],
    used: new Set(),
  };
  const nodes = nodesUnder(body);
  for (const node of nodes) declare(node, reading);
  for (const node of nodes) recognize(node, reading);
  check(body, reading);
  const subscribes = distinct(reading.subscribes);
  return {
    elements: reading.elements,
    keys: parameter.keys,
    locals: reading.locals,
    name,
    natives: reading.natives,
    props: distinct(reading.props),
    renders: distinct(reading.renders),
    resolves: distinct(reading.handed).filter((key) => !subscribes.includes(key)),
    sites: reading.siteNames,
    slots: reading.slots,
    subscribes,
    takes: parameter.takes,
  };
}
