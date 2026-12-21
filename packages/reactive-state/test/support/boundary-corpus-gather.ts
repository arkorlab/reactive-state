import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { API } from 'typescript/sync';

import { byCodeUnits } from '../../src/compiler/splice.ts';
import { removed } from '../fixtures/application.ts';
import { compiledInputs, corpusGroups, corpusId, type CorpusInput } from './boundary-corpus.ts';
import type { Harvested } from './boundary-harvest.ts';

/**
 * The corpus gathered of what the suites compiled (`boundary-harvest.ts`): each component a suite
 * wrote that its compile wrote a client of and refused nothing of, which reads nothing else the
 * suite wrote — no module of a path of its own (`./`), none the suite wrote, and no output of its
 * own the suite wrote beside it — once of each source, in the order of the suites' names; kept only
 * where the corpus's own compile of it refuses nothing and writes it a client. An input the corpus
 * held already keeps its name and its planner; another is named after its file, and its planner is
 * `unread` until the compile's plan of it is read.
 */

/** The suffix of a component's source. */
const COMPONENT = '.reactive.tsx';

/** A module a source imports: of `from '…'`, `import '…'` and `import('…')`. */
const SPECIFIER = /\b(?:from|import)[\s(]*(['"])([^'"]+)\1/gu;

/** The planner of an input whose plan no one has read. */
const UNREAD = 'unread';

/** Whether `stem`, a path in the sources but for its extension, is a file of `paths` or holds one. */
function names(paths: readonly string[], stem: string): boolean {
  return paths.some(
    (each) => each === stem || each.startsWith(`${stem}.`) || each.startsWith(`${stem}/`),
  );
}

/** Whether `harvested` reads nothing the suite wrote beside it, nor any module by its own path. */
function selfContained({ file, others, source }: Harvested): boolean {
  if (names(others, file.slice(0, -COMPONENT.length))) return false;
  for (const match of source.matchAll(SPECIFIER)) {
    const specifier = match[2] ?? '';
    if (specifier.startsWith('.')) return false;
    if (specifier.startsWith('@/') && names(others, specifier.slice('@/'.length))) return false;
  }
  return true;
}

/** What the harvest in `directory` holds, of each suite in the order of their names. */
function harvestedIn(directory: string): readonly Harvested[] {
  return readdirSync(directory)
    .filter((file) => file.endsWith('.jsonl'))
    .toSorted(byCodeUnits)
    .flatMap((file) => {
      const lines = readFileSync(path.join(directory, file), 'utf8').split('\n');
      return lines.filter((line) => line !== '').map((line) => JSON.parse(line) as Harvested);
    });
}

/** `<suite>/<file's name>`, numbered past the names `taken` holds. */
function freeName({ file, suite }: Harvested, taken: ReadonlySet<string>): string {
  const base = `${suite}/${path.basename(file, COMPONENT)}`;
  let name = base;
  let count = 1;
  while (taken.has(name)) {
    count += 1;
    name = `${base}-${String(count)}`;
  }
  return name;
}

/** The inputs the harvest in `directory` gives, the corpus held `previous`, before any is compiled. */
function candidates(directory: string, previous: readonly CorpusInput[]): readonly CorpusInput[] {
  const held = new Map(previous.map((input) => [input.source.join('\n'), input]));
  const taken = new Set(previous.map((input) => input.name));
  const seen = new Set<string>();
  const inputs: CorpusInput[] = [];
  for (const each of harvestedIn(directory)) {
    if (each.refused || !each.client || seen.has(each.source) || !selfContained(each)) continue;
    seen.add(each.source);
    const kept = held.get(each.source);
    const name = kept?.name ?? freeName(each, taken);
    taken.add(name);
    const { file, suite, test } = each;
    const source = each.source.split('\n');
    inputs.push({ file, name, planner: kept?.planner ?? UNREAD, source, suite, test });
  }
  return inputs;
}

/** The inputs of `inputs` whose application's compile refuses them or writes them no client. */
async function unfit(api: API, inputs: readonly CorpusInput[]): Promise<ReadonlySet<string>> {
  const dropped = new Set<string>();
  for (const group of corpusGroups(inputs)) {
    const { app, refusals, written } = await compiledInputs(api, group);
    for (const refusal of refusals) {
      const input = group.find((each) =>
        refusal.fileName.includes(`${corpusId(each)}${COMPONENT}`),
      );
      if (input === undefined) throw new Error(`The corpus's compile refused: ${refusal.message}`);
      dropped.add(input.name);
    }
    for (const input of group) {
      const client = path.join(written.outDir, `${corpusId(input)}.client.tsx`);
      if (refusals.length === 0 && !written.outputs.has(client)) dropped.add(input.name);
    }
    await removed(app);
  }
  return dropped;
}

/** `inputs` but those `dropped` names. */
function without(
  inputs: readonly CorpusInput[],
  dropped: ReadonlySet<string>,
): readonly CorpusInput[] {
  return inputs.filter((input) => !dropped.has(input.name));
}

/**
 * The corpus the harvest in `directory` gives, the corpus held `previous`: of the inputs it gives,
 * those the corpus's own compile takes, each group compiled again until none refuses.
 */
export async function gatheredCorpus(
  api: API,
  directory: string,
  previous: readonly CorpusInput[],
): Promise<readonly CorpusInput[]> {
  let inputs = candidates(directory, previous);
  for (
    let dropped = await unfit(api, inputs);
    dropped.size > 0;
    dropped = await unfit(api, inputs)
  ) {
    inputs = without(inputs, dropped);
  }
  return inputs;
}
