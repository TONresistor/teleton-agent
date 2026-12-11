import { Type } from "@sinclair/typebox";
import type { Tool, ToolExecutor } from "../../types.js";
import { getClient } from "../../../../sdk/telegram-utils.js";
import { sendTelegramWalletTransfer } from "../../../../telegram/wallet-transfer.js";
import { walletError } from "./reads.js";

type Params = { to: string; amount: string; comment?: string };
export const telegramWalletSendTool: Tool = {
  name: "telegram_wallet_send_transfer",
  description:
    'Send GRAM from Telegram Wallet. For a Telegram recipient without an explicit address, look up their linked wallet with telegram_get_wallet_address (user="requester" for "send me"), then pass the returned userId or @username as to. If no wallet is linked, ask for an address. Use any explicitly provided wallet address. ALWAYS confirm the exact amount and destination with the owner before sending. If the result is sent, Telegram Wallet returned the transaction hash: report the amount and destination briefly without a second lookup. If the result is pending, say briefly that Telegram Wallet is still processing the transfer. The private backend unlocks the native signer. If 2FA is pending, the owner must reply to its exact private request. Never ask for passwords or recovery phrases as an AI. Never automatically retry a transfer. No gasless, TON Connect or backup changes.',
  parameters: Type.Object({
    to: Type.String({
      minLength: 1,
      description: "Exact wallet address, Telegram user ID or @username",
    }),
    amount: Type.String({
      pattern: "^\\d+(?:\\.\\d{1,9})?$",
      description: "Amount in GRAM as an exact decimal string, e.g. '0.1'",
    }),
    comment: Type.Optional(Type.String({ maxLength: 1024 })),
  }),
};
export const telegramWalletSendExecutor: ToolExecutor<Params> = async (params, context) => {
  try {
    const { warning, ...data } = await sendTelegramWalletTransfer(
      getClient(context.bridge),
      params
    );
    if (data.status === "unknown") {
      return { success: false, data, error: warning };
    }
    const { telegramStatus, ...receipt } = data;
    if (telegramStatus === "failed") {
      return {
        success: false,
        data: { ...receipt, status: telegramStatus },
        error: "Telegram Wallet reported that the transfer failed.",
      };
    }
    return { success: true, data: { ...receipt, status: telegramStatus } };
  } catch (error) {
    return { success: false, error: walletError(error) };
  }
};
