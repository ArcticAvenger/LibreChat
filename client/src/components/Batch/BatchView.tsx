import { memo, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Constants } from 'librechat-data-provider';
import type { TMessage } from 'librechat-data-provider';
import {
  useGetMessagesByConvoId,
  useSubmitBatchMutation,
  usePollBatchMutation,
  useCancelBatchMutation,
  useResendBatchMutation,
} from '~/data-provider';
import { useLocalize } from '~/hooks';
import BatchMessages from './BatchMessages';
import BatchComposer from './BatchComposer';

type BatchViewProps = {
  conversationId?: string;
};

type BatchStatus = 'submitted' | 'polling' | 'succeeded' | 'errored' | 'expired' | 'canceled';
const PENDING_STATUSES = new Set<BatchStatus>(['submitted', 'polling']);
const FAILED_STATUSES = new Set<BatchStatus>(['errored', 'expired', 'canceled']);

const lastAssistantStatus = (messages: TMessage[]): BatchStatus | undefined => {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!messages[i].isCreatedByUser) {
      return (messages[i].metadata as { batchStatus?: BatchStatus } | undefined)?.batchStatus;
    }
  }
  return undefined;
};

const BatchView = memo(function BatchView({ conversationId }: BatchViewProps) {
  const localize = useLocalize();
  const navigate = useNavigate();
  const [text, setText] = useState('');

  const isExisting = !!conversationId && conversationId !== Constants.NEW_CONVO;
  const messagesQuery = useGetMessagesByConvoId(conversationId ?? Constants.NEW_CONVO, {
    enabled: isExisting,
  });
  const messages = useMemo(() => messagesQuery.data ?? [], [messagesQuery.data]);

  const submitMutation = useSubmitBatchMutation();
  const pollMutation = usePollBatchMutation();
  const cancelMutation = useCancelBatchMutation();
  const resendMutation = useResendBatchMutation();

  const status = lastAssistantStatus(messages);
  const isPending = status != null && PENDING_STATUSES.has(status);
  const isFailed = status != null && FAILED_STATUSES.has(status);
  const busy =
    submitMutation.isLoading ||
    pollMutation.isLoading ||
    cancelMutation.isLoading ||
    resendMutation.isLoading;

  const handleSend = () => {
    const value = text.trim();
    if (!value) {
      return;
    }
    submitMutation.mutate(
      { conversationId: isExisting ? conversationId : undefined, text: value },
      {
        onSuccess: (data) => {
          setText('');
          if (!isExisting && data.conversation?.conversationId) {
            navigate(`/b/${data.conversation.conversationId}`);
          }
        },
      },
    );
  };

  const withConversation =
    (mutate: (vars: { conversationId: string }) => void) => () => {
      if (isExisting && conversationId) {
        mutate({ conversationId });
      }
    };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-presentation">
      <header className="flex items-center gap-2 border-b border-border-light px-4 py-3">
        <h1 className="text-lg font-medium text-text-primary">
          {localize('com_ui_batch_chats')}
        </h1>
        <span className="text-sm text-text-secondary">{localize('com_ui_batch_subtitle')}</span>
      </header>
      <div className="flex min-h-0 flex-grow flex-col overflow-y-auto">
        <BatchMessages
          messages={messages}
          conversationId={isExisting ? conversationId : undefined}
          isLoading={messagesQuery.isLoading}
        />
      </div>
      <BatchComposer
        value={text}
        onChange={setText}
        onSend={handleSend}
        onPoll={withConversation(pollMutation.mutate)}
        onCancel={withConversation(cancelMutation.mutate)}
        onResend={withConversation(resendMutation.mutate)}
        canSend={!isPending}
        canPoll={isExisting && isPending}
        canCancel={isExisting && isPending}
        canResend={isExisting && isFailed}
        inputDisabled={isPending}
        busy={busy}
      />
    </div>
  );
});

export default BatchView;
