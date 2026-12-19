import type { Instruction } from './bytecode.ts';
import {
  ALWAYS,
  CLOCKED,
  type ClockRead,
  DATES,
  eitherClock,
  NO_CLOCK,
  readsAsClock,
  timePlaces,
} from './clock-rules.ts';
import { folded } from './where.ts';

/**
 * Whether a statement of SQLite — D1's — reads the database's own clock or chance
 * (`clock-rules.ts`), as its bytecode says (`EXPLAIN`): each `Function` names the function it calls,
 * by its name, whatever the text calls it by (a quoted name, a view's body); its arguments begin at
 * the register `p2` — at none, of a call of none — and `p1` marks each that is a constant. A time
 * value is of no read only where the bytecode shows it certainly:
 *
 * - a constant the one instruction that loads its register loads — a text of a date (`String8`), a
 *   number, a NULL, or a value bound (`Variable`, read of its run's) — where no other instruction
 *   may write that register, as SQLite's documentation of each opcode's operands says
 *   (`WRITTEN`); of an opcode it says not, any operand naming the register is doubt;
 * - a stored column: the instruction right before the call writes its register (`Column`, `Rowid`,
 *   `IdxRowid`, of a cursor a b-tree opened, `OpenRead`, `ReopenIdx`), as SQLite codes the call's
 *   arguments that are no constants in order right before it, and no jump lands on the call.
 *
 * Any other — computed (`lower('SUBSEC')`, `n / 1000`, a `CASE`), of a cursor of none (a
 * materialized `WITH`'s, a sorter's), or none at all (`strftime('%Y')`, of its format alone, which
 * no register tells apart from one of a time value) — is taken for a read.
 */

/** The opcodes that call a function of a row, by the name `p4` gives it (`datetime(-1)`). */
const CALLS: ReadonlySet<string> = new Set(['Function', 'Function0', 'PureFunc', 'PureFunc0']);
/** The opcodes that load a text of the program's own into the register `p2`, which `p4` holds. */
const TEXTS: ReadonlySet<string> = new Set(['String', 'String8']);
/** The opcodes that load a number or a blob into the register `p2`. */
const NUMBERS: ReadonlySet<string> = new Set(['Blob', 'Int64', 'Integer', 'Real']);
/** The opcodes that write a stored column's value into a register, of a cursor (`p1`). */
const COLUMNS: ReadonlySet<string> = new Set(['Column', 'IdxRowid', 'Rowid']);
/** The opcodes that open a cursor of a b-tree, a table's or an index's (`p1`). */
const OPENS: ReadonlySet<string> = new Set(['OpenRead', 'ReopenIdx']);
/** The opcodes whose `p2` is an address they may jump to; `Jump` jumps to each of its three. */
const JUMPS: ReadonlySet<string> = new Set([
  'DecrJumpZero',
  'ElseEq',
  'Eq',
  'Filter',
  'Found',
  'Ge',
  'Gosub',
  'Goto',
  'Gt',
  'IdxGE',
  'IdxGT',
  'IdxLE',
  'IdxLT',
  'If',
  'IfNot',
  'IfNotZero',
  'IfNullRow',
  'IfPos',
  'Init',
  'InitCoroutine',
  'IsNull',
  'Jump',
  'Last',
  'Le',
  'Lt',
  'MustBeInt',
  'Ne',
  'Next',
  'NoConflict',
  'NotExists',
  'NotFound',
  'NotNull',
  'Once',
  'Prev',
  'Rewind',
  'SeekGE',
  'SeekGT',
  'SeekLE',
  'SeekLT',
  'SeekRowid',
  'SequenceTest',
  'SorterCompare',
  'SorterNext',
  'SorterSort',
  'Yield',
]);
/** How many arguments a call's mask of constants (`p1`) marks at most. */
const MARKED = { arguments: 32 } as const;
/** A function's name as `EXPLAIN` writes it: its name, and how many arguments it is declared of. */
const CALLED = /^(.+)\(-?\d+\)$/su;

/** The registers an instruction writes, of its operands: each range, from and to. */
type Writes = (p1: number, p2: number, p3: number) => readonly (readonly [number, number])[];

const NONE: Writes = () => [];
const OF_P1: Writes = (p1) => [[p1, p1]];
const OF_P2: Writes = (_p1, p2) => [[p2, p2]];
const OF_P3: Writes = (_p1, _p2, p3) => [[p3, p3]];

/** Of the opcodes in each list, the registers each writes, as SQLite's documentation says. */
const WRITES: readonly (readonly [Writes, readonly string[]])[] = [
  [
    NONE,
    [
      'Close',
      'Compare',
      'DeferredSeek',
      'ElseEq',
      'Explain',
      'Filter',
      'FinishSeek',
      'Found',
      'Goto',
      'Halt',
      'IdxGE',
      'IdxGT',
      'IdxInsert',
      'IdxLE',
      'IdxLT',
      'If',
      'IfNot',
      'Init',
      'IsNull',
      'Jump',
      'Last',
      'NoConflict',
      'Noop',
      'NotExists',
      'NotFound',
      'NotNull',
      'NullRow',
      'Once',
      'OpenDup',
      'OpenPseudo',
      'OpenRead',
      'ReopenIdx',
      'ResultRow',
      'Return',
      'Rewind',
      'SeekEnd',
      'SeekGE',
      'SeekGT',
      'SeekLE',
      'SeekLT',
      'SeekRowid',
      'SequenceTest',
      'SorterCompare',
      'SorterInsert',
      'SorterNext',
      'SorterSort',
      'Transaction',
      'Next',
      'Prev',
    ],
  ],
  [
    OF_P1,
    [
      'AddImm',
      'AggFinal',
      'Cast',
      'ClrSubtype',
      'CollSeq',
      'DecrJumpZero',
      'EndCoroutine',
      'FilterAdd',
      'Gosub',
      'IfNotZero',
      'IfPos',
      'InitCoroutine',
      'MustBeInt',
      'RealAffinity',
      'SoftNull',
      'Yield',
    ],
  ],
  [
    OF_P2,
    [
      'BeginSubrtn',
      'BitNot',
      'Blob',
      'Count',
      'GetSubtype',
      'IdxRowid',
      'Int64',
      'IntCopy',
      'Integer',
      'IsTrue',
      'Not',
      'OffsetLimit',
      'ReadCookie',
      'Real',
      'Rowid',
      'RowData',
      'SCopy',
      'Sequence',
      'SorterData',
      'String',
      'String8',
      'Variable',
      'ZeroOrNull',
    ],
  ],
  [
    OF_P3,
    [
      'Add',
      'AggInverse',
      'AggStep',
      'AggStep1',
      'AggValue',
      'And',
      'BitAnd',
      'BitOr',
      'Column',
      'Concat',
      'Divide',
      'Function',
      'IfNullRow',
      'MakeRecord',
      'Multiply',
      'Offset',
      'OpenEphemeral',
      'Or',
      'PureFunc',
      'Remainder',
      'ShiftLeft',
      'ShiftRight',
      'Subtract',
      'VColumn',
    ],
  ],
  // A comparison writes the affinity it applies back into both registers it compares.
  [
    (p1, _p2, p3) => {
      return [
        [p1, p1],
        [p3, p3],
      ];
    },
    ['Eq', 'Ge', 'Gt', 'Le', 'Lt', 'Ne'],
  ],
  [(p1, p2) => [[p1, p1 + p2 - 1]], ['Affinity', 'TypeCheck']],
  [(_p1, p2, p3) => [[p2, p2 + p3]], ['Copy']],
  [
    (p1, p2, p3) => {
      return [
        [p1, p1 + p3 - 1],
        [p2, p2 + p3 - 1],
      ];
    },
    ['Move'],
  ],
  [(_p1, p2, p3) => [[p2, Math.max(p2, p3)]], ['Null']],
];
/** Of each opcode SQLite's documentation says the operands of, the registers it writes. */
const WRITTEN: ReadonlyMap<string, Writes> = new Map(
  WRITES.flatMap(([writes, opcodes]) => opcodes.map((opcode) => [opcode, writes] as const)),
);

/** A call of a program's: where it stands, the function's name, folded, its arguments. */
interface Called {
  readonly at: number;
  readonly name: string | undefined;
  readonly from: number;
  readonly constants: number;
}

/** What an instruction loads into a register as a constant: a text, a value bound, or another. */
type Loaded =
  | { readonly kind: 'text'; readonly text: unknown }
  | { readonly kind: 'value'; readonly place: number }
  | { readonly kind: 'other' };

/** The function `p4` of a call names, folded; none of what is no name of one. */
function calledName(p4: unknown): string | undefined {
  if (typeof p4 !== 'string') return undefined;
  const name = CALLED.exec(p4)?.[1];
  return name === undefined ? undefined : folded(name);
}

/** Whether `constants`, a call's mask (`p1`), marks its argument at `place` a constant. */
function constantAt(constants: number, place: number): boolean {
  return place < MARKED.arguments && Math.floor(constants / 2 ** place) % 2 === 1;
}

/** What `instruction` loads into `register` as a constant; nothing of what loads none there. */
function loadOf(instruction: Instruction, register: number): Loaded | undefined {
  const { opcode, p1, p2, p3, p4 } = instruction;
  const into = Number(p2);
  if (opcode === 'Null') {
    const last = Math.max(into, Number(p3));
    return into <= register && register <= last ? { kind: 'other' } : undefined;
  }
  if (into !== register) return undefined;
  if (TEXTS.has(opcode)) return { kind: 'text', text: p4 };
  if (opcode === 'Variable') return { kind: 'value', place: Number(p1) - 1 };
  return NUMBERS.has(opcode) ? { kind: 'other' } : undefined;
}

/**
 * Whether `instruction` may write `register`: of the registers SQLite's documentation says it
 * writes, or of an opcode it says not of, of any operand that names it.
 */
function mayWrite({ opcode, p1, p2, p3 }: Instruction, register: number): boolean {
  const operands = [Number(p1), Number(p2), Number(p3)] as const;
  const writes = WRITTEN.get(opcode);
  if (writes === undefined) return operands.includes(register);
  return writes(...operands).some(([from, to]) => from <= register && register <= to);
}

/**
 * The one constant `instructions` load into `register`, an argument of the call at `call`: none
 * where they load it in more than one way, or another instruction may write it.
 */
function soleLoad(
  register: number,
  instructions: readonly Instruction[],
  call: number,
): Loaded | undefined {
  let sole: Loaded | undefined;
  for (const [at, instruction] of instructions.entries()) {
    if (at === call) continue;
    const loaded = loadOf(instruction, register);
    if (loaded === undefined && mayWrite(instruction, register)) return undefined;
    if (loaded !== undefined && sole !== undefined) return undefined;
    sole ??= loaded;
  }
  return sole;
}

/**
 * Whether `instruction` may jump to `target`: of an opcode SQLite's documentation says jumps, of its
 * address; of one it says the operands of not, of any operand that names it.
 */
function mayLand({ opcode, p1, p2, p3 }: Instruction, target: number): boolean {
  if (JUMPS.has(opcode)) {
    const addresses = opcode === 'Jump' || opcode === 'InitCoroutine' ? [p1, p2, p3] : [p2];
    return addresses.some((address) => Number(address) === target);
  }
  return !WRITTEN.has(opcode) && [p1, p2, p3].some((operand) => Number(operand) === target);
}

/**
 * Whether the instructions right before the call at `call` write `register` of a stored column — of
 * a cursor a b-tree opened, its affinity applied in its place (`RealAffinity`) or not — and no jump
 * lands on what runs from them to the call, which would bring another value.
 */
function storedBefore(
  register: number,
  instructions: readonly Instruction[],
  call: number,
): boolean {
  let from = call - 1;
  const affinity = instructions[from];
  if (affinity?.opcode === 'RealAffinity' && Number(affinity.p1) === register) from -= 1;
  const before = instructions[from];
  if (before === undefined || !COLUMNS.has(before.opcode)) return false;
  const into = Number(before.opcode === 'Column' ? before.p3 : before.p2);
  const cursor = Number(before.p1);
  const opened = instructions.some(({ opcode, p1 }) => OPENS.has(opcode) && Number(p1) === cursor);
  const targets = [from + 1, call];
  const landed = instructions.some((instruction) =>
    targets.some((target) => target > from && mayLand(instruction, target)),
  );
  return into === register && opened && !landed;
}

/** What the time value at `place` of `call`, a call of a date, reads of the clock. */
function timeValueOf(call: Called, place: number, instructions: readonly Instruction[]): ClockRead {
  const register = call.from + place;
  if (!constantAt(call.constants, place)) {
    return storedBefore(register, instructions, call.at) ? NO_CLOCK : ALWAYS;
  }
  const loaded = soleLoad(register, instructions, call.at);
  if (loaded === undefined) return ALWAYS;
  if (loaded.kind === 'value') return { always: false, times: [loaded.place] };
  if (loaded.kind === 'other') return NO_CLOCK;
  return typeof loaded.text === 'string' && !readsAsClock(loaded.text) ? NO_CLOCK : ALWAYS;
}

/**
 * What `instructions` read of the clock or chance, beside what `besides` says of it — the words of
 * a statement whose bytecode is not read plainly. A call of a function whose name the bytecode
 * gives not is taken to read it.
 */
export function clockOfBytecode(
  instructions: readonly Instruction[],
  besides?: ClockRead,
): ClockRead {
  const calls: Called[] = [];
  for (const [at, { opcode, p1, p2, p4 }] of instructions.entries()) {
    if (!CALLS.has(opcode)) continue;
    calls.push({ at, constants: Number(p1), from: Number(p2), name: calledName(p4) });
  }
  if (calls.some(({ name }) => name === undefined || CLOCKED.has(name))) return ALWAYS;
  let clock = eitherClock(NO_CLOCK, besides);
  for (const call of calls) {
    if (!DATES.has(call.name ?? '')) continue;
    // The arguments of a call of none begin at register 0, which holds no argument of SQLite's.
    if (call.from === 0) return ALWAYS;
    const places = timePlaces(call.name ?? '');
    for (const place of places) clock = eitherClock(clock, timeValueOf(call, place, instructions));
  }
  return clock;
}

export { clockOfWords } from './clock-words.ts';
export { type ClockRead, eitherClock, readsClock } from './clock-rules.ts';
