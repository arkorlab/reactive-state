import type { TableRead } from '../server/context.ts';
import type { ChangeCause, Dependencies, RowChange } from './dependencies.ts';
import type { Metrics, Stats } from './model.ts';
import { nextTurn } from './turns.ts';

/**
 * What the authority can say of what it follows, which no page shows: a read of a table whole
 * renders the same as a read of its rows, and a render for a change that shows nothing sends the
 * page nothing; and a session's render that read what no commit announces the change of is timed.
 * Tables, components, the names of reads and counts alone: a read's values never enter it, nor a
 * statement's text, so that a key's text — an address, say — reaches no log. Its report holds the
 * personal views' counts beside (`personal`): counts alone, of no user, session, root or fence.
 */

/** How many reads of a table named its rows, and how many read it whole. */
interface TableReads {
  keyed: number;
  whole: number;
}

/** How many renders a table's changes woke, by why. */
type Causes = Partial<Record<ChangeCause, number>>;

/** What the authority counted since it started (`Stats.follow`). */
export interface FollowStats {
  readonly reads: Readonly<Record<string, Readonly<TableReads>>>;
  /** Of each page's root, by each table: why a commit woke a stream to render it again. */
  readonly rendersAgain: Readonly<Record<string, Readonly<Record<string, Readonly<Causes>>>>>;
  /**
   * Of each page's root, by the read's name: how many of its renders for a session read first
   * what no commit announces the change of (`View.untracked`), which times them.
   */
  readonly timed: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

/** How often the report is written where it is asked for: once a minute, at most. */
const REPORT_EVERY_MS = 60_000;

/**
 * The personal views' counts (`Stats`): how many are kept, and each of their counts — why the kept
 * renders evaluated in their turn were among them — by its name.
 */
export type PersonalCounts = Readonly<Pick<Stats, Extract<keyof Stats, `personal${string}`>>>;

/** The personal views' counts of `metrics`, of `views` kept now. */
export function personalCountsOf(metrics: Metrics, views: number): PersonalCounts {
  const counted = Object.entries(metrics).filter(([name]) => name.startsWith('personal'));
  return Object.fromEntries([['personalViews', views], ...counted]) as PersonalCounts;
}

/**
 * What the report is told of by its engine: the personal views' counts now, which it holds beside
 * what it follows; whether a call of the queue is under way, whose end writes it; and what keeps a
 * report written after an answer from being let go of — a Durable Object's `waitUntil`.
 */
export interface DiagnosticsHost {
  readonly personal?: () => Readonly<Record<string, number>>;
  readonly busy?: () => boolean;
  readonly keep?: ((work: Promise<unknown>) => void) | undefined;
}

/** How often a host's setting asks for the report, as `REACTIVE_DIAGNOSTICS=on` does. */
export function diagnosticsEveryOf(setting: unknown): number | undefined {
  return setting === 'on' ? REPORT_EVERY_MS : undefined;
}

/**
 * The counts, and their report. It is written as a call of the queue ends (`report`), never in one:
 * a render's first statement is no account of the render, and a report of it could say a table was
 * read by rows that its next statement reads whole. What is counted outside the queue — a kept
 * render answered of what is kept, a read of the logs at the idle pace — ends no call, and asks for
 * it itself (`outside`): a turn of the event loop on, once the answer is out, where no call of the
 * queue is under way then, whose end writes it otherwise. It holds no timer, so it asks for no turn
 * of a Durable Object's one alarm, and what was counted since the last report waits for the next
 * call, answer or read.
 */
export class Diagnostics {
  readonly #clock: () => number;
  readonly #everyMs: number | undefined;
  readonly #host: DiagnosticsHost;
  readonly #reads = new Map<string, TableReads>();
  readonly #again = new Map<string, Map<string, Causes>>();
  readonly #timed = new Map<string, Map<string, number>>();
  #reportedAt: number | undefined;
  #unreported = false;
  /** The personal views' counts the last report held, as JSON: none before the first. */
  #personalReported: string | undefined;
  /** Whether a report asked for outside the queue is yet to be written (`outside`). */
  #asked = false;

  constructor(clock: () => number, everyMs: number | undefined, host: DiagnosticsHost = {}) {
    this.#clock = clock;
    this.#everyMs = everyMs;
    this.#host = host;
  }

  /**
   * Whether the personal views' counts, `counts` as `json`, moved since the last report: before the
   * first, whether any is above none.
   */
  #moved(counts: Readonly<Record<string, number>>, json: string): boolean {
    if (this.#personalReported !== undefined) return json !== this.#personalReported;
    return Object.values(counts).some((count) => count !== 0);
  }

  /** What a render's statement read, but the table of the schema, which every statement reads. */
  read(reads: readonly TableRead[]): void {
    for (const { schema, table, where } of reads) {
      if (schema === true) continue;
      const counted = this.#reads.get(table) ?? { keyed: 0, whole: 0 };
      this.#reads.set(table, counted);
      counted[Object.keys(where).length > 0 ? 'keyed' : 'whole'] += 1;
      this.#unreported = true;
    }
  }

  /** Whether a commit of `rows` wakes a stream of `component`, counted with why where it does. */
  woken(component: string, read: Dependencies | undefined, rows: readonly RowChange[]): boolean {
    if (read?.changedBy(rows) !== true) return false;
    const changed = read.causeOf(rows);
    if (changed === undefined) return true;
    const { cause, table } = changed;
    const tables = this.#again.get(component) ?? new Map<string, Causes>();
    this.#again.set(component, tables);
    const causes = tables.get(table) ?? {};
    tables.set(table, causes);
    causes[cause] = (causes[cause] ?? 0) + 1;
    this.#unreported = true;
    return true;
  }

  /**
   * Counts a render of `component`, a page's root, that read `read` first of what no commit
   * announces the change of: a read's name, which holds no value it read.
   */
  timed(component: string, read: string): void {
    const reads = this.#timed.get(component) ?? new Map<string, number>();
    this.#timed.set(component, reads);
    reads.set(read, (reads.get(read) ?? 0) + 1);
    this.#unreported = true;
  }

  /**
   * Writes the report, where it was asked for, its interval passed and something was counted since
   * the last: of what the authority follows, or of the personal views.
   */
  report(): void {
    if (this.#everyMs === undefined) return;
    const now = this.#clock();
    if (this.#reportedAt !== undefined && now - this.#reportedAt < this.#everyMs) return;
    try {
      const personal = this.#host.personal?.() ?? {};
      const json = JSON.stringify(personal);
      if (!this.#unreported && !this.#moved(personal, json)) return;
      this.#reportedAt = now;
      this.#unreported = false;
      this.#personalReported = json;
      // eslint-disable-next-line no-console
      console.info(`reactive-state diagnostics: ${JSON.stringify({ ...this.stats, personal })}`);
    } catch {
      // A report is no part of the call it follows, whatever the host's console does.
    }
  }

  /**
   * Asks for the report of what was counted outside the queue — a kept render answered of what is
   * kept, a read of the logs at the idle pace — which ends no call: where it is due, it is written a
   * turn of the event loop on, once the answer is out, kept by the host meanwhile; where a call of
   * the queue is under way then, its end writes it. On the answer's way, one comparison of the
   * clock, and none where no report was asked for. It never throws, whatever the host's keep does:
   * a report is no part of the call that asks for it, and is asked for again once next due.
   */
  outside(): void {
    if (this.#everyMs === undefined || this.#asked) return;
    if (this.#reportedAt !== undefined && this.#clock() - this.#reportedAt < this.#everyMs) return;
    this.#asked = true;
    const written = (async (): Promise<void> => {
      await nextTurn();
      this.#asked = false;
      if (this.#host.busy?.() !== true) this.report();
    })();
    try {
      this.#host.keep?.(written);
    } catch {
      // Written all the same, a turn on, as of a host that keeps nothing: Node's.
    }
  }

  get stats(): FollowStats {
    const reads = [...this.#reads].map(([table, counted]) => [table, { ...counted }] as const);
    const rendersAgain = [...this.#again].map(([component, tables]) => {
      const causes = [...tables].map(([table, each]) => [table, { ...each }] as const);
      return [component, Object.fromEntries(causes)] as const;
    });
    const timed = [...this.#timed].map(
      ([component, counted]) => [component, Object.fromEntries(counted)] as const,
    );
    return {
      reads: Object.fromEntries(reads),
      rendersAgain: Object.fromEntries(rendersAgain),
      timed: Object.fromEntries(timed),
    };
  }
}
