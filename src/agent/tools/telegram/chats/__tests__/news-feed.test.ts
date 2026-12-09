import { beforeEach, describe, expect, it, vi } from "vitest";
import { Api } from "telegram";
import { toLong } from "../../../../../utils/gramjs-bigint.js";
import { ToolRegistry } from "../../../registry.js";
import { registerAllTools } from "../../../register-all.js";
import type { ToolContext } from "../../../types.js";
import { telegramGetNewsFeedExecutor } from "../get-news-feed.js";
import { telegramSetChannelNewsExecutor } from "../set-channel-news.js";

const invoke = vi.fn();
const getEntity = vi.fn();
const context = {
  bridge: {
    getMode: () => "user",
    getClient: () => ({ getClient: () => ({ invoke, getEntity }) }),
  },
} as unknown as ToolContext;

function channel(id: number, username?: string, broadcast = true) {
  return new Api.Channel({
    id: toLong(id),
    accessHash: toLong(456),
    title: `Channel ${id}`,
    username,
    broadcast,
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
  });
}

function post(channelId: number, id: number, date: number) {
  return new Api.Message({
    id,
    peerId: new Api.PeerChannel({ channelId: toLong(channelId) }),
    date,
    message: `Post ${id}`,
  });
}

function feed(messages: Api.TypeMessage[]) {
  return new Api.feed.FeedMessages({
    messages,
    chats: [channel(123, "updates"), channel(456)],
    users: [],
  });
}

beforeEach(() => {
  invoke.mockReset();
  getEntity.mockReset();
});

describe("telegram_get_news_feed", () => {
  it("loads Added and returns chronological posts with channel links", async () => {
    invoke.mockResolvedValue(feed([post(123, 10, 100), post(456, 5, 120)]));

    const result = await telegramGetNewsFeedExecutor({ limit: 2 }, context);

    expect(invoke).toHaveBeenCalledOnce();
    const [request] = invoke.mock.calls[0];
    expect(request).toBeInstanceOf(Api.feed.GetFeed);
    expect(request).toMatchObject({ filterId: 0, addOffset: 0, limit: 2, hash: toLong(0) });
    expect(result).toMatchObject({
      success: true,
      data: {
        posts: [
          { messageId: 5, channelTitle: "Channel 456", link: "https://t.me/c/456/5" },
          { messageId: 10, text: "Post 10", link: "https://t.me/updates/10" },
        ],
        nextCursor: { date: 100, channelId: "123", messageId: 10 },
      },
    });
  });

  it("paginates by date, channel and message while excluding a repeated boundary", async () => {
    const cursor = { date: 100, channelId: "456", messageId: 10 };
    invoke.mockResolvedValue(feed([post(456, 10, 100), post(123, 10, 100), post(456, 9, 100)]));

    const result = await telegramGetNewsFeedExecutor({ cursor }, context);

    const [request] = invoke.mock.calls[0];
    expect(request.offsetPosition).toBeInstanceOf(Api.FeedPosition);
    expect(request.offsetPosition).toMatchObject({
      date: 100,
      id: 10,
      peer: { channelId: toLong(456) },
    });
    expect(result.data).toMatchObject({
      count: 2,
      posts: [
        { messageId: 9, link: "https://t.me/c/456/9" },
        { messageId: 10, link: "https://t.me/updates/10" },
      ],
      nextCursor: { date: 100, channelId: "123", messageId: 10 },
    });
  });

  it("ends pagination when Telegram only returns the boundary", async () => {
    invoke.mockResolvedValue(feed([post(123, 10, 100)]));

    const result = await telegramGetNewsFeedExecutor(
      { cursor: { date: 100, channelId: "123", messageId: 10 } },
      context
    );

    expect(result.data).toEqual({ posts: [], count: 0, nextCursor: null });
  });

  it("returns For You recommendations in Telegram's order without a cursor", async () => {
    invoke.mockResolvedValue(
      new Api.feed.ForYouFeed({
        items: [
          new Api.FeedItemMessage({ message: post(123, 10, 100) }),
          new Api.FeedItemInterestCategories(),
          new Api.FeedItemMessageGroup({ messages: [post(456, 5, 120), post(456, 4, 115)] }),
        ],
        chats: [channel(123, "updates"), channel(456)],
        users: [],
      })
    );

    const result = await telegramGetNewsFeedExecutor({ feed: "for_you", limit: 3 }, context);

    expect(invoke).toHaveBeenCalledOnce();
    const [request] = invoke.mock.calls[0];
    expect(request).toBeInstanceOf(Api.feed.GetForYou);
    expect(request).toMatchObject({ limit: 3 });
    expect(result).toMatchObject({
      success: true,
      data: {
        posts: [
          { messageId: 10, link: "https://t.me/updates/10" },
          { messageId: 5, link: "https://t.me/c/456/5" },
          { messageId: 4, link: "https://t.me/c/456/4" },
        ],
        count: 3,
        nextCursor: null,
      },
    });
  });

  it("rejects an Added cursor in For You mode", async () => {
    const result = await telegramGetNewsFeedExecutor(
      {
        feed: "for_you",
        cursor: { date: 100, channelId: "123", messageId: 10 },
      },
      context
    );

    expect(result).toMatchObject({ success: false, error: expect.stringContaining("no cursor") });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("passes the trimmed search query to Telegram in For You mode", async () => {
    invoke.mockResolvedValue(new Api.feed.ForYouFeed({ items: [], chats: [], users: [] }));

    const result = await telegramGetNewsFeedExecutor(
      { feed: "for_you", query: "  TON  ", limit: 3 },
      context
    );

    const [request] = invoke.mock.calls[0];
    expect(request).toBeInstanceOf(Api.feed.GetForYou);
    expect(request).toMatchObject({ limit: 3, query: "TON" });
    expect(result).toMatchObject({
      success: true,
      data: { posts: [], count: 0, nextCursor: null },
    });
  });

  it("rejects a search query in the default Added feed before calling Telegram", async () => {
    const result = await telegramGetNewsFeedExecutor({ query: "TON" }, context);

    expect(result).toMatchObject({
      success: false,
      error: 'Use feed="for_you" to search with query.',
    });
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("telegram_set_channel_news", () => {
  it.each([true, false])("sends the News setting %s", async (enabled) => {
    const entity = channel(123, "updates");
    getEntity.mockResolvedValue(entity);
    invoke.mockResolvedValue(new Api.UpdatesTooLong());

    const result = await telegramSetChannelNewsExecutor({ channel: "@updates", enabled }, context);

    expect(getEntity).toHaveBeenCalledWith("@updates");
    expect(invoke).toHaveBeenCalledOnce();
    const [request] = invoke.mock.calls[0];
    expect(request).toBeInstanceOf(Api.channels.EditChannelNews);
    expect(request).toMatchObject({ channel: entity, news: enabled });
    expect(result).toMatchObject({ success: true, data: { inNews: enabled } });
  });

  it("rejects groups before changing the feed", async () => {
    getEntity.mockResolvedValue(channel(123, "group", false));

    const result = await telegramSetChannelNewsExecutor(
      { channel: "@group", enabled: true },
      context
    );

    expect(result.success).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });
});

it("lets user-mode admins read News in DMs and groups", () => {
  for (const mode of ["user", "bot"] as const) {
    const registry = new ToolRegistry(mode);
    registerAllTools(registry);

    for (const [isGroup, isAdmin] of [
      [false, true],
      [true, true],
      [false, false],
      [true, false],
    ]) {
      const tools = registry.getForContext(isGroup, null, "123", isAdmin, 456);
      const names = tools.map((tool) => tool.name);
      const canReadNews = mode === "user" && isAdmin;
      expect(names.includes("telegram_get_news_feed")).toBe(canReadNews);
      expect(names.includes("telegram_set_channel_news")).toBe(canReadNews && !isGroup);
    }
  }
});
