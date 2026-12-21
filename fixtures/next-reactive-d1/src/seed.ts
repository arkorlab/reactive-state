import { orm } from '@/db';
import { members, projects, tasks } from '@/schema';

/** The demo's first projects: `reactive dev` runs this once of a database. */
export async function seed(): Promise<void> {
  // One batch, as D1 runs no transaction of statements one at a time.
  await orm.batch([
    orm.insert(projects).values([
      { id: 'launch', title: 'Launch' },
      { id: 'roadmap', title: 'Roadmap' },
    ]),
    orm.insert(members).values([
      { projectId: 'launch', role: 'owner', userId: 'alice' },
      { projectId: 'launch', role: 'editor', userId: 'bob' },
      { projectId: 'roadmap', role: 'owner', userId: 'alice' },
    ]),
    orm.insert(tasks).values([
      { projectId: 'launch', title: 'Write the announcement' },
      { assigneeId: 'bob', projectId: 'launch', title: 'Record the demo' },
      { projectId: 'roadmap', title: 'Draft the next quarter' },
    ]),
  ]);
}
