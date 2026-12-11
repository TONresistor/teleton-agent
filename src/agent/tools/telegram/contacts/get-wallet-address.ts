import { Type } from "@sinclair/typebox";
import type { Tool, ToolExecutor, ToolResult } from "../../types.js";
import { getClient } from "../../../../sdk/telegram-utils.js";
import { resolveTelegramWalletUser } from "../../../../telegram/wallet-transfer.js";
import { walletError } from "../wallet/reads.js";

interface GetWalletAddressParams {
  user: string;
}

export const telegramGetWalletAddressTool: Tool = {
  name: "telegram_get_wallet_address",
  description:
    'Find the wallet address linked to a Telegram user. Resolve a GRAM transfer recipient by @username, Telegram user ID, or "requester" for the sender of the current message. Returns available=false if Telegram has no linked address for that user.',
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
    const wallet = await resolveTelegramWalletUser(getClient(context.bridge), identifier);
    return {
      success: true,
      data: {
        userId: wallet.userId,
        username: wallet.username,
        available: wallet.address !== null,
        address: wallet.address,
        source: "telegram.wallet.getUserAddresses",
      },
    };
  } catch (error) {
    return { success: false, error: walletError(error) };
  }
};
