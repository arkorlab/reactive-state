import type { Identifier, Node } from 'typescript/ast';

import { isParameterName, parameterRead } from './argument-bindings.ts';
import { cutWalk } from './returned-answers.ts';
import { type Path, pathKey, WITHIN } from './write-paths.ts';

/**
 * The names a write reaches as a walk keeps them (`written-aliases.ts`): each name and where in what
 * it holds once (`distinct`), and what a function a walk reads answers, closed over what those
 * names hold in turn — a variable, a parameter's default, a loop's variable, a name of the module's
 * — to the parameters they hold, which a call binds to what it hands (`closedOver`,
 * `argument-bindings.ts`); past 64 names followed, the walk is cut. What a cycle of functions
 * answers is widened as it is read again (`widened`): a recursion that hands on a member of what it
 * is handed, `simplify(node.a)`, reaches its parameter at a place a member further in each time
 * round, and would never be done.
 */

/** A name a write reaches, and where it lands in what the name holds. */
interface Placed {
  readonly name: Identifier;
  readonly path: Path;
}

/** How many names what a function answers is followed through, at most. */
const CLOSE = { followed: 64 } as const;

/** `path` as text: what a name, where in what it holds, is kept once by. */
function pathText(path: Path): string {
  return pathKey(path);
}

/** Whether `reach` is new to `seen`, which it is added to. */
function firstSeen(seen: Map<Node, Set<string>>, { name, path }: Placed): boolean {
  const paths = seen.get(name) ?? new Set<string>();
  seen.set(name, paths);
  const text = pathText(path);
  if (paths.has(text)) {
    return false;
  }
  paths.add(text);
  return true;
}

/** `reaches`, each name and where in what it holds once: the first of each. */
export function distinct<Reach extends Placed>(reaches: readonly Reach[]): readonly Reach[] {
  const seen = new Map<Node, Set<string>>();
  return reaches.filter((each) => firstSeen(seen, each));
}

/**
 * `answered`, what a function answers, closed over what the names it reaches hold (`holds`) in turn
 * (see above): beside what it answers, the parameters they hold, each name and where once.
 */
export function closedOver<Reach extends Placed>(
  answered: readonly Reach[],
  holds: (reach: Reach) => readonly Reach[],
): readonly Reach[] {
  const seen = new Map<Node, Set<string>>();
  const parameters: Reach[] = [];
  const pending = [...answered];
  let followed = 0;
  for (let at = 0, each = pending[0]; each !== undefined; at += 1, each = pending[at]) {
    if (!firstSeen(seen, each)) {
      continue;
    }
    if (isParameterName(each.name)) {
      parameters.push(each);
    }
    const held = holds(each);
    if (held.length === 0) {
      continue;
    }
    if (followed >= CLOSE.followed) {
      cutWalk();
      break;
    }
    followed += 1;
    pending.push(...held);
  }
  return distinct([...answered, ...parameters]);
}

/**
 * `reaches`, what a cycle of functions answers, widened (see above): a parameter reached at more
 * than one place in what it holds, anywhere within it (`WITHIN`) — each reach of it kept as it is
 * once so, so that the cycle's next reading finds it known.
 */
export function widened<Reach extends Placed>(reaches: readonly Reach[]): readonly Reach[] {
  const places = new Map<Node, Set<string>>();
  for (const { name, path } of reaches) {
    const parameter = parameterRead(name);
    if (parameter !== undefined) {
      places.set(parameter, (places.get(parameter) ?? new Set<string>()).add(pathText(path)));
    }
  }
  const within = pathText(WITHIN);
  return distinct(
    reaches.map((each) => {
      const parameter = parameterRead(each.name);
      const held = parameter === undefined ? undefined : places.get(parameter);
      return held === undefined || held.size < 2 || pathText(each.path) === within
        ? each
        : { ...each, path: WITHIN };
    }),
  );
}
