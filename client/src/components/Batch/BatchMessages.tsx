import { memo, useMemo } from 'react';
import { Paperclip } from 'lucide-react';
import type { TMessage } from 'librechat-data-provider';
import { MessageContext } from '~/Providers';
import Markdown from '~/components/Chat/Messages/Content/Markdown';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

type BatchMessagesProps = {
  messages: TMessage[];
  conversationId?: string;
  isLoading?: boolean;
};

const sortByCreatedAt = (messages: TMessage[]): TMessage[] =>
  [...messages].sort(
    (a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime(),
  );

const attachedFileNames = (message: TMessage): string[] => {
  const files = (message.metadata as { files?: { name: string }[] } | undefined)?.files;
  return Array.isArray(files) ? files.map((file) => file.name) : [];
};

const BatchMessageItem = memo(function BatchMessageItem({
  message,
  conversationId,
  isLatestMessage,
}: {
  message: TMessage;
  conversationId?: string;
  isLatestMessage: boolean;
}) {
  const isUser = message.isCreatedByUser;
  const fileNames = isUser ? attachedFileNames(message) : [];
  return (
    <MessageContext.Provider
      value={{
        messageId: message.messageId,
        conversationId,
        isExpanded: false,
        isSubmitting: false,
        isLatestMessage,
      }}
    >
      <div className={cn('flex w-full', isUser ? 'justify-end' : 'justify-start')}>
        <div
          className={cn(
            'max-w-[80%] rounded-2xl px-4 py-3 text-text-primary',
            isUser ? 'bg-surface-tertiary' : 'bg-surface-secondary',
          )}
        >
          <div className="prose dark:prose-invert max-w-none wrap-break-word">
            <Markdown content={message.text ?? ''} isLatestMessage={isLatestMessage} />
          </div>
          {fileNames.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {fileNames.map((name, index) => (
                <span
                  key={`${name}-${index}`}
                  className="flex items-center gap-1 rounded-md bg-surface-primary px-1.5 py-0.5 text-xs text-text-secondary"
                >
                  <Paperclip className="size-3 shrink-0" />
                  <span className="max-w-[14rem] truncate">{name}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </MessageContext.Provider>
  );
});

const BatchMessages = memo(function BatchMessages({
  messages,
  conversationId,
  isLoading,
}: BatchMessagesProps) {
  const localize = useLocalize();
  const ordered = useMemo(() => sortByCreatedAt(messages), [messages]);
  const lastId = ordered[ordered.length - 1]?.messageId;

  if (!isLoading && ordered.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-text-secondary">
        {localize('com_ui_batch_empty')}
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
      {ordered.map((message) => (
        <BatchMessageItem
          key={message.messageId}
          message={message}
          conversationId={conversationId}
          isLatestMessage={message.messageId === lastId}
        />
      ))}
    </div>
  );
});

export default BatchMessages;
