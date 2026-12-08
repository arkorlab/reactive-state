import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isVariableDeclaration,
  isVariableDeclarationList,
  type NewExpression,
  type Node,
  isSpreadAssignment,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import {
  callableAnswers,
  containedContext,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import { memberName } from './write-declarations.ts';
import type { HeldImport } from './write-import-origins.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const UNKNOWN_MEMBER = 'proxy-get:unknown-member';
const REVOCABLE = new Set(['Proxy.revocable']);
const LIMIT = { aliases: 2048 } as const;

/** Record only the original source selected by an unknown member, not a whole Proxy shell. */
export function unknownProxyMember(
  receiver: Expression,
  read: Expression,
  scene: Scene,
  keys: readonly (string | undefined)[],
): Scene {
  const unknown = keys.indexOf(undefined);
  if (unknown === -1) return scene;
  const prefix = keys.slice(0, unknown).filter((key): key is string => key !== undefined);
  const candidates =
    prefix.length === 0
      ? [receiver]
      : framedSelectedValues(receiver, prefix, read)
          .filter((each) => each.keys.length === 0)
          .map((each) => each.value);
  let context = scene;
  for (const candidate of candidates) context = markUnknownProxy(candidate, read.end, context);
  if (prefix.at(-1) === 'proxy') {
    const before = prefix.slice(0, -1);
    const pairs =
      before.length === 0
        ? [receiver]
        : framedSelectedValues(receiver, before, read)
            .filter((each) => each.keys.length === 0)
            .map((each) => each.value);
    for (const pair of pairs) context = markUnknownRevocable(pair, read.end, context);
  }
  return context;
}

/** An unknown member of the proxy field belongs only to its original native pair. */
function markUnknownRevocable(receiver: Expression, through: number, scene: Scene): Scene {
  const selected = unwrapped(receiver);
  const source =
    framedQuietSource(receiver, (read) => read === selected, through) ??
    constantProxySource(receiver);
  if (source === undefined || !isCallExpression(source)) return scene;
  const native = framedNativeArguments(source, REVOCABLE);
  return native === undefined || native.constructed
    ? scene
    : markUnknownProxy(receiver, through, scene);
}

/** Retain the original construction identity across whole immutable aliases. */
function markUnknownProxy(receiver: Expression, through: number, scene: Scene): Scene {
  const selected = unwrapped(receiver);
  const source =
    framedQuietSource(receiver, (read) => read === selected, through) ??
    constantProxySource(receiver);
  if (source === undefined || (!isNewExpression(source) && !isCallExpression(source))) return scene;
  const context = Object.assign(new Map(scene), scene);
  context.set(source, new Set([...(context.get(source) ?? []), UNKNOWN_MEMBER]));
  return context;
}

/** An immutable whole alias keeps its original identity despite later property writes. */
function constantProxySource(receiver: Expression): Expression | undefined {
  let value = unwrapped(receiver);
  const seen = new Set<Node>();
  while (isIdentifier(value) && seen.size < LIMIT.aliases) {
    const binding = frameBindingOf(value);
    if (
      binding === undefined ||
      binding.keys.length > 0 ||
      !isVariableDeclaration(binding.binding) ||
      !isVariableDeclarationList(binding.binding.parent) ||
      !/^const\b/u.test(binding.binding.parent.getText(binding.binding.getSourceFile())) ||
      binding.binding.initializer === undefined ||
      seen.has(binding.binding)
    )
      return undefined;
    seen.add(binding.binding);
    value = unwrapped(binding.binding.initializer);
  }
  return isNewExpression(value) || isCallExpression(value) ? value : undefined;
}

/** A selected native Proxy member retains local source-written get-trap return holders. */
export function heldByProxyGet(
  input: {
    readonly call: CallExpression | NewExpression;
    readonly given: readonly Expression[];
    readonly path: readonly string[];
    readonly scene: Scene;
  },
  held: Hold,
): readonly HeldImport[] {
  const { call, given, path, scene } = input;
  if (path.length === 0 && scene.get(call)?.has(UNKNOWN_MEMBER) !== true) return [];
  const prefix = framedArgumentPrefix(call, given, 2);
  if (prefix.unknown || prefix.alternatives !== undefined) return [];
  const handler = prefix.values[1];
  if (handler === undefined) return [];
  const selected = unwrapped(handler);
  const source = framedQuietSource(handler, (read) => read === selected, call.end);
  if (source === undefined || !isObjectLiteralExpression(source)) return [];
  const marker = `proxy-get:${originQuery(path, scene)}`;
  if (scene.get(call)?.has(marker) === true) return [];
  const context = returnedContext(shiftedContext(containedContext(scene), 1));
  context.set(call, new Set([...(context.get(call) ?? []), marker]));
  return source.properties.flatMap((property) => {
    if (isSpreadAssignment(property) || memberName(property.name) !== 'get') return [];
    let functions: readonly Node[] = [];
    let imports: readonly HeldImport[] = [];
    if (isGetAccessorDeclaration(property)) {
      const sources = callableAnswers(property).map((answer) => functionSources(answer));
      functions = sources.flatMap((each) => each.functions);
      imports = sources.flatMap((each) => each.imports);
    } else if (isMethodDeclaration(property)) functions = [property];
    else {
      let value: Node | undefined;
      if (isPropertyAssignment(property)) value = property.initializer;
      else if (isShorthandPropertyAssignment(property)) value = property.name;
      if (value !== undefined) ({ functions, imports } = functionSources(value));
    }
    const direct = functions.flatMap((fn) => {
      return callableAnswers(fn, context.awaitedAt?.includes(0) === true).flatMap((answer) => {
        return held(answer, path.slice(1), context).map((each): HeldImport => {
          return {
            ...each,
            fromCall: true,
          };
        });
      });
    });
    const imported = imports.map((each): HeldImport => {
      return {
        ...each,
        returned: path.slice(1),
        ...(context.elements === true && { returnedElements: true as const }),
        ...((context.awaitedAt?.length ?? 0) > 0 && { awaitedAt: context.awaitedAt }),
        fromCall: true,
      };
    });
    return [...direct, ...imported];
  });
}
