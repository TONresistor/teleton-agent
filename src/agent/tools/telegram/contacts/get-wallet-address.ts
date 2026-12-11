import { Type } from "@sinclair/typebox";
import { Api } from "telegram";
import type { Tool, ToolExecutor, ToolResult } from "../../types.js";
import { getClient } from "../../../../sdk/telegram-utils.js";
import { toLong } from "../../../../utils/gramjs-bigint.js";
import { walletError } from "../wallet/reads.js";

interface GetWalletAddressParams {
  user: string;
}

export const telegramGetWalletAddressTool: Tool = {
  name: "telegram_get_wallet_address",
  description:
    'Resolve the Telegram wallet address of a user. For "send me" or "envoie-moi", pass user="requester" to look up the person making the request without asking them for an address. Returns available=false if Telegram has no address for the user. Does not send funds.',
  category: "data-bearing",
  parameters: Type.Object({
    user: Type.String({
      minLength: 1,
      description:
        'Use "requester" for the message sender, or specify a Telegram user ID or @username.',
    }),
  }),
};

export const telegramGetWalletAddressExecutor: ToolExecutor<GetWalletAddressParams> = async (
  params,
  context
): Promise<ToolResult> => {
  try {
    const user = params.user.trim();
    if (!user) return { success: false, error: 'Specify "requester", a user ID, or @username' };
    if (
      user === "requester" &&
      (!Number.isSafeInteger(context.senderId) || context.senderId <= 0)
    ) {
      return { success: false, error: "Could not identify the sender's Telegram account" };
    }
    const identifier = user === "requester" ? String(context.senderId) : user;
    const target = /^\d+$/.test(identifier)
      ? new Api.PeerUser({ userId: toLong(identifier) })
      : identifier;
    const client = getClient(context.bridge);
    const entity = await client.getEntity(target);
    if (!(entity instanceof Api.User)) {
      return {
        success: false,
        error: "The target must be a Telegram user, not a group or channel",
      };
    }
    if (target instanceof Api.PeerUser && entity.id.toString() !== target.userId.toString()) {
      return { success: false, error: "Telegram returned a different user than requested" };
    }
    const peer = await client.getInputEntity(entity);
    if (!(peer instanceof Api.InputPeerUser) && !(peer instanceof Api.InputPeerSelf)) {
      return { success: false, error: "Could not resolve the user's Telegram access credentials" };
    }
    const result = await client.invoke(
      new Api.wallet.GetUserAddresses({
        id: [
          peer instanceof Api.InputPeerSelf
            ? new Api.InputUserSelf()
            : new Api.InputUser({ userId: peer.userId, accessHash: peer.accessHash }),
        ],
        addresses: [],
      })
    );
    const wallet = result.addresses.find(
      (entry) => entry.userId?.toString() === entity.id.toString() && entry.address.length > 0
    );
    return {
      success: true,
      data: {
        userId: entity.id.toString(),
        username: entity.username ?? null,
        available: !!wallet,
        address: wallet?.address ?? null,
        source: "telegram.wallet.getUserAddresses",
      },
    };
  } catch (error) {
    return { success: false, error: walletError(error) };
  }
};
