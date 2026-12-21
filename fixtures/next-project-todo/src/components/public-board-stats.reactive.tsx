import { count, eq, sql } from 'drizzle-orm';
import { orm } from '@/db';
import { todos } from '@/schema';

export default async function PublicBoardStats({ projectId }: {
  projectId: string;
}) {
  // Both counts by one statement: a render reads no snapshot across two.
  const [counts] = await orm
    .select({
      total: count(),
      remaining: sql<number>`count(*) FILTER (WHERE ${todos.completed} = 0)`,
    })
    .from(todos)
    .where(eq(todos.projectId, projectId));
  const total = counts?.total ?? 0;
  const remaining = counts?.remaining ?? 0;

  return (
    <section aria-label="公開された集計">
      <p data-testid="public-stats" data-total={total} data-remaining={remaining}>
        全 {total} 件 / 未完了 {remaining} 件 / 完了 {total - remaining} 件
      </p>
    </section>
  );
}
