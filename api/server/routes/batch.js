const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { logger } = require('@librechat/data-schemas');
const { Constants, EModelEndpoint } = require('librechat-data-provider');
const requireJwtAuth = require('~/server/middleware/requireJwtAuth');
const {
  submitBatch,
  checkBatch,
  cancelBatch,
  countTokens,
  getAnthropicBatchClient,
} = require('~/server/services/Batch');
const db = require('~/models');

const router = express.Router();
router.use(requireJwtAuth);

const PENDING_STATUSES = new Set(['submitted', 'polling']);
const FAILED_STATUSES = new Set(['errored', 'expired', 'canceled']);
const ASSISTANT_SENDER = 'Anthropic';

const submittedText = (submittedAt) => `📤 Submitted batch — ${submittedAt}`;
const pendingText = (lastPolledAt) => `⏳ Not yet complete — last polled ${lastPolledAt}`;
const canceledText = (at) => `🚫 Batch canceled — ${at}`;
const errorText = (status, error) =>
  `⚠️ Batch ${status}${error ? ` — ${error}` : ''}`;

const buildCtx = (req) => ({
  userId: req.user.id,
  isTemporary: false,
  interfaceConfig: req.config?.interfaceConfig,
});

/** All messages of a batch conversation, oldest first. */
const getConvoMessages = (conversationId, userId) =>
  db.getMessages({ conversationId, user: userId }, null, { sort: { createdAt: 1 } });

/** The most recent assistant (status) message — the only one that can be active. */
const lastAssistantMessage = (messages) => {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!messages[i].isCreatedByUser) {
      return messages[i];
    }
  }
  return null;
};

/**
 * Folds attached text-file snapshots into a turn's content, mirroring the format the
 * standard chat uses for "Upload as Text" files (see extractFileContext). No truncation:
 * batch is meant for large inputs.
 * @param {string} promptText
 * @param {Array<{ name: string, text: string }>} [files]
 */
const foldFiles = (promptText, files) => {
  if (!Array.isArray(files) || files.length === 0) {
    return promptText;
  }
  const blocks = files
    .filter((file) => file && typeof file.text === 'string' && file.text.length > 0)
    .map((file) => `# "${file.name}"\n${file.text}`)
    .join('\n\n---\n\n');
  if (!blocks) {
    return promptText;
  }
  const attached = `Attached document(s):\n\`\`\`md\n${blocks}\n\`\`\``;
  return promptText ? `${promptText}\n\n${attached}` : attached;
};

/**
 * Resolves "Upload as Text" file records to durable snapshots, scoped to the user.
 * @returns {Promise<Array<{ name: string, text: string }>>}
 */
const loadFileSnapshots = async (fileIds, userId) => {
  if (!Array.isArray(fileIds) || fileIds.length === 0) {
    return [];
  }
  const files = await db.getFiles(
    { file_id: { $in: fileIds }, user: userId },
    null,
    { file_id: 1, filename: 1, text: 1, source: 1 },
  );
  return (files ?? [])
    .filter((file) => file.source === 'text' && typeof file.text === 'string' && file.text.length > 0)
    .map((file) => ({ name: file.filename, text: file.text }));
};

/**
 * Anthropic message array from prior turns: user turns (with any attached file snapshots
 * folded in) and *completed* assistant turns only. Status placeholders (submitted/polling/
 * failed) carry no real content and are skipped.
 */
const buildContext = (messages) =>
  messages
    .filter(
      (message) =>
        message.isCreatedByUser || message.metadata?.batchStatus === 'succeeded',
    )
    .map((message) => ({
      role: message.isCreatedByUser ? 'user' : 'assistant',
      content: message.isCreatedByUser
        ? foldFiles(message.text ?? '', message.metadata?.files)
        : message.text,
    }))
    .filter((message) => typeof message.content === 'string' && message.content.length > 0);

router.post('/submit', async (req, res) => {
  const { text, model, fileIds } = req.body ?? {};
  if (typeof text !== 'string' || text.trim().length === 0) {
    return res.status(400).json({ error: 'text is required' });
  }

  const userId = req.user.id;
  const ctx = buildCtx(req);
  const conversationId = req.body?.conversationId || uuidv4();

  try {
    const existing = await getConvoMessages(conversationId, userId);
    const last = existing[existing.length - 1];
    const parentMessageId = last?.messageId ?? Constants.NO_PARENT;

    const snapshots = await loadFileSnapshots(fileIds, userId);

    /* Submit to Anthropic before persisting anything: a failed submission then leaves
       no orphaned user turn or empty conversation behind. */
    const context = [...buildContext(existing), { role: 'user', content: foldFiles(text, snapshots) }];
    const client = await getAnthropicBatchClient(req);
    const { batchId, custom_id } = await submitBatch({ client, messages: context, model });

    const submittedAt = new Date().toISOString();
    const userMessageId = uuidv4();
    await db.saveMessage(
      ctx,
      {
        messageId: userMessageId,
        conversationId,
        parentMessageId,
        isCreatedByUser: true,
        sender: 'User',
        text,
        user: userId,
        endpoint: EModelEndpoint.anthropic,
        metadata: snapshots.length > 0 ? { files: snapshots } : undefined,
      },
      { context: 'POST /api/batch/submit user message' },
    );

    const assistantMessageId = uuidv4();
    const assistantMessage = await db.saveMessage(
      ctx,
      {
        messageId: assistantMessageId,
        conversationId,
        parentMessageId: userMessageId,
        isCreatedByUser: false,
        sender: ASSISTANT_SENDER,
        text: submittedText(submittedAt),
        user: userId,
        model: model || undefined,
        endpoint: EModelEndpoint.anthropic,
        metadata: { batchId, custom_id, batchStatus: 'submitted', submittedAt, promptText: text },
      },
      { context: 'POST /api/batch/submit assistant placeholder' },
    );

    const conversation = await db.saveConvo(
      ctx,
      {
        conversationId,
        isBatch: true,
        endpoint: EModelEndpoint.anthropic,
        model: model || undefined,
        title: existing.length === 0 ? text.trim().slice(0, 100) : undefined,
      },
      { context: 'POST /api/batch/submit' },
    );

    const messages = await getConvoMessages(conversationId, userId);
    res.status(200).json({ conversation, messages, message: assistantMessage });
  } catch (error) {
    logger.error('[POST /api/batch/submit] Error submitting batch', error);
    res.status(500).json({ error: 'Error submitting batch' });
  }
});

router.post('/poll', async (req, res) => {
  const { conversationId } = req.body ?? {};
  if (!conversationId) {
    return res.status(400).json({ error: 'conversationId is required' });
  }

  const userId = req.user.id;
  const ctx = buildCtx(req);

  try {
    const messages = await getConvoMessages(conversationId, userId);
    const target = lastAssistantMessage(messages);
    const metadata = target?.metadata;
    if (!target || !metadata?.batchId || !metadata?.custom_id) {
      return res.status(404).json({ error: 'No active batch to poll' });
    }

    const client = await getAnthropicBatchClient(req);
    const result = await checkBatch({
      client,
      batchId: metadata.batchId,
      custom_id: metadata.custom_id,
    });
    const now = new Date().toISOString();

    const base = {
      messageId: target.messageId,
      conversationId,
      isCreatedByUser: false,
      sender: ASSISTANT_SENDER,
      user: userId,
      endpoint: EModelEndpoint.anthropic,
    };

    let update;
    if (result.status === 'polling') {
      update = {
        ...base,
        text: pendingText(now),
        metadata: { ...metadata, batchStatus: 'polling', lastPolledAt: now },
      };
    } else if (result.status === 'succeeded') {
      update = {
        ...base,
        text: result.text || '',
        model: result.model || target.model,
        metadata: {
          ...metadata,
          batchStatus: 'succeeded',
          lastPolledAt: now,
          usage: result.usage,
        },
      };
    } else {
      update = {
        ...base,
        text: errorText(result.status, result.error),
        metadata: { ...metadata, batchStatus: result.status, lastPolledAt: now },
      };
    }

    const message = await db.saveMessage(ctx, update, { context: 'POST /api/batch/poll' });
    res.status(200).json({ message });
  } catch (error) {
    logger.error('[POST /api/batch/poll] Error polling batch', error);
    res.status(500).json({ error: 'Error polling batch' });
  }
});

router.post('/cancel', async (req, res) => {
  const { conversationId } = req.body ?? {};
  if (!conversationId) {
    return res.status(400).json({ error: 'conversationId is required' });
  }

  const userId = req.user.id;
  const ctx = buildCtx(req);

  try {
    const messages = await getConvoMessages(conversationId, userId);
    const target = lastAssistantMessage(messages);
    const metadata = target?.metadata;
    if (!target || !metadata?.batchId) {
      return res.status(404).json({ error: 'No active batch to cancel' });
    }
    if (!PENDING_STATUSES.has(metadata.batchStatus)) {
      return res.status(409).json({ error: 'Batch is not pending' });
    }

    const client = await getAnthropicBatchClient(req);
    await cancelBatch({ client, batchId: metadata.batchId });
    const now = new Date().toISOString();

    const message = await db.saveMessage(
      ctx,
      {
        messageId: target.messageId,
        conversationId,
        isCreatedByUser: false,
        sender: ASSISTANT_SENDER,
        user: userId,
        endpoint: EModelEndpoint.anthropic,
        text: canceledText(now),
        metadata: { ...metadata, batchStatus: 'canceled', lastPolledAt: now },
      },
      { context: 'POST /api/batch/cancel' },
    );
    res.status(200).json({ message });
  } catch (error) {
    logger.error('[POST /api/batch/cancel] Error canceling batch', error);
    res.status(500).json({ error: 'Error canceling batch' });
  }
});

router.post('/resend', async (req, res) => {
  const { conversationId } = req.body ?? {};
  if (!conversationId) {
    return res.status(400).json({ error: 'conversationId is required' });
  }

  const userId = req.user.id;
  const ctx = buildCtx(req);

  try {
    const messages = await getConvoMessages(conversationId, userId);
    const target = lastAssistantMessage(messages);
    const metadata = target?.metadata;
    if (!target || !FAILED_STATUSES.has(metadata?.batchStatus)) {
      return res.status(409).json({ error: 'Nothing to resend' });
    }

    /* The failed placeholder carries no real content, so buildContext already skips it,
       leaving the turn's user message as the final entry — exactly the input to resend. */
    const context = buildContext(messages);
    if (context.length === 0 || context[context.length - 1].role !== 'user') {
      return res.status(409).json({ error: 'No prompt to resend' });
    }

    const client = await getAnthropicBatchClient(req);
    const { batchId, custom_id } = await submitBatch({
      client,
      messages: context,
      model: target.model,
    });
    const submittedAt = new Date().toISOString();

    const message = await db.saveMessage(
      ctx,
      {
        messageId: target.messageId,
        conversationId,
        isCreatedByUser: false,
        sender: ASSISTANT_SENDER,
        user: userId,
        model: target.model || undefined,
        endpoint: EModelEndpoint.anthropic,
        text: submittedText(submittedAt),
        metadata: {
          batchId,
          custom_id,
          batchStatus: 'submitted',
          submittedAt,
          promptText: metadata.promptText,
        },
      },
      { context: 'POST /api/batch/resend' },
    );
    res.status(200).json({ message });
  } catch (error) {
    logger.error('[POST /api/batch/resend] Error resending batch', error);
    res.status(500).json({ error: 'Error resending batch' });
  }
});

/** Free preflight: count the input tokens a submit would use, without sending it. */
router.post('/count', async (req, res) => {
  const { text, model, fileIds } = req.body ?? {};
  if (typeof text !== 'string' || text.trim().length === 0) {
    return res.status(400).json({ error: 'text is required' });
  }

  const userId = req.user.id;
  const conversationId = req.body?.conversationId;

  try {
    const existing = conversationId ? await getConvoMessages(conversationId, userId) : [];
    const snapshots = await loadFileSnapshots(fileIds, userId);
    const context = [
      ...buildContext(existing),
      { role: 'user', content: foldFiles(text, snapshots) },
    ];
    const client = await getAnthropicBatchClient(req);
    const input_tokens = await countTokens({ client, messages: context, model });
    res.status(200).json({ input_tokens });
  } catch (error) {
    logger.error('[POST /api/batch/count] Error counting tokens', error);
    res.status(500).json({ error: 'Error counting tokens' });
  }
});

module.exports = router;
