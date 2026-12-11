import { Type } from "@sinclair/typebox";
import { Api } from "telegram";
import type { Tool, ToolExecutor, ToolResult } from "../../types.js";
import { getErrorMessage } from "../../../../utils/errors.js";
import { createLogger } from "../../../../utils/logger.js";
import { getClient } from "../../../../sdk/telegram-utils.js";
import { isUserBridge } from "../../../../telegram/bridge-guards.js";
import { resolveTelegramMessageText } from "../../../../telegram/rich-message.js";

const log = createLogger("Tools");

/**
 * Parameters for telegram_get_history tool
 */
interface GetHistoryParams {
  chatId: string;
  limit?: number;
  offsetId?: number;
}

/**
 * Tool definition for getting chat history
 */
export const telegramGetHistoryTool: Tool = {
  name: "telegram_get_history",
  description:
    "Read message history from one specific Telegram chat, group, or channel by its ID or @username. Returns sender, text, and timestamp. Defaults to 50 messages; use limit (max 100) and offsetId to paginate.",
  category: "data-bearing",
  parameters: Type.Object({
    chatId: Type.String({
      description: "Numeric chat ID (e.g. '123456789') or @username. Never use display names.",
    }),
    limit: Type.Optional(
      Type.Number({
        description:
          "Maximum number of messages to retrieve (default: 50, max recommended: 100 for performance)",
        minimum: 1,
        maximum: 100,
      })
    ),
    offsetId: Type.Optional(
      Type.Number({
        description:
          "Message ID to start from (for pagination). Messages older than this ID will be retrieved.",
      })
    ),
  }),
};

/**
 * Executor for telegram_get_history tool
 */
export const telegramGetHistoryExecutor: ToolExecutor<GetHistoryParams> = async (
  params,
  context
): Promise<ToolResult> => {
  try {
    const { chatId, limit = 50, offsetId } = params;

    const isNumeric = /^-?\d+$/.test(chatId);
    const isUsername = chatId.startsWith("@");
    if (!isNumeric && !isUsername) {
      return {
        success: false,
        error: `"${chatId}" looks like a display name. Use a numeric chat ID or @username. Call telegram_get_dialogs to find chat IDs.`,
      };
    }

    // Get underlying GramJS client
    const gramJsClient = getClient(context.bridge);

    // Use cached peer if available, fall back to raw chatId string
    const entity = isUserBridge(context.bridge) ? context.bridge.getPeer(chatId) || chatId : chatId;

    // Fetch messages using GramJS getMessages
    const messages = await gramJsClient.getMessages(entity, {
      limit,
      offsetId,
    });

    // Parse and format messages
    const formattedMessages = await Promise.all(
      messages.map(async (msg: Api.Message) => ({
        id: msg.id,
        text: await resolveTelegramMessageText(gramJsClient, msg, entity),
        senderId: msg.senderId?.toString() || null,
        senderName: msg.sender
          ? msg.sender instanceof Api.User
            ? msg.sender.firstName || msg.sender.username || null
            : null
          : null,
        timestamp: msg.date,
        isOutgoing: msg.out || false,
      }))
    );

    return {
      success: true,
      data: {
        messages: formattedMessages,
        count: formattedMessages.length,
        chatId,
      },
    };
  } catch (error) {
    log.error({ err: error }, "Error getting Telegram history");
    return {
      success: false,
      error: getErrorMessage(error),
    };
  }
};
