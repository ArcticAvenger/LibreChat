const crypto = require('crypto');
const Anthropic = require('@anthropic-ai/sdk');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { checkUserKeyExpiry } = require('@librechat/api');
const { EModelEndpoint } = require('librechat-data-provider');
const db = require('~/models');

const DEFAULT_BATCH_MODEL = 'claude-opus-4-8';
const DEFAULT_MAX_TOKENS = 16000;

/** Terminal per-request result types returned by the Batches results stream. */
const RESULT_STATUS = {
  succeeded: 'succeeded',
  errored: 'errored',
  expired: 'expired',
  canceled: 'canceled',
};

/**
 * Builds a raw Anthropic SDK client for the Batches API, resolving credentials exactly
 * like the standard Anthropic endpoint (env key, or `user_provided` from the user's stored
 * key), honoring `ANTHROPIC_REVERSE_PROXY` and `PROXY`.
 * @param {import('express').Request} req
 * @returns {Promise<Anthropic>}
 */
async function getAnthropicBatchClient(req) {
  const { ANTHROPIC_API_KEY, ANTHROPIC_REVERSE_PROXY, PROXY } = process.env;
  const isUserProvided = ANTHROPIC_API_KEY === 'user_provided';

  let apiKey = ANTHROPIC_API_KEY;
  if (isUserProvided) {
    const userKey = await db.getUserKey({ userId: req.user?.id, name: EModelEndpoint.anthropic });
    const expiresAt = req.body?.key;
    if (expiresAt) {
      checkUserKeyExpiry(expiresAt, EModelEndpoint.anthropic);
    }
    apiKey = userKey;
  }

  if (!apiKey) {
    throw new Error('Anthropic API key not provided. Please provide it again.');
  }

  /** @type {ConstructorParameters<typeof Anthropic>[0]} */
  const options = { apiKey };
  if (ANTHROPIC_REVERSE_PROXY) {
    options.baseURL = ANTHROPIC_REVERSE_PROXY;
  }
  if (PROXY) {
    options.httpAgent = new HttpsProxyAgent(PROXY);
  }

  return new Anthropic(options);
}

/**
 * Submits a single-request Message Batch.
 * @param {{ client: Anthropic, messages: Array<{ role: 'user' | 'assistant', content: string }>, model?: string, maxTokens?: number }} params
 * @returns {Promise<{ batchId: string, custom_id: string }>}
 */
async function submitBatch({ client, messages, model, maxTokens }) {
  const custom_id = crypto.randomUUID();
  const batch = await client.messages.batches.create({
    requests: [
      {
        custom_id,
        params: {
          model: model || DEFAULT_BATCH_MODEL,
          max_tokens: maxTokens || DEFAULT_MAX_TOKENS,
          messages,
        },
      },
    ],
  });
  return { batchId: batch.id, custom_id };
}

/** Joins the text parts of an Anthropic Messages response into a single string. */
function extractText(message) {
  if (!message || !Array.isArray(message.content)) {
    return '';
  }
  return message.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n\n');
}

/**
 * Polls a batch and, once ended, resolves this conversation's single request by `custom_id`.
 * @param {{ client: Anthropic, batchId: string, custom_id: string }} params
 * @returns {Promise<{ status: 'polling' | 'succeeded' | 'errored' | 'expired' | 'canceled', text?: string, usage?: object, model?: string, error?: string }>}
 */
async function checkBatch({ client, batchId, custom_id }) {
  const batch = await client.messages.batches.retrieve(batchId);
  if (batch.processing_status !== 'ended') {
    return { status: 'polling' };
  }

  for await (const entry of await client.messages.batches.results(batchId)) {
    if (entry.custom_id !== custom_id) {
      continue;
    }
    const { type } = entry.result;
    if (type === RESULT_STATUS.succeeded) {
      const { message } = entry.result;
      return {
        status: RESULT_STATUS.succeeded,
        text: extractText(message),
        usage: message?.usage,
        model: message?.model,
      };
    }
    if (type === RESULT_STATUS.errored) {
      const error = entry.result.error;
      return {
        status: RESULT_STATUS.errored,
        error: error?.error?.message || error?.type || 'Unknown error',
      };
    }
    return { status: type };
  }

  return { status: RESULT_STATUS.errored, error: 'No result found for this request.' };
}

/**
 * Requests cancellation of an in-progress batch.
 * @param {{ client: Anthropic, batchId: string }} params
 * @returns {Promise<string>} the resulting processing_status
 */
async function cancelBatch({ client, batchId }) {
  const batch = await client.messages.batches.cancel(batchId);
  return batch.processing_status;
}

/**
 * Counts the input tokens a submission would use, without sending it. Anthropic's
 * token-counting endpoint is free (rate-limited only), so this is a no-cost preflight.
 * @param {{ client: Anthropic, messages: Array<{ role: 'user' | 'assistant', content: string }>, model?: string }} params
 * @returns {Promise<number>} input_tokens
 */
async function countTokens({ client, messages, model }) {
  const result = await client.messages.countTokens({
    model: model || DEFAULT_BATCH_MODEL,
    messages,
  });
  return result.input_tokens;
}

module.exports = {
  DEFAULT_BATCH_MODEL,
  DEFAULT_MAX_TOKENS,
  getAnthropicBatchClient,
  submitBatch,
  checkBatch,
  cancelBatch,
  countTokens,
};
