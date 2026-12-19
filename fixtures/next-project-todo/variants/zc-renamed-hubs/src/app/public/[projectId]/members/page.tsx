import TeamHub from '@/components/team-hub.reactive';

// The team's hub of /teams/[projectId]/hub, moved: a folder's name declares nothing public or private.
export default async function Page({ params }: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  return <TeamHub projectId={projectId} />;
}
