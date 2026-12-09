import { Type, type Static } from "@sinclair/typebox";
import { Api } from "telegram";
import { getPeerId } from "telegram/Utils.js";
import { getClient } from "../../../../sdk/telegram-utils.js";
import { resolveTelegramMessageText } from "../../../../telegram/rich-message.js";
import { getErrorMessage } from "../../../../utils/errors.js";
import { toLong } from "../../../../utils/gramjs-bigint.js";
import type { Tool, ToolExecutor } from "../../types.js";

const cursorSchema = Type.Object(
  {
    date: Type.Integer({ minimum: 0, maximum: 2_147_483_647 }),
    channelId: Type.String({ pattern: "^[1-9][0-9]{0,18}$" }),
    messageId: Type.Integer({ minimum: 1, maximum: 2_147_483_647 }),
  },
  { description: "For Added only. Pass nextCursor from the previous page to fetch older posts." }
);

const parameters = Type.Object({
  feed: Type.Optional(
    Type.Union([Type.Literal("added"), Type.Literal("for_you")], {
      default: "added",
      description: "Added reads selected channels. For You reads Telegram's recommendations.",
    })
  ),
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 50,
      default: 20,
      description: "Number of feed items to request.",
    })
  ),
  cursor: Type.Optional(cursorSchema),
  query: Type.Optional(Type.String({ description: "Search text for the For You feed only." })),
});

type FeedCursor = Static<typeof cursorSchema>;

function compareFeedPositions(left: FeedCursor, right: FeedCursor): number {
  return (
    left.date - right.date ||
    (left.channelId === right.channelId
      ? left.messageId - right.messageId
      : BigInt(left.channelId) < BigInt(right.channelId)
        ? -1
        : 1)
  );
}

export const telegramGetNewsFeedTool: Tool = {
  name: "telegram_get_news_feed",
  description:
    "Read or summarize Telegram News (fil Telegram, fil d’actualité) with source links. Defaults to Added, the account's selected channels. Choose For You to read Telegram's recommendations or search them by query.",
  category: "data-bearing",
  parameters,
};

export const telegramGetNewsFeedExecutor: ToolExecutor<Static<typeof parameters>> = async (
  { feed = "added", limit = 20, cursor, query },
  context
) => {
  try {
    const searchQuery = query?.trim() || undefined;
    if (feed === "added" && searchQuery) {
      return { success: false, error: 'Use feed="for_you" to search with query.' };
    }
    if (feed === "for_you" && cursor) {
      return { success: false, error: "For You takes no cursor. Request a new batch without one." };
    }
    if (cursor && BigInt(cursor.channelId) > 9_223_372_036_854_775_807n) {
      return {
        success: false,
        error: "Invalid feed cursor. Use nextCursor from the previous page.",
      };
    }

    const client = getClient(context.bridge);
    const response =
      feed === "for_you"
        ? await client.invoke(new Api.feed.GetForYou({ limit, query: searchQuery }))
        : await client.invoke(
            new Api.feed.GetFeed({
              filterId: 0,
              addOffset: 0,
              limit,
              hash: toLong(0),
              offsetPosition: cursor
                ? new Api.FeedPosition({
                    date: cursor.date,
                    peer: new Api.PeerChannel({ channelId: toLong(cursor.channelId) }),
                    id: cursor.messageId,
                  })
                : undefined,
            })
          );

    if (response instanceof Api.feed.FeedMessagesNotModified) {
      return { success: true, data: { posts: [], count: 0, nextCursor: null } };
    }

    const channels = new Map(
      response.chats
        .filter(
          (chat): chat is Api.Channel | Api.ChannelForbidden =>
            chat instanceof Api.Channel || chat instanceof Api.ChannelForbidden
        )
        .map((chat) => [chat.id.toString(), chat])
    );

    const messages =
      response instanceof Api.feed.ForYouFeed
        ? response.items.flatMap((item) => {
            if (item instanceof Api.FeedItemMessage) return [item.message];
            if (item instanceof Api.FeedItemMessageGroup) return item.messages;
            return [];
          })
        : response.messages;

    const page = messages.flatMap((message) => {
      if (!(message instanceof Api.Message) || !(message.peerId instanceof Api.PeerChannel)) {
        return [];
      }
      const position = {
        date: message.date,
        channelId: message.peerId.channelId.toString(),
        messageId: message.id,
      };
      if (cursor && compareFeedPositions(position, cursor) >= 0) return [];
      return [{ message, position }];
    });
    if (feed === "added") page.sort((a, b) => compareFeedPositions(b.position, a.position));

    const posts = await Promise.all(
      page.map(async ({ message, position }) => {
        const channel = channels.get(position.channelId);
        const username = channel instanceof Api.Channel ? channel.username : undefined;
        const path = username ?? `c/${position.channelId}`;

        return {
          messageId: message.id,
          chatId: getPeerId(message.peerId),
          channelTitle: channel?.title ?? null,
          date: new Date(message.date * 1000).toISOString(),
          text: await resolveTelegramMessageText(client, message, channel),
          link: `https://t.me/${path}/${message.id}`,
        };
      })
    );

    return {
      success: true,
      data: {
        posts,
        count: posts.length,
        nextCursor: feed === "added" ? (page.at(-1)?.position ?? null) : null,
      },
    };
  } catch (error) {
    return { success: false, error: getErrorMessage(error) };
  }
};
