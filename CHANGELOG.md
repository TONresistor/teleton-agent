# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Add strict SELECT-only plugin storage reads that preserve expired rows and support one consistent multi-key snapshot.

## [0.12.2] - 2026-12-20

- Switch AI providers from the redesigned dashboard without restarting the agent.
- Use DeepSeek and Moonshot directly, with new models including GPT-6.3 Astra, Gemini 4 and GLM-5.4.
- Sign in by QR code and open the dashboard directly from setup.
- Reuse your Telegram wallet and keep signing keys encrypted across restarts.
- Scheduled tasks now report interrupted runs as failures.

## [0.12.1] - 2026-12-15

### Added

- Check the GRAM balance of a TON address or a wallet linked to a Telegram account.
- Reschedule recurring tasks, pause them for a date range, inspect run history and retry failed runs from the original chat.

### Changed

- Preselect up to three relevant tools alongside on-demand search and retain context for multilingual requests.
- Refresh memory after writes, show where recalled information came from and preserve progress when summarizing long conversations.
- Reduce duplicate context and tool schemas, reuse session summaries and run recurring tasks concurrently across chats.

### Fixed

- Keep group messages in order, split long replies and prevent silent replies from appearing in Telegram drafts or final messages.
- Check Telegram delivery before marking tasks complete and trigger dependent tasks when their parents are already done.
- Index both memory locations and retain distinct notes even when they have similar embeddings.

## [0.12.0] - 2026-12-11

### Added

- Link Telegram Wallet to check balances, manage on-chain gifts, and send GRAM to Telegram users without typing a wallet address. Confirm the amount and destination before sending.
- Create and manage recurring tasks and reminders from Telegram.
- Read the Telegram News and For You feeds, and search within the For You feed.
- Search session history, retrieve source messages, and read surrounding context.
- Add GPT-6.2 Sol and Astra model options.

### Changed

- Disable the heartbeat by default.
- Expand Telegram gift resale search and improve gift listings and price display.
- Display monetary amounts in GRAM across wallet tools, gifts, transactions, and the WebUI.
- Refresh WebUI page icons and the theme toggle.
- Update GramJS to 2.39.0 and pi-ai to 1.5.2.

### Fixed

- Use the Telegram Wallet receipt to report whether a transfer was sent, is pending, or failed.
- Fix recurring text reminders and unsupported prompt-cache fields on Cerebras.

### Security

- Update vulnerable XML and lint dependencies.

## [0.11.9] - 2026-11-07

### Changed

- Align Plugin SDK 2.1.1 with the runtime contract.
- Refresh WebUI navigation icons and spacing.

### Fixed

- Prevent deletion and renaming of protected workspace paths.
- Preserve zero-decimal jetton amounts in transfers and balance display.

## [0.11.8] - 2026-11-03

### Added

- Add GPT-6.1 Terra to OpenAI, Codex, and OpenRouter, plus Terra Pro on OpenRouter.
- Add Kimi K3.1 Pro and Highspeed on Kimi Coding, Kimi K3.1 Pro on OpenRouter, Mistral Large 4.0.8, DeepSeek V4.1 Flash 1017 and GLM-5.3 Flash on Mistral, and MiniMax M3.1 Flash on HuggingFace.
- Identify Teleton Agent in provider requests.

### Changed

- Update pi-ai to 1.5.0 and GramJS to Telegram Layer 232.
- Remove deprecated Mistral Large 3 and unavailable HuggingFace Step 3.7 Flash from model pickers while preserving configured model resolution.
- Cache Docker build layers, calculate coverage on the primary Node.js runtime while retaining tests across all supported runtimes, and separate backend and SDK coverage reports.
- Pin GitHub Actions to immutable revisions and keep Telegram notification failures from failing CI.
- Use pi-ai 1.5 JSON Schema argument validation while retaining TypeBox tool schemas.

### Fixed

- Stop aborted or truncated model responses before executing their tool calls, and prevent context-overflow recovery from replaying actions already performed in the turn.
- Preserve conversation history when summarization fails, reject truncated summaries, and retain all text blocks and tool details during compaction.
- Correct usage estimates after compaction and bound output and thinking budgets to model, context, and API limits.
- Map supported reasoning levels and budgets for MiniMax, Grok, Google, and Mistral models.
- Respect configured endpoints for utility calls and retain the utility model compatibility export.
- Filter thinking from streamed drafts without losing public text that follows it.
- Recognize retryable provider errors and respect provider retry delays.

### Security

- Update vulnerable runtime dependencies, including follow-redirects to 1.16.2.

## [0.11.7] - 2026-10-23

### Added

- Expand supported provider catalogs with recent Claude, Gemini, GLM, MiniMax, Groq, Mistral, HuggingFace, and OpenRouter models.

### Changed

- Update pi-ai to 1.4.0 and refresh compatible CLI, WebUI, build, test, and static analysis dependencies.
- Remove unavailable Codex models and HuggingFace Qwen3 Coder Next from model pickers while retaining Codex compatibility aliases.

### Fixed

- Preserve required reasoning for GLM 5.3 and known pricing and limits for MiniMax M3.1 Flash on OpenRouter.
- Omit deprecated temperature parameters for newer Gemini models.

## [0.11.6] - 2026-10-22

### Security

- Require Node.js 22.23.4, 24.22.1, or 26.12.1 and newer supported versions to address CVE-2026-111497.
- Update Docker images and CI to the patched Node.js versions.

## [0.11.5] - 2026-10-14

### Added

- Dedicated Voyage embedding credentials and configurable vector dimensions, with the legacy `anthropic` embedding provider retained as an alias.
- WebUI hook checks and regression tests for memory recovery, plugin revisions, MCP pagination, and release workflows.
- Release checks requiring the tagged commit to match verified `main` CI and preserving published npm and Docker versions.

### Changed

- Updated pi-ai to 1.2, Transformers.js to 4.3, better-sqlite3 to 13, Vite to 8, Vitest to 5, and the CLI and supporting dependencies.
- Refreshed model capabilities and compatibility aliases, including the free OpenRouter model option.
- Raised coverage thresholds and isolated backend, SDK, and WebUI test caches.
- Run retention maintenance daily and mark interrupted scheduled tasks failed without replaying their actions.

### Fixed

- Reindex all memory, including archived documents, when the embedding model changes; purge message vectors with their source messages.
- Keep the agent responsive when embeddings are disabled or unavailable, preserve FTS search, and recover vector indexing after a successful warmup.
- Validate local embedding shapes before saving vectors and restore inference on the same provider after a failed warmup.
- Prevent duplicate WebUI refresh requests, stale responses, and setup state updates overwriting newer input.
- Enforce concurrent TonAPI quotas, discover all MCP tool pages, and download plugins from one immutable Git revision with size and timeout limits.
- Save wallets atomically with private permissions and keep download deadlines active with caller cancellation.
- Load SQLite 13 production binaries correctly in Docker and verify native addons and the CLI in the runtime image.
- Handle multi-line npm version lists correctly in SDK release outputs.

## [0.11.4] - 2026-10-12

### Added

- QR code login and GPT-6.1 Sol.

### Changed

- GramJS updated to Telegram Layer 230.

### Fixed

- TON address rendering, Groq requests, and CI/dependency issues.

## [0.11.3] - 2026-09-24

### Added

- Custom OpenRouter model selection and current OpenAI, Claude, and Grok models.
- Dashboard token activity, Telegram agent identity, and live processing status.
- Telegram names and profile photos for recent conversations in the dashboard and Chats page.
- Complete Markdown file viewing in Memory, with collapsible metadata sections.

### Changed

- Refreshed the model catalog and compatibility aliases for older model IDs.
- Simplified the WebUI dashboard, Wallet, Workspace, System Prompt, and sidebar layouts and icons.
- Updated `@earendil-works/pi-ai` to 0.87.1, Hono, Sharp, and Vitest, and used Node.js 22.23.2 for builds.
- Documented `dev` as the only PR target, aligned supported security versions with 0.11.x, and corrected README tool counts.

### Fixed

- Prevented duplicate agent messages and scheduled task execution.
- Corrected RAG query prioritization and vector weighting, and resolved local models by endpoint.
- Wrote configuration and core memory atomically, and ignored unknown commands in Telegram groups.
- Displayed the actual agent status in the WebUI and restored the authenticated launch link when starting with `--webui`.

## [0.11.2] - 2026-09-06

### Added

- Inline URL and copy buttons inside native Telegram Rich Message paragraphs, including a subtle link style.
- Claude Fable 5.1, GPT-6 Astra, and Gemini 3.8 Flash across their supported native, Codex, and OpenRouter providers.

### Changed

- Simplified CI and release builds by removing redundant SDK and artifact stages and using the published Docker image as the release cache.

### Fixed

- Updated the transitive `fast-uri`, `qs`, and `browserslist` packages to patched versions required by the security audits.

## [0.11.1] - 2026-08-28

### Changed

- Unified user-mode Rich Message text, media, documents, and URL/copy buttons under `telegram_send_message`, with the same structure available for edits.
- Moved embedding inference and vector retrieval to worker threads so RAG no longer blocks Telegram's main event loop.
- Batched Telegram message embeddings and made vector indexing asynchronous after the durable message write.

### Fixed

- Applied chat and message filters inside sqlite-vec KNN queries, excluded the current message, and deduplicated local and cross-chat retrieval results.
- Separated query and document embedding cache entries to preserve Voyage input-type semantics.
- Serialized local query and batch inference in one worker to prevent concurrent ONNX sessions from crashing the agent process.

## [0.11.0] - 2026-08-27

### Added

- Current Anthropic, OpenAI, Google, xAI, Groq, OpenRouter, Kimi, Mistral,
  Cerebras, Z.AI, MiniMax, and Hugging Face models to the shared catalog.
- Provider-scoped compatibility aliases for deprecated or unsupported model IDs.
- Native Telegram Rich Messages for structured text, media, links, quotes, and
  interactive content across user bridges, tools, and the SDK.
- Updated the GramJS fork to 2.33.0 / Telegram MTProto Layer 229 and migrated
  keyboard and inline buttons to the new typed row model.

### Changed

- Updated `@earendil-works/pi-ai` to 0.82.1 and refreshed provider defaults.
- Exposed GPT-5.6 Luna now that Codex advertises it in local and production caches.
- Updated Grok Build to default to Grok 4.6 while retaining Grok 4.5 compatibility.
- Added explicit Codex reasoning-effort configuration, defaulting to `medium`.
- Split `AgentRuntime` and `TeletonApp` into focused turn preparation, loop execution,
  response finalization, message pipeline, and lifecycle components.

### Fixed

- Prevented the WebUI from silently replacing custom or legacy models while loading provider options.
- Switched Mistral Medium to its documented `mistral-medium-latest` API alias.
- Propagated actual Telegram dice results through bot and user bridges, tools, and the SDK.
- Sent Telegram photos as media instead of degrading them to document attachments.
- Consolidated WebUI lifecycle routes and cleaned up SSE listeners across restarts.
- Prevented invalid legacy Telegram message embeddings from disabling vector search during rebuilds.

## [0.10.1] - 2026-07-27

### Added

- Global Telegram account search with filters, page-local sorting, and cursor pagination, plus public channel post/hashtag search with quota preflight and no automatic Stars spending.
- Telegram MTProto Layer 228 compatibility, including the new invite-result union.
- Persistent privacy-bounded agent-turn traces, paged artifacts for large tool results, safe provider/model fallbacks, and a per-turn time budget.
- Turn-scoped idempotency records for external actions.

### Fixed

- Isolated iterative compaction summaries per conversation, preventing one chat summary from entering another chat.
- Persist Telegram admin changes from `/model`, `/loop`, `/policy`, and `/rag` to the validated YAML config before applying them at runtime.
- Removed the unintended `/approve` and `/reject` interruption so authorized actions execute directly.
- Ignore Layer 228 Community pseudo-dialog entities during dialog indexing, preventing `Cannot cast Community` startup errors.
- Return a clear guard-bot WebView result instead of falsely reporting a successfully joined chat.

## [0.10.0] - 2026-07-11

### Added

- **GPT-5.6 Codex support** with Sol and Terra model resolution. Luna support is available only behind `TELETON_ENABLE_CODEX_LUNA=true` for controlled backend revalidation.
- **Validated Grok Build provider** with CLI authentication and runtime checks.
- **Claude Opus 4.8** in the shared model catalog.
- **Plugin SDK 2.1** with typed capability contracts, protected low-level TON sends, get-method execution, DeDust/STON.fi brokers, inline-bot operations, Highload Wallet support, isolated storage/secrets/database access, and explicit approval metadata for external actions.
- SDK package verification, coverage enforcement, and independent npm publication through the release workflow.

### Changed

- Migrated the LLM client from deprecated `@mariozechner/pi-ai` to maintained `@earendil-works/pi-ai`.
- Refactored the agent loop, application startup, onboarding, WebUI contracts, provider policy, DEX/DNS adapters, and SDK type surface into smaller shared modules.
- **Breaking:** raised the supported runtime baseline to Node.js `^22.22.2`, `^24.15.0`, or `>=26.0.0`.
- **Breaking:** removed the obsolete Deals trading module and its stale CLI/WebUI surfaces.
- Plugin execution now enforces SDK capability boundaries, channel scopes, minimum access floors, creator authority for scheduled tasks, and approval gates for external actions.
- CI Telegram notifications now batch every pushed commit into one expandable message.

### Fixed

- Provider quota and runtime failures now produce a clear Telegram error instead of leaving the user without a response.
- Prevented Telegram self-replies, duplicate sends, and false send confirmations; restored bot inline runtime wiring.
- Serialized side-effect operations and bounded stalled MCP/tool calls without retrying non-cancellable financial actions.
- Hardened workspace symlink containment, exec sender allowlists, plugin databases, private reads, log redaction, TON Proxy lifecycle, DEX/DNS transactions, and remote MCP tool trust.
- Bound gift purchases to the approved live price and protected owner-only financial data.
- Replaced eval-based Lottie rendering and pinned patched dependency versions.

### Removed

- Dead helpers, exports, row/media duplicates, and the redundant tool-error wrapper.

## [0.9.0] - 2026-06-19

### Added

- **Native `gocoon` provider**: an OpenAI-compatible, pure-Go COCOON client ([gocoon](https://github.com/TONresistor/gocoon)). Turnkey lifecycle — auto-install and integrity-verify the runner binary, supervise it, and set up / top-up / withdraw the TON payment channel from the CLI (`teleton gocoon`) or the WebUI Gocoon page. Runner pinned to v0.2.0, default model `Qwen/Qwen3-32B`.
- **WebUI Gocoon page**: channel status (including the fund address), top-up, withdraw, unstake, and wallet reset.
- **Codex** in the WebUI provider selector.

### Changed

- **Replaced the `cocoon` provider with `gocoon`** (**Breaking**). Tool-calling now uses the model's native `tools`/`tool_calls` instead of the old XML-injection shim, which has been removed (`src/cocoon/` deleted). Set `agent.provider: gocoon` and rename the `cocoon:` config block to `gocoon:` (`gocoon.port`, default `10000`); legacy `cocoon` configs are auto-migrated on load.
- **ToolSearch mode enabled by default.**
- **Local SSE proxy** fronts the gocoon runner — fixes the pi-ai "empty response / zero tokens" issue and surfaces runner errors to the client.
- **Auto-start is non-fatal**: an unfunded channel keeps the agent and WebUI running so it can be funded from the Gocoon page (requires ≥2 TON free in the fund wallet).
- Re-verify the runner binary integrity on every launch, not only on install.

### Fixed

- **Unstake / withdraw**: `withdrawAll` scanned the owner wallet instead of the fund wallet, so the channel close was skipped and the staked TON stayed locked while only the liquid balance was swept. Now scans the fund address and reads channel state.
- Harden withdraw against transient errors and re-runs (idempotent, re-broadcast-safe).
- Hold the wallet tx-lock during the agent-wallet sweep to prevent a concurrent send from stealing the seqno.
- Gate top-up on a running runner; show the fund address in status.
- CI: lowercase the ghcr.io path in the release-notes Docker step.

### Removed

- The `cocoon` provider and its XML tool-adapter (`src/cocoon/`).
- Dead code: `events/bus`, `memory/agent/sessions`, `telegram/callbacks/*`, web `SearchInput`, `lib/a11y`, and assorted unused helpers.

## [0.8.1] - 2026-03-05

### Added

- **TON Proxy module**: Built-in Tonutils-Proxy lifecycle manager — auto-download binary from GitHub, start/stop, health checks, auto-restart on crash, PID-based orphan cleanup, WebUI API routes for hot-toggle
- **SDK signed transfers**: `createTransfer()`, `createJettonTransfer()`, `getPublicKey()`, `getWalletVersion()` — sign TON/jetton transfers without broadcasting for x402 payment protocol
- **Plugin hooks system**: 13 typed hooks via `sdk.on()` — `message:receive`, `response:before/after/error`, `tool:error`, `prompt:after`, `agent:start/stop`, plus 5 original lifecycle hooks with configurable priority
- **User-configurable hooks**: Keyword blocklist and context triggers for automated responses
- **QR code login**: WebUI setup wizard supports QR code authentication as alternative to phone+code
- **Two-phase observation masking**: Old tool results fully masked, previous iteration results truncated at 4K while preserving summary fields, current iteration intact

### Changed

- **WebUI Config page**: Reorganized into dedicated tabs (Agent, Telegram, TON Proxy, Sessions, Tool RAG)
- **RAG performance**: Knowledge + feed hybrid searches run concurrently via `Promise.all` (~200-500ms saved per message); parsed transcripts cached in memory with invalidation on delete/archive
- **15 LLM providers**: Documentation updated across all `.md` files to reflect Cerebras, ZAI, MiniMax, Hugging Face additions
- **70+ models** in shared catalog (up from 60+)

### Fixed

- **Tool RAG scoring**: Keyword search scores normalized to 1.0 weight when no embedding provider is configured (was incorrectly using 0.4)
- **Transcript deduplication**: `loadContextFromTranscript()` deduplicates `toolResult` messages by `toolCallId`, preventing API 400 errors on corrupted transcripts
- **TON Proxy orphan process**: Manager now writes PID file and checks port occupancy before start, killing orphan processes from previous sessions
- **Security**: Sanitize hook context, fix `effectiveIsGroup` self-reference crash (TDZ)
- **CI**: Coverage thresholds lowered with margin for Node 20 CI variance
- **ESLint**: Strict config with quality tooling and CI hardening

## [0.8.0] - 2026-03-02

### Added

- **4 new LLM providers** (11 → 15): Cerebras (ultra-fast inference, free tier), ZAI/Zhipu (2 free models), MiniMax (M2.5, 204K ctx), Hugging Face (routing to 18 models via single token)
- **Bot SDK for plugins**: `sdk.bot` with inline query handling, callback routing, colored/styled buttons (success/danger/primary), lazy-loaded, rate-limited, namespace-isolated per plugin
- **29 new SDK methods**: Full Telegram surface (77 tools), TON jetton analytics, dual DEX aggregator, .ton DNS management, scheduled messages, Stars/gift marketplace, `getDialogs`/`getHistory`, `kickUser`
- **`dns.setSiteRecord()`**: Set ADNL records on .ton domains for TON Site hosting
- **GramJS Layer 223**: Participant ranks and message `from_rank` surfaced in agent display

### Changed

- **Moonshot provider**: Refactored from hardcoded model dict to pi-ai native `kimi-coding` provider (30 lines removed). Backward-compat alias maps `kimi-k2.5` → `k2p5`
- **Configurable keys**: Provider list derived from `getSupportedProviders()` instead of hardcoded copy

### Fixed

- **Docker build**: Remove deleted `scripts/` references from Dockerfile; skip husky prepare in runtime stage
- **Release workflow**: Publish-npm and create-release skip gracefully when version already published (idempotent re-push)
- **Security**: NFKC normalization + Unicode Tag Block filtering, SQL comment stripping on plugin DB proxy, download size guard (50MB), deep-clone frozenConfig
- **Performance**: Single shared embedding for context + tool RAG, edges-first chunk reordering, feed truncation (2000 chars)
- **UTC session reset**, transcript permissions, masked API key display

## [0.7.5] - 2026-02-28

### Added

- **YOLO Mode** (Coding Agent): 4 new exec tools for full system access on Linux — `exec_run` (bash commands), `exec_install` (apt/pip/npm/docker), `exec_service` (systemd management), `exec_status` (server health). Disabled by default (`mode: off`), requires explicit `mode: yolo` opt-in. Admin-only scope, configurable timeout (120s), output limit (50KB), full audit trail in SQLite
- **`admin-only` access policy**: New DM and group policy option — only Telegram admins can interact with the agent. Now the default for new installations (previously `open`)
- **DNS set-site tool**: `dns_set_site` links a `.ton` domain to a TON Site via ADNL address for decentralized website hosting
- **GramJS Layer 222 fork**: Switch from npm `telegram` to TONresistor/gramjs fork — native Layer 222 constructors, no more TL schema patching
- **4 NFT marketplace tools** (73 → 77): `get-unique-gift`, `get-unique-gift-value`, `send-gift-offer`, `resolve-gift-offer`
- **Gift service messages**: Real-time handling of gift offers received/declined and gifts received — agent can react automatically
- **TON balance query**: `telegram_get_stars_balance` now supports `ton=true` for internal TON ledger balance
- **Live token usage tracking**: WebUI dashboard displays real-time token consumption with cache hit rates
- **Channel username tools** (70 → 73): `check-channel-username`, `set-channel-username`, `create-channel-username`
- **Toncenter API key**: Centralized TonClient caching with optional Toncenter API key for higher rate limits
- **DB migration 1.12.0**: `exec_audit` table for command execution history (indexed by timestamp, user)
- **DB migration 1.13.0**: Per-session token usage tracking (input/output tokens accumulated per chat)
- **Session auto-pruning**: Sessions older than 30 days are automatically cleaned up at startup

### Changed

- **Tool RAG enabled by default**: Semantic tool selection now active for all providers, reducing ~120 tools to ~25 per LLM call
- **35+ tool descriptions enriched**: Cross-references and clearer context for better RAG matching accuracy
- **Default access policy**: DM and group policies default to `admin-only` instead of `open` — secure by default
- **CLI wizard**: New "Coding Agent" setup question, policy choices reordered (Admin Only first)
- **WebUI wizard**: New "System Execution" select with YOLO mode + VPS warning
- **Dashboard**: Policy selects updated with `admin-only` option and clearer labels
- **Gift catalog rework**: `get-available-gifts` now supports pagination, sorting (price, resale count), search by title, and resale filter
- **Resale identifiers**: `buy-resale-gift` migrated from `odayId` to `slug`, `set-collectible-price` from `odayId` to `msgId`
- **Resale error handling**: `STARGIFT_RESELL_TOO_EARLY` parsed with human-readable wait time, `STARGIFT_INVALID` with guidance
- **Styled keyboard**: Native Layer 222 constructors for `KeyboardButtonStyle`, `KeyboardButtonCopy`, `KeyboardButtonCallback` — no more `(Api as any)` casts
- **WebUI dashboard**: Redesigned with provider switch, tools & plugins panels
- **WebUI config page**: Harmonized UX across all settings panels
- **Ston.fi DEX**: Migrated to SDK v2 with hardened SendMode and transaction locking

### Fixed

- **Typing indicator**: Persistent typing during agent processing with retry and dedup hardening
- **Auth flow**: Guard `SentCodePaymentRequired` type (Layer 222 narrowing) in both CLI and WebUI auth
- **send-gift**: Use `getInputEntity()` instead of `getEntity()` for correct InputPeer type

### Removed

- **Postinstall patch system**: `scripts/patch-gramjs.sh` and `scripts/postinstall.mjs` — no longer needed with Layer 222 fork

## [0.7.4] - 2026-02-25

### Added

- **Configurable keys overhaul**: Array type support (admin_ids, allow_from, group_allow_from), labels and option labels on all keys, new keys for Telegram rate limits, Deals params, Embedding model, Cocoon port, Agent base_url
- **ArrayInput component**: Tag-style input for managing array config values in the dashboard
- **Memory sources browser**: List indexed knowledge sources with entry counts, expand to view individual chunks with line ranges
- **Workspace image preview**: Serve raw images with correct MIME type, 5MB limit, SVG sandboxing
- **Tool RAG persistence**: RAG config (enabled, topK, alwaysInclude, skipUnlimitedProviders) now persists to YAML
- **Tasks bulk clean**: Clean tasks by terminal status (done, failed, cancelled) instead of just done
- **GramJS bot session persistence**: Save/load MTProto session string to avoid re-auth on restart

### Changed

- **Remove "pairing" DM policy**: Simplified to open/allowlist/disabled — pairing was unused
- Dashboard Config page reorganized with Telegram settings section, Cocoon port panel, extended Tool RAG controls
- Setup wizard flow reordered, wallet and modules steps cleaned up
- Dashboard and Config pages restructured for better UX
- Soul editor textarea fills available height

### Fixed

- Select dropdown renders via portal (z-index stacking fix)
- Model selection moved into Provider step (no longer separate Config step)
- Async log pollution during CLI setup suppressed
- Telegram commit notification extra blank lines removed
- owner_id auto-syncs to admin_ids on save

## [0.7.3] - 2026-02-24

### Added

- **Claude Code provider**: Auto-detect OAuth tokens from local Claude Code installation (~/.claude/.credentials.json on Linux/Windows, macOS Keychain) with intelligent caching and 401 retry
- **Reply-to context**: Inject quoted message context into LLM prompt when user replies to a message
- **Fragment auth**: Support Telegram anonymous numbers (+888) via Fragment.com verification
- **7 new Telegram tools** (66 → 73): transcribe-audio, get/delete-scheduled-messages, send-scheduled-now, get-collectible-info, get-admined-channels, set-personal-channel
- **Voice auto-transcription**: Automatic transcription of voice/audio messages in handler
- **Gated provider switch**: Dashboard provider change requires API key validation before applying
- **Shared model catalog**: 60+ models across 11 providers, extracted to `model-catalog.ts` (eliminates ~220 duplicated lines)

### Fixed

- **TEP-74 encoding**: Correct jetton transfer payload encoding and infrastructure robustness
- Replace deprecated `claude-3-5-haiku` with `claude-haiku-4-5`
- Seed phrase display in CLI setup
- Bump pi-ai 0.52 → 0.54, hono 4.11.9 → 4.12.2, ajv 8.17.1 → 8.18.0

## [0.7.2] - 2026-02-23

### Fixed

- **Plugins route**: WebUI now reflects runtime-loaded plugins instead of static config

## [0.7.1] - 2026-02-23

### Added

- **Agent Run/Stop control**: Separate agent lifecycle from WebUI — start/stop the agent at runtime without killing the server. New `AgentLifecycle` state machine (`stopped/starting/running/stopping`), REST endpoints (`POST /api/agent/start`, `/stop`, `GET /api/agent/status`), SSE endpoint (`GET /api/agent/events`) for real-time state push, `useAgentStatus` hook (SSE + polling fallback), and `AgentControl` sidebar component with confirmation dialog
- **MCP Streamable HTTP transport**: `StreamableHTTPClientTransport` as primary transport for URL-based MCP servers, with automatic fallback to `SSEClientTransport` on failure. `mcpServers` list is now a lazy function for live status. Resource cleanup (AbortController, sockets) on fallback. Improved error logging with stack traces

### Fixed

- **WebUI setup wizard**: Neutralize color accent overuse — selection states, warning cards, tag pills, step dots all moved to neutral white/grey palette; security notice collapsed into `<details>`; "Optional Integrations" renamed to "Optional API Keys"; bot token marked as "(recommended)"
- **Jetton send**: Wrap entire `sendJetton` flow in try/catch for consistent `PluginSDKError` propagation; remove `SendMode.IGNORE_ERRORS` (errors are no longer silently swallowed); fix `||` → `??` on jetton decimals (prevents `0` decimals being replaced by `9`)

## [0.7.0] - 2026-02-21

### Added

- **WebUI Setup Wizard**: 6-step guided onboarding flow (Welcome, Provider, Telegram, Config, Wallet, Connect) with shared Shell sidebar layout, React context state management, server-side validation mirror, and "Start Agent" button with seamless setup-to-dashboard transition
- **Local LLM Provider**: New "local" provider for OpenAI-compatible servers (Ollama, vLLM, LM Studio, llama.cpp) with auto-model discovery from `/models` endpoint, CLI `--base-url` option, and WebUI provider card
- `getEffectiveApiKey()` helper for consistent API key resolution across all LLM call sites
- ASCII banner for `teleton setup --ui` matching `teleton start`
- 86 setup route tests + 39 validation tests (898 total tests)

### Fixed

- **Security audit remediation (27 fixes)**: MCP env var blocklist, sendStory symlink-safe path validation (realpathSync), DB ATTACH/DETACH proxy for plugin isolation, BigInt float precision (string-based decimals), debounce clamp, SendMode.IGNORE_ERRORS removed, URL quote escaping, wallet JSON validation, pino redact, and more
- `fetchWithTimeout` (10s) + http/https scheme validation on local model discovery
- Model array capped to 500 entries to prevent unbounded growth
- Early exit when provider=local but `base_url` missing
- Non-interactive onboarding: relaxed `--api-key` for local/cocoon providers
- WebUI UX: CSS specificity fixes, bot token inline field, wallet address prominent display, TonAPI/Tavily as plain optional fields

## Note — 2026-02-21

Git history rewritten to fix commit attribution (email update from `tonresistor@github.com` to the account owner's actual email). All commit hashes changed; code, dates, and messages are identical. Tags re-pointed to new hashes. Force-pushed to origin. No code or functionality was affected.

## [0.6.0] - 2026-02-20

### Added

- **Cocoon Network** proxy-only LLM provider with XML tool injection
- **Moonshot** (Kimi K2.5 / K2 Thinking) LLM provider
- **Mistral** LLM provider
- **Pino structured logging** — migrated from console.\* across entire codebase
- **MCP client support** with CLI management commands (`teleton mcp add/remove/list`)
- **Plugin Marketplace** with secrets management and download functionality
- **WebUI**: Config + MCP pages, custom Select component, centralized CSS
- **WebUI**: accordion UI, dashboard settings
- **Tool RAG**, web tools, and admin enhancements

### Changed

- Type safety overhaul: reduced `as any` from 135 to 32 instances
- Setup wizard migrated to `@inquirer/prompts` with auto-resolve owner
- All dependencies upgraded to latest versions

### Fixed

- Data integrity and cleanup from full audit

## [0.5.2] - 2026-02-16

### Added

- Auto-install npm dependencies for plugins on load

### Fixed

- Robust local embedding model loading (ONNX cache dir fix for global installs)

### Removed

- Dead dependencies from package.json
- Obsolete TGAPI.md documentation file

## [0.5.1] - 2026-02-16

### Changed

- CI/CD pipelines for SDK, WebUI, and Docker builds

## [0.5.0] - 2026-02-16

### Added

- Data-bearing tool categories with strict DB row types
- Plugin event hooks: `onMessage` and `onCallbackQuery`
- WebUI: inline dropdown task details with overflow fix
- WebUI: auth system, dashboard, tool config, plugins page, and documentation pages
- Plugin SDK expansion to 53 methods

### Changed

- RAG rebalancing for improved search relevance
- Core hardening and open-source cleanup
- Plugin SDK extraction to standalone package

### Fixed

- Key caching, transaction reliability, debouncer, and market extraction

## [0.4.0] - 2026-02-14

### Added

- Plugin SDK with namespaced services (`sdk.ton`, `sdk.telegram`, `sdk.db`)
- DeDust prices and token-info tools
- `/task` admin command connected to scheduled task system
- Local embeddings with hybrid vector search (sqlite-vec + FTS5)
- Casino extracted as external plugin

### Changed

- DEX tools reorganized by provider with scope security enforcement
- Memory init deduplicated, using `isVectorSearchReady()`
- System prompts hardened with memory size management
- Crypto-safe `randomId` used across codebase

### Fixed

- sqlite-vec startup logs no longer print before ASCII banner
- ChatId validation prevents entity resolution crashes on display names
- `DELETE+INSERT` for vec0 tables (upsert is unsupported)
- Auto-migrate legacy plugin data from `memory.db` on first startup
- Plugin SDK hardened: escape hatch removed, timeouts and cleanup added
- Sender ID always included for unambiguous user identification

### Removed

- Built-in casino module (replaced by external plugin)

## [0.3.0] - 2026-02-13

### Added

- Local ONNX embeddings (`Xenova/all-MiniLM-L6-v2`)
- Hybrid vector + FTS5 search for RAG

### Fixed

- Docker image name corrected in README
- Guard against undefined model from `pi-ai getModel()`
- Bot messages ignored in DMs to prevent bot-to-bot loops

## [0.2.5] - 2026-02-12

### Added

- Per-group module permissions with `/modules` admin command
- Swap tools allowed in groups with module level display

### Fixed

- `/clear` command crashing on missing vec0 table
- Post-audit hardening: timeouts, seqno race, cached endpoints
- Bot token made mandatory when deals module is enabled

### Removed

- Unused `@tonkite/highload-wallet-v3` dependency

## [0.2.4] - 2026-02-10

### Fixed

- Memory database properly closed on shutdown
- Atomic deal state guards prevent race conditions

## [0.2.3] - 2026-02-10

### Fixed

- MarketPriceService crash on fresh installs

## [0.2.2] - 2026-02-10

### Fixed

- Peer cache used in `bridge.getMessages` for reliable entity resolution

## [0.2.1] - 2026-02-10

### Changed

- Tool registration decentralized into co-located `ToolEntry` arrays

### Fixed

- Cached peer entity used in get-history for reliable channel resolution
- Mention detection fallback and duplicate message guard

## [0.2.0] - 2026-02-10

### Changed

- Deals and market extracted into standalone modules
- Gemini schema sanitizer for Google provider compatibility
- Casino extracted into self-contained plugin module

### Removed

- Dead casino files (game-executor, validators)

## [0.1.21] - 2026-02-09

### Added

- Prompt injection defense and tool context scoping

### Fixed

- `clearHistory` order, cached endpoint, tasks index
- `install.sh` reads from `/dev/tty` and uses lowercase Docker image name

### Removed

- Jackpot system removed entirely

## [0.1.20] - 2026-02-09

### Added

- `getTonPrice()` caching with 30-second TTL
- Completed deals logged to business journal
- Transcript files older than 30 days cleaned up at startup

### Fixed

- Shallow copy returned from `getTonPrice` cache

## [0.1.19] - 2026-02-08

### Fixed

- Folder IDs start at 2 (IDs 0-1 reserved by Telegram)
- `GetDialogFilters` returning object instead of array
- `DialogFilter` title wrapped in `TextWithEntities` for GramJS layer 222+
- Atomic status preconditions added to deal verify-payment

## [0.1.18] - 2026-02-08

### Added

- Optimized runtime logs and TonAPI rate limiting

## [0.1.17] - 2026-02-08

### Added

- `/boot` admin command for agent bootstrap

### Fixed

- Deals and Market merged into single module option
- Imperative placeholders removed from MEMORY.md template

## [0.1.16] - 2026-02-08

### Fixed

- Agent empty response when `memory_write` is the only tool call
- @ston-fi bundled with all transitive deps via external blacklist

## [0.1.15] - 2026-02-08

### Fixed

- @ston-fi bundled with all transitive dependencies

## [0.1.10 - 0.1.14] - 2026-02-08

### Fixed

- Repeated @ston-fi bundling and dependency resolution fixes
- `postinstall` script removed to avoid preinstall blocker

## [0.1.9] - 2026-02-08

### Fixed

- @ston-fi/api bundled to avoid pnpm-only install blocker

## [0.1.8] - 2026-02-08

### Fixed

- `scripts/` directory copied in Dockerfile build stage

## [0.1.7] - 2026-02-08

### Fixed

- Docker build issues resolved

## [0.1.6] - 2026-02-08

### Added

- First public npm release with Docker support

### Fixed

- Docker build failing due to husky in production install
- Docker tags lowercased, release decoupled from Docker

## [0.1.4 and earlier] - 2026-02-08

### Added

- Initial release of Teleton Agent
- Autonomous Telegram AI agent with TON blockchain integration
- Multi-provider LLM support (Anthropic, OpenAI, Google, xAI, Groq, OpenRouter)
- Deals system with inline bot, payment verification, and auto-execution
- Styled inline buttons and custom emoji via MTProto layer 222 patch
- Interactive setup wizard with wallet safety and model selection
- Admin commands: `/model`, `/policy`, `/pause`, `/resume`, `/wallet`, `/stop`, `/loop`
- TonAPI key support for higher rate limits
- Professional distribution (npm, Docker, CI/CD)
- Pre-commit hooks and linting infrastructure

[Unreleased]: https://github.com/TONresistor/teleton-agent/compare/v0.12.2...HEAD
[0.12.2]: https://github.com/TONresistor/teleton-agent/compare/v0.12.1...v0.12.2
[0.11.5]: https://github.com/TONresistor/teleton-agent/compare/v0.11.4...v0.11.5
[0.11.4]: https://github.com/TONresistor/teleton-agent/compare/v0.11.3...v0.11.4
[0.11.3]: https://github.com/TONresistor/teleton-agent/compare/v0.11.2...v0.11.3
[0.11.2]: https://github.com/TONresistor/teleton-agent/compare/v0.11.1...v0.11.2
[0.11.1]: https://github.com/TONresistor/teleton-agent/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/TONresistor/teleton-agent/compare/v0.10.1...v0.11.0
[0.10.1]: https://github.com/TONresistor/teleton-agent/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/TONresistor/teleton-agent/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/TONresistor/teleton-agent/compare/v0.8.6...v0.9.0
[0.8.6]: https://github.com/TONresistor/teleton-agent/compare/v0.8.5...v0.8.6
[0.8.5]: https://github.com/TONresistor/teleton-agent/compare/v0.8.4...v0.8.5
[0.8.4]: https://github.com/TONresistor/teleton-agent/compare/v0.8.3...v0.8.4
[0.8.3]: https://github.com/TONresistor/teleton-agent/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/TONresistor/teleton-agent/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/TONresistor/teleton-agent/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/TONresistor/teleton-agent/compare/v0.7.5...v0.8.0
[0.7.5]: https://github.com/TONresistor/teleton-agent/compare/v0.7.4...v0.7.5
[0.7.4]: https://github.com/TONresistor/teleton-agent/compare/v0.7.3...v0.7.4
[0.7.3]: https://github.com/TONresistor/teleton-agent/compare/v0.7.2...v0.7.3
[0.7.2]: https://github.com/TONresistor/teleton-agent/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/TONresistor/teleton-agent/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/TONresistor/teleton-agent/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/TONresistor/teleton-agent/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/TONresistor/teleton-agent/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/TONresistor/teleton-agent/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/TONresistor/teleton-agent/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/TONresistor/teleton-agent/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/TONresistor/teleton-agent/compare/v0.2.5...v0.3.0
[0.2.5]: https://github.com/TONresistor/teleton-agent/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/TONresistor/teleton-agent/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/TONresistor/teleton-agent/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/TONresistor/teleton-agent/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/TONresistor/teleton-agent/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/TONresistor/teleton-agent/compare/v0.1.21...v0.2.0
[0.1.21]: https://github.com/TONresistor/teleton-agent/compare/v0.1.20...v0.1.21
[0.1.20]: https://github.com/TONresistor/teleton-agent/compare/v0.1.19...v0.1.20
[0.1.19]: https://github.com/TONresistor/teleton-agent/compare/v0.1.18...v0.1.19
[0.1.18]: https://github.com/TONresistor/teleton-agent/compare/v0.1.17...v0.1.18
[0.1.17]: https://github.com/TONresistor/teleton-agent/compare/v0.1.16...v0.1.17
[0.1.16]: https://github.com/TONresistor/teleton-agent/compare/v0.1.15...v0.1.16
[0.1.15]: https://github.com/TONresistor/teleton-agent/compare/v0.1.14...v0.1.15
[0.1.10 - 0.1.14]: https://github.com/TONresistor/teleton-agent/compare/v0.1.9...v0.1.14
[0.1.9]: https://github.com/TONresistor/teleton-agent/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/TONresistor/teleton-agent/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/TONresistor/teleton-agent/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/TONresistor/teleton-agent/releases/tag/v0.1.6
[0.1.4 and earlier]: https://github.com/TONresistor/teleton-agent/releases/tag/v0.1.6
