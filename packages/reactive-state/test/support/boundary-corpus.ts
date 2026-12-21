import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { API } from 'typescript/sync';

import { compileApp, type ReactiveCompileError } from '../../src/compiler/index.ts';
import { byCodeUnits } from '../../src/compiler/splice.ts';
import { application, type Application } from '../fixtures/application.ts';
import { describeBoundary, type WrittenOutputs } from './boundary-description.ts';
import { type BoundaryMetrics, boundaryMetrics } from './boundary-metrics.ts';

/**
 * The corpus of the planners' inputs (`compiler-boundaries-corpus.test.ts`): the components the
 * planner suites compile, each as its suite wrote it (`fixtures/boundary-corpus.json`), compiled in
 * a few copies of the application, each under a name of its own (`corpus/<suite>/<name>`); what
 * the corpus records of each (`fixtures/boundary-corpus-record.json`): a digest of each text the
 * compile wrote of it that tells its boundary — its client, its view and its registration — and
 * what its boundary costs, or what the reader throws at where it cannot read it; and the errors a
 * type check finds in what is written of them (`fixtures/boundary-corpus-errors.json`).
 */

const CORPUS = fileURLToPath(new URL('../fixtures/boundary-corpus.json', import.meta.url));
const RECORD = fileURLToPath(new URL('../fixtures/boundary-corpus-record.json', import.meta.url));
const ERRORS = fileURLToPath(new URL('../fixtures/boundary-corpus-errors.json', import.meta.url));

/** How many hexadecimal digits of a text's digest a row keeps; how many inputs fill an application. */
const SIZES = { application: 60, digest: 16 } as const;

/** What a row holds of a view where the compile wrote none. */
const NO_VIEW = 'none';

/** An input of the corpus: a component a planner suite compiled, as the suite wrote it. */
export interface CorpusInput {
  /** `<suite>/<name>`: what its row names it by, and where the corpus writes it, under `corpus/`. */
  readonly name: string;
  readonly suite: string;
  readonly test: string;
  /** Where the suite wrote it, a path in the application's sources. */
  readonly file: string;
  /** The planner whose path drew its boundary, as the compile's plan said when it was gathered. */
  readonly planner: string;
  /** Its source, line by line. */
  readonly source: readonly string[];
}

/** Of each text the compile wrote of an input that tells its boundary, a digest. */
interface Digests {
  readonly client: string;
  /** Of its view, or `none` where the compile wrote none. */
  readonly view: string;
  /** Of what `elements.ts` registers its client by. */
  readonly entry: string;
}

/** What the corpus records of an input. */
export type CorpusRow =
  | { readonly digests: Digests; readonly metrics: BoundaryMetrics }
  | { readonly digests: Digests; readonly gap: string };

/** The id of the component the corpus compiles `input` as. */
export function corpusId(input: Pick<CorpusInput, 'name'>): string {
  return `corpus/${input.name}`;
}

/** The corpus, as `fixtures/boundary-corpus.json` holds it; none where it holds none yet. */
export function corpusInputs(): readonly CorpusInput[] {
  if (!existsSync(CORPUS)) return [];
  return (JSON.parse(readFileSync(CORPUS, 'utf8')) as { inputs: readonly CorpusInput[] }).inputs;
}

/** Writes `inputs` as the corpus. */
export function writeCorpus(inputs: readonly CorpusInput[]): void {
  writeFileSync(CORPUS, `${JSON.stringify({ inputs }, undefined, 2)}\n`);
}

/** The rows recorded of the corpus, by each input's name; none where none is recorded yet. */
export function recordedRows(): Readonly<Record<string, CorpusRow>> {
  if (!existsSync(RECORD)) return {};
  return JSON.parse(readFileSync(RECORD, 'utf8')) as Record<string, CorpusRow>;
}

/**
 * The errors a type check finds in the outputs written of the corpus's inputs and of the planner
 * suite's own rows, each by its output, in the order of their texts: what the inputs' own code
 * leaves, as some of it is code no type check passes, as its suite wrote it. Read of what the
 * emitters wrote that the one printer replaced (2026-12-11), they hold what it prints to other
 * texts than its own: a wrong type it writes, of whichever planner's plan, is an error beside
 * these.
 */
export function knownErrors(): readonly string[] {
  return JSON.parse(readFileSync(ERRORS, 'utf8')) as readonly string[];
}

/** Writes `rows` as the record, one line each, in the order of the inputs' names. */
export function writeRecord(rows: ReadonlyMap<string, CorpusRow>): void {
  const lines = [...rows]
    .toSorted(([a], [b]) => byCodeUnits(a, b))
    .map(([name, row]) => `  ${JSON.stringify(name)}: ${JSON.stringify(row)}`);
  writeFileSync(RECORD, `{\n${lines.join(',\n')}\n}\n`);
}

/**
 * The applications the corpus is compiled in: the inputs of whole suites, in the corpus's order,
 * an application filled once it holds as many as `SIZES.application`.
 */
export function corpusGroups(inputs: readonly CorpusInput[]): readonly (readonly CorpusInput[])[] {
  const groups: CorpusInput[][] = [];
  let group: CorpusInput[] = [];
  for (const [at, input] of inputs.entries()) {
    group.push(input);
    const next = inputs[at + 1];
    if (next === undefined || (next.suite !== input.suite && group.length >= SIZES.application)) {
      groups.push(group);
      group = [];
    }
  }
  return groups;
}

/** A compile of an application of corpus inputs: what it wrote, and what it refused. */
interface CorpusCompile {
  readonly app: Application;
  readonly written: WrittenOutputs;
  readonly refusals: readonly ReactiveCompileError[];
}

/** A copy of the application with `inputs` written into it, each at its corpus path, compiled. */
export async function compiledInputs(
  api: API,
  inputs: readonly CorpusInput[],
): Promise<CorpusCompile> {
  const app = await application(
    Object.fromEntries(
      inputs.map((input) => [`${corpusId(input)}.reactive.tsx`, input.source.join('\n')]),
    ),
  );
  const { outputs, refusals } = compileApp({
    api,
    appDir: app.appDir,
    outDir: app.out,
    shells: false,
    srcDir: app.src,
  });
  return { app, refusals, written: { outDir: app.out, outputs } };
}

/** The first `SIZES.digest` hexadecimal digits of the digest of `text`. */
function digestOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, SIZES.digest);
}

/** An import of `elements.ts` of a default export: its local name, and the module it imports. */
const IMPORT = /^import (\S+) from '([^']+)';$/gmu;

/** The name of the map of `elements.ts`, its text `text`, that the entry at `at` is in. */
function mapAt(text: string, at: number): string {
  const opened = text.lastIndexOf(': {', at);
  return (
    text
      .slice(text.lastIndexOf('\n', opened) + 1, opened)
      .split(' ')
      .at(-1) ?? ''
  );
}

/**
 * What `elements.ts`, its text `text`, registers the component `id` by, of no other component's
 * names: each map it is an entry of — of the check of the clients whose props the build selects
 * (`registerProjectedElements`), `selected` before it — with the module its entry's name imports.
 */
function registrationOf(text: string, id: string): string {
  const imports = new Map<string, string>();
  for (const [, local = '', from = ''] of text.matchAll(IMPORT)) imports.set(local, from);
  const selection = text.indexOf('registerProjectedElements(');
  const key = `"${id}": `;
  const entries: string[] = [];
  for (let at = text.indexOf(key); at !== -1; at = text.indexOf(key, at + key.length)) {
    const local = /^[\w$]+/u.exec(text.slice(at + key.length))?.[0] ?? '';
    const selected = selection !== -1 && at > selection ? 'selected ' : '';
    entries.push(`${selected}${mapAt(text, at)}: ${imports.get(local) ?? local}`);
  }
  return entries.join('\n');
}

/** The digests of what `written` holds of the component `id`. */
function digestsOf(written: WrittenOutputs, id: string): Digests {
  const at = (file: string): string | undefined =>
    written.outputs.get(path.join(written.outDir, file));
  const client = at(`${id}.client.tsx`);
  if (client === undefined) throw new Error(`The compile wrote no client of ${id}.`);
  const view = at(`${id}.view.tsx`);
  return {
    client: digestOf(client),
    entry: digestOf(registrationOf(at('elements.ts') ?? '', id)),
    view: view === undefined ? NO_VIEW : digestOf(view),
  };
}

/** `metrics`, the states of its extent in the order of their names, as the record writes them. */
function ordered(metrics: BoundaryMetrics): BoundaryMetrics {
  const extent = Object.entries(metrics.extent).toSorted(([a], [b]) => byCodeUnits(a, b));
  return { ...metrics, extent: Object.fromEntries(extent) };
}

/**
 * What the corpus records of `input`, of what `written` holds of it: of an input whose outputs the
 * reader cannot read, what it throws, of the paths in the output directory.
 */
export function corpusRow(api: API, written: WrittenOutputs, input: CorpusInput): CorpusRow {
  const id = corpusId(input);
  const digests = digestsOf(written, id);
  try {
    return { digests, metrics: ordered(boundaryMetrics(describeBoundary(api, written, id))) };
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'Error') throw error;
    return { digests, gap: error.message.replaceAll(`${written.outDir}${path.sep}`, '') };
  }
}
