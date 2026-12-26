import type { Api } from "telegram";
import type {
  PluginLogger,
  ChatInfo,
  UserInfo,
  ResolvedPeer,
  Dialog,
  SimpleMessage,
} from "@teleton-agent/sdk";
import { PluginSDKError } from "@teleton-agent/sdk";
import { toLong } from "../utils/gramjs-bigint.js";
import { resolveTelegramMessageText } from "../telegram/rich-message.js";
import { getApi, toSimpleMessageWithText } from "./telegram-utils.js";
import { boundedLimit } from "./validation.js";
import type { createTelegramRuntime } from "./telegram/runtime.js";

export function createTelegramChats(
  runtime: ReturnType<typeof createTelegramRuntime>,
  log: PluginLogger
) {
  const { requireBridge, requireUserMode, getClient, userOp } = runtime;
  return {
    // ─── Chat & Users ─────────────────────────────────────────

    async getChatInfo(chatId: string): Promise<ChatInfo | null> {
      requireUserMode("getChatInfo");
      requireBridge();
      try {
        const client = getClient();
        const Api = await getApi();

        let entity;
        try {
          entity = await client.getEntity(chatId);
        } catch {
          return null;
        }

        const isChannel = entity.className === "Channel" || entity.className === "ChannelForbidden";
        const isChat = entity.className === "Chat" || entity.className === "ChatForbidden";
        const isUser = entity.className === "User";

        if (isUser) {
          const user = entity as Api.User;
          return {
            id: user.id?.toString() || chatId,
            title: [user.firstName, user.lastName].filter(Boolean).join(" ") || "Unknown",
            type: "private",
            username: user.username || undefined,
          };
        }

        if (isChannel) {
          const channel = entity as Api.Channel;
          let description: string | undefined;
          let membersCount: number | undefined;

          try {
            const fullChannel = await client.invoke(new Api.channels.GetFullChannel({ channel }));
            const fullChat = fullChannel.fullChat as Api.ChannelFull;
            description = fullChat.about || undefined;
            membersCount = fullChat.participantsCount ?? undefined;
          } catch {
            // May lack permissions
          }

          const type = channel.megagroup ? "supergroup" : channel.broadcast ? "channel" : "group";
          return {
            id: channel.id?.toString() || chatId,
            title: channel.title || "Unknown",
            type: type as ChatInfo["type"],
            username: channel.username || undefined,
            description,
            membersCount,
          };
        }

        if (isChat) {
          const chat = entity as Api.Chat;
          let description: string | undefined;

          try {
            const fullChatResult = await client.invoke(
              new Api.messages.GetFullChat({ chatId: chat.id })
            );
            const fullChat = fullChatResult.fullChat as Api.ChatFull;
            description = fullChat.about || undefined;
          } catch {
            // May lack permissions
          }

          return {
            id: chat.id?.toString() || chatId,
            title: chat.title || "Unknown",
            type: "group",
            description,
            membersCount: chat.participantsCount ?? undefined,
          };
        }

        return null;
      } catch (error) {
        if (error instanceof PluginSDKError) throw error;
        log.error("telegram.getChatInfo() failed:", error);
        return null;
      }
    },

    async getUserInfo(userId: number | string): Promise<UserInfo | null> {
      return userOp("getUserInfo", "get user info", async ({ client }) => {
        let entity;
        try {
          const id = typeof userId === "string" ? userId.replace("@", "") : userId.toString();
          entity = await client.getEntity(id);
        } catch {
          return null;
        }

        if (entity.className !== "User") return null;

        const user = entity as Api.User;
        return {
          id: Number(user.id),
          firstName: user.firstName || "",
          lastName: user.lastName || undefined,
          username: user.username || undefined,
          isBot: user.bot || false,
        };
      });
    },

    async resolveUsername(username: string): Promise<ResolvedPeer | null> {
      return userOp("resolveUsername", "resolve username", async ({ client, Api }) => {
        const cleanUsername = username.replace("@", "").toLowerCase();
        if (!cleanUsername) return null;

        let result;
        try {
          result = await client.invoke(
            new Api.contacts.ResolveUsername({ username: cleanUsername })
          );
        } catch (innerError: unknown) {
          const tgErr = innerError as { message?: string; errorMessage?: string };
          if (
            tgErr.message?.includes("USERNAME_NOT_OCCUPIED") ||
            tgErr.errorMessage === "USERNAME_NOT_OCCUPIED"
          ) {
            return null;
          }
          throw innerError;
        }

        if (result.users && result.users.length > 0) {
          const user = result.users[0];
          if (user instanceof Api.User) {
            return {
              id: Number(user.id),
              type: "user",
              username: user.username || undefined,
              title: user.firstName || undefined,
            };
          }
        }

        if (result.chats && result.chats.length > 0) {
          const chat = result.chats[0];
          const type = chat.className === "Channel" ? "channel" : "chat";
          return {
            id: Number(chat.id),
            type,
            username: chat instanceof Api.Channel ? chat.username || undefined : undefined,
            title:
              chat instanceof Api.Channel || chat instanceof Api.Chat
                ? chat.title || undefined
                : undefined,
          };
        }

        return null;
      });
    },

    async getParticipants(chatId: string, limit?: number): Promise<UserInfo[]> {
      requireUserMode("getParticipants");
      requireBridge();
      const bounded = boundedLimit(limit, 100, 200);
      try {
        const client = getClient();
        const Api = await getApi();

        const entity = await client.getEntity(chatId);

        const result = await client.invoke(
          new Api.channels.GetParticipants({
            channel: entity,
            filter: new Api.ChannelParticipantsRecent(),
            offset: 0,
            limit: bounded,
            hash: toLong(0),
          })
        );

        const resultData = result as Api.channels.ChannelParticipants;
        const participantMap = new Map<string, Api.TypeChannelParticipant>();
        for (const p of resultData.participants || []) {
          if ("userId" in p) participantMap.set(p.userId?.toString(), p);
        }
        return (resultData.users || []).map((user) => {
          const u = user as Api.User;
          const p = participantMap.get(u.id?.toString());
          return {
            id: Number(u.id),
            firstName: u.firstName || "",
            lastName: u.lastName || undefined,
            username: u.username || undefined,
            isBot: u.bot || false,
            rank: (p && "rank" in p && p.rank) || null,
          };
        });
      } catch (error) {
        if (error instanceof PluginSDKError) throw error;
        log.error("telegram.getParticipants() failed:", error);
        return [];
      }
    },

    // ─── Chat ───────────────────────────────────────────────────

    async getDialogs(limit?: number): Promise<Dialog[]> {
      requireUserMode("getDialogs");
      requireBridge();
      const bounded = boundedLimit(limit, 50, 100);
      try {
        const client = getClient();
        const dialogs = await client.getDialogs({ limit: bounded });

        return Promise.all(
          dialogs.map(async (dialog) => ({
            id: dialog.id?.toString() || null,
            title: dialog.title || "Unknown",
            type: (dialog.isChannel
              ? "channel"
              : dialog.isGroup
                ? "group"
                : "dm") as Dialog["type"],
            unreadCount: dialog.unreadCount || 0,
            unreadMentionsCount: dialog.unreadMentionsCount || 0,
            isPinned: dialog.pinned || false,
            isArchived: dialog.archived || false,
            lastMessageDate: dialog.date || null,
            lastMessage: dialog.message
              ? (await resolveTelegramMessageText(client, dialog.message)).substring(0, 100) || null
              : null,
          }))
        );
      } catch (error) {
        if (error instanceof PluginSDKError) throw error;
        log.error("telegram.getDialogs() failed:", error);
        return [];
      }
    },

    async getHistory(chatId: string, limit?: number): Promise<SimpleMessage[]> {
      requireUserMode("getHistory");
      requireBridge();
      const bounded = boundedLimit(limit, 50, 100);
      try {
        const client = getClient();
        const messages = await client.getMessages(chatId, {
          limit: bounded,
        });

        return Promise.all(
          messages.map(async (message) => {
            const text = await resolveTelegramMessageText(client, message, chatId);
            return toSimpleMessageWithText(message, text);
          })
        );
      } catch (error) {
        if (error instanceof PluginSDKError) throw error;
        log.error("telegram.getHistory() failed:", error);
        return [];
      }
    },
  };
}
