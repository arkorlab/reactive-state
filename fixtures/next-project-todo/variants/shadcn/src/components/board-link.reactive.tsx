import { eq } from 'drizzle-orm';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { orm } from '@/db';
import { projects } from '@/schema';

// Reads no identity: the same link for everyone who may open the hub it stands in.
export default async function BoardLink({ projectId }: { projectId: string }) {
  const [project] = await orm
    .select({ published: projects.published, title: projects.title })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (project === undefined || !project.published) {
    return <p data-testid="board-link-none">このプロジェクトの公開ボードはありません。</p>;
  }

  return (
    <Button asChild size="sm" variant="outline">
      <Link data-testid="board-link" href={`/boards/${projectId}`}>
        <ExternalLink />
        {project.title} の公開ボード
      </Link>
    </Button>
  );
}
