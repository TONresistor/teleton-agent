import { Type } from "@sinclair/typebox";
import { Address } from "@ton/core";
import type { Tool, ToolExecutor, ToolResult } from "../types.js";
import { loadWallet } from "../../../ton/wallet-service.js";
import { sendTon } from "../../../ton/transfer.js";
import { getErrorMessage } from "../../../utils/errors.js";
import { createLogger } from "../../../utils/logger.js";

const log = createLogger("Tools");
interface SendParams {
  to: string;
  amount: number;
  comment?: string;
}
export const tonSendTool: Tool = {
  name: "ton_send",
  description:
    "Transfer GRAM to a recipient address. Amount in GRAM. ALWAYS confirm the exact amount and destination with the owner before executing. Never guess addresses. For sending jetton tokens, use jetton_send.",
  parameters: Type.Object({
    to: Type.String({
      description:
        "Recipient TON address (EQ... or UQ... format). Must be a real, valid address — do not fabricate.",
    }),
    amount: Type.Number({
      description: "Amount to send in GRAM (e.g., 1.5 for 1.5 GRAM)",
      minimum: 0.001,
    }),
    comment: Type.Optional(
      Type.String({
        description: "Optional comment/memo for the transaction",
      })
    ),
  }),
};
export const tonSendExecutor: ToolExecutor<SendParams> = async (
  params,
  _context
): Promise<ToolResult> => {
  try {
    const { to, amount, comment } = params;

    // Validate address format before attempting transfer
    try {
      Address.parse(to);
    } catch {
      return {
        success: false,
        error: `Invalid recipient address: ${to}. TON addresses must have a valid checksum. Ask the user for the correct address.`,
      };
    }

    const walletData = loadWallet();
    if (!walletData) {
      return {
        success: false,
        error: "Wallet not initialized. Contact admin to generate wallet.",
      };
    }

    const result = await sendTon({ toAddress: to, amount, comment });

    if (!result) {
      return {
        success: false,
        error:
          "GRAM transfer failed or could not be confirmed on-chain — check wallet balance and node connectivity.",
      };
    }

    return {
      success: true,
      data: {
        to,
        amount,
        comment: comment || null,
        from: walletData.address,
        txHash: result.hash,
        message: `Sent ${amount} GRAM to ${to}${comment ? ` (${comment})` : ""} — tx ${result.hash}`,
      },
    };
  } catch (error) {
    log.error({ err: error }, "Error in ton_send");
    return {
      success: false,
      error: getErrorMessage(error),
    };
  }
};
