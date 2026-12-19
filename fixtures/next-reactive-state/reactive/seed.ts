import { orm } from '@/db';
import { counters, editors, todos } from '@/schema';

/**
 * The application's first records, the same under the same ids as the tables the authority kept
 * were seeded with. Run once of a database, after its migrations and before its authority starts,
 * from the components' directory, where the authority's process looks for it.
 */
export async function seed(): Promise<void> {
  // One batch, as D1 runs no transaction of statements one at a time.
  await orm.batch([
    orm.insert(counters).values([
      { count: 0, id: 'main', ownerId: 'alice', title: 'Shared counter' },
      { count: 100, id: 'other', ownerId: 'alice', title: 'Unrelated counter' },
    ]),
    orm.insert(editors).values([
      { bob: true, id: 'counters-main' },
      { bob: true, id: 'counters-other' },
      { bob: true, id: 'todos-t-1' },
    ]),
    orm
      .insert(todos)
      .values([{ completed: false, id: 't-1', ownerId: 'alice', title: '牛乳を買う' }]),
  ]);
}
