import {
  type CallExpression,
  type ClassLikeDeclaration,
  type ElementAccessExpression,
  type Expression,
  isComputedPropertyName,
  isElementAccessExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  type Node,
  type PrivateIdentifier,
  type PropertyAccessExpression,
  type PropertyDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { instanceHomeOf } from './class-instance-home.ts';
import { instanceFieldBodies, keyOf } from './class-member-entries.ts';
import { privateSelector } from './class-private-names.ts';
import { constantKey, frameMemberName } from './framed-bindings.ts';
import {
  instanceDataDefinitions,
  type OwnData,
  OWN_DATA,
} from './write-instance-data-definitions.ts';
import {
  type FollowedSetters,
  helperAt,
  type HelperFieldSource,
  type InstanceHelper,
  setterAt,
  type SetterInput,
} from './write-instance-helper-inputs.ts';
import {
  constructorHelperOverride,
  privateFieldMethods,
} from './write-instance-helper-overrides.ts';
import { repeatedInstanceCalls } from './write-instance-helper-repeats.ts';
import {
  GETTER_ONLY,
  helperBases,
  isPrototypeMember,
  lexicalSetters,
  namedPrototypeBodies,
  namedPrototypeSetter,
  prototypeChoices,
  prototypeSetterChoices,
  type SetterLookup,
} from './write-instance-prototype-entries.ts';
import { passedInstanceCall } from './write-instance-receiver-paths.ts';
import type { ReflectedSetterSite } from './write-reflect-members.ts';
import { reflectedLookupSetters } from './write-reflected-setters.ts';

type OwnReceiver = (value: Expression, frame?: InstanceHelper) => boolean;

type Bodies = readonly Node[];
type Selector = string | undefined;

interface FieldEntry {
  readonly position: number;
  readonly bodies: Bodies;
  readonly accessor: boolean;
}

type FieldIndex = ReadonlyMap<string | undefined, readonly FieldEntry[]>;
const OWN_FIELDS = new WeakMap<ClassLikeDeclaration, FieldIndex>();
const HELPER_METHODS = new WeakMap<ClassLikeDeclaration, WeakMap<Node, Map<Selector, Bodies>>>();

/** An own field can shadow the prototype even when it has no known callable body. */
function indexedFields(declared: ClassLikeDeclaration): FieldIndex {
  const cached = OWN_FIELDS.get(declared);
  if (cached !== undefined) return cached;
  const found = new Map<string | undefined, FieldEntry[]>();
  for (const member of declared.members) {
    if (!isPropertyDeclaration(member)) continue;
    const bodies = instanceFieldBodies(member);
    if (bodies === undefined) continue;
    const { name } = member;
    const key = isComputedPropertyName(name) ? constantKey(name.expression) : keyOf(name);
    const entries = found.get(key) ?? [];
    const accessor =
      member.modifiers?.some(({ kind }) => kind === SyntaxKind.AccessorKeyword) === true;
    entries.push({ position: member.pos, bodies, accessor });
    found.set(key, entries);
  }
  OWN_FIELDS.set(declared, found);
  return found;
}

/** The last own entry installed before the field currently being evaluated. */
function lastFieldBefore(entries: readonly FieldEntry[], before?: PropertyDeclaration): number {
  if (before === undefined) return entries.length - 1;
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const position = entries[middle]?.position ?? Infinity;
    if (position < before.pos) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

function ownFieldAt(
  declared: ClassLikeDeclaration,
  key: string,
  before?: PropertyDeclaration,
): FieldEntry | undefined {
  const entries = indexedFields(declared).get(key);
  return entries === undefined ? undefined : entries[lastFieldBefore(entries, before)];
}

/** An installed computed field can supply the method when its key is still unread. */
function possibleComputedFields(
  declared: ClassLikeDeclaration,
  definite: FieldEntry | undefined,
  before: PropertyDeclaration | undefined,
  found: Set<Node>,
): void {
  const entries = indexedFields(declared).get(undefined);
  if (entries === undefined) return;
  for (let index = lastFieldBefore(entries, before); index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry === undefined || (definite !== undefined && entry.position <= definite.position))
      break;
    for (const fn of entry.bodies) found.add(fn);
  }
}

interface Selection {
  readonly declared: ClassLikeDeclaration;
  readonly prototype: Bodies | undefined;
  readonly installed: boolean;
}

interface Lookup {
  readonly bodies: Set<Node>;
  other: boolean;
  ownData: boolean;
  withoutData: boolean;
}

type Dispatch = 'method' | 'setter';

/** Carry the nearest written prototype while checking which base can install an own field. */
function inheritedPrototypes(
  { declared, prototype, installed }: Selection,
  key: Selector,
  found: Lookup,
  dispatch: Dispatch,
): readonly Selection[] {
  const own = dispatch === 'setter' ? prototypeSetterChoices : prototypeChoices;
  const choices = prototype === undefined ? own(declared, key) : [prototype];
  const { classes, other } = helperBases(declared);
  return choices.flatMap((nearest) => {
    if (installed && (other || classes.length === 0)) {
      found.withoutData = true;
      found.other ||=
        other || nearest === undefined || (nearest.length === 0 && nearest !== GETTER_ONLY);
      if (nearest !== undefined) for (const fn of nearest) found.bodies.add(fn);
    }
    return classes.map((each) => ({ declared: each, prototype: nearest, installed }));
  });
}

interface ReceiverPhase {
  readonly root: ClassLikeDeclaration;
  readonly phase: ClassLikeDeclaration;
  readonly before: PropertyDeclaration | undefined;
}

function installedDataField(
  declared: ClassLikeDeclaration,
  key: Selector,
  before: PropertyDeclaration | undefined,
): boolean {
  const entries = indexedFields(declared).get(key);
  if (entries === undefined) return false;
  for (let index = lastFieldBefore(entries, before); index >= 0; index -= 1)
    if (entries[index]?.accessor === false) return true;
  return false;
}

function installedField(
  selection: Selection,
  key: Selector,
  { root, phase, before, dispatch }: ReceiverPhase & { readonly dispatch: Dispatch },
  found: Lookup,
): Bodies | undefined {
  const { declared, installed } = selection;
  if (!installed && declared !== phase) return undefined;
  const point = declared === phase ? before : undefined;
  if (dispatch === 'setter') {
    if (key !== undefined && installedDataField(declared, key, point)) {
      found.ownData = true;
      return [];
    }
    if (installedDataField(declared, undefined, point)) {
      found.ownData = true;
      found.other = true;
    }
    return undefined;
  }
  const override =
    installed && key !== undefined ? constructorHelperOverride(declared, key, root) : undefined;
  if (override !== undefined) return override;
  const field = key === undefined ? undefined : ownFieldAt(declared, key, point);
  possibleComputedFields(declared, field, point, found.bodies);
  return field?.bodies;
}

/** The receiver's methods are already visible. Fields from classes above the current phase are not. */
function inheritedBodies(
  context: ReceiverPhase & { readonly dispatch: Dispatch },
  key: Selector,
): Lookup {
  const { root, phase, dispatch } = context;
  const found: Lookup = { bodies: new Set(), other: false, ownData: false, withoutData: false };
  const entering = new Map<ClassLikeDeclaration, Set<Bodies | undefined>>();
  const active = new Map<ClassLikeDeclaration, Set<Bodies | undefined>>();
  const pending: Selection[] = [{ declared: root, prototype: undefined, installed: false }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { declared, prototype } = next;
    const installed = next.installed || declared === phase;
    const seen = installed ? active : entering;
    const visited = seen.get(declared) ?? new Set<Bodies | undefined>();
    if (visited.has(prototype)) continue;
    seen.set(declared, visited.add(prototype));
    const field = installedField(next, key, context, found);
    if (field !== undefined) {
      found.other ||= field.length === 0;
      for (const fn of field) found.bodies.add(fn);
      continue;
    }
    pending.push(...inheritedPrototypes({ ...next, installed }, key, found, dispatch));
  }
  return found;
}

function helperMethods(
  root: ClassLikeDeclaration,
  key: Selector,
  phase: ClassLikeDeclaration,
  before?: PropertyDeclaration,
): Bodies {
  const scope = before ?? phase;
  const phases = HELPER_METHODS.get(root) ?? new WeakMap<Node, Map<Selector, Bodies>>();
  const methods = phases.get(scope) ?? new Map<Selector, Bodies>();
  const known = methods.get(key);
  if (known !== undefined) return known;
  const bodies = [...inheritedBodies({ root, phase, before, dispatch: 'method' }, key).bodies];
  methods.set(key, bodies);
  phases.set(scope, methods);
  HELPER_METHODS.set(root, phases);
  return bodies;
}

const SUPER_METHODS = new WeakMap<ClassLikeDeclaration, Map<Selector, Bodies>>();

/** Explicit `super` starts at the lexical base prototypes, without any installed instance fields. */
function superMethods(home: ClassLikeDeclaration, key: Selector): Bodies {
  const methods = SUPER_METHODS.get(home) ?? new Map<Selector, Bodies>();
  const known = methods.get(key);
  if (known !== undefined) return known;
  const found = new Set<Node>();
  const visited = new Set<ClassLikeDeclaration>([home]);
  const pending = [...helperBases(home).classes];
  for (let base = pending.pop(); base !== undefined; base = pending.pop()) {
    if (visited.has(base)) continue;
    visited.add(base);
    for (const bodies of prototypeChoices(base, key)) {
      if (bodies === undefined) pending.push(...helperBases(base).classes);
      else for (const fn of bodies) found.add(fn);
    }
  }
  const bodies = [...found];
  methods.set(key, bodies);
  SUPER_METHODS.set(home, methods);
  return bodies;
}

const PUBLIC_SELECTORS = new WeakMap<ClassLikeDeclaration, readonly Selector[]>();

/** A computed call can select any written public key or a still-unread computed declaration. */
function publicSelectors(root: ClassLikeDeclaration): readonly Selector[] {
  const cached = PUBLIC_SELECTORS.get(root);
  if (cached !== undefined) return cached;
  const found = new Set<Selector>([undefined]);
  const pending = [root];
  const seen = new Set<ClassLikeDeclaration>();
  for (let declared = pending.pop(); declared !== undefined; declared = pending.pop()) {
    if (seen.has(declared)) continue;
    seen.add(declared);
    for (const member of declared.members) {
      if (
        (!isPrototypeMember(member) && !isPropertyDeclaration(member)) ||
        isPrivateIdentifier(member.name) ||
        member.modifiers?.some(({ kind }) => kind === SyntaxKind.StaticKeyword) === true
      )
        continue;
      const { name } = member;
      found.add(isComputedPropertyName(name) ? constantKey(name.expression) : keyOf(name));
    }
    pending.push(...helperBases(declared).classes);
  }
  const keys = [...found];
  PUBLIC_SELECTORS.set(root, keys);
  return keys;
}

interface MethodUse {
  readonly call: CallExpression;
  readonly current: InstanceHelper | undefined;
}

function targetMethods(
  target: PropertyAccessExpression | ElementAccessExpression,
  use: MethodUse,
  ownReceiver: OwnReceiver,
  { root, phase, before }: ReceiverPhase,
): Bodies {
  const receiver = target.expression;
  if (isPropertyAccessExpression(target) && isPrivateIdentifier(target.name))
    return ownReceiver(receiver, use.current)
      ? privateInstanceMethods(target.name, use, ownReceiver, { root, phase, before })
      : [];
  const key = frameMemberName(target);
  if (receiver.kind === SyntaxKind.SuperKeyword) {
    const home = instanceHomeOf(receiver);
    if (home === undefined) return [];
    return key === undefined
      ? publicSelectors(home.owner).flatMap((name) => superMethods(home.owner, name))
      : superMethods(home.owner, key);
  }
  if (!ownReceiver(receiver, use.current)) return [];
  const keys = key === undefined ? publicSelectors(root) : [key];
  return keys.flatMap((name) => {
    const override =
      before === undefined && name !== undefined
        ? constructorHelperOverride(phase, name, root, use.call)
        : undefined;
    return override ?? helperMethods(root, name, phase, before);
  });
}

const SETTER_METHODS = new WeakMap<ClassLikeDeclaration, WeakMap<Node, Map<Selector, Lookup>>>();

function lookupSetter(context: ReceiverPhase, key: Selector): Lookup {
  const { root, phase, before } = context;
  const scope = before ?? phase;
  const phases = SETTER_METHODS.get(root) ?? new WeakMap<Node, Map<Selector, Lookup>>();
  const keys = phases.get(scope) ?? new Map<Selector, Lookup>();
  const cached = keys.get(key);
  if (cached !== undefined) return cached;
  const found = inheritedBodies({ ...context, dispatch: 'setter' }, key);
  keys.set(key, found);
  phases.set(scope, keys);
  SETTER_METHODS.set(root, phases);
  return found;
}

const NO_SETTERS: SetterLookup = { bodies: [], handled: false };

function targetSetters(
  target: Expression,
  ownReceiver: OwnReceiver,
  context: ReceiverPhase,
  priorData: (site: Expression, key: string) => OwnData,
): SetterLookup {
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return NO_SETTERS;
  const receiver = unwrapped(target.expression);
  const key = frameMemberName(target);
  if (receiver.kind === SyntaxKind.SuperKeyword) {
    const home = instanceHomeOf(receiver);
    if (home === undefined) return NO_SETTERS;
    if (key !== undefined) return lexicalSetters(home.owner, key);
    const bodies = publicSelectors(home.owner).flatMap(
      (name) => lexicalSetters(home.owner, name).bodies,
    );
    return { bodies, handled: false };
  }
  if (!ownReceiver(receiver)) return NO_SETTERS;
  if (isPropertyAccessExpression(target) && isPrivateIdentifier(target.name)) {
    const selected = privateSelector(target.name);
    if (selected === undefined || !brandedIn(context.phase).has(selected.owner)) return NO_SETTERS;
    const bodies = namedPrototypeSetter(selected.owner, selected.key) ?? [];
    return { bodies, handled: bodies.length > 0 || bodies === GETTER_ONLY };
  }
  return receiverSetters(key, context, (name) => priorData(target, name));
}

function receiverSetters(
  key: Selector,
  context: ReceiverPhase,
  priorData?: (key: string) => OwnData,
): SetterLookup {
  if (key === undefined) {
    const names = publicSelectors(context.root);
    const bodies = names.flatMap((name) => [...lookupSetter(context, name).bodies]);
    return { bodies, handled: false };
  }
  const own = priorData?.(key) ?? OWN_DATA.absent;
  if (!own.absent) return { bodies: [], handled: !own.writable };
  const found = lookupSetter(context, key);
  return {
    bodies: [...found.bodies],
    handled: !own.writable && !found.other && found.withoutData,
  };
}

/** A same-receiver Reflect.set has a native call site in place of a member assignment target. */
export type InstanceSetterSite = Expression | ReflectedSetterSite;

interface SelectedSetters {
  readonly helpers: readonly InstanceHelper[];
  readonly handled: boolean;
}

export interface InstanceHelperSites {
  observe(node: Node, current: InstanceHelper | undefined): void;
  writes(target: InstanceSetterSite, current: InstanceHelper | undefined): void;
  calls(call: CallExpression, current: InstanceHelper | undefined): readonly InstanceHelper[];
  setters(
    target: InstanceSetterSite,
    source: HelperFieldSource,
    current: InstanceHelper | undefined,
  ): SelectedSetters;
}

/** Follow available same-receiver method bodies once at each written call-and-method pair. */
export function instanceHelperSites(
  declared: ClassLikeDeclaration,
  ownReceiver: OwnReceiver,
  beforeField?: PropertyDeclaration,
  options?: {
    readonly receiver: ClassLikeDeclaration;
    readonly dataKeys?: ReadonlySet<Selector>;
    readonly definiteReceiver?: OwnReceiver;
  },
): InstanceHelperSites {
  const seen = new Map<CallExpression, Map<SetterInput | InstanceHelper | undefined, Set<Node>>>();
  const seenSetters = new WeakMap<Expression, FollowedSetters>();
  const repeats = repeatedInstanceCalls(options?.receiver ?? declared, ownReceiver);
  const definitions = instanceDataDefinitions(ownReceiver, options);
  const context = { root: options?.receiver ?? declared, phase: declared, before: beforeField };
  return {
    observe(node, current) {
      repeats.observe(node, current);
      definitions.observe(node, current);
    },
    writes(target, current) {
      definitions.write(target, current);
    },
    calls(call, current) {
      const target = unwrapped(call.expression);
      const methods =
        isPropertyAccessExpression(target) || isElementAccessExpression(target)
          ? targetMethods(target, { call, current }, ownReceiver, context)
          : [];
      const passed = methods.length === 0 ? passedInstanceCall(call, current) : undefined;
      const values = passed === undefined ? methods : [passed.fn];
      if (repeats.entered(call, values.length === 1 ? values[0] : undefined, current)) return [];
      if (values.length === 0) return [];
      const scope = current?.setter ?? current;
      const frames =
        seen.get(call) ?? new Map<SetterInput | InstanceHelper | undefined, Set<Node>>();
      const followed = frames.get(scope) ?? new Set<Node>();
      seen.set(call, frames.set(scope, followed));
      return values.flatMap((fn) =>
        helperAt(fn, call, followed, { caller: current, invocation: passed }),
      );
    },
    setters(target, source, caller) {
      const priorData = (site: Expression, key: string): OwnData => {
        return definitions.before(site, caller, key, () => {
          const prior = lookupSetter(context, key);
          if (!prior.ownData) return OWN_DATA.absent;
          return prior.withoutData ? OWN_DATA.possible : OWN_DATA.data;
        });
      };
      const { bodies, handled } =
        'kind' in target
          ? targetSetters(
              unwrapped(target),
              (value) => ownReceiver(value, caller),
              context,
              priorData,
            )
          : reflectedLookupSetters(target, {
              same: (value) => (options?.definiteReceiver ?? ownReceiver)(value, caller),
              self: () =>
                receiverSetters(target.key, context, (name) => priorData(target.operation, name)),
              instance: (root) =>
                receiverSetters(target.key, { root, phase: root, before: undefined }),
            });
      if (bodies.length === 0) return { helpers: [], handled };
      const site = 'kind' in target ? target : target.operation;
      const followed =
        seenSetters.get(site) ?? new Map<Node, Map<Expression, Set<SetterInput | undefined>>>();
      seenSetters.set(site, followed);
      return {
        helpers: bodies.flatMap((fn) => setterAt(fn, { target: site, source, caller }, followed)),
        handled,
      };
    },
  };
}

const BRANDED_PHASES = new WeakMap<ClassLikeDeclaration, ReadonlySet<ClassLikeDeclaration>>();

/** Private methods are installed by the current construction phase or a source base already entered. */
function brandedIn(phase: ClassLikeDeclaration): ReadonlySet<ClassLikeDeclaration> {
  const known = BRANDED_PHASES.get(phase);
  if (known !== undefined) return known;
  const found = new Set<ClassLikeDeclaration>();
  const pending = [phase];
  for (let declared = pending.pop(); declared !== undefined; declared = pending.pop()) {
    if (found.has(declared)) continue;
    found.add(declared);
    pending.push(...helperBases(declared).classes);
  }
  BRANDED_PHASES.set(phase, found);
  return found;
}

function privateInstanceMethods(
  name: PrivateIdentifier,
  use: MethodUse,
  ownReceiver: OwnReceiver,
  { phase, before }: ReceiverPhase,
): Bodies {
  const selected = privateSelector(name);
  if (selected === undefined || !brandedIn(phase).has(selected.owner)) return [];
  const { key, owner } = selected;
  const installed = ownFieldAt(owner, key, owner === phase ? before : undefined);
  if (installed === undefined) return namedPrototypeBodies(owner, key) ?? [];
  if (owner === phase && before !== undefined) return installed.bodies;
  // Each replacement expression uses the enclosing constructor's receiver.
  const read = { key, ...use, ownReceiver };
  const inherited = privateFieldMethods(owner, read, installed.bodies);
  return owner === phase || before !== undefined
    ? inherited
    : privateFieldMethods(phase, read, inherited);
}
