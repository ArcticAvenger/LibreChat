import { memo } from 'react';
import {
  Button,
  OGDialog,
  OGDialogTrigger,
  OGDialogTemplate,
  TextareaAutosize,
} from '@librechat/client';
import { Send, RefreshCw, Ban, RotateCcw } from 'lucide-react';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

type BatchComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onPoll: () => void;
  onCancel: () => void;
  onResend: () => void;
  canSend: boolean;
  canPoll: boolean;
  canCancel: boolean;
  canResend: boolean;
  inputDisabled: boolean;
  busy: boolean;
};

const BatchComposer = memo(function BatchComposer({
  value,
  onChange,
  onSend,
  onPoll,
  onCancel,
  onResend,
  canSend,
  canPoll,
  canCancel,
  canResend,
  inputDisabled,
  busy,
}: BatchComposerProps) {
  const localize = useLocalize();
  const hasText = value.trim().length > 0;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-4">
      <div className="flex flex-col gap-2 rounded-2xl border border-border-medium bg-surface-primary p-2">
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
        <div className="flex items-center justify-end gap-2">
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
            disabled={!canSend || !hasText || busy}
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
  );
});

export default BatchComposer;
