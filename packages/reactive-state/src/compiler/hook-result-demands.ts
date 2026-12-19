/** Which hook result properties a generated client needs, including the values it sends to dynamic sites. */

import { type Identifier, isIdentifier, type Node } from 'typescript/ast';

import { type Component, type HookCall, RESERVED } from './analyze.ts';
import { named } from './emit-client-parameters.ts';
import type { HookDefinition } from './hooks.ts';
import { readsBinding } from './scope.ts';
import { reads, type Sides } from './sides.ts';
import { spelledIn } from './spelled-in.ts';
import { unusedName } from './splice.ts';

/**
 * The names the Client Component binds of items of hooks' calls that hold a state a site is sent
 * the value of, and that the component binds no name of: by the call's prefix, then by the item.
 */
export type Injected = ReadonlyMap<string, ReadonlyMap<string, string>>;

/** What a hook's call binds, as the Client Component reads it. */
interface Binding {
  /** The name it reads, or none. */
  readonly browser: (identifier: Identifier | undefined) => string;
  readonly injected: Injected;
}

export function hookPattern(state: HookCall, usage: Binding): string {
  if (state.binding.kind === 'whole') return usage.browser(state.binding.name);
  return patternOf(itemBindings(state.binding, state.prefix, usage), state.binding.object);
}

/** The same keys drive destructuring and demand, including a binding synthesized for a site. */
function itemBindings(
  binding: Extract<HookCall['binding'], { kind: 'items' }>,
  prefix: string,
  { browser, injected }: Binding,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const [item, name] of binding.names) {
    if (browser(name) !== '') {
      names.set(item, binding.object ? named(item, name.text) : name.text);
    }
  }
  const items = injected.get(prefix);
  if (items === undefined) return names;
  for (const [item, name] of items) {
    if (names.has(item)) continue;
    names.set(item, binding.object ? named(item, name) : name);
  }
  return names;
}

/** A pattern that binds `names`, each by its item: an object's, or an array's by index. */
function patternOf(names: ReadonlyMap<string, string>, object: boolean): string {
  if (names.size === 0) {
    return '';
  }
  if (object) {
    return `{ ${[...names.values()].join(', ')} }`;
  }
  const last = Math.max(...[...names.keys()].map(Number));
  const slots = Array.from({ length: last + 1 }, (_, index) => names.get(String(index)) ?? '');
  return `[${slots.join(', ')}]`;
}

/**
 * The names the Client Component binds of items of hooks' calls that hold a state a site is sent
 * the value of, and that the component binds no name of: each one no name in its file spells, and
 * none the outputs read within it.
 */
export function injectedNames(component: Component, sides: Sides): Injected {
  const injected = new Map<string, Map<string, string>>();
  let taken: Set<string> | undefined;
  for (const site of sides.sites) {
    for (const { browser } of site.sent) {
      if (browser.kind !== 'item') continue;
      let items = injected.get(browser.call.prefix);
      if (items === undefined) {
        items = new Map();
        injected.set(browser.call.prefix, items);
      }
      if (items.has(browser.item)) continue;
      taken ??= spelledIn(component.sourceFile, new Set([...component.declared, ...RESERVED]));
      const occupied = taken;
      const name = unusedName(itemName(browser.call.hook, browser.item), (each) =>
        occupied.has(each),
      );
      occupied.add(name);
      items.set(browser.item, name);
    }
  }
  return injected;
}

/**
 * What the item `item` of `hook` is bound by, unless the file spells it: its own name, or, of an
 * array the hook returns, the name of the state it holds — `filter` of `[setFilter, filter]` —
 * else `item` and its index; never the index, which no pattern binds, nor a key no binding is
 * named by — `'my-filter'`, `default` — bound as `item` (`'my-filter': item`).
 */
function itemName(hook: HookDefinition, item: string): string {
  if (!/^\d+$/u.test(item)) {
    return isBindable(item) ? item : 'item';
  }
  const state = hook.items.get(item)?.value?.split('.').at(-1);
  return state !== undefined && isBindable(state) ? state : `item${item}`;
}

/**
 * The words the language keeps for itself, which no binding is named — `default` of a hook's
 * `{ default: filter }` binds by `default: item`.
 */
const KEPT_WORDS: ReadonlySet<string> = new Set(
  [
    'arguments await break case catch class const continue debugger default delete do else enum',
    'eval export extends false finally for function if implements import in instanceof interface',
    'let new null package private protected public return static super switch this throw true try',
    'typeof var void while with yield',
  ]
    .join(' ')
    .split(' '),
);

/** Whether `text` may name a binding: an identifier, none of the words the language keeps. */
function isBindable(text: string): boolean {
  return /^[A-Za-z_$][\w$]*$/u.test(text) && !KEPT_WORDS.has(text);
}

/** Hook imports observed by name outside their direct calls must keep their original function. */
function opaqueBindings(component: Component, calls: readonly HookCall[]): ReadonlySet<string> {
  const callees = new Set(calls.map((call) => call.callee));
  const names = new Set(calls.map((call) => call.callee.text));
  const opaque = new Set<string>();
  const visit = (node: Node): void => {
    if (isIdentifier(node) && !callees.has(node) && readsBinding(node)) {
      const name = node.text;
      if (name === 'eval' || names.has(name)) opaque.add(name);
    }
    node.forEachChild(visit);
  };
  visit(component.declaration);
  return opaque.has('eval') ? names : opaque;
}

/** A single named value from the module that declares and exports this hook. */
function directImport(component: Component, call: HookCall): boolean {
  const entry = component.names.get(call.callee.text);
  if (entry?.kind !== 'import') return false;
  const { binding } = entry;
  return (
    binding.form === 'named' &&
    !binding.typeOnly &&
    binding.exported === call.hook.name &&
    binding.module.target.file === call.hook.module.file &&
    binding.module.bindings.every((other) => other === binding || other.typeOnly)
  );
}

/** Undefined demand keeps the full contract for an opaque import or a whole or positional result. */
export function hookResultDemands(
  component: Component,
  sides: Sides,
): ReadonlyMap<HookCall, ReadonlySet<string> | undefined> {
  const calls = component.states.filter((state) => state.kind === 'hook');
  const demands = new Map<HookCall, ReadonlySet<string> | undefined>();
  if (calls.length === 0) return demands;
  const opaque = opaqueBindings(component, calls);
  const usage: Binding = {
    browser: (name) => (name !== undefined && reads(sides.browser, name.text) ? name.text : ''),
    injected: injectedNames(component, sides),
  };
  for (const call of calls) {
    const { binding } = call;
    const known =
      binding.kind === 'items' &&
      binding.object &&
      !opaque.has(call.callee.text) &&
      directImport(component, call);
    demands.set(
      call,
      known ? new Set(itemBindings(binding, call.prefix, usage).keys()) : undefined,
    );
  }
  return demands;
}
