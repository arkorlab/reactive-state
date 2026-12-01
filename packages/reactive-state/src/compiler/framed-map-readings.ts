import {
  type CallExpression,
  type Expression,
  type Identifier,
  isCallExpression,
  isIdentifier,
  isNewExpression,
  isParameterDeclaration,
  isVariableDeclaration,
  isVariableDeclarationList,
  type NewExpression,
  type Node,
  type TypeNode,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameBindingOf, frameTypeOf, type FrameBinding } from './framed-bindings.ts';
import { framedMapSet } from './framed-map-mutations.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { namesLocalMemberType, namesLocalTypeArgument } from './local-type-reading.ts';

const MAP_TYPES = new Set(['Map', 'ReadonlyMap', 'WeakMap']);
const MAP_CONSTRUCTORS = new Set(['Map', 'WeakMap']);
const WEAK_MAPS = new Set(['WeakMap']);
/** The native collections a get may be any of. */
export const MAP_KINDS: readonly string[] = ['Map', 'WeakMap'];

/** A Map an expression stands for: its construction, the names it goes by and the sets chained on it. */
export interface MapReading {
  readonly construction: NewExpression | undefined;
  readonly bindings: ReadonlySet<FrameBinding>;
  readonly type: TypeNode | undefined;
  readonly sets: readonly CallExpression[];
}

/** What a formal receiver is handed, where the caller can say: a followed call's actuals. */
export type Formals = (name: Identifier) => readonly Expression[];

/** Native constructions and lexical whole aliases retain source identity without class inventories. */
export function nativeMap(node: Expression, formals?: Formals): MapReading | undefined {
  let value = unwrapped(node);
  const bindings = new Set<FrameBinding>();
  const sets: CallExpression[] = [];
  const seen = new Set<Node>();
  let type: TypeNode | undefined;
  for (;;) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const set = mapSetLink(value);
    if (set !== undefined) {
      sets.push(set.call);
      value = unwrapped(set.receiver);
      continue;
    }
    if (!isIdentifier(value)) break;
    const binding = mapBinding(value, bindings);
    if (binding === undefined) return undefined;
    bindings.add(binding);
    type ??= binding.type;
    const initializer = mapInitializer(binding) ?? formalActual(binding, value, formals);
    if (initializer === undefined) break;
    value = unwrapped(initializer);
  }
  if (isNewExpression(value) && framedNativeConstructor(value.expression, MAP_CONSTRUCTORS))
    return { construction: value, bindings, type, sets };
  type ??= frameTypeOf(node)?.type;
  return type !== undefined && namesLocalMemberType(type, [], MAP_TYPES)
    ? { construction: undefined, bindings, type, sets }
    : undefined;
}

/** A written set call carries its explicit receiver while the chain keeps the original call node. */
function mapSetLink(
  value: Expression,
): { readonly call: CallExpression; readonly receiver: Expression } | undefined {
  if (!isCallExpression(value)) return undefined;
  const source = framedMapSet(value);
  return source === undefined ? undefined : { call: value, receiver: source.receiver };
}

/** Whole lexical aliases retain their own binding and stop repeated declaration cycles. */
function mapBinding(
  name: Identifier,
  bindings: ReadonlySet<FrameBinding>,
): FrameBinding | undefined {
  const selected = frameBindingOf(name);
  return selected === undefined || selected.keys.length > 0 || bindings.has(selected.binding)
    ? undefined
    : selected.binding;
}

/** What a formal binding is handed, where the caller says (`Formals`): one actual, whole. */
function formalActual(
  binding: FrameBinding,
  name: Identifier,
  formals: Formals | undefined,
): Expression | undefined {
  if (formals === undefined || !isParameterDeclaration(binding)) return undefined;
  const [actual, ...more] = formals(name);
  return more.length === 0 ? actual : undefined;
}

/** Only a whole const declaration carries its native Map initializer into an alias read. */
function mapInitializer(binding: FrameBinding): Expression | undefined {
  return isVariableDeclaration(binding) &&
    isVariableDeclarationList(binding.parent) &&
    /^const\s/u.test(binding.parent.getText(binding.getSourceFile()))
    ? binding.initializer
    : undefined;
}

/** The native collections a Map reading may be: its construction's, or either for a type alone. */
export function mapKinds(selected: MapReading): readonly string[] {
  const { construction } = selected;
  if (construction === undefined) return MAP_KINDS;
  return [framedNativeConstructor(construction.expression, WEAK_MAPS) ? 'WeakMap' : 'Map'];
}

/** A native Map or WeakMap constructed in place. */
export function freshMap(value: Expression): boolean {
  const actual = unwrapped(value);
  return isNewExpression(actual) && framedNativeConstructor(actual.expression, MAP_CONSTRUCTORS);
}

/** Written native generic arguments preserve Error value types without inspecting class members. */
export function typedMapError(type: TypeNode | undefined, names: ReadonlySet<string>): boolean {
  return namesLocalTypeArgument(type, MAP_TYPES, 1, names);
}
