import {
  type ArrowFunction,
  type CallExpression,
  type ConstructorDeclaration,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  isArrowFunction,
  isCallExpression,
  isConstructorDeclaration,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isMethodDeclaration,
  isNewExpression,
  isPropertyAccessExpression,
  isSourceFile,
  isTaggedTemplateExpression,
  type MethodDeclaration,
  type NewExpression,
  type Node,
  type SourceFile,
  type TaggedTemplateExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { returnsOf, withSelf, yieldsOf } from './getter-answers.ts';
import { awaitedIn, isAsync, rejectedAt, thrownIn } from './thrown-values.ts';
import {
  ANY,
  boxedIn,
  entered,
  INDEX,
  isItself,
  left,
  type Path,
  pathKey,
  reachedAs,
} from './write-paths.ts';

/**
 * What a call of a function of the application's answers, where a write lands in it, as the walk of
 * what holds a value reads it (`written-aliases.ts`): what each `return` of each body the call may
 * run answers — `current().last = id` of `function current() { return viewer; }`, of the module's
 * or another's — where the walk is told how to find them (`withCallees`); of a generator's, which
 * answers an iterator, what it yields and returns, as the iterator's elements (`yieldedOf`), and to
 * a `yield*` that hands the iterator on, what it returns (`delegatedOf`); of an `async` function's,
 * what it throws, as what its promise rejects with (`thrown-values.ts`). A walk reads each function
 * once where a write lands in its answer, and the functions of a cycle, that answer one another's,
 * each answer what all of them do (Tarjan's strongly connected components): however many paths
 * reach a function, it is read once — and a cycle's functions are read again, until they answer no
 * more, as what their calls within it hand them is read before what they answer is (`closed`); a
 * function first read as they are that reads one of them is of the cycle too, and what they answer
 * is widened as it grows (`ownWalk`'s `widen`): a parameter reached at more than one place in what
 * it holds, anywhere within it.
 * What a function answers, the walk closes over what the names it reaches hold, as it is told
 * (`ownWalk`'s `close`): to the parameters they hold, which a call binds to what it hands
 * (`argument-bindings.ts`). Past `RETURNS.read` functions read, or `RETURNS.deep` within one
 * another, or reading a cycle again, the walk reads none more and says so
 * (`returnsCut`): what it reached is not all, as of one past the names it follows, and the modules
 * it read functions of say where else it may reach (`modulesRead`). Each walk reads anew
 * (`ownWalk`): what one read, or was cut at, is no other's.
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/** How the bodies a call of `callee` may run are found, as `withCallees` is told. */
type Callees = (callee: Expression) => readonly Node[];

/**
 * How a walk closes what a function answers over what the names it reaches hold, each name and
 * where in it once (see above), or widens what a cycle answers as it is read again; of none told,
 * as it is.
 */
type Close = (answers: readonly unknown[]) => readonly unknown[];

/** Where a function's visit stands: read still, of a cycle read again as it grows, or done. */
type Standing = 'closing' | 'done' | 'open';

/**
 * A function a call may run whose answer a walk reads: what its `return`s or its yields answer — of
 * a constructor, what it returns in place of what it makes, `constructor() { return box; }`.
 */
type Runnable =
  | ArrowFunction
  | ConstructorDeclaration
  | FunctionDeclaration
  | FunctionExpression
  | MethodDeclaration;

/** How many functions' answers a walk reads, at most, and how many within one another. */
const RETURNS = { deep: 64, read: 4096 } as const;

/** A function's answer where a write lands in it, as a walk reads it once. */
interface Visit {
  /** The function read. */
  readonly body: Node;
  /** Its place in the order the walk read functions' answers in. */
  readonly index: number;
  /** The least place of a read not done it reaches, through the functions it reads in turn. */
  low: number;
  /** What it answers: of a cycle not done yet, what its own `return`s do, or the cycle so far. */
  answers: readonly unknown[];
  /**
   * Whether it is read still, or of a cycle the walk reads still (`open`), which answers all it
   * does once done; of a cycle read again as what it answers grows (`closing`); or done.
   */
  standing: Standing;
  /** Whether a read of it came while it was read still: a call of its own within it, in turn. */
  reentered: boolean;
  /** Reads what it answers again: of a cycle, as what the cycle answers grows (`closed`). */
  readonly again: () => readonly unknown[];
}

/** A walk's reading of what functions answer (`withCallees`). */
interface Reading {
  readonly callees: Callees;
  readonly close: Close;
  /** How what a cycle answers is widened as it is read again (`closed`). */
  readonly widen: Close;
  /** Each function's visit, by where a write lands in its answer (`pathText`). */
  readonly visits: Map<Node, Map<string, Visit>>;
  /** The visits of the cycles not done, in the order they were read. */
  readonly open: Visit[];
  /** The visits under way, the innermost last. */
  readonly frames: Visit[];
  /** The modules whose functions' answers the walk read. */
  readonly modules: Set<SourceFile>;
  /** How many functions' answers the walk read. */
  read: number;
  /** Whether the walk read past what it may (`RETURNS`). */
  cut: boolean;
}

/** The walks reading what functions answer, the innermost last (`withCallees`). */
const READINGS: Reading[] = [];

/** A function a call may run: what its `return`s answer, or of a generator, what it yields. */
export function isRun(body: Node): body is Runnable {
  return (
    isArrowFunction(body) ||
    isConstructorDeclaration(body) ||
    isFunctionDeclaration(body) ||
    isFunctionExpression(body) ||
    isMethodDeclaration(body)
  );
}

/**
 * What the iterator a generator (`fn`) answers holds where `path` lands in it: of an element — any,
 * or one a pattern names by its place — or anywhere within, each value it yields, each element of
 * what it yields of another (`yield*`), and what it returns, its last step's `value`, each reached
 * as `path` says of the element (`left`) — of an `async` generator's, which awaits what it yields,
 * past an `await` (`settled`); nothing of the iterator itself, made where it is called.
 */
function yieldedOf<Reach>(
  fn: FunctionDeclaration | FunctionExpression | MethodDeclaration,
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const [key = ANY] = path.keys;
  if (isItself(path) || (key !== ANY && !INDEX.test(key))) {
    return [];
  }
  const element = left(path);
  const rest = isAsync(fn) ? reachedAs(element, 'settled') : element;
  const yielded = yieldsOf(fn).flatMap(({ asteriskToken, expression }) => {
    if (expression === undefined) {
      return [];
    }
    return parts(expression, asteriskToken === undefined ? rest : entered(ANY, rest));
  });
  return [...yielded, ...returnsOf(fn).flatMap((answer) => parts(answer, rest))];
}

/**
 * What `fn` answers, called, where a write lands at `path` of it: what each `return` of its own
 * answers — of a generator, what the iterator it answers gives (`yieldedOf`); and of an `async`
 * function, what its promise rejects with (`rejectedAt`), what each `throw` of its own throws and
 * what each promise it awaits rejects with, too — but nothing where the write lands in the
 * promise's own members, which the code reaches unawaited (`Path['promise']`).
 */
export function answeredBy<Reach>(fn: Runnable, path: Path, parts: Parts<Reach>): readonly Reach[] {
  if (!isArrowFunction(fn) && !isConstructorDeclaration(fn) && fn.asteriskToken !== undefined) {
    return yieldedOf(fn, path, parts);
  }
  if (path.promise === 'own' && fn.body !== undefined && isAsync(fn)) {
    return [];
  }
  const answered = returnsOf(fn).flatMap((answer) => parts(answer, path));
  const rejected = rejectedAt(path);
  if (rejected === undefined || fn.body === undefined || !isAsync(fn)) {
    return answered;
  }
  const thrown = thrownIn(fn.body).flatMap((each) => parts(each, rejected));
  return [...answered, ...thrown, ...awaitedIn(fn.body).flatMap((each) => parts(each, path))];
}

/** Where a write lands, as text: what a reading keeps a function's visit by. */
function pathText(path: Path): string {
  return pathKey(path);
}

/** Each of `members` answering `answers`, standing as `standing` says. */
function stand(members: readonly Visit[], answers: readonly unknown[], standing: Standing): void {
  for (const member of members) {
    member.answers = answers;
    member.standing = standing;
  }
}

/**
 * Closes the cycle `visit` is the first read of, where it is one — its frame the innermost still:
 * each of its functions answers what all of them do, widened (`widen`) — read again, each, while
 * that grows: what a call of its own within the cycle hands it was read before what the cycle
 * answers was. A function first read as they are that reads one of them is of the cycle, read again
 * with it; and a cycle one of whose functions reads a function of one not done outside it is that
 * one's, left for it to close. Past `RETURNS.deep` readings, the walk is cut.
 */
function closed(reading: Reading, visit: Visit): void {
  if (visit.low !== visit.index) {
    return;
  }
  const members = reading.open.splice(reading.open.indexOf(visit));
  if (members.length === 1 && !visit.reentered) {
    visit.standing = 'done';
    return;
  }
  let all = reading.widen(reading.close(members.flatMap((member) => member.answers)));
  stand(members, all, 'closing');
  for (let pass = 0; pass < RETURNS.deep; pass += 1) {
    const from = reading.open.length;
    const more = reading.widen(
      reading.close([...all, ...members.flatMap((member) => member.again())]),
    );
    // Of the functions first read in this pass, those still open read one of the cycle, or of one
    // outside it not done.
    const joined = reading.open.splice(from);
    if (visit.low < visit.index) {
      stand([...members, ...joined], more, 'open');
      reading.open.push(...members, ...joined);
      return;
    }
    const known = new Set(all);
    members.push(...joined);
    stand(members, more, 'closing');
    if (joined.length === 0 && more.every((each) => known.has(each))) {
      stand(members, more, 'done');
      return;
    }
    all = more;
  }
  reading.cut = true;
  stand(members, all, 'done');
}

/** Each receiver a walk reads a method's answer of, by a number of its own: what visits are kept by. */
const RECEIVERS = new WeakMap<Node, number>();
const RECEIVED = { count: 0 };

/** `self`, a receiver a method's answer is read of, as text: none of a call of no receiver. */
function receiverText(self: Expression | undefined): string {
  if (self === undefined) {
    return '';
  }
  let at = RECEIVERS.get(self);
  if (at === undefined) {
    RECEIVED.count += 1;
    at = RECEIVED.count;
    RECEIVERS.set(self, at);
  }
  return `\u{3}${String(at)}`;
}

/** How a function's answer is read, where a write lands at `path` of it (`answeredBy`). */
type Answering = <Reach>(fn: Runnable, path: Path, parts: Parts<Reach>) => readonly Reach[];

/** A function a walk reads the answer of, and how it is called. */
interface Called {
  readonly body: Node;
  /** What it is called of, a method: its `this`. */
  readonly self: Expression | undefined;
  /** How its answer is read: of a generator a `yield*` hands its iterator on, what it returns. */
  readonly answering?: Answering;
}

/** What a generator (`fn`) returns alone, where a write lands at `path` of it: to a `yield*`. */
function returnedBy<Reach>(fn: Runnable, path: Path, parts: Parts<Reach>): readonly Reach[] {
  return returnsOf(fn).flatMap((answer) => parts(answer, path));
}

/**
 * What `body` answers where a write lands at `path` of it, read once in `reading` (see above): of a
 * method called of a receiver (`self`), what it answers of `this`, that receiver (`withSelf`); of a
 * generator a `yield*` hands on to, what its `return`s answer (`returnedBy`).
 */
function answersOf<Reach>(
  reading: Reading,
  { answering = answeredBy, body, self }: Called,
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  if (!isRun(body)) {
    return [];
  }
  const delegated = answering === answeredBy ? '' : '\u{4}';
  const text = `${pathText(path)}${receiverText(self)}${delegated}`;
  const byPath = reading.visits.get(body) ?? new Map<string, Visit>();
  reading.visits.set(body, byPath);
  const seen = byPath.get(text);
  if (seen !== undefined) {
    // Of a cycle not done, the frame reaches back to it: what it answers comes once the cycle is —
    // of one read again as it grows, what it answers so far.
    const frame = reading.frames.at(-1);
    if (frame !== undefined && seen.standing !== 'done') {
      frame.low = Math.min(frame.low, seen.index);
    }
    seen.reentered ||= seen.standing === 'open';
    return (seen.standing === 'open' ? [] : seen.answers) as readonly Reach[];
  }
  if (reading.read >= RETURNS.read || reading.frames.length >= RETURNS.deep) {
    reading.cut = true;
    return [];
  }
  const read = (): readonly Reach[] => answering(body, path, parts);
  // An arrow's `this` is the one around it, not its receiver's; and what it answers, closed.
  const again = (): readonly unknown[] => {
    return reading.close(
      self === undefined || isArrowFunction(body) ? read() : withSelf(body, self, read),
    );
  };
  const visit: Visit = {
    again,
    answers: [],
    body,
    index: reading.read,
    low: reading.read,
    reentered: false,
    standing: 'open',
  };
  reading.read += 1;
  reading.modules.add(body.getSourceFile());
  byPath.set(text, visit);
  reading.open.push(visit);
  reading.frames.push(visit);
  try {
    visit.answers = again();
    // Its frame the innermost still: what a pass of its cycle reads stands within it.
    closed(reading, visit);
  } finally {
    reading.frames.pop();
  }
  const parent = reading.frames.at(-1);
  if (parent !== undefined) {
    parent.low = Math.min(parent.low, visit.low);
  }
  return visit.answers as readonly Reach[];
}

/**
 * What a function `callee` names answers, called — of a receiver (`self`), with it for its `this` —
 * where a write lands at `path` of it, read as `parts` reads each `return` of each body it may run
 * (see above): a callback handed by name too.
 */
export function calleeAnswers<Reach>(
  callee: Expression,
  path: Path,
  parts: Parts<Reach>,
  self?: Expression,
): readonly Reach[] {
  const reading = READINGS.at(-1);
  if (reading === undefined || reading.cut) {
    return [];
  }
  return reading
    .callees(unwrapped(callee))
    .flatMap((body) => answersOf(reading, { body, self }, path, parts));
}

/** Whether `node` stands in an `async` generator, which awaits what a `yield*` in it answers. */
function inAsync(node: Node): boolean {
  for (let at = node.parent; !isSourceFile(at); at = at.parent) {
    if (isFunctionDeclaration(at) || isFunctionExpression(at) || isMethodDeclaration(at)) {
      return isAsync(at);
    }
  }
  return false;
}

/**
 * What a `yield*` (`node`) handed an iterator `calls` made answers the generator it stands in: what
 * each generator of the application's they may run returns, where a write lands at `path` of it —
 * read as `parts` reads each `return` (see above), of an `async` generator's what that settles with
 * (`settled`); none of another iterator.
 */
export function delegatedOf<Reach>(
  node: Node,
  calls: readonly CallExpression[],
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const reading = READINGS.at(-1);
  if (reading === undefined || reading.cut) {
    return [];
  }
  const at = inAsync(node) ? reachedAs(path, 'settled') : path;
  return calls.flatMap((call) => {
    const callee = unwrapped(call.expression);
    return reading.callees(callee).flatMap((body) => {
      return isRun(body) && !isArrowFunction(body) && body.asteriskToken !== undefined
        ? answersOf(reading, { answering: returnedBy, body, self: selfOf(callee) }, at, parts)
        : [];
    });
  });
}

/**
 * The bodies a function `callee` names may run, as the walk under way finds them: none where it
 * finds none — `undefined`, an optional parameter — and nothing known outside a walk.
 */
export function calleeBodies(callee: Expression): readonly Node[] | undefined {
  return READINGS.at(-1)?.callees(unwrapped(callee));
}

/** Of a method called, `box.current()`, what it is called of: its `this`. */
function selfOf(callee: Expression): Expression | undefined {
  return isPropertyAccessExpression(callee) || isElementAccessExpression(callee)
    ? callee.expression
    : undefined;
}

/**
 * The function `call` borrows, and what for its `this`: `current.call(that, …)`,
 * `current.apply(that, […])`, and of a function `bind` made, called at once,
 * `current.bind(that)(…)`.
 */
function borrowedOf(
  call: CallExpression,
): { readonly fn: Expression; readonly self: Expression | undefined } | undefined {
  const callee = unwrapped(call.expression);
  if (isPropertyAccessExpression(callee) && ['apply', 'call'].includes(callee.name.text)) {
    return { fn: callee.expression, self: call.arguments[0] };
  }
  const made = isCallExpression(callee) ? unwrapped(callee.expression) : undefined;
  return made !== undefined && isPropertyAccessExpression(made) && made.name.text === 'bind'
    ? { fn: made.expression, self: (callee as CallExpression).arguments[0] }
    : undefined;
}

/**
 * What `call`, of a function of the application's, answers where a write lands at `path` of it: of
 * a method, `box.current()`, with what it is called of for its `this`; of a function it borrows or
 * binds (`borrowedOf`), with what it is handed for it; what the tag of a template answers; and of a
 * construction, what the constructor it runs returns in place of what it makes — an object; of a
 * primitive it returns, what `new` makes is its own, as `Object` boxes one (`boxedIn`).
 */
export function returnedOf<Reach>(
  call: CallExpression | NewExpression | TaggedTemplateExpression,
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  if (isNewExpression(call)) {
    return calleeAnswers(unwrapped(call.expression), boxedIn(path), parts);
  }
  const tagged = isTaggedTemplateExpression(call);
  const callee = unwrapped(tagged ? call.tag : call.expression);
  const own = calleeAnswers(callee, path, parts, selfOf(callee));
  const borrowed = tagged ? undefined : borrowedOf(call);
  return borrowed === undefined
    ? own
    : [...own, ...calleeAnswers(borrowed.fn, path, parts, borrowed.self)];
}

/** Whether the walk under way read past what it may (`RETURNS`): what it reached is not all. */
export function returnsCut(): boolean {
  return READINGS.at(-1)?.cut === true;
}

/**
 * The walk under way meets what it cannot follow — a function to settle a promise that its executor
 * hands on (`executor-settlements.ts`): what it reached is not all, as past what it may read.
 */
export function cutWalk(): void {
  const reading = READINGS.at(-1);
  if (reading !== undefined) {
    reading.cut = true;
  }
}

/** The modules whose functions' answers the walk under way read. */
export function modulesRead(): readonly SourceFile[] {
  return [...(READINGS.at(-1)?.modules ?? [])];
}

/**
 * What `run` answers, a walk of its own (see above): of the reading under way, a fresh one told the
 * same bodies, how to close what a function answers (`close`), and how to widen what a cycle answers
 * (`widen`) — what it reads, and is cut at, is none of the walk it stands in, as a walk asked of a
 * name a walk reaches is (`heldOnlyBy`); outside a reading, none.
 */
export function ownWalk<Answer>(
  run: () => Answer,
  { close, widen }: { readonly close?: Close; readonly widen?: Close } = {},
): Answer {
  const reading = READINGS.at(-1);
  return reading === undefined
    ? run()
    : withCallees(reading.callees, run, {
        close: close ?? reading.close,
        widen: widen ?? reading.widen,
      });
}

/**
 * What `run` answers, a walk within it following what a call of the application's answers to the
 * bodies `callees` finds it may run (`returnedOf`), closing it as `close` does, and widening what a
 * cycle answers as `widen` does (see above).
 */
export function withCallees<Answer>(
  callees: Callees,
  run: () => Answer,
  {
    close = (answers) => answers,
    widen = (answers) => answers,
  }: { readonly close?: Close; readonly widen?: Close } = {},
): Answer {
  READINGS.push({
    callees,
    close,
    cut: false,
    frames: [],
    modules: new Set(),
    open: [],
    read: 0,
    visits: new Map(),
    widen,
  });
  try {
    return run();
  } finally {
    READINGS.pop();
  }
}
