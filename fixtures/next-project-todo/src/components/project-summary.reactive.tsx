import { eq, sql } from 'drizzle-orm';
import { requireUser } from '@/auth';
import { orm } from '@/db';
import { requireProjectAccess } from '@/permissions';
import { todos } from '@/schema';

export default async function ProjectSummary({ projectId }: { projectId: string }) {
  const user = await requireUser();
  await requireProjectAccess(user, projectId);

  // Both counts by one statement: a render reads no snapshot across two.
  const [counts] = await orm
    .select({
      remaining: sql<number>`count(*) FILTER (WHERE ${todos.completed} = 0)`,
      completed: sql<number>`count(*) FILTER (WHERE ${todos.completed} = 1)`,
    })
    .from(todos)
    .where(eq(todos.projectId, projectId));
  const remaining = counts?.remaining ?? 0;
  const completed = counts?.completed ?? 0;

  return (
    <p data-testid="totals">
      確定した集計: 未完了 {remaining} 件 / 完了 {completed} 件
    </p>
  );
}
