import { Suspense } from 'react';
import ProjectHeading from '@/components/project-heading.reactive';

// The project's title, a root of the route's own, which opens the page's stream; the link to the
// totals is the layout's, which prefetches them.
export default function Page({ params }: { params: Promise<{ projectId: string }> }) {
  return (
    <Suspense fallback={<p>プロジェクトを読み込み中...</p>}>
      <Heading params={params} />
    </Suspense>
  );
}

async function Heading({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ProjectHeading projectId={projectId} />;
}
