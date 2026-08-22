import { memo, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Spinner } from '@librechat/client';
import { Plus } from 'lucide-react';
import type { ConversationListResponse } from 'librechat-data-provider';
import { useConversationsInfiniteQuery } from '~/data-provider';
import { useLocalize, useAuthContext } from '~/hooks';
import { cn } from '~/utils';

const BatchChatsSection = memo(() => {
  const localize = useLocalize();
  const navigate = useNavigate();
  const { conversationId: activeId } = useParams();
  const { isAuthenticated } = useAuthContext();

  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } =
    useConversationsInfiniteQuery(
      { isBatch: true },
      { enabled: isAuthenticated, staleTime: 30000, cacheTime: 300000 },
    );

  const conversations = useMemo(
    () => (data ? data.pages.flatMap((page: ConversationListResponse) => page.conversations) : []),
    [data],
  );

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden pb-3 pt-2"
      role="region"
      aria-label={localize('com_ui_batch_chats')}
    >
      <div className="px-3 pb-2">
        <Button
          type="button"
          variant="outline"
          className="w-full justify-start"
          onClick={() => navigate('/b')}
          aria-label={localize('com_ui_batch_new')}
        >
          <Plus className="mr-2 size-4" />
          {localize('com_ui_batch_new')}
        </Button>
      </div>
      <div className="flex min-h-0 flex-grow flex-col overflow-y-auto px-2">
        {conversations.map((convo) => (
          <button
            key={convo.conversationId}
            type="button"
            onClick={() => navigate(`/b/${convo.conversationId}`)}
            className={cn(
              'truncate rounded-lg px-3 py-2 text-left text-sm text-text-primary hover:bg-surface-hover',
              convo.conversationId === activeId && 'bg-surface-active',
            )}
            title={convo.title ?? ''}
          >
            {convo.title || localize('com_ui_new_chat')}
          </button>
        ))}
        {(isLoading || isFetchingNextPage) && (
          <div className="flex justify-center py-3">
            <Spinner />
          </div>
        )}
        {hasNextPage === true && !isFetchingNextPage && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mx-2 my-1"
            onClick={() => fetchNextPage()}
          >
            {localize('com_ui_load_more')}
          </Button>
        )}
      </div>
    </div>
  );
});

BatchChatsSection.displayName = 'BatchChatsSection';

export default BatchChatsSection;
