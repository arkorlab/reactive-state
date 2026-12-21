import type { ClassValue } from 'cn';

/**
 * Arguments of `cn` drawn at random, the same at each run: what a list's rows give it, texts out of
 * a few again and again beside one that changes, in lists and objects too, with a modifier or a
 * property in brackets of its own now and then, so that the calls meet more of either than `cn`
 * numbers before it starts anew (4,096, `cn/dist/engine.js:231, 267`).
 */

/** One call's arguments, and whether its answer is compared with one of an engine made for it. */
interface DrawnClasses {
  readonly compared: boolean;
  readonly values: readonly ClassValue[];
}

/** A generator of Lehmer's, and the share each choice below is given. */
const DRAW = { factor: 48_271, modulus: 2_147_483_647, seed: 20_261_215 } as const;
const SHARE = { again: 0.3, arbitrary: 0.5, falsy: 0.15, list: 0.25, object: 0.15 } as const;
const COUNT = { kept: 40, longest: 5, numbers: 1_000_000, skipped: 24, values: 4 } as const;

const CLASSES = [
  'p-1 p-2 px-4 py-2 m-auto -mt-1 mt-[3px] !p-3 p-3! size-4 h-9 w-full border border-x-2 rounded-md',
  'text-sm text-lg/7 leading-6 text-[length:2px] font-bold font-[600] from-10% aspect-[4/3] flex block',
  'bg-red-500 bg-[#fff] bg-[url(a)] bg-(--x) hidden grid-cols-2 translate-x-1/2 [color:red]',
  '[color:blue] @container/a mine __proto__ constructor toString',
].flatMap((line) => line.split(' '));
const MODIFIERS = ['hover:', 'md:', 'dark:', 'before:', '*:', '[&_svg]:', 'data-[a=b]:'] as const;
const SPACES = [' ', ' ', ' ', '  ', '\n', '\u{A0}'] as const;
const FALSY = [null, undefined, false, 0, ''] as const;

/** `count` calls' arguments, drawn. */
export function drawnClasses(count: number): readonly DrawnClasses[] {
  let state: number = DRAW.seed;
  const draw = (): number => {
    state = (state * DRAW.factor) % DRAW.modulus;
    return state / DRAW.modulus;
  };
  const below = (limit: number): number => Math.floor(draw() * limit);
  const oneOf = <Value>(values: readonly Value[]): Value => values[below(values.length)] as Value;
  const many = <Value>(limit: number, of: () => Value): Value[] =>
    Array.from({ length: below(limit) }, of);

  const modifier = (): string =>
    draw() < SHARE.arbitrary ? `[&_x${String(below(COUNT.numbers))}]:` : oneOf(MODIFIERS);
  const named = (): string => {
    const name =
      draw() < SHARE.arbitrary ? `[--v${String(below(COUNT.numbers))}:1px]` : oneOf(CLASSES);
    return many(2 + 1, modifier).join('') + name;
  };
  const text = (): string => many(COUNT.longest, named).join(oneOf(SPACES));
  const kept = Array.from({ length: COUNT.kept }, text);

  // Each kind of value by a draw below what it is given, of one draw.
  const value = (): ClassValue => {
    const choice = draw();
    const row = many(COUNT.values, () => (draw() < SHARE.again ? text() : oneOf(kept)));
    const table = Object.fromEntries(row.map((each) => [each, draw() < SHARE.again]));
    const kinds: readonly (readonly [number, ClassValue])[] = [
      [SHARE.falsy, oneOf(FALSY)],
      [SHARE.falsy + SHARE.list, row],
      [SHARE.falsy + SHARE.list + SHARE.object, table],
    ];
    return kinds.find(([limit]) => choice < limit)?.[1] ?? oneOf(kept);
  };

  const calls: DrawnClasses[] = [];
  for (let index = 0; index < count; index += 1) {
    const values = draw() < SHARE.again ? [kept[0], text()] : many(COUNT.longest, value);
    calls.push({ compared: index % COUNT.skipped === 0, values });
  }
  return calls;
}
