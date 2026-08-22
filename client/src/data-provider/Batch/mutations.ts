import { useMutation, useQueryClient } from '@tanstack/react-query';
import { dataService, MutationKeys, QueryKeys } from 'librechat-data-provider';
import type { UseMutationResult } from '@tanstack/react-query';
import type * as t from 'librechat-data-provider';

/** Invalidate the message list of a batch conversation plus the batch sidebar list. */
const useBatchInvalidation = () => {
  const queryClient = useQueryClient();
  return (conversationId?: string) => {
    if (conversationId) {
      queryClient.invalidateQueries([QueryKeys.messages, conversationId]);
    }
    queryClient.invalidateQueries([QueryKeys.allConversations]);
  };
};

export const useSubmitBatchMutation = (): UseMutationResult<
  t.TBatchSubmitResponse,
  Error,
  t.TBatchSubmitRequest
> => {
  const invalidate = useBatchInvalidation();
  return useMutation((payload: t.TBatchSubmitRequest) => dataService.submitBatch(payload), {
    mutationKey: [MutationKeys.batchSubmit],
    onSuccess: (data) => invalidate(data.conversation?.conversationId ?? undefined),
  });
};

export const usePollBatchMutation = (): UseMutationResult<
  t.TBatchMessageResponse,
  Error,
  t.TBatchActionRequest
> => {
  const invalidate = useBatchInvalidation();
  return useMutation((payload: t.TBatchActionRequest) => dataService.pollBatch(payload), {
    mutationKey: [MutationKeys.batchPoll],
    onSuccess: (_data, variables) => invalidate(variables.conversationId),
  });
};

export const useCancelBatchMutation = (): UseMutationResult<
  t.TBatchMessageResponse,
  Error,
  t.TBatchActionRequest
> => {
  const invalidate = useBatchInvalidation();
  return useMutation((payload: t.TBatchActionRequest) => dataService.cancelBatch(payload), {
    mutationKey: [MutationKeys.batchCancel],
    onSuccess: (_data, variables) => invalidate(variables.conversationId),
  });
};

export const useResendBatchMutation = (): UseMutationResult<
  t.TBatchMessageResponse,
  Error,
  t.TBatchActionRequest
> => {
  const invalidate = useBatchInvalidation();
  return useMutation((payload: t.TBatchActionRequest) => dataService.resendBatch(payload), {
    mutationKey: [MutationKeys.batchResend],
    onSuccess: (_data, variables) => invalidate(variables.conversationId),
  });
};

export const useCountBatchTokensMutation = (): UseMutationResult<
  t.TBatchCountResponse,
  Error,
  t.TBatchCountRequest
> =>
  useMutation((payload: t.TBatchCountRequest) => dataService.countBatchTokens(payload), {
    mutationKey: [MutationKeys.batchCount],
  });
