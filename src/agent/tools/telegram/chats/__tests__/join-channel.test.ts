import { beforeEach, describe, expect, it, vi } from "vitest";
import { Api } from "telegram";
import type { ToolContext } from "../../../types.js";
import { toLong } from "../../../../../utils/gramjs-bigint.js";
import { telegramJoinChannelExecutor } from "../join-channel.js";

const invoke = vi.fn();
const getEntity = vi.fn();

const context = {
  bridge: {
    getMode: () => "user",
    getClient: () => ({
      getClient: () => ({ invoke, getEntity }),
    }),
  },
  chatId: "123",
  senderId: 456,
  isGroup: false,
} as unknown as ToolContext;

function channel(broadcast = true): Api.Channel {
  return new Api.Channel({
    id: toLong(123),
    accessHash: toLong(456),
    title: "Test Channel",
    username: "test_channel",
    broadcast,
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
  });
}

function joinOk(chats: Api.TypeChat[] = []): Api.messages.ChatInviteJoinResultOk {
  return new Api.messages.ChatInviteJoinResultOk({
    updates: new Api.Updates({
      updates: [],
      users: [],
      chats,
      date: 0,
      seq: 0,
    }),
  });
}

function guardBotResult(): Api.messages.ChatInviteJoinResultWebView {
  return new Api.messages.ChatInviteJoinResultWebView({
    botId: toLong(777),
    queryId: toLong(888),
    users: [],
  });
}

describe("telegram_join_channel", () => {
  beforeEach(() => {
    invoke.mockReset();
    getEntity.mockReset();
  });

  it("unwraps Layer 228 updates when joining through a private invite", async () => {
    invoke.mockResolvedValueOnce({}).mockResolvedValueOnce(joinOk([channel()]));

    const result = await telegramJoinChannelExecutor(
      { channel: "https://t.me/+InviteHash" },
      context
    );

    expect(result).toMatchObject({
      success: true,
      data: {
        channelId: "123",
        channelTitle: "Test Channel",
        message: "Successfully joined Test Channel",
      },
    });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls[0]?.[0]).toBeInstanceOf(Api.messages.CheckChatInvite);
    expect(invoke.mock.calls[1]?.[0]).toBeInstanceOf(Api.messages.ImportChatInvite);
  });

  it("ignores unsupported private guard-bot joins without reporting success", async () => {
    invoke.mockResolvedValueOnce({}).mockResolvedValueOnce(guardBotResult());

    const result = await telegramJoinChannelExecutor(
      { channel: "https://t.me/+GuardedInvite" },
      context
    );

    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
    expect(result.error).toContain("interactive guard bot");
    expect(result.error).toContain("channel was not joined");
    expect(result.error).not.toContain("777");
    expect(result.error).not.toContain("888");
  });

  it("unwraps Layer 228 updates when joining a public channel", async () => {
    const publicChannel = channel();
    getEntity.mockResolvedValue(publicChannel);
    invoke.mockResolvedValue(joinOk());

    const result = await telegramJoinChannelExecutor({ channel: "@test_channel" }, context);

    expect(result).toMatchObject({
      success: true,
      data: {
        channelId: "123",
        channelTitle: "Test Channel",
        message: "Successfully joined Test Channel",
      },
    });
    expect(invoke).toHaveBeenCalledOnce();
    const request = invoke.mock.calls[0]?.[0];
    expect(request).toBeInstanceOf(Api.channels.JoinChannel);
    expect(request.forNews).toBeUndefined();
  });

  it("sets forNews when adding a broadcast channel to Added", async () => {
    getEntity.mockResolvedValue(channel());
    invoke.mockResolvedValue(joinOk());

    const result = await telegramJoinChannelExecutor(
      { channel: "@test_channel", forNews: true },
      context
    );

    expect(result).toMatchObject({
      success: true,
      data: { channelId: "123", message: "Added Test Channel to News" },
    });
    expect(invoke).toHaveBeenCalledOnce();
    const request = invoke.mock.calls[0]?.[0];
    expect(request).toBeInstanceOf(Api.channels.JoinChannel);
    expect(request.forNews).toBe(true);
  });

  it("rejects private invite links in News mode without importing them", async () => {
    const result = await telegramJoinChannelExecutor(
      { channel: "https://t.me/+InviteHash", forNews: true },
      context
    );

    expect(result).toMatchObject({ success: false, error: expect.stringContaining("invite link") });
    expect(getEntity).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("rejects groups in News mode without joining them", async () => {
    getEntity.mockResolvedValue(channel(false));

    const result = await telegramJoinChannelExecutor(
      { channel: "@test_group", forNews: true },
      context
    );

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining("broadcast channels"),
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("does not report a News addition when Telegram only reports existing membership", async () => {
    getEntity.mockResolvedValue(channel());
    invoke.mockRejectedValue(new Error("USER_ALREADY_PARTICIPANT"));

    const result = await telegramJoinChannelExecutor(
      { channel: "@test_channel", forNews: true },
      context
    );

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining("did not confirm"),
    });
  });

  it("ignores unsupported public guard-bot joins without reporting success", async () => {
    getEntity.mockResolvedValue(channel());
    invoke.mockResolvedValue(guardBotResult());

    const result = await telegramJoinChannelExecutor({ channel: "@test_channel" }, context);

    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
    expect(result.error).toContain("interactive guard bot");
    expect(result.error).toContain("channel was not joined");
  });

  it("keeps the existing already-member behavior for private invites", async () => {
    invoke.mockResolvedValue(new Api.ChatInviteAlready({ chat: channel() }));

    const result = await telegramJoinChannelExecutor(
      { channel: "https://t.me/+ExistingInvite" },
      context
    );

    expect(result).toMatchObject({
      success: true,
      data: {
        channelId: "123",
        channelTitle: "Test Channel",
        message: "Already a member of Test Channel",
      },
    });
    expect(invoke).toHaveBeenCalledOnce();
  });

  it.each([
    ["INVITE_HASH_INVALID", "Invalid invite link"],
    ["INVITE_HASH_EXPIRED", "invite link has expired"],
    ["CHANNELS_TOO_MUCH", "joined too many channels"],
  ])("keeps the existing %s error mapping", async (telegramError, expectedMessage) => {
    invoke.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error(telegramError));

    const result = await telegramJoinChannelExecutor(
      { channel: "https://t.me/+RejectedInvite" },
      context
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain(expectedMessage);
  });

  it("keeps join requests as a successful submission", async () => {
    invoke.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("INVITE_REQUEST_SENT"));

    const result = await telegramJoinChannelExecutor(
      { channel: "https://t.me/+ApprovalInvite" },
      context
    );

    expect(result).toMatchObject({
      success: true,
      data: {
        message: "Join request sent. Waiting for admin approval.",
      },
    });
  });
});
