import { Type } from "@sinclair/typebox";
import type { Tool, ToolContext, ToolExecutor, ToolResult } from "../../types.js";
import { getClient } from "../../../../sdk/telegram-utils.js";
import { resolveTelegramWalletUser } from "../../../../telegram/wallet-transfer.js";
import { walletError } from "../wallet/reads.js";

interface GetWalletAddressParams {
  user: string;
}

export const telegramGetWalletAddressTool: Tool = {
  name: "telegram_get_wallet_address",
  description:
    'Find the wallet address linked to a Telegram user. Resolve a GRAM transfer recipient by @username, Telegram user ID, or "requester" for the sender of the current message. Returns available=false if Telegram has no linked address for that user. For GRAM balances call ton_get_balance directly with the same user parameter.',
  category: "data-bearing",
  parameters: Type.Object({
    user: Type.String({
      minLength: 1,
      description:
        'Use "requester" for the message sender, or specify a Telegram user ID or @username.',
    }),
  }),
};

export async function resolveLinkedWallet(identifier: string, context: ToolContext) {
  const user = identifier.trim();
  if (!user) throw new Error('Specify "requester", a user ID, or @username');
  if (user === "requester" && (!Number.isSafeInteger(context.senderId) || context.senderId <= 0)) {
    throw new Error("Could not identify the sender's Telegram account");
  }
  return resolveTelegramWalletUser(
    getClient(context.bridge),
    user === "requester" ? String(context.senderId) : user
  );
}

export const telegramGetWalletAddressExecutor: ToolExecutor<GetWalletAddressParams> = async (
  params,
  context
): Promise<ToolResult> => {
  try {
    const wallet = await resolveLinkedWallet(params.user, context);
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
