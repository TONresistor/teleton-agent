/**
 * @teleton-agent/sdk — Plugin SDK for Teleton Agent
 *
 * Provides TypeScript types and utilities for building
 * Teleton Agent plugins with full autocompletion and type safety.
 *
 * @example
 * ```typescript
 * import type { PluginSDK, SimpleToolDef, PluginManifest } from "@teleton-agent/sdk";
 * import { PluginSDKError } from "@teleton-agent/sdk";
 *
 * export const manifest: PluginManifest = {
 *   name: "my-plugin",
 *   version: "1.0.0",
 * };
 *
 * export const tools = (sdk: PluginSDK): SimpleToolDef[] => [
 *   {
 *     name: "my_tool",
 *     description: "Does something useful",
 *     execute: async (params, context) => {
 *       const balance = await sdk.ton.getBalance();
 *       return { success: true, data: balance };
 *     },
 *   },
 * ];
 * ```
 *
 * @packageDocumentation
 */

import packageJson from "../package.json" with { type: "json" };

// ─── Types ───────────────────────────────────────────────────────

export type {
  // Root SDK
  PluginSDK,
  // TON
  TonSDK,
  TonBalance,
  TonPrice,
  TonSendResult,
  TonTransaction,
  TransactionType,
  JettonBalance,
  JettonInfo,
  JettonSendResult,
  SignedTransfer,
  TonMessage,
  TonSendOptions,
  TonTransferResult,
  HighloadWalletInfo,
  HighloadBatchResult,
  HighloadSDK,
  GetMethodResult,
  TonSender,
  NftItem,
  // TON Analytics
  JettonPrice,
  JettonHolder,
  JettonHistory,
  // DEX
  DexSDK,
  DexQuoteParams,
  DexQuoteResult,
  DexSingleQuote,
  DexSwapParams,
  DexSwapResult,
  // DNS
  DnsSDK,
  DnsCheckResult,
  DnsAuction,
  DnsAuctionResult,
  DnsBidResult,
  DnsResolveResult,
  // Payment
  SDKVerifyPaymentParams,
  SDKPaymentVerification,
  // Telegram
  TelegramSDK,
  SendMessageOptions,
  EditMessageOptions,
  DiceResult,
  TelegramUser,
  SimpleMessage,
  ChatInfo,
  UserInfo,
  ResolvedPeer,
  MediaSendOptions,
  PollOptions,
  StarGift,
  ReceivedGift,
  InlineBotResult,
  StartContext,
  // Telegram Extensions
  Dialog,
  StarsTransaction,
  TransferResult,
  CollectibleInfo,
  UniqueGift,
  GiftValue,
  GiftOfferOptions,
  // Logger
  PluginLogger,
  // Secrets
  SecretsSDK,
  SecretDeclaration,
  // Storage
  StorageSDK,
  StorageReadOnlyResult,
  // Plugin definitions
  SimpleToolDef,
  PluginManifest,
  PluginHookDeclaration,
  PluginToolContext,
  ToolResult,
  ToolScope,
  ToolMode,
  ToolCategory,
  // Plugin event hooks
  PluginMessageEvent,
  PluginCallbackEvent,
  // Bot SDK
  ButtonStyle,
  ButtonDef,
  InlineResultContent,
  InlineResult,
  InlineQueryContext,
  CallbackContext,
  ChosenResultContext,
  BotManifest,
  BotKeyboard,
  BotSDK,
  // Hook types
  HookName,
  HookHandlerMap,
  BeforeToolCallEvent,
  AfterToolCallEvent,
  BeforePromptBuildEvent,
  SessionStartEvent,
  SessionEndEvent,
  // New hook types (v1.1)
  MessageReceiveEvent,
  ResponseBeforeEvent,
  ResponseAfterEvent,
  ResponseErrorEvent,
  ToolErrorEvent,
  PromptAfterEvent,
  AgentStartEvent,
  AgentStopEvent,
} from "./types.js";

export { PLUGIN_HOOK_NAMES, TOOL_SCOPES, TOOL_MODES, TOOL_CATEGORIES } from "./types.js";

// ─── Errors ──────────────────────────────────────────────────────

export { PluginSDKError, type SDKErrorCode } from "./errors.js";

// ─── Constants ───────────────────────────────────────────────────

/** Current SDK version (semver) */
export const SDK_VERSION = packageJson.version;
