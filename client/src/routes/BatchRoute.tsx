import { useParams } from 'react-router-dom';
import BatchView from '~/components/Batch/BatchView';

export default function BatchRoute() {
  const { conversationId } = useParams();
  return <BatchView key={conversationId ?? 'new'} conversationId={conversationId} />;
}
