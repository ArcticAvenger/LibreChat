import { memo, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, useToastContext } from '@librechat/client';
import { Upload } from 'lucide-react';
import { Constants, EModelEndpoint, EToolResources } from 'librechat-data-provider';
import { useGetModelsQuery } from 'librechat-data-provider/react-query';
import type { TMessage } from 'librechat-data-provider';
import {
  useGetMessagesByConvoId,
  useGetConvoIdQuery,
  useSubmitBatchMutation,
  usePollBatchMutation,
  useCancelBatchMutation,
  useResendBatchMutation,
  useCountBatchTokensMutation,
  useUploadFileMutation,
} from '~/data-provider';
import { ExportModal } from '~/components/Nav/ExportConversation';
import { useLocalize } from '~/hooks';
import BatchMessages from './BatchMessages';
import BatchComposer from './BatchComposer';
import type { BatchAttachment } from './BatchComposer';

type BatchViewProps = {
  conversationId?: string;
};

type BatchStatus = 'submitted' | 'polling' | 'succeeded' | 'errored' | 'expired' | 'canceled';
const PENDING_STATUSES = new Set<BatchStatus>(['submitted', 'polling']);
const FAILED_STATUSES = new Set<BatchStatus>(['errored', 'expired', 'canceled']);
const FALLBACK_MODEL = 'claude-opus-4-8';

const lastAssistantStatus = (messages: TMessage[]): BatchStatus | undefined => {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!messages[i].isCreatedByUser) {
      return (messages[i].metadata as { batchStatus?: BatchStatus } | undefined)?.batchStatus;
    }
  }
  return undefined;
};

/** The model of the most recent assistant turn, so an existing convo defaults to its own model. */
const lastAssistantModel = (messages: TMessage[]): string | undefined => {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!messages[i].isCreatedByUser && messages[i].model) {
      return messages[i].model ?? undefined;
    }
  }
  return undefined;
};

const BatchView = memo(function BatchView({ conversationId }: BatchViewProps) {
  const localize = useLocalize();
  const navigate = useNavigate();
  const { showToast } = useToastContext();
  const [text, setText] = useState('');
  const [selectedModel, setSelectedModel] = useState<string | undefined>(undefined);
  const [tokenCount, setTokenCount] = useState<number | null>(null);
  const [attachments, setAttachments] = useState<BatchAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const exportButtonRef = useRef<HTMLButtonElement>(null);

  const isExisting = !!conversationId && conversationId !== Constants.NEW_CONVO;
  const messagesQuery = useGetMessagesByConvoId(conversationId ?? Constants.NEW_CONVO, {
    enabled: isExisting,
  });
  const messages = useMemo(() => messagesQuery.data ?? [], [messagesQuery.data]);
  const convoQuery = useGetConvoIdQuery(conversationId ?? Constants.NEW_CONVO, {
    enabled: isExisting,
  });

  const { data: modelsConfig } = useGetModelsQuery();
  const models = useMemo(
    () => modelsConfig?.[EModelEndpoint.anthropic] ?? [],
    [modelsConfig],
  );

  const effectiveModel =
    selectedModel ?? lastAssistantModel(messages) ?? models[0] ?? FALLBACK_MODEL;
  const modelOptions = useMemo(
    () => (models.includes(effectiveModel) ? models : [effectiveModel, ...models]),
    [models, effectiveModel],
  );

  const submitMutation = useSubmitBatchMutation();
  const pollMutation = usePollBatchMutation();
  const cancelMutation = useCancelBatchMutation();
  const resendMutation = useResendBatchMutation();
  const countMutation = useCountBatchTokensMutation();
  const uploadMutation = useUploadFileMutation();

  const status = lastAssistantStatus(messages);
  const isPending = status != null && PENDING_STATUSES.has(status);
  const isFailed = status != null && FAILED_STATUSES.has(status);
  const hasText = text.trim().length > 0;
  const fileIds = useMemo(() => attachments.map((file) => file.file_id), [attachments]);
  const busy =
    submitMutation.isLoading ||
    pollMutation.isLoading ||
    cancelMutation.isLoading ||
    resendMutation.isLoading;

  /** A new prompt, model, or attachment set makes any prior count stale. */
  const handleTextChange = (value: string) => {
    setText(value);
    setTokenCount(null);
  };
  const handleModelChange = (model: string) => {
    setSelectedModel(model);
    setTokenCount(null);
  };

  const handleAddFiles = async (files: File[]) => {
    setUploading(true);
    setTokenCount(null);
    try {
      for (const file of files) {
        const formData = new FormData();
        formData.append('endpoint', EModelEndpoint.anthropic);
        formData.append('file', file, file.name);
        formData.append('file_id', crypto.randomUUID());
        formData.append('tool_resource', EToolResources.context);
        formData.append('message_file', 'true');
        const uploaded = await uploadMutation.mutateAsync(formData);
        setAttachments((prev) => [
          ...prev,
          { file_id: uploaded.file_id, name: uploaded.filename, bytes: uploaded.bytes },
        ]);
      }
    } catch {
      showToast({ message: localize('com_ui_batch_upload_error'), status: 'error' });
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveFile = (fileId: string) => {
    setAttachments((prev) => prev.filter((file) => file.file_id !== fileId));
    setTokenCount(null);
  };

  const handleSend = () => {
    const value = text.trim();
    if (!value) {
      return;
    }
    submitMutation.mutate(
      {
        conversationId: isExisting ? conversationId : undefined,
        text: value,
        model: effectiveModel,
        fileIds,
      },
      {
        onSuccess: (data) => {
          setText('');
          setTokenCount(null);
          setAttachments([]);
          if (!isExisting && data.conversation?.conversationId) {
            navigate(`/b/${data.conversation.conversationId}`);
          }
        },
      },
    );
  };

  const handlePreview = () => {
    const value = text.trim();
    if (!value) {
      return;
    }
    countMutation.mutate(
      {
        conversationId: isExisting ? conversationId : undefined,
        text: value,
        model: effectiveModel,
        fileIds,
      },
      { onSuccess: (data) => setTokenCount(data.input_tokens) },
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
        {isExisting && messages.length > 0 && (
          <Button
            ref={exportButtonRef}
            type="button"
            size="sm"
            variant="outline"
            className="ml-auto"
            onClick={() => setExportOpen(true)}
            aria-label={localize('com_endpoint_export')}
            title={localize('com_endpoint_export')}
          >
            <Upload className="mr-1.5 size-4" />
            {localize('com_endpoint_export')}
          </Button>
        )}
      </header>
      <div className="flex min-h-0 grow flex-col overflow-y-auto">
        <BatchMessages
          messages={messages}
          conversationId={isExisting ? conversationId : undefined}
          isLoading={messagesQuery.isLoading}
        />
      </div>
      <BatchComposer
        value={text}
        onChange={handleTextChange}
        onSend={handleSend}
        onPoll={withConversation(pollMutation.mutate)}
        onCancel={withConversation(cancelMutation.mutate)}
        onResend={withConversation(resendMutation.mutate)}
        onPreview={handlePreview}
        onAddFiles={handleAddFiles}
        onRemoveFile={handleRemoveFile}
        canSend={!isPending}
        canPoll={isExisting && isPending}
        canCancel={isExisting && isPending}
        canResend={isExisting && isFailed}
        canPreview={hasText}
        inputDisabled={isPending}
        busy={busy}
        uploading={uploading}
        attachments={attachments}
        models={modelOptions}
        selectedModel={effectiveModel}
        onModelChange={handleModelChange}
        modelDisabled={isPending}
        tokenCount={tokenCount}
        countLoading={countMutation.isLoading}
      />
      {convoQuery.data && (
        <ExportModal
          open={exportOpen}
          onOpenChange={setExportOpen}
          conversation={convoQuery.data}
          triggerRef={exportButtonRef}
        />
      )}
    </div>
  );
});

export default BatchView;
