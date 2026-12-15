import { beforeEach, describe, expect, it, vi } from "vitest";
import { Api } from "telegram";
import type { ToolContext } from "../../../types.js";
import { toLong } from "../../../../../utils/gramjs-bigint.js";
import { telegramGetWalletAddressExecutor } from "../get-wallet-address.js";

import { tonGetBalanceExecutor } from "../../../ton/get-balance.js";
import { getWalletAddress, getWalletBalance } from "../../../../../ton/wallet-service.js";

vi.mock("../../../../../ton/wallet-service.js", () => ({
  getWalletAddress: vi.fn(),
  getWalletBalance: vi.fn(),
}));

const invoke = vi.fn();
const getEntity = vi.fn();
const getInputEntity = vi.fn();
const context = {
  bridge: {
    getMode: () => "user",
    getClient: () => ({ getClient: () => ({ invoke, getEntity, getInputEntity }) }),
  },
} as unknown as ToolContext;

function address(userId: number, value: string) {
  return new Api.WalletUserAddress({
    userId: toLong(userId),
    address: value,
    publicKey: Buffer.alloc(32),
  });
}

describe("telegram_get_wallet_address", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getEntity.mockResolvedValue(new Api.User({ id: toLong(42), username: "alice" }));
    getInputEntity.mockResolvedValue(
      new Api.InputPeerUser({ userId: toLong(42), accessHash: toLong(99) })
    );
  });

  describe("ton_get_balance", () => {
    const linked = "0:" + "a".repeat(64);
    const agent = "0:" + "b".repeat(64);
    beforeEach(() => {
      vi.mocked(getWalletAddress).mockReturnValue(agent);
      vi.mocked(getWalletBalance).mockResolvedValue({ balance: "0", balanceNano: "0" });
      invoke.mockResolvedValue(
        new Api.wallet.UserAddresses({ addresses: [address(42, linked)], users: [] })
      );
    });

    it.each(["requester", "@alice", "42"])("checks the linked account for %s", async (user) => {
      const result = await tonGetBalanceExecutor(
        { user },
        { ...context, senderId: 42, chatId: "-123", isGroup: true }
      );
      expect(result).toMatchObject({
        success: true,
        data: { userId: "42", address: linked, balance: "0" },
      });
      expect(getWalletBalance).toHaveBeenCalledExactlyOnceWith(linked);
      expect(getWalletAddress).not.toHaveBeenCalled();
    });

    it("uses the agent wallet only without a target and supports addresses in bot mode", async () => {
      const bot = { ...context, bridge: { getMode: () => "bot" } } as unknown as ToolContext;
      expect((await tonGetBalanceExecutor({}, bot)).success).toBe(true);
      expect((await tonGetBalanceExecutor({ address: linked }, bot)).success).toBe(true);
      expect((await tonGetBalanceExecutor({ user: "@alice" }, bot)).success).toBe(false);
      expect(getWalletBalance).toHaveBeenNthCalledWith(1, agent);
      expect(getWalletBalance).toHaveBeenNthCalledWith(2, linked);
      expect(getWalletBalance).toHaveBeenCalledTimes(2);
      expect(invoke).not.toHaveBeenCalled();
    });

    it("never falls back to the agent for a missing or invalid target", async () => {
      invoke.mockResolvedValue(new Api.wallet.UserAddresses({ addresses: [], users: [] }));
      for (const params of [
        { user: "42" },
        { user: "requester" },
        { address: "invalid" },
        { address: " " },
        { user: "@alice", address: linked },
      ]) {
        expect((await tonGetBalanceExecutor(params, context)).success).toBe(false);
      }
      expect(getWalletAddress).not.toHaveBeenCalled();
      expect(getWalletBalance).not.toHaveBeenCalled();
    });
  });

  it("selects only the requested user's address and preserves the access hash", async () => {
    invoke.mockResolvedValue(
      new Api.wallet.UserAddresses({
        addresses: [address(7, "other"), address(42, "EQ-alice")],
        users: [],
      })
    );
    expect(await telegramGetWalletAddressExecutor({ user: "@alice" }, context)).toMatchObject({
      success: true,
      data: { userId: "42", available: true, address: "EQ-alice" },
    });
    const request = invoke.mock.calls[0][0] as Api.wallet.GetUserAddresses;
    expect(request).toBeInstanceOf(Api.wallet.GetUserAddresses);
    expect(request.addresses).toEqual([]);
    expect((request.id[0] as Api.InputUser).accessHash.toString()).toBe("99");
  });

  it("returns unavailable rather than using another user's address", async () => {
    invoke.mockResolvedValue(
      new Api.wallet.UserAddresses({ addresses: [address(7, "other")], users: [] })
    );
    expect(await telegramGetWalletAddressExecutor({ user: "42" }, context)).toMatchObject({
      success: true,
      data: { available: false, address: null },
    });
  });

  it("resolves the requester by Telegram sender ID instead of the chat ID", async () => {
    invoke.mockResolvedValue(
      new Api.wallet.UserAddresses({
        addresses: [address(42, "EQ-alice")],
        users: [],
      })
    );
    const requestContext = { ...context, senderId: 42, chatId: "-100123", isGroup: true };

    expect(
      await telegramGetWalletAddressExecutor({ user: "requester" }, requestContext)
    ).toMatchObject({ success: true, data: { userId: "42", address: "EQ-alice" } });
    expect(getEntity).toHaveBeenCalledWith(new Api.PeerUser({ userId: toLong(42) }));
  });

  it("rejects a requester lookup when there is no valid sender ID", async () => {
    expect(
      await telegramGetWalletAddressExecutor({ user: "requester" }, { ...context, senderId: 0 })
    ).toMatchObject({ success: false });
    expect(getEntity).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("rejects an entity that does not match the requested user ID", async () => {
    getEntity.mockResolvedValue(new Api.User({ id: toLong(7) }));

    expect(
      await telegramGetWalletAddressExecutor({ user: "requester" }, { ...context, senderId: 42 })
    ).toMatchObject({ success: false });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("supports the owner via InputUserSelf", async () => {
    getInputEntity.mockResolvedValue(new Api.InputPeerSelf());
    invoke.mockResolvedValue(
      new Api.wallet.UserAddresses({ addresses: [address(42, "EQ-owner")], users: [] })
    );
    await telegramGetWalletAddressExecutor({ user: "me" }, context);
    expect(invoke.mock.calls[0][0].id[0]).toBeInstanceOf(Api.InputUserSelf);
  });

  it("rejects channels before querying the wallet API", async () => {
    getEntity.mockResolvedValue(
      new Api.ChannelForbidden({ id: toLong(1), accessHash: toLong(2), title: "channel" })
    );
    expect(await telegramGetWalletAddressExecutor({ user: "@channel" }, context)).toMatchObject({
      success: false,
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("preserves Telegram RPC failures", async () => {
    invoke.mockRejectedValue(new Error("METHOD_INVALID"));
    expect(await telegramGetWalletAddressExecutor({ user: "@alice" }, context)).toEqual({
      success: false,
      error: "METHOD_INVALID",
    });
  });
});
