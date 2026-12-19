import { orm } from '@/db';
import { memberships, projectNotes, projects, todos } from '@/schema';

// The application's first records, under ids the checks name (`p1`, `t1`, `p1-bob`, …).
// Run once of a database, after its migrations and before its authority starts.
export async function seed(): Promise<void> {
  // One batch, as D1 runs no transaction of statements one at a time.
  await orm.batch([
    orm.insert(projects).values([
      {
        id: 'p1', ownerId: 'alice', title: '開発', published: true,
        internalNote: 'PRIVATE_ONLY_P1_8ca2_do_not_publish',
      },
      {
        id: 'p2', ownerId: 'alice', title: '運用', published: false,
        internalNote: 'PRIVATE_ONLY_P2_a491_do_not_publish',
      },
    ]),
    orm.insert(memberships).values([
      { id: 'p1-bob', projectId: 'p1', userId: 'bob', canEdit: true },
      { id: 'p2-bob', projectId: 'p2', userId: 'bob', canEdit: true },
    ]),
    orm.insert(projectNotes).values([
      { id: 'p1-alice-note', projectId: 'p1', userId: 'alice', memo: 'V5_PRIVATE_ALICE_P1_64b7' },
      { id: 'p1-bob-note', projectId: 'p1', userId: 'bob', memo: 'V5_PRIVATE_BOB_P1_3e2a' },
      { id: 'p2-alice-note', projectId: 'p2', userId: 'alice', memo: 'V5_PRIVATE_ALICE_P2_82d1' },
      { id: 'p2-bob-note', projectId: 'p2', userId: 'bob', memo: 'V5_PRIVATE_BOB_P2_a954' },
    ]),
    orm.insert(todos).values([
      { id: 't1', projectId: 'p1', title: '一覧を作る', completed: false, estimate: 2 },
      { id: 't2', projectId: 'p1', title: '同期を確認する', completed: false, estimate: 3 },
    ]),
  ]);
}
