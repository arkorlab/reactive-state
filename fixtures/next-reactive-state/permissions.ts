import { forbidden } from '@arkorlab/reactive-state/server';
import { eq } from 'drizzle-orm';

import type { User } from '@/auth';
import { orm } from '@/db';
import { counters, editors, todos } from '@/schema';

/**
 * Who may edit what (`@/permissions`): a record's owner, and Bob where the record's `editors` entry
 * lets him. The authority runs these as a component's scope, on every read and every write, and
 * notes each row they read, by its key: a change to the record or to its `editors` entry replays
 * the scope, which ends a page's access as soon as the authority has read the change in the tables'
 * log. A refusal is `forbidden()`; anything else thrown here is a fault, which a page reads again
 * rather than loses its access over.
 */

async function mayEdit(
  user: User,
  table: 'counters' | 'todos',
  id: string,
  ownerId: string,
): Promise<boolean> {
  if (user.id === ownerId) {
    return true;
  }
  const [entry] = await orm
    .select({ bob: editors.bob })
    .from(editors)
    .where(eq(editors.id, `${table}-${id}`));
  return user.id === 'bob' && entry?.bob === true;
}

export async function assertCanEditCounter(user: User, id: string): Promise<void> {
  const [counter] = await orm
    .select({ ownerId: counters.ownerId })
    .from(counters)
    .where(eq(counters.id, id));
  if (counter === undefined || !(await mayEdit(user, 'counters', id, counter.ownerId))) {
    forbidden();
  }
}

export async function assertCanEditTodo(user: User, id: string): Promise<void> {
  const [todo] = await orm.select({ ownerId: todos.ownerId }).from(todos).where(eq(todos.id, id));
  if (todo === undefined || !(await mayEdit(user, 'todos', id, todo.ownerId))) {
    forbidden();
  }
}

/** The counter's owner alone, who decides whether Bob may edit it. */
export async function assertOwnsCounter(user: User, id: string): Promise<void> {
  const [counter] = await orm
    .select({ ownerId: counters.ownerId })
    .from(counters)
    .where(eq(counters.id, id));
  if (counter?.ownerId !== user.id) {
    forbidden();
  }
}
