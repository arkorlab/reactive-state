import { type ReactNode, Suspense } from 'react';

import Project from '@/reactive/project.reactive';

interface Props {
  readonly params: Promise<{ readonly projectId: string }>;
}

export default function Page({ params }: Props): ReactNode {
  return (
    <Suspense fallback={<p>Loading the project…</p>}>
      <ProjectRoute params={params} />
    </Suspense>
  );
}

async function ProjectRoute({ params }: Props): Promise<ReactNode> {
  const { projectId } = await params;
  return <Project projectId={projectId} />;
}
