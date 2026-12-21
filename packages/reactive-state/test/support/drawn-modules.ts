import { isDeepStrictEqual } from 'node:util';

import {
  anew,
  ANSWERS,
  CHANGES,
  CONSTANTS,
  DOCUMENT,
  DOCUMENT_WRITES,
  filled,
  HANDS,
  HELPERS,
  HOLDERS,
  HOLDING_STORES,
  LOOPS,
  NAMED,
  objectOf,
  OF,
  OF_OBJECT,
  PAIRED,
  READS,
  SAME,
  SETTLED,
  type Shape,
  STORES,
  WAYS,
} from './drawn-values.ts';

/**
 * Modules drawn at random, of a seed alone, as the closed rule of what a module keeps between calls is
 * checked by (`closed-kept-drawn.test.ts`): constants the code writes whole, a function and a class
 * that hold values by their members, in a module of their own or not, and a function `f` that carries
 * them on — through members, copies, names, loops, callbacks, promises and React's hooks — and
 * changes them, hands them on, or only reads them; and, as the modules load, constants that hold
 * them, changes of them, and a hand-out. What each is made of is `drawn-values.ts`'s. What is drawn is
 * typed as it is drawn (`Shape`), so that most of it runs: what throws as it runs changes what it
 * changed before, and what is no program is drawn for nothing.
 */

/** An expression, and what its value is. */
interface Value {
  readonly code: string;
  readonly shape: Shape;
}

/** The modules drawn, by their names, and the names of the constants the first holds. */
export interface Drawn {
  readonly constants: readonly string[];
  /** `held.ts` holds the constants, or no text, where `module.tsx` does; any other, what it imports. */
  readonly sources: {
    readonly [name: string]: string;
    readonly 'held.ts': string;
    readonly 'module.tsx': string;
  };
}

/** A source of chance, of a seed alone: the generator of Park and Miller. */
class Chance {
  #state: number;

  constructor(seed: number) {
    this.#state = (seed % 2_147_483_646) + 1;
    this.below(1);
  }

  below(end: number): number {
    this.#state = (this.#state * 48_271) % 2_147_483_647;
    return this.#state % end;
  }

  /** Whether what happens once in `times` does. */
  once(times: number): boolean {
    return this.below(times) === 0;
  }

  one<T>(of: readonly T[]): T {
    return of[this.below(of.length)]!;
  }
}

/** Draws one program, a statement at a time. */
class Draft {
  readonly #chance: Chance;

  #names = 0;

  /** The values the code drawn next may name, the last named last. */
  #scope: readonly Value[];

  constructor(chance: Chance, scope: readonly Value[]) {
    this.#chance = chance;
    this.#scope = scope;
  }

  /** A name of its own for a value of `shape`, which the code after it may read. */
  #name(shape: Shape): string {
    this.#names += 1;
    const code = `v${String(this.#names)}`;
    this.#scope = [...this.#scope, { code, shape }];
    return code;
  }

  /** A value of the scope, the last named more often than not, carried some steps on. */
  #value(most = 4): Value {
    let at = this.#chance.one(this.#chance.once(2) ? this.#scope.slice(-3) : this.#scope);
    for (let steps = this.#chance.below(most + 1); steps > 0; steps -= 1) {
      at = this.#step(at);
    }
    return at;
  }

  #step({ code, shape }: Value): Value {
    if (this.#chance.once(3)) {
      return { code: filled(this.#chance.one(SAME), { '@': code }), shape };
    }
    if (shape.is === 'object') {
      return this.#member(code, shape.members);
    }
    const [template, answers] = this.#chance.one(OF[shape.is]);
    const of = 'of' in shape ? shape.of : shape;
    return { code: filled(template, { $: anew(of), '@': code }), shape: answers(of) };
  }

  /** A member of the object `code`, a copy of it, or, of `members` all alike, what holds each. */
  #member(code: string, members: Readonly<Record<string, Shape>>): Value {
    const [name, of] = this.#chance.one(Object.entries(members));
    if (this.#chance.once(3) && Object.values(members).every((other) => other === of)) {
      const [template, answers] = this.#chance.one(OF_OBJECT.alike);
      return { code: filled(template, { '@': code }), shape: answers(of) };
    }
    const slots = { $: anew(of), '%': name, '@': code };
    const others = Object.entries(members).filter(([other]) => other !== name);
    if (others.length > 0 && this.#chance.once(8)) {
      return {
        code: filled(this.#chance.one(OF_OBJECT.rest), slots),
        shape: objectOf(Object.fromEntries(others)),
      };
    }
    return this.#chance.once(3)
      ? { code: filled(this.#chance.one(OF_OBJECT.copy), slots), shape: objectOf(members) }
      : { code: filled(this.#chance.one(OF_OBJECT.member), slots), shape: of };
  }

  /** `code`, or, now and then, what a promise of it settles to. */
  #settled(code: string): string {
    return this.#chance.once(5) ? filled(this.#chance.one(SETTLED), { '@': code }) : code;
  }

  /** What does, for each of a list, what is drawn of its element. */
  #loop(): string {
    const { code, shape } = this.#value();
    if (shape.is !== 'list') {
      return this.change();
    }
    const outer = this.#scope;
    const name = this.#name(shape.of);
    this.#scope = [...this.#scope, ...this.#scope.slice(-1), ...this.#scope.slice(-1)];
    const inner = this.act(false);
    this.#scope = outer;
    return filled(this.#chance.one(LOOPS), { '#': inner, '%': name, '@': code });
  }

  /** The names the code drawn next may read. */
  get names(): readonly string[] {
    return this.#scope.map(({ code }) => code);
  }

  /** A statement of the function's that gives a value a name. */
  named(): string {
    const { code, shape } = this.#value();
    const given = this.#settled(code);
    return filled(this.#chance.one(NAMED), { '%': this.#name(shape), '@': given });
  }

  /** A constant of a module that holds a value: one by its name, or, now and then, carried on. */
  holder(): string {
    const { code, shape } = this.#value(this.#chance.once(3) ? 2 : 0);
    const twin = this.#scope.find(
      (other) => other.code !== code && isDeepStrictEqual(other.shape, shape),
    );
    const holders = this.#chance.once(10) ? HOLDING_STORES : HOLDERS;
    const isPaired = twin !== undefined && this.#chance.once(2);
    const [template, answers] = this.#chance.one(isPaired ? PAIRED : holders);
    const slots = { '&': twin?.code ?? '', '@': code };
    return filled(template, { ...slots, '%': this.#name(answers(shape)) });
  }

  /** What changes a value in place. */
  change(): string {
    const { code, shape } = this.#value();
    const [name, of] =
      shape.is === 'object'
        ? this.#chance.one(Object.entries(shape.members))
        : ['', 'of' in shape ? shape.of : shape];
    const kind = of.is === 'method' ? of.is : shape.is;
    return filled(this.#chance.one(CHANGES[kind]), { $: anew(of), '%': name, '@': code });
  }

  /** What hands a value on, as a module loads. */
  handed(): string {
    return filled('sink(@);', { '@': this.#value(2).code });
  }

  /**
   * What changes a value, hands it on, or only reads it, or does so of each of a list: a statement
   * of the function's own, which may wait (`waits`), or of a callback's.
   */
  act(waits = true): string {
    const at = this.#chance.below(10);
    if (at < 2) {
      return this.#loop();
    }
    if (at < 5) {
      return this.change();
    }
    const { code } = this.#value();
    const template = this.#chance.one(at < 8 ? HANDS : READS);
    return filled(template, { '@': waits ? this.#settled(code) : code });
  }

  answer(): string {
    return filled(this.#chance.one(ANSWERS), { '@': this.#settled(this.#value().code) });
  }
}

/** As many of what `draw` draws as chance says, fewer than `end`. */
function some(chance: Chance, end: number, draw: () => string): readonly string[] {
  return Array.from({ length: chance.below(end) }, draw);
}

/** The modules of the seed `seed` (see above). */
export function drawnModules(seed: number): Drawn {
  const chance = new Chance(seed);
  const first = chance.one(CONSTANTS);
  const others = CONSTANTS.filter((other) => other !== first);
  // Now and then one of the same kind, which a constant may hold beside it.
  const twins = others.filter((other) => isDeepStrictEqual(other[2], first[2]));
  const second = chance.one(twins.length > 0 && chance.once(2) ? twins : others);
  const constants = [first, chance.once(8) ? chance.one(STORES) : second];
  const way = chance.one(WAYS);
  const draft = new Draft(
    chance,
    constants.map(([code, , shape]) => ({ code, shape })),
  );
  // Constants that hold them: beside them, or in the module that uses them.
  const held = [
    ...constants.map(([, declared]) => declared.replace('^', () => way.member)),
    ...some(chance, 2, () => draft.holder()),
  ];
  const { names } = draft;
  const loaded = some(chance, 4, () => {
    const at = chance.below(6);
    if (at > 1) {
      return draft.holder();
    }
    return at === 0 ? draft.change() : draft.handed();
  });
  // Now and then, a document the function loads and writes into in place.
  const loads = chance.once(6) ? [filled(chance.one(DOCUMENT_WRITES), { $: 'key' })] : [];
  const body = [
    ...some(chance, 4, () => draft.named()),
    draft.act(),
    ...loads,
    ...some(chance, 2, () => draft.answer()),
  ];
  const isApart = !chance.once(3);
  const exported = held.map((line) => `export ${line}`);
  return {
    constants: [...constants.map(([name]) => name), ...(loads.length > 0 ? [DOCUMENT.name] : [])],
    sources: {
      ...way.modules,
      ...(loads.length > 0 && { [DOCUMENT.name]: DOCUMENT.text }),
      'held.ts': isApart ? `${way.imports}\n${exported.join('\n')}\n` : '',
      'module.tsx': [
        "import { useDeferredValue, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';",
        "import { sink, tick } from 'elsewhere';",
        ...(isApart ? [`import { ${names.join(', ')} } from './held';`] : [way.imports, ...held]),
        ...HELPERS,
        ...loaded,
        'export async function f(on, key, none) {',
        '  const out = [];',
        ...body.map((line) => `  ${line}`),
        '}',
        '',
      ].join('\n'),
    },
  };
}
