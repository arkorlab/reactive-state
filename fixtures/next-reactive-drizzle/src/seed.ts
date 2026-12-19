import { orm } from '@/db';
import { members, projects, tasks } from '@/schema';

/** The demo's first projects: `reactive dev` runs this once of a database. */
export async function seed(): Promise<void> {
  await orm.transaction(async (tx) => {
    await tx.insert(projects).values([
      { id: 'launch', title: 'Launch' },
      { id: 'roadmap', title: 'Roadmap' },
    ]);
    await tx.insert(members).values([
      { projectId: 'launch', role: 'owner', userId: 'alice' },
      { projectId: 'launch', role: 'editor', userId: 'bob' },
      { projectId: 'roadmap', role: 'owner', userId: 'alice' },
    ]);
    await tx.insert(tasks).values([
      { projectId: 'launch', title: 'Write the announcement' },
      { assigneeId: 'bob', projectId: 'launch', title: 'Record the demo' },
      { projectId: 'roadmap', title: 'Draft the next quarter' },
    ]);
  });
}
