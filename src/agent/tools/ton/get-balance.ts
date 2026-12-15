import { Address } from "@ton/core";
import { resolveLinkedWallet } from "../telegram/contacts/get-wallet-address.js";
import { walletError } from "../telegram/wallet/reads.js";
import { Type, type Static } from "@sinclair/typebox";
import type { Tool, ToolExecutor, ToolResult } from "../types.js";
import { getWalletAddress, getWalletBalance } from "../../../ton/wallet-service.js";
import { getErrorMessage } from "../../../utils/errors.js";
import { createLogger } from "../../../utils/logger.js";

const log = createLogger("Tools");
const parameters = Type.Object({
  address: Type.Optional(
    Type.String({ minLength: 1, description: "Explicit TON wallet address. Omit user." })
  ),
  user: Type.Optional(
    Type.String({
      minLength: 1,
      description:
        'Telegram user mode only. Use "requester" for the sender, @username or a numeric Telegram user ID. Omit address.',
    })
  ),
});

export const tonGetBalanceTool: Tool = {
  name: "ton_get_balance",
  description:
    'Read the current on-chain GRAM balance. For "my balance", call directly with user="requester". For a Telegram account use user, for a TON address use address. Omit both only for the agent wallet. For jettons use jetton_balances.',
  parameters,
  category: "data-bearing",
};
export const tonGetBalanceExecutor: ToolExecutor<Static<typeof parameters>> = async (
  params,
  context
): Promise<ToolResult> => {
  try {
    let address: string | null;
    let account;
    if (params.user !== undefined) {
      if (params.address !== undefined)
        return { success: false, error: "Specify either address or user, not both." };
      const user = params.user.trim();
      if (!/^(?:requester|@[a-zA-Z0-9_]+|[1-9]\d*)$/.test(user))
        return { success: false, error: 'Specify "requester", a Telegram user ID or @username.' };
      const wallet = await resolveLinkedWallet(user, context);
      if (!wallet.address)
        return {
          success: false,
          error:
            "No linked wallet address is available for this Telegram account. Ask for a TON address.",
        };
      address = wallet.address;
      account = { userId: wallet.userId, username: wallet.username };
    } else if (params.address !== undefined) {
      address = params.address.trim();
    } else {
      address = getWalletAddress();
      if (!address)
        return {
          success: false,
          error: "Wallet not initialized. Contact admin to generate wallet.",
        };
    }
    try {
      Address.parse(address);
    } catch {
      return { success: false, error: "Invalid TON wallet address." };
    }

    const balance = await getWalletBalance(address);

    if (!balance) {
      return {
        success: false,
        error: "Failed to fetch balance from TON blockchain. Network might be unavailable.",
      };
    }

    return {
      success: true,
      data: {
        ...account,
        address,
        balance: balance.balance,
        balanceNano: balance.balanceNano,
        message: `Wallet balance: ${balance.balance} GRAM`,
        summary: `${balance.balance} GRAM (${balance.balanceNano} nanoGRAM)`,
      },
    };
  } catch (error) {
    log.error({ err: error }, "Error in ton_get_balance");
    return {
      success: false,
      error: params.user !== undefined ? walletError(error) : getErrorMessage(error),
    };
  }
};
