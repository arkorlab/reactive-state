import type { Expression, Node, SourceFile } from 'typescript/ast';

import { ModulesAtLoad } from './closed-at-load-reach.ts';
import { closedDatabase } from './closed-database.ts';
import { closedHeld } from './closed-held.ts';
import { closedKept } from './closed-kept-declared.ts';
import { isMade } from './closed-makers.ts';
import { closedOperations } from './closed-operations.ts';
import { CLOSED_UNTRACKED } from './closed-untracked.ts';
import { closedWrites } from './closed-writes.ts';
import type { Modules } from './modules.ts';
import { PastCalls } from './operation-past.ts';
import type { Readings, SharingContext, SharingSession } from './readings.ts';

/**
 * The closed rules' answers of whether a route's document may be shared (`Readings.sharing`):
 * what a compile answers by (`closedSharing`, `answering-readings.ts`). It answers by a rule
 * what reads an input nothing tracks and what runs in the browser alone (`closed-untracked.ts`), a
 * route middleware's statements among it; what a module keeps between calls
 * (`closed-kept-declared.ts`), and what one module writes of what another holds (`closed-writes.ts`);
 * of a shell's judgement, what a module holds a value by that its own code writes into
 * (`closed-held.ts`); the application's database, the names each file holds it and its Drizzle by,
 * what a builder made, and whether the database's module reaches a builder (`closed-database.ts`);
 * and the operations a module may call (`closed-operations.ts`), of a browser part as it renders
 * alone (`closed-rendered.ts`). What is found past a call of an operation (`calledPast`) is the walk
 * of the modules' edges and facts the judgement gives it (`operation-past.ts`), which reads no code;
 * and what the modules run as they load (`atLoadIn`, and past a call) the rule of it
 * (`closed-at-load.ts`), asked of each module they reach that is not apart
 * (`closed-at-load-reach.ts`).
 */

/** What one judgement asks of the application's code, as the closed rules answer it. */
function closedSession(modules: Modules, context: SharingContext): SharingSession {
  const database = closedDatabase(modules, context);
  const parse = (file: string): SourceFile => modules.parse(file, false).sourceFile;
  const loads = new ModulesAtLoad(modules, {
    builds: (file) => context.builds(file),
    built: database.built,
    database: database.database?.file,
    databaseBuilds: database.databaseBuilds,
    handles: database.handlesOf,
    imports: (file) => context.edges(file),
    reached: (files) => context.evaluated(files),
  });
  const past = new PastCalls(
    {
      atLoad: (files, builder) => loads.pastCall(files, builder),
      follows: (edge) => context.follows(edge.kind, edge.calls !== undefined),
      own: (file) => context.own(file),
      reached: (file) => context.edges(file),
    },
    (file) => modules.parse(file, false).name,
  );
  const targetOf = (specifier: string, from: string): string | undefined =>
    modules.targetOf(specifier, from).file;
  const read = {
    built: database.built,
    clientsOf: database.clientsOf,
    commits: (node: Node, target: Expression) => context.commits(node, target),
    handlesOf: database.handlesOf,
    known: context.known,
    parse,
    targetOf,
  };
  const kept = closedKept({
    ...read,
    application: () => context.application.given(),
    holders: (sourceFile) => modules.summaryOf(sourceFile).state,
  });
  return {
    ...CLOSED_UNTRACKED,
    ...database,
    atLoadIn: (files) => loads.firstIn(files),
    calledPast: (reached, reading, own = new Map()) => past.first(reached, reached, reading, own),
    heldIn: closedHeld(read),
    keptAt: kept.kept,
    makes: (file, name) => isMade(parse(file), name, read),
    operationsOf: closedOperations({
      kindOf: (file) => modules.kindOf(file),
      loadedBy: (file) => {
        const { imports, loads: loaded, required } = modules.summaryOf(parse(file));
        return [...[...imports, ...loaded].map((each) => each.specifier), ...required];
      },
      parse,
      targetOf,
    }),
    writes: closedWrites({ ...read, ...kept }),
  };
}

/** The closed rules' answer of whether a route's document may be shared: what a compile answers by. */
export const closedSharing: Readings['sharing'] = {
  open: closedSession,
  untrackedOf: (node) => CLOSED_UNTRACKED.untrackedIn([node], false),
};
