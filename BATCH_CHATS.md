# Batch Chats — Feature & Maintenance Notes

A personal-fork feature adding a **Batch Chats** section that routes submissions through Anthropic's
**Message Batches API** instead of the streaming Messages API. Submit → walk away → **Poll** for the
result (50% cheaper, async, up to 24h). The last assistant message *is* the status indicator: it
mutates in place `Submitted → Not-yet-complete → Answer / Error`.

This doc describes what was built and — importantly — **which upstream files to watch when you `git
pull`**, since those are the only places a LibreChat update can conflict with this feature.

---

## 1. Configuration (local, personal use)

### API key — `.env`
The batch service reuses the **exact same Anthropic credential resolution as the standard Anthropic
endpoint**. Two options, set in `.env`:

```dotenv
# Simplest for personal use — one key for both standard chat and batch:
ANTHROPIC_API_KEY=sk-ant-...

# OR keep the .env.example default and enter the key per-user in the UI:
# ANTHROPIC_API_KEY=user_provided
```

If `ANTHROPIC_API_KEY=user_provided`, the batch service calls `db.getUserKey(...)` — you must have
saved an Anthropic key in the UI (endpoint → API key) or every batch call fails with
"Anthropic API key not provided." For a single-user localhost setup, **hard-coding the key is easier.**

Also honored (same as standard Anthropic): `ANTHROPIC_REVERSE_PROXY` (→ SDK `baseURL`) and `PROXY`
(→ `HttpsProxyAgent`). Vertex is **not** wired for batch (direct API only).

### Default model
Two independent notions of "default":

- **Batch section default model** is hard-coded in the service:
  `DEFAULT_BATCH_MODEL = 'claude-opus-4-8'`, `DEFAULT_MAX_TOKENS = 16000`
  in [`api/server/services/Batch/index.js`](../api/server/services/Batch/index.js). The composer
  currently sends no explicit model, so batches use this default. Change the constant to change it.
- **Standard chat default** (unrelated to batch) is set via `librechat.yaml`. To make Claude the
  first-load default, add a `modelSpecs` entry with `default: true` (see
  `librechat.example.yaml` §modelSpecs), or restrict `ENDPOINTS=anthropic` in `.env` so Anthropic is
  the only option.

### "Turn safety blocking off" — what's actually configurable
- **Anthropic offers no API-level safety/harm toggles.** Unlike Google Gemini (which LibreChat
  exposes via `safetySettings`/`GOOGLE_SAFETY_*` → `BLOCK_NONE`), the Anthropic Messages *and*
  Batches APIs have **no** content-filter parameters. Claude's safety behavior is intrinsic to the
  model and cannot be lowered from the client. There is nothing to set here.
- What you *can* relax is **LibreChat's own platform gating** (not model content filtering). For a
  localhost single-user box, the permissive settings are:

```dotenv
OPENAI_MODERATION=false        # already the default; no OpenAI moderation pass
BAN_VIOLATIONS=false           # don't auto-ban on violation score
CHECK_BALANCE=false            # already default; no token-credit gating
LIMIT_CONCURRENT_MESSAGES=false
LIMIT_MESSAGE_IP=false
LIMIT_MESSAGE_USER=false
```

None of these touch model output filtering — they're rate limits / abuse controls that are pointless
on a personal box. **The batch path does not add any moderation of its own.**

---

## 2. How it works

**Data model (no message migration):**
- **Conversation**: new `isBatch: boolean` field. Batch and standard chats are separate sections;
  each list shows only its own (`getConvosByCursor` filters `isBatch` in/out).
- **Message**: batch state rides the pre-existing `metadata` (Mixed) field on the assistant status
  message:
  `{ batchId, custom_id, batchStatus, submittedAt, lastPolledAt?, usage?, promptText? }`
  with `batchStatus ∈ submitted | polling | succeeded | errored | expired | canceled`.

**Flow:**
1. `POST /api/batch/submit {conversationId?, text}` — builds context from prior *completed* turns +
   the new user turn, calls Anthropic **before** persisting (so a failed submit orphans nothing),
   then saves the user message + an assistant placeholder carrying `batchStatus:'submitted'`, and
   marks the conversation `isBatch:true`.
2. `POST /api/batch/poll {conversationId}` — retrieves the batch; if not `ended`, updates the
   placeholder to `polling`; once `ended`, **overwrites the same assistant message in place** with the
   real answer (or a readable error).
3. `POST /api/batch/cancel {conversationId}` — cancels the in-flight batch.
4. `POST /api/batch/resend {conversationId}` — re-submits the last turn after a failure, overwriting
   the failed placeholder (no message stacking).
5. `POST /api/batch/count {conversationId?, text, model?}` — **free** preflight: builds the same
   context a submit would and calls Anthropic's `messages.countTokens` (no cost, rate-limited only),
   returning `{ input_tokens }`. Powers the composer's **Preview** button.

**Model selection:** the composer has a Claude model dropdown sourced from
`useGetModelsQuery()[anthropic]` (respects `ANTHROPIC_MODELS`). The chosen model is sent with
`/submit` and persisted on the conversation/message; existing conversations default the dropdown to
their last-used model, new ones to the first configured model (fallback `claude-opus-4-8`). The
backend already accepted a per-request `model` — this is the UI for it.

**Text-file attachments (borrows "Upload as Text"):** the composer's Attach button uploads text-like
files through the **existing** `POST /api/files` pipeline with `tool_resource: "context"` — the same
path the standard chat's "Upload as Text" uses. The server runs `parseText` and stores a `TFile`
(`source: text`). On `/submit` (and `/count`), the batch backend reads those files by id
(`db.getFiles(..., { text: 1 })`, scoped to the user), then **snapshots** their text into the user
message's `metadata.files: [{name, text}]` and folds it into the Anthropic request using the same
`# "filename"` fenced-block format as `extractFileContext`. Snapshotting (rather than keeping only
file ids) makes history self-contained and immune to the file records' upload-window TTL, and keeps
context-building synchronous. The message bubble shows the prompt + filename chips; the folded text
is what goes to the model and into the token count. Scope is text/text-adjacent files only (csv, txt,
md, json, code, …); no images/vision. We **consume** the file pipeline but do not modify it.

**Composer state** (derived from the last assistant message's `batchStatus`): all action buttons are
always visible; only `disabled` toggles. Send/input/model are disabled while pending (guarantees ≤1
live batch per conversation); Poll enables while pending; Cancel while pending; Resend after a
failure; Preview whenever there's text.

**Frontend** is a **self-contained section** — it does *not* reuse `ChatView`/`ChatForm`/SSE. It reuses
only the leaf `Markdown` renderer (wrapped in a `MessageContext` provider) and the existing
message/conversation query hooks.

---

## 3. Files

### New (additive — never conflict on upstream pull)
| Path | Purpose |
|---|---|
| `api/server/services/Batch/index.js` | Raw `@anthropic-ai/sdk` wrapper: client + submit/check/cancel |
| `api/server/routes/batch.js` | `POST /api/batch/{submit,poll,cancel,resend}` |
| `client/src/routes/BatchRoute.tsx` | Route element for `/b/:conversationId?` |
| `client/src/components/Batch/BatchView.tsx` | Section shell + state machine |
| `client/src/components/Batch/BatchMessages.tsx` | Message list (reuses `Markdown`) |
| `client/src/components/Batch/BatchComposer.tsx` | Textarea + 4 state-driven buttons + cancel confirm |
| `client/src/components/Batch/BatchChatsSection.tsx` | Sidebar list of batch conversations |
| `client/src/data-provider/Batch/{mutations,index}.ts` | `useSubmit/usePoll/useCancel/useResendBatchMutation` |

### Edited (⚠️ the entire conflict surface — see §4)
| Path | Edit |
|---|---|
| `api/package.json` | add `@anthropic-ai/sdk` dependency |
| `api/server/routes/index.js` | `require('./batch')` + export |
| `api/server/index.js` | `app.use('/api/batch', routes.batch)` |
| `api/server/routes/convos.js` | read `isBatch` query param → pass to `getConvosByCursor` |
| `packages/data-schemas/src/methods/conversation.ts` | `getConvosByCursor`: `isBatch` option, filter, `.select` |
| `packages/data-schemas/src/schema/convo.ts` | `isBatch` schema field (indexed) |
| `packages/data-schemas/src/types/convo.ts` | `isBatch?: boolean` on `IConversation` |
| `packages/data-provider/src/schemas.ts` | `isBatch` on `tConversationSchema` |
| `packages/data-provider/src/types/queries.ts` | `isBatch` on `ConversationListParams` + `MinimalConversation`; batch request/response types |
| `packages/data-provider/src/api-endpoints.ts` | `batchSubmit/Poll/Cancel/Resend` builders |
| `packages/data-provider/src/data-service.ts` | `submitBatch/pollBatch/cancelBatch/resendBatch` |
| `packages/data-provider/src/keys.ts` | `MutationKeys.batch*` |
| `client/src/data-provider/queries.ts` | `useConversationsInfiniteQuery` threads `isBatch` (key + fn) |
| `client/src/data-provider/index.ts` | `export * from './Batch'` |
| `client/src/routes/index.tsx` | `b/:conversationId?` route |
| `client/src/hooks/Nav/useUnifiedSidebarLinks.ts` | "Batch Chats" nav entry |
| `client/src/locales/en/translation.json` | `com_ui_batch_*` keys |

---

## 4. Upstream-pull watch list (most important section)

When you `git pull` upstream LibreChat, conflicts can only arise in the **edited** files above.
Ranked by likelihood of churn and by how quietly a break could slip through:

### High-attention — churny hot spots
1. **`packages/data-schemas/src/methods/conversation.ts` → `getConvosByCursor`**
   This is the single most fragile integration. The upstream function is large and actively evolved
   (cursor paging, retention/subagent filters, the `.select(...)` projection). Our edit adds:
   - an `isBatch` param + a filter clause (`isBatch:true` vs `$or:[{isBatch:false},{isBatch:{$exists:false}}]`),
   - `isBatch` inside the `.select('… pinned isBatch')` projection.
   **Watch for:** upstream refactoring the filter-array assembly or replacing the projection string.
   If our filter is dropped, **batch chats leak into the standard sidebar and vice-versa** — a silent
   correctness bug, not a crash. After any conflict here, re-verify both lists are disjoint.

2. **`client/src/data-provider/queries.ts` → `useConversationsInfiniteQuery`**
   Upstream destructures a *fixed* list of params and rebuilds the query key/fn from them. We added
   `isBatch` to both. **If upstream reworks this and our `isBatch` is lost, the batch sidebar silently
   shows standard chats** (and the two share a cache key). Confirm `isBatch` is in *both* the
   `queryKey` array and the `dataService.listConversations({...})` call after a merge.

3. **`api/server/routes/convos.js` → `GET /`**
   Small edit (`const isBatch = isEnabled(req.query.isBatch)` + pass-through). Low churn but it's the
   bridge between #1 and #2; if the handler is rewritten, re-add the param.

### Medium-attention — registration points
4. **`api/server/index.js` / `api/server/routes/index.js`** — router mount + aggregation. Upstream
   reorders these occasionally; a lost line just 404s `/api/batch/*`. Easy to spot.
5. **`client/src/routes/index.tsx`** — the `b/:conversationId?` route sits beside `c/:conversationId?`.
   If upstream restructures the router tree, re-nest the batch route under the same `<Root>` layout.
6. **`client/src/hooks/Nav/useUnifiedSidebarLinks.ts`** — the nav entry. Upstream changes the links
   array shape from time to time; if it stops compiling, re-add the `batchLink` `NavLink`.

### Low-attention — append-only, unlikely to conflict
7. **`packages/data-provider/src/{keys,api-endpoints,data-service}.ts`** and **`types/queries.ts`** —
   we only *added* entries. Conflicts here are trivial (both sides adding to the same list).
8. **`schema/convo.ts` / `types/convo.ts` / `schemas.ts`** — one field each. Low risk.
9. **`client/src/locales/en/translation.json`** — additive keys near `com_ui_beta`. Merge is
   mechanical. (Only English is edited per repo policy; other locales are automated upstream.)
10. **`api/package.json`** — one dependency line.

### Behavioral coupling to watch (not file conflicts)
- **Message `metadata` field.** We store batch state in the shared `metadata` (Mixed) object. If
  upstream ever starts writing its own keys into message `metadata` for Anthropic messages, check for
  key collisions with `batchId/custom_id/batchStatus/files/…`. Currently there is no overlap.
- **File pipeline consumption.** The attach feature *consumes* (does not modify) `POST /api/files`
  with `tool_resource: "context"` and reads text back via `db.getFiles(..., { text: 1 })`. If upstream
  renames `EToolResources.context`, changes the `context`/`message_file` upload branch in
  `api/server/services/Files/process.js`, or changes the `File` record's `source: 'text'` / `text`
  fields, batch attachments break (uploads or the server-side fold). The extracted text is snapshotted
  into the message at submit, so already-sent turns keep working; only *new* attachments are affected.
- **`CLIENT_MESSAGE_SELECT`** (in `packages/data-schemas/src/methods/message.ts`) excludes
  `-metadata.thoughtSignatures` but returns `metadata` otherwise. If upstream broadens that to
  exclude `metadata` wholesale, the composer would lose `batchStatus` and every convo would look
  "Idle." Re-check this projection if polling stops reflecting state.
- **`saveMessage` UUID guard.** `saveMessage` silently drops messages whose `conversationId` is not a
  v4 UUID. Batch conversation IDs are generated with `uuidv4()`, so this is satisfied — keep it that
  way if you change ID generation.
- **Anthropic role alternation.** The Batches API requires strict `user, assistant, user…`
  alternation. `buildContext` (in `routes/batch.js`) enforces this by including only *completed*
  assistant turns. Imported/hand-edited histories with two consecutive same-role turns will 400 on
  submit — add a coalescing step if you hit this.

---

## 5. Verification checklist
1. `cd api && npm i @anthropic-ai/sdk`; set `ANTHROPIC_API_KEY`; `npm run build:data-provider`;
   `npm run backend` + `npm run frontend:dev`.
2. Sidebar shows **Batch Chats**; the list is empty and standard **Chats** is unaffected.
3. Submit → user msg + "📤 Submitted" placeholder; Send/input disabled, Poll enabled.
4. Poll while pending → "⏳ Not yet complete — last polled …"; still pending.
5. Poll after completion → placeholder replaced in place by the real answer; Idle.
6. Multi-turn → second submit includes the first completed turn as context.
7. Cancel (pending) → confirm → canceled. Resend (after error/expired/canceled) → fresh "Submitted",
   no stacked messages.
8. `GET /api/convos` excludes batch convos; `GET /api/convos?isBatch=true` returns only them.
9. `git pull` upstream → conflicts limited to the files in §4; re-verify #2 and both list filters.
