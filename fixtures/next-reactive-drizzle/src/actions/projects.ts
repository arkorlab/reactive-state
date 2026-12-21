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
  await orm.transaction(async (tx) => {
    await tx.insert(projects).values({ id, title: title.trim() });
    await tx.insert(members).values({ projectId: id, userId: user.id, role: 'owner' });
  });
}
