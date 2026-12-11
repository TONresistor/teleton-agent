import { Type } from "@sinclair/typebox";
import { Api } from "telegram";
import type { Tool, ToolExecutor, ToolResult } from "../../types.js";
import { getErrorMessage } from "../../../../utils/errors.js";
import { createLogger } from "../../../../utils/logger.js";
import { getClient } from "../../../../sdk/telegram-utils.js";

const log = createLogger("Tools");

function extractInviteHash(input: string): string | null {
  const patterns = [
    /t\.me\/\+([A-Za-z0-9_-]+)/,
    /t\.me\/joinchat\/([A-Za-z0-9_-]+)/,
    /tg:\/\/join\?invite=([A-Za-z0-9_-]+)/,
  ];
  for (const pattern of patterns) {
    const match = input.match(pattern);
    if (match) return match[1];
  }
  return null;
}

interface JoinChannelParams {
  channel: string;
  forNews?: boolean;
}

const UNSUPPORTED_GUARD_BOT_ERROR =
  "This channel requires an interactive guard bot, which Teleton does not support. The channel was not joined.";

function unwrapJoinUpdates(result: Api.messages.TypeChatInviteJoinResult): Api.TypeUpdates | null {
  return result instanceof Api.messages.ChatInviteJoinResultOk ? result.updates : null;
}

/**
 * Tool definition for joining a Telegram channel or group
 */
export const telegramJoinChannelTool: Tool = {
  name: "telegram_join_channel",
  description: "Join a channel or group, or add a broadcast channel to the Telegram News feed.",
  parameters: Type.Object({
    channel: Type.String({
      description:
        "Channel username (with or without @), numeric channel ID, or invite link. Examples: '@mychannel', 'mychannel', '-1001234567890', 'https://t.me/+AbCdEf123'",
    }),
    forNews: Type.Optional(
      Type.Boolean({
        description:
          "Add a broadcast channel to News (Added) by username or channel ID. Defaults to false for a regular join. Private invite links are unsupported in News mode.",
      })
    ),
  }),
};

/**
 * Executor for telegram_join_channel tool
 */
export const telegramJoinChannelExecutor: ToolExecutor<JoinChannelParams> = async (
  params,
  context
): Promise<ToolResult> => {
  const { channel, forNews = false } = params;
  try {
    // Try invite link first if the input looks like one
    const inviteHash = extractInviteHash(channel);
    if (inviteHash && forNews) {
      return {
        success: false,
        error:
          "To add a channel to News, use its username or channel ID instead of an invite link.",
      };
    }

    const gramJsClient = getClient(context.bridge);

    if (inviteHash) {
      // Check the invite before importing
      const checkResult = await gramJsClient.invoke(
        new Api.messages.CheckChatInvite({ hash: inviteHash })
      );

      if (checkResult instanceof Api.ChatInviteAlready) {
        const chat = checkResult.chat;
        const chatTitle =
          chat instanceof Api.Channel || chat instanceof Api.Chat ? chat.title : channel;
        return {
          success: true,
          data: {
            channel: channel,
            channelId: chat.id?.toString() || null,
            channelTitle: chatTitle,
            message: `Already a member of ${chatTitle}`,
          },
        };
      }

      const joinResult = await gramJsClient.invoke(
        new Api.messages.ImportChatInvite({ hash: inviteHash })
      );
      const updates = unwrapJoinUpdates(joinResult);

      if (!updates) {
        return {
          success: false,
          error: UNSUPPORTED_GUARD_BOT_ERROR,
        };
      }

      // Extract chat info from updates
      const chats =
        updates instanceof Api.Updates || updates instanceof Api.UpdatesCombined
          ? updates.chats
          : [];
      const joinedChat = chats[0];
      const chatTitle =
        joinedChat instanceof Api.Channel || joinedChat instanceof Api.Chat
          ? joinedChat.title
          : channel;
      const chatId = joinedChat?.id?.toString() || null;

      return {
        success: true,
        data: {
          channel: channel,
          channelId: chatId,
          channelTitle: chatTitle,
          message: `Successfully joined ${chatTitle}`,
        },
      };
    }

    // Resolve the channel entity (handles both usernames and IDs)
    let channelEntity;
    try {
      channelEntity = await gramJsClient.getEntity(channel);
    } catch {
      // GramJS VALID_USERNAME_RE rejects usernames <5 chars (collectible/Fragment usernames).
      // Bypass getEntity and call ResolveUsername directly.
      const clean = channel.replace(/^@/, "");
      try {
        const resolved = await gramJsClient.invoke(
          new Api.contacts.ResolveUsername({ username: clean })
        );
        channelEntity = resolved.chats[0] || resolved.users[0];
      } catch {
        // Genuinely not found
      }
      if (!channelEntity) {
        return {
          success: false,
          error: `Could not find channel "${channel}". Make sure it's a public channel or you have access to it.`,
        };
      }
    }

    if (forNews && !(channelEntity instanceof Api.Channel && channelEntity.broadcast)) {
      return { success: false, error: "Only broadcast channels can be added to News." };
    }

    const joinResult = await gramJsClient.invoke(
      new Api.channels.JoinChannel({
        channel: channelEntity,
        forNews: forNews || undefined,
      })
    );

    if (!unwrapJoinUpdates(joinResult)) {
      return {
        success: false,
        error: UNSUPPORTED_GUARD_BOT_ERROR,
      };
    }

    const channelTitle =
      channelEntity instanceof Api.Channel
        ? channelEntity.title
        : channelEntity instanceof Api.User
          ? channelEntity.username
          : channel;
    const channelId = channelEntity.id?.toString() || null;

    return {
      success: true,
      data: {
        channel: channel,
        channelId: channelId,
        channelTitle: channelTitle,
        message: forNews ? `Added ${channelTitle} to News` : `Successfully joined ${channelTitle}`,
      },
    };
  } catch (error) {
    log.error({ err: error }, "Error joining Telegram channel");

    if (error instanceof Error) {
      if (error.message.includes("USER_ALREADY_PARTICIPANT")) {
        if (forNews) {
          return {
            success: false,
            error:
              "Already a member of this channel. Telegram did not confirm the addition to News.",
          };
        }
        return {
          success: true,
          data: {
            channel: params.channel,
            message: `Already a member of ${params.channel}`,
          },
        };
      }
      if (error.message.includes("INVITE_HASH_INVALID")) {
        return {
          success: false,
          error: "Invalid invite link. The link may be malformed or revoked.",
        };
      }
      if (error.message.includes("INVITE_HASH_EXPIRED")) {
        return {
          success: false,
          error: "This invite link has expired.",
        };
      }
      if (error.message.includes("INVITE_REQUEST_SENT")) {
        return {
          success: true,
          data: {
            channel: params.channel,
            message: "Join request sent. Waiting for admin approval.",
          },
        };
      }
      if (error.message.includes("CHANNELS_TOO_MUCH")) {
        return {
          success: false,
          error: "You've joined too many channels. Leave some before joining new ones.",
        };
      }
    }

    return {
      success: false,
      error: getErrorMessage(error),
    };
  }
};
