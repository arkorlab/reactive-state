'use server';

import { requireUser } from '@arkorlab/reactive-state/server';

import { orm } from '@/db';
import { members, projects } from '@/schema';

export async function createProject(form: FormData): Promise<void> {
  const user = await requireUser();
  const title = form.get('title');
  if (typeof title !== 'string' || title.trim() === '' || title.length > 200) {
    throw new RangeError('title must be 1 to 200 characters');
  }
  const id = crypto.randomUUID().slice(0, 8);
  // One batch, as D1 runs no transaction of statements one at a time.
  await orm.batch([
    orm.insert(projects).values({ id, title: title.trim() }),
    orm.insert(members).values({ projectId: id, userId: user.id, role: 'owner' }),
  ]);
}
