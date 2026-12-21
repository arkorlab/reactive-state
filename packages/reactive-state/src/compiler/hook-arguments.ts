import {
  type Expression,
  type Identifier,
  isIdentifier,
  type Node,
  type VariableDeclaration,
} from 'typescript/ast';

import type { TopLevel } from './analyze.ts';
import { originsOf, selectedMember } from './binding-origin.ts';
import { unwrapExpression } from './bounded.ts';
import type { HookDefinition } from './hooks.ts';
import { freeReads } from './scope.ts';

/** Parameter dependencies of a hook result, shared by its callers, including nested hooks. */
export type Evidence = 'possible' | 'selected';
type ParameterCache = Map<string | undefined, ReadonlySet<number>>;
const parameters = {
  possible: new WeakMap<HookDefinition, ParameterCache>(),
  selected: new WeakMap<HookDefinition, ParameterCache>(),
};

interface Trace {
  readonly pending: Set<Node>;
  readonly used: Set<number>;
}

function follow(entry: TopLevel, { pending, used }: Trace): void {
  switch (entry.kind) {
    case 'param': {
      used.add(entry.index);
      if (entry.parameter.initializer) pending.add(entry.parameter.initializer);
      break;
    }
    case 'constant': {
      pending.add(entry.declaration);
      break;
    }
    case 'state': {
      pending.add(entry.state.input);
      break;
    }
    // Hook results are traced at the read. A write does not read the field.
    // Registered operations track writers separately, including returned callbacks.
    case 'hooked':
    case 'setter':
    case 'file':
    case 'import':
    case 'intrinsic':
    case 'module':
    case 'node':
    case 'prop':
    case 'self':
    case 'server': {
      break;
    }
  }
}

function traceRead(read: Identifier, hook: HookDefinition, evidence: Evidence, trace: Trace): void {
  const sources = hookArguments(read, hook.names, evidence, read);
  if (sources) {
    for (const argument of sources) trace.pending.add(argument);
    return;
  }
  const entry = hook.names.get(read.text);
  if (entry) follow(entry, trace);
}

function parametersOf(
  hook: HookDefinition,
  key: string | undefined,
  evidence: Evidence,
): ReadonlySet<number> {
  const cache = parameters[evidence];
  const items = cache.get(hook) ?? new Map<string | undefined, ReadonlySet<number>>();
  const known = items.get(key);
  if (known) return known;
  const item = key === undefined ? undefined : hook.items.get(key);
  // Passing the receiver or selecting a dynamic key could read every item,
  // but cannot establish that any particular item is used on this path.
  const pending = new Set<Node>();
  if (item) pending.add(item.node);
  else if (evidence === 'possible') for (const part of hook.items.values()) pending.add(part.node);
  const used = new Set<number>();
  const trace = { pending, used };
  for (const node of pending) {
    for (const read of freeReads(node)) traceRead(read, hook, evidence, trace);
  }
  items.set(key, used);
  cache.set(hook, items);
  return used;
}

/** Only bypass a declaration if its pattern and initializer contribute
 * no other reads. A default or key with dependencies needs the full walk. */
function alias(binding: VariableDeclaration): boolean {
  const { initializer, name } = binding;
  return (
    initializer !== undefined &&
    isIdentifier(unwrapExpression(initializer)) &&
    (isIdentifier(name) || freeReads(name).length === 0)
  );
}

/** An invocation can use its entire receiver. Start from that value,
 * retaining any selection the preceding bindings made to obtain it. */
function selectionAt(read: Node | undefined, evidence: Evidence): readonly string[] {
  const member = read && selectedMember(read);
  if (!member || (evidence === 'possible' && member.receiver)) return [];
  return [member.key];
}

/** Start at the use. Each binding maps the outstanding selection into the
 * coordinates of its initializer before the hook result item is chosen. */
export function hookArguments(
  name: Identifier,
  names: ReadonlyMap<string, TopLevel>,
  evidence: Evidence,
  read?: Node,
): readonly Expression[] | undefined {
  const selection = selectionAt(read, evidence);
  for (const { root, keys } of originsOf(name, alias, selection)) {
    if (!isIdentifier(root)) return;
    const entry = names.get(root.text);
    if (entry?.kind === 'hooked') {
      if (root !== name && entry.call.binding.kind !== 'whole') return;
      return argumentsOf(entry, evidence, keys[0]);
    }
    if (entry && entry.kind !== 'constant') return;
  }
  return undefined;
}

function argumentsOf(
  { call, item }: Extract<TopLevel, { kind: 'hooked' }>,
  evidence: Evidence,
  selection: string | undefined,
): readonly Expression[] {
  const { items } = call.hook;
  const single = items.size === 1 && items.has('whole');
  const key = !single && call.binding.kind === 'whole' ? selection : item;
  const used = parametersOf(call.hook, key, evidence);
  return call.call.arguments.filter((_, index) => used.has(index));
}
