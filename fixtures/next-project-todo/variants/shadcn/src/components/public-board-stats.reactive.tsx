import { count, eq, sql } from 'drizzle-orm';
import { CircleCheck } from 'lucide-react';
import { orm } from '@/db';
import { cn } from '@/lib/utils';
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
  const frame = cn('rounded-md border px-4 py-2', total > 0 && remaining === 0 && 'border-green-700');

  return (
    <section aria-label="公開された集計" className={frame}>
      <p data-testid="public-stats" data-total={total} data-remaining={remaining}>
        <CircleCheck className="inline size-4" /> 全 {total} 件 / 未完了 {remaining} 件 / 完了 {total - remaining} 件
      </p>
    </section>
  );
}
