import {
  type CallExpression,
  type Expression,
  type Node,
  isArrayLiteralExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNumericLiteral,
  isPropertyAccessExpression,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { iteratorQuietValues } from './framed-iterator-guards.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import {
  elementContext,
  originQuery,
  returnedContext,
  shiftedContext,
  callableAnswers,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { returnedArguments } from './write-return-arguments.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const ITERATOR = new Set(['Array', 'Iterator']);
const FROM = new Set(['Iterator.from']);
const LIMIT = 2048;
interface Mapper {
  readonly call: CallExpression;
  readonly callback: Expression;
}
interface Step {
  readonly name: 'map' | 'drop' | 'take';
  readonly count: number | null;
}
interface Chain {
  readonly maps: readonly Mapper[];
  readonly input: readonly Expression[];
}
interface Query {
  readonly index: number;
  readonly path: readonly string[];
  readonly scene: Scene;
}

/** Selected iterator mapper returns retain their original callback and element nodes. */
export function iteratorMapperOrigins(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (path[0] !== 'value') return [];
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return [];
  const chain = mapperChain(member.expression, call);
  if (chain === undefined || chain.input.length === 0) return [];
  return mappedOrigins(chain, path.slice(1), returnedContext(shiftedContext(scene, 1)), held);
}

/** Only direct native chains over written literal arrays establish source positions. */
function mapperChain(receiver: Expression, capture: CallExpression): Chain | undefined {
  let value = unwrapped(receiver);
  const steps: Step[] = [];
  const maps: Mapper[] = [];
  while (isCallExpression(value) && steps.length < LIMIT) {
    if (framedNativeConstructor(value.expression, FROM))
      return finishChain(value, capture, steps, maps);
    const part = mapperStep(value);
    if (part === undefined) return undefined;
    steps.push(part.step);
    if (part.mapper !== undefined) maps.push(part.mapper);
    value = unwrapped(part.receiver);
  }
  return undefined;
}

/** The source array remains the original value, with no synthetic iterator call. */
function finishChain(
  call: CallExpression,
  capture: CallExpression,
  steps: readonly Step[],
  maps: readonly Mapper[],
): Chain | undefined {
  if (
    maps.length === 0 ||
    call.arguments.length !== 1 ||
    !unchangedNativeBind(call.expression, capture, ITERATOR)
  )
    return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  const input = prefix.values[0];
  if (input === undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0)
    return undefined;
  const source = unwrapped(input);
  if (
    !isArrayLiteralExpression(source) ||
    source.elements.some((item) => isSpreadElement(item)) ||
    !iteratorQuietValues([source])
  )
    return undefined;
  const index = selectedIndex(steps);
  if (index === -1) return undefined;
  const elements = index === null ? source.elements : [source.elements[index]];
  return {
    maps: maps.toReversed(),
    input: elements.filter((item) => item !== undefined && isExpression(item)),
  };
}

function mapperStep(
  call: CallExpression,
): { readonly step: Step; readonly mapper?: Mapper; readonly receiver: Expression } | undefined {
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const name = frameMemberName(member);
  if ((name !== 'map' && name !== 'drop' && name !== 'take') || call.arguments.length !== 1)
    return undefined;
  const argument = call.arguments[0];
  if (argument === undefined || isSpreadElement(argument)) return undefined;
  if (name === 'map')
    return {
      step: { name, count: null },
      mapper: { call, callback: argument },
      receiver: member.expression,
    };
  const count = unwrapped(argument);
  if (isIdentifier(count)) return { step: { name, count: null }, receiver: member.expression };
  if (!isNumericLiteral(count)) return undefined;
  const number = Number(count.text);
  return Number.isSafeInteger(number) && number >= 0
    ? { step: { name, count: number }, receiver: member.expression }
    : undefined;
}

function selectedIndex(steps: readonly Step[]): number | null {
  if (steps.some((step) => step.name === 'take' && step.count === 0)) return -1;
  if (steps.some((step) => step.name !== 'map' && step.count === null)) return null;
  let start = 0;
  let end = Infinity;
  for (const step of steps.toReversed()) {
    const count = step.count ?? 0;
    if (step.name === 'drop') start = Math.min(start + count, end);
    else if (step.name === 'take') end = Math.min(end, start + count);
  }
  return start < end ? start : -1;
}

/** Follow written mapper answers and their original formal inputs, never the iterator result shell. */
function mappedOrigins(
  chain: Chain,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const found: HeldImport[] = [];
  const pending: Query[] = [{ index: chain.maps.length - 1, path, scene }];
  const seen = new Set<string>();
  let visits = 0;
  while (pending.length > 0 && visits < LIMIT) {
    const query = pending.pop();
    if (query === undefined) break;
    const key = `${String(query.index)}:${originQuery(query.path, query.scene)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    visits += 1;
    projectMapper(query, { chain, scene, held, found, pending });
  }
  if (pending.length > 0) return [...found, ...overflowOrigins(chain, scene, held)];
  return found;
}

interface Projection {
  readonly chain: Chain;
  readonly scene: Scene;
  readonly held: Hold;
  readonly found: HeldImport[];
  readonly pending: Query[];
}

function projectMapper(query: Query, context: Projection): void {
  const mapper = context.chain.maps[query.index];
  if (mapper === undefined) return;
  const awaited = query.scene.awaitedAt?.includes(0) === true;
  const previous =
    query.index === 0
      ? context.chain.input
      : mapperAnswers(context.chain.maps[query.index - 1], awaited);
  for (const fn of functionSources(mapper.callback).functions)
    for (const answer of callableAnswers(fn, awaited))
      projectAnswer(mapper, fn, answer, { ...context, query, previous });
}

interface AnswerProjection extends Projection {
  readonly query: Query;
  readonly previous: readonly Expression[];
}

function projectAnswer(
  mapper: Mapper,
  fn: Node,
  answer: Expression,
  context: AnswerProjection,
): void {
  const { query, held, found, pending } = context;
  found.push(...held(answer, query.path, query.scene));
  for (const input of context.previous) {
    const actuals = returnedArguments(
      fn,
      answer,
      { call: mapper.call, borrowed: false, given: [input] },
      { path: query.path },
    );
    for (const actual of actuals) {
      const selected = [...actual.path, ...query.path.slice(actual.consumed ?? 0)];
      const shifted = returnedContext(
        shiftedContext(query.scene, actual.consumed ?? 0, actual.path.length),
      );
      if (query.index === 0) found.push(...held(actual.value, selected, shifted));
      else pending.push({ index: query.index - 1, path: selected, scene: shifted });
    }
  }
}

function mapperAnswers(mapper: Mapper | undefined, awaited = false): readonly Expression[] {
  if (mapper === undefined) return [];
  return functionSources(mapper.callback).functions.flatMap((fn) => callableAnswers(fn, awaited));
}

/** Exhaustion considers all source and mapper contents conservatively. */
function overflowOrigins(chain: Chain, scene: Scene, held: Hold): readonly HeldImport[] {
  const context = elementContext(scene, true);
  return [
    ...chain.input,
    ...chain.maps.flatMap((mapper) => mapperAnswers(mapper, scene.awaitedAt?.includes(0) === true)),
  ].flatMap((value) => held(value, [], context));
}
