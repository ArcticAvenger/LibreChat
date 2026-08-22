import { memo, useRef } from 'react';
import {
  Button,
  Dropdown,
  OGDialog,
  OGDialogTrigger,
  OGDialogTemplate,
  TextareaAutosize,
} from '@librechat/client';
import { Send, RefreshCw, Ban, RotateCcw, Calculator, Paperclip, X } from 'lucide-react';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

export type BatchAttachment = {
  file_id: string;
  name: string;
  bytes: number;
};

type BatchComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onPoll: () => void;
  onCancel: () => void;
  onResend: () => void;
  onPreview: () => void;
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (fileId: string) => void;
  canSend: boolean;
  canPoll: boolean;
  canCancel: boolean;
  canResend: boolean;
  canPreview: boolean;
  inputDisabled: boolean;
  busy: boolean;
  uploading: boolean;
  attachments: BatchAttachment[];
  models: string[];
  selectedModel: string;
  onModelChange: (model: string) => void;
  modelDisabled: boolean;
  tokenCount: number | null;
  countLoading: boolean;
};

/** Text / text-adjacent files only, matching the "Upload as Text" scope. */
const ACCEPT_TYPES =
  '.txt,.md,.markdown,.csv,.tsv,.json,.xml,.yaml,.yml,.log,.html,.css,.js,.ts,.tsx,.jsx,.py,.java,.c,.cpp,.h,.hpp,.rb,.php,.go,.rs,.sh,.sql,text/*';

const BatchComposer = memo(function BatchComposer({
  value,
  onChange,
  onSend,
  onPoll,
  onCancel,
  onResend,
  onPreview,
  onAddFiles,
  onRemoveFile,
  canSend,
  canPoll,
  canCancel,
  canResend,
  canPreview,
  inputDisabled,
  busy,
  uploading,
  attachments,
  models,
  selectedModel,
  onModelChange,
  modelDisabled,
  tokenCount,
  countLoading,
}: BatchComposerProps) {
  const localize = useLocalize();
  const hasText = value.trim().length > 0;
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length > 0) {
      onAddFiles(files);
    }
    e.target.value = '';
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-4">
      <div className="flex flex-col gap-2 rounded-2xl border border-border-medium bg-surface-primary p-2">
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-1" aria-label={localize('com_ui_batch_attachments')}>
            {attachments.map((file) => (
              <span
                key={file.file_id}
                className="flex items-center gap-1.5 rounded-lg bg-surface-tertiary px-2 py-1 text-xs text-text-primary"
              >
                <Paperclip className="size-3.5 shrink-0" />
                <span className="max-w-[16rem] truncate">{file.name}</span>
                <button
                  type="button"
                  onClick={() => onRemoveFile(file.file_id)}
                  disabled={inputDisabled}
                  aria-label={localize('com_ui_batch_remove_file')}
                  className="rounded p-0.5 hover:bg-surface-hover disabled:opacity-50"
                >
                  <X className="size-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
        <TextareaAutosize
          value={value}
          disabled={inputDisabled}
          aria-label={localize('com_ui_batch_placeholder')}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canSend && hasText && !busy) {
              e.preventDefault();
              onSend();
            }
          }}
          placeholder={localize('com_ui_batch_placeholder')}
          minRows={1}
          maxRows={12}
          className={cn(
            'w-full resize-none bg-transparent px-2 py-1.5 text-text-primary outline-none',
            'placeholder:text-text-secondary',
          )}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPT_TYPES}
              className="hidden"
              onChange={handleFilesSelected}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={inputDisabled || uploading}
              onClick={() => fileInputRef.current?.click()}
              aria-label={localize('com_ui_batch_attach')}
              title={localize('com_ui_batch_attach')}
            >
              <Paperclip className="mr-1.5 size-4" />
              {uploading ? localize('com_ui_batch_uploading') : localize('com_ui_batch_attach')}
            </Button>
            <Dropdown
              value={selectedModel}
              onChange={onModelChange}
              options={models}
              disabled={modelDisabled}
              searchable={models.length > 8}
              ariaLabel={localize('com_ui_batch_model')}
              className="min-w-[12rem]"
            />
            {tokenCount != null && (
              <span className="text-xs text-text-secondary">
                {localize('com_ui_batch_tokens', { count: tokenCount.toLocaleString() })}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canPreview || busy || countLoading || uploading}
              onClick={onPreview}
              aria-label={localize('com_ui_batch_preview')}
              title={localize('com_ui_batch_preview')}
            >
              <Calculator className="mr-1.5 size-4" />
              {localize('com_ui_batch_preview')}
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canPoll || busy}
              onClick={onPoll}
              aria-label={localize('com_ui_batch_poll')}
              title={localize('com_ui_batch_poll')}
            >
              <RefreshCw className="mr-1.5 size-4" />
              {localize('com_ui_batch_poll')}
            </Button>

            <OGDialog>
              <OGDialogTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!canCancel || busy}
                  aria-label={localize('com_ui_batch_cancel')}
                  title={localize('com_ui_batch_cancel')}
                >
                  <Ban className="mr-1.5 size-4" />
                  {localize('com_ui_batch_cancel')}
                </Button>
              </OGDialogTrigger>
              <OGDialogTemplate
                title={localize('com_ui_batch_cancel')}
                className="max-w-[450px]"
                main={
                  <div className="text-left text-sm text-text-primary">
                    {localize('com_ui_batch_cancel_confirm')}
                  </div>
                }
                selection={{
                  selectHandler: onCancel,
                  selectClasses:
                    'bg-surface-destructive hover:bg-surface-destructive-hover text-white',
                  selectText: localize('com_ui_batch_cancel'),
                }}
              />
            </OGDialog>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canResend || busy}
              onClick={onResend}
              aria-label={localize('com_ui_batch_resend')}
              title={localize('com_ui_batch_resend')}
            >
              <RotateCcw className="mr-1.5 size-4" />
              {localize('com_ui_batch_resend')}
            </Button>

            <Button
              type="button"
              size="sm"
              disabled={!canSend || !hasText || busy || uploading}
              onClick={onSend}
              aria-label={localize('com_ui_batch_send')}
              title={localize('com_ui_batch_send')}
            >
              <Send className="mr-1.5 size-4" />
              {localize('com_ui_batch_send')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
});

export default BatchComposer;
