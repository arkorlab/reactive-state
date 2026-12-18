import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { byCodeUnits } from '../src/compiler/splice.ts';
import { removed } from './fixtures/application.ts';
import { gatheredCorpus } from './support/boundary-corpus-gather.ts';
import {
  compiledInputs,
  corpusGroups,
  corpusId,
  type CorpusInput,
  corpusInputs,
  type CorpusRow,
  corpusRow,
  recordedRows,
  writeCorpus,
  writeRecord,
} from './support/boundary-corpus.ts';
import { type BoundaryDescription, describeBoundary } from './support/boundary-description.ts';
import { HARVEST } from './support/boundary-harvest.ts';

/**
 * The planners' inputs, compiled (`support/boundary-corpus.ts`): each component a planner suite
 * compiles that the corpus took (`fixtures/boundary-corpus.json`), compiled among the others of a
 * few applications, with what the compile wrote of it — a digest of its client, its view and its
 * registration — and what its boundary costs, held to the record
 * (`fixtures/boundary-corpus-record.json`). A pull request that changes no output keeps every row;
 * one that changes what the compile writes of an input records the rows anew: run this suite with
 * `REACTIVE_BOUNDARIES_RECORD=1`, and it writes the record as it is now. Run with
 * `REACTIVE_BOUNDARY_CORPUS=<dir>` after the planner suites ran with it, it gathers the corpus anew
 * of what they compiled (`support/boundary-harvest.ts`, `support/boundary-corpus-gather.ts`).
 */

/** Whether the run writes the record as it is now. */
const RECORD = process.env['REACTIVE_BOUNDARIES_RECORD'] !== undefined;

/** The directory of what the planner suites compiled, where the run gathers the corpus anew. */
const HARVESTED = process.env[HARVEST];

/** How long the compiles of the corpus may take, in milliseconds: of each group, and the gathering. */
const TIMEOUTS = { compile: 180_000, gather: 900_000 } as const;

/** The inputs whose outputs the reader cannot read, by name, with what it throws at. */
const GAPS: Readonly<Record<string, string>> = {
  'client-subtree/captured':
    'corpus/client-subtree/captured.client.tsx: a use of `part` the boundary reader does not know: Object.keys(part)',
  'client-subtree/capturedSlot':
    'corpus/client-subtree/capturedSlot.client.tsx: a use of `part` the boundary reader does not know: Object.keys(part)',
  'filtered-list/extraState':
    'corpus/filtered-list/extraState.client.tsx: a state of no binding the boundary reader does not know: useNativeLocalState(false)',
};

/** The inputs of the forms the reader learned of the corpus, kept described for their rows. */
const TAUGHT = new Set(['readonly-tail/part', 'single-button-inputs/part']);

describe.runIf(HARVESTED !== undefined)('the corpus, gathered', () => {
  it(
    'gathers the corpus of what the planner suites compiled',
    async () => {
      using api = openTypeScript();
      const gathered = await gatheredCorpus(api, HARVESTED ?? '', corpusInputs());
      writeCorpus(gathered);

      expect(gathered.length).toBeGreaterThan(0);
    },
    TIMEOUTS.gather,
  );
});

describe.skipIf(HARVESTED !== undefined)('the corpus of the planners’ inputs', () => {
  const inputs = corpusInputs();
  const rows = new Map<string, CorpusRow>();
  const taught = new Map<string, BoundaryDescription>();
  let recorded: Readonly<Record<string, CorpusRow>>;
  let api: API;

  /** Reads the row of each input of `group`, of a compile of an application of them alone. */
  async function read(group: readonly CorpusInput[]): Promise<void> {
    const { app, refusals, written } = await compiledInputs(api, group);
    try {
      if (refusals.length > 0) {
        throw new Error(refusals.map((refusal) => refusal.message).join('\n'));
      }
      for (const input of group) {
        rows.set(input.name, corpusRow(api, written, input));
        if (TAUGHT.has(input.name)) {
          taught.set(input.name, describeBoundary(api, written, corpusId(input)));
        }
      }
    } finally {
      await removed(app);
    }
  }

  beforeAll(async () => {
    api = openTypeScript();
    recorded = recordedRows();
    for (const group of corpusGroups(inputs)) await read(group);
  }, TIMEOUTS.compile);

  afterAll(() => {
    api[Symbol.dispose]();
  });

  it.runIf(RECORD)('writes the record as it is now', () => {
    writeRecord(rows);

    expect(rows.size).toBe(inputs.length);
  });

  it('records a row of each input, and of no other', () => {
    expect(Object.keys(recorded).toSorted(byCodeUnits)).toStrictEqual(
      inputs.map((input) => input.name).toSorted(byCodeUnits),
    );
  });

  it.each(inputs)('writes what it recorded of $name ($planner)', ({ name }) => {
    expect(rows.get(name)).toStrictEqual(recorded[name]);
  });

  /** The props each unit of the input `name` reads, by the unit's name. */
  function propsOf(name: string): readonly (readonly [string, readonly string[]])[] {
    return (taught.get(name)?.units ?? []).map((unit) => [unit.name, unit.props] as const);
  }

  it('reads a prop a unit reads of the part by its name: `part.props.initialSize`', () => {
    expect(propsOf('single-button-inputs/part')).toStrictEqual([['Counter', ['initialSize']]]);
  });

  it('reads a parameter named `part` of a function inside a unit as none of the part', () => {
    expect(propsOf('readonly-tail/part')).toStrictEqual([
      ['TodoRow', ['projectId', 'id', 'filter']],
    ]);
  });

  it('lists each input whose outputs the reader cannot read, with what it throws at', () => {
    const gaps = [...rows].flatMap(([name, row]) => ('gap' in row ? [[name, row.gap]] : []));

    expect(Object.fromEntries(gaps)).toStrictEqual(GAPS);
  });
});
