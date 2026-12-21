import ProjectHub from '@/components/project-hub.reactive';

export default async function Page({ params }: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  return <ProjectHub projectId={projectId} />;
}
