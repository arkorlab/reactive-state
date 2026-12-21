import ProjectHub from '@/components/project-hub.reactive';

// The public hub of /hubs/[projectId], moved: a folder's name declares nothing public or private.
export default async function Page({ params }: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  return <ProjectHub projectId={projectId} />;
}
