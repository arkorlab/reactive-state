import type { DatabaseHost } from '../../authority/database-host.ts';
import { ownInternals } from '../follow-internals.ts';
import type { D1Binding } from './client.ts';
import type { DrizzleD1Follow } from './follow.ts';

/**
 * What a host of a D1 binding brings of the change log to the authority it is given, of a file in
 * D1's shape (`host.ts`) and of a Worker's or a deployment's D1 (`../../cloudflare/db.ts`, `../db.ts`)
 * alike: the log and each table's triggers, made in one batch, as D1 runs no transaction of
 * statements one at a time, unless the database holds them as that batch makes them, which one
 * read of it tells first (`standing.ts`) — a start over a log that stands writes nothing, so that
 * its triggers stay the rows of the schema they were, no entry of a table is logged, and the
 * authority reads on from the place it kept; and its pruning of what is `keptMs` old. The store
 * that reads it is the follow's of the same binding (`storeOf`).
 */
export function d1Hosted<S>(
  binding: D1Binding,
  follow: DrizzleD1Follow<S>,
  keptMs: number,
): Pick<DatabaseHost, 'open' | 'prune'> {
  return {
    open: async () => {
      const stands = ownInternals(follow).logStands;
      if (stands !== undefined && (await stands(binding))) return;
      await binding.batch(follow.captureSql().map((statement) => binding.prepare(statement)));
    },
    prune: () => follow.prune(binding, Date.now() - keptMs),
  };
}
