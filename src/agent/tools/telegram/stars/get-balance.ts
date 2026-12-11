import { Type } from "@sinclair/typebox";
import { Api } from "telegram";
import type { Tool, ToolExecutor, ToolResult } from "../../types.js";
import { getErrorMessage } from "../../../../utils/errors.js";
import { createLogger } from "../../../../utils/logger.js";
import { getClient } from "../../../../sdk/telegram-utils.js";

const log = createLogger("Tools");

interface GetStarsBalanceParams {
  ton?: boolean;
}

/**
 * Tool definition for getting Stars balance
 */
export const telegramGetStarsBalanceTool: Tool = {
  name: "telegram_get_stars_balance",
  description:
    "Check your Telegram Stars balance (in-app currency used for gifts and payments). Set ton=true to check the GRAM internal ledger balance instead. For on-chain GRAM balance, use ton_get_balance.",
  category: "data-bearing",
  parameters: Type.Object({
    ton: Type.Optional(
      Type.Boolean({
        description: "If true, returns GRAM balance instead of Stars balance.",
      })
    ),
  }),
};

/**
 * Executor for telegram_get_stars_balance tool
 */
export const telegramGetStarsBalanceExecutor: ToolExecutor<GetStarsBalanceParams> = async (
  params,
  context
): Promise<ToolResult> => {
  try {
    const gramJsClient = getClient(context.bridge);

    const result = await gramJsClient.invoke(
      new Api.payments.GetStarsStatus({
        peer: new Api.InputPeerSelf(),
        ton: params.ton || undefined,
      })
    );

    const currency = params.ton ? "GRAM" : "Stars";

    return {
      success: true,
      data: {
        currency,
        balance: result.balance?.amount?.toString() || "0",
        balanceNanos: "nanos" in result.balance ? result.balance.nanos?.toString() || "0" : "0",
        subscriptionsMissingBalance: result.subscriptionsMissingBalance?.toString(),
        history: result.history?.length || 0,
      },
    };
  } catch (error) {
    log.error({ err: error }, "Error getting Stars balance");
    return {
      success: false,
      error: getErrorMessage(error),
    };
  }
};
