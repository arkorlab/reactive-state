import TeamHub from '@/components/team-hub.reactive';

export default async function Page({ params }: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  return <TeamHub projectId={projectId} />;
}
