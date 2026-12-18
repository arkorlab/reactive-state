import HubContents from '@/components/hub-contents.reactive';

// The route middleware is the sole root access gate in this comparison input.
export default function TeamHub({ projectId }: { projectId: string }) {
  return <HubContents projectId={projectId} />;
}
