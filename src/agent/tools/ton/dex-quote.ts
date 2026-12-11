import { Type } from "@sinclair/typebox";
import type { Tool, ToolExecutor, ToolResult } from "../types.js";
import { NATIVE_TON_ADDRESS } from "../dedust/constants.js";
import { fromUnits } from "../../../ton/units.js";
import { estimateDedustSwap, simulateStonfiSwap } from "../../../ton/dex-service.js";
import { getErrorMessage } from "../../../utils/errors.js";
import { createLogger } from "../../../utils/logger.js";

const log = createLogger("Tools");
interface DexQuoteParams {
  from_asset: string;
  to_asset: string;
  amount: number;
  slippage?: number;
}

/**
 * Quote result from a DEX
 */
interface DexQuoteResult {
  dex: string;
  expectedOutput: number;
  minOutput: number;
  rate: number;
  priceImpact?: string;
  fee?: number;
  poolType?: string;
  available: boolean;
  error?: string;
}
export const dexQuoteTool: Tool = {
  name: "dex_quote",
  description:
    "Compare DEX swap quotes from STON.fi and DeDust side-by-side to find the best rate. Preview only — does not execute. Use stonfi_swap or dedust_swap to execute the trade.",
  category: "data-bearing",
  parameters: Type.Object({
    from_asset: Type.String({
      description: "Source asset: 'ton' for GRAM, or jetton master address (EQ... format)",
    }),
    to_asset: Type.String({
      description: "Destination asset: 'ton' for GRAM, or jetton master address (EQ... format)",
    }),
    amount: Type.Number({
      description: "Amount to swap in human-readable units",
      minimum: 0.001,
    }),
    slippage: Type.Optional(
      Type.Number({
        description: "Slippage tolerance (0.01 = 1%, default: 0.01)",
        minimum: 0.001,
        maximum: 0.5,
      })
    ),
  }),
};

/**
 * Get quote from STON.fi
 */
async function getStonfiQuote(
  fromAsset: string,
  toAsset: string,
  amount: number,
  slippage: number
): Promise<DexQuoteResult> {
  try {
    const quote = await simulateStonfiSwap({ fromAsset, toAsset, amount, slippage });
    if (!quote) {
      return {
        dex: "STON.fi",
        expectedOutput: 0,
        minOutput: 0,
        rate: 0,
        available: false,
        error: "No liquidity",
      };
    }
    const { simulation: simulationResult, toDecimals } = quote;

    const askUnits = BigInt(simulationResult.askUnits);
    const minAskUnits = BigInt(simulationResult.minAskUnits);
    const feeUnits = BigInt(simulationResult.feeUnits || "0");

    const expectedOutput = fromUnits(askUnits, toDecimals);
    const minOutput = fromUnits(minAskUnits, toDecimals);
    const feeAmount = fromUnits(feeUnits, toDecimals);
    const rate = expectedOutput / amount;

    return {
      dex: "STON.fi",
      expectedOutput,
      minOutput,
      rate,
      priceImpact: simulationResult.priceImpact || "N/A",
      fee: feeAmount,
      available: true,
    };
  } catch (error) {
    return {
      dex: "STON.fi",
      expectedOutput: 0,
      minOutput: 0,
      rate: 0,
      available: false,
      error: getErrorMessage(error),
    };
  }
}

/**
 * Get quote from DeDust
 */
async function getDedustQuote(
  fromAsset: string,
  toAsset: string,
  amount: number,
  slippage: number
): Promise<DexQuoteResult> {
  try {
    const quote = await estimateDedustSwap({ fromAsset, toAsset, amount, slippage });
    if (!quote) {
      return {
        dex: "DeDust",
        expectedOutput: 0,
        minOutput: 0,
        rate: 0,
        available: false,
        error: "No pool available",
      };
    }
    const { amountOut, tradeFee, minAmountOut, toDecimals, poolType } = quote;

    const expectedOutput = fromUnits(amountOut, toDecimals);
    const minOutput = fromUnits(minAmountOut, toDecimals);
    const feeAmount = fromUnits(tradeFee, toDecimals);
    const rate = expectedOutput / amount;

    return {
      dex: "DeDust",
      expectedOutput,
      minOutput,
      rate,
      fee: feeAmount,
      poolType,
      available: true,
    };
  } catch (error) {
    return {
      dex: "DeDust",
      expectedOutput: 0,
      minOutput: 0,
      rate: 0,
      available: false,
      error: getErrorMessage(error),
    };
  }
}
export const dexQuoteExecutor: ToolExecutor<DexQuoteParams> = async (
  params,
  _context
): Promise<ToolResult> => {
  try {
    const { from_asset, to_asset, amount, slippage = 0.01 } = params;

    const [stonfiQuote, dedustQuote] = await Promise.all([
      getStonfiQuote(from_asset, to_asset, amount, slippage),
      getDedustQuote(from_asset, to_asset, amount, slippage),
    ]);

    // Determine best DEX
    let recommended: string;
    let savings = 0;
    let savingsPercent = 0;

    const quotes = [stonfiQuote, dedustQuote].filter((q) => q.available);

    if (quotes.length === 0) {
      return {
        success: false,
        error:
          "No DEX has liquidity for this pair. STON.fi: " +
          (stonfiQuote.error || "unavailable") +
          ", DeDust: " +
          (dedustQuote.error || "unavailable"),
      };
    }

    if (quotes.length === 1) {
      recommended = quotes[0].dex;
    } else {
      // Compare outputs
      if (stonfiQuote.expectedOutput > dedustQuote.expectedOutput) {
        recommended = "STON.fi";
        savings = stonfiQuote.expectedOutput - dedustQuote.expectedOutput;
        savingsPercent = (savings / dedustQuote.expectedOutput) * 100;
      } else if (dedustQuote.expectedOutput > stonfiQuote.expectedOutput) {
        recommended = "DeDust";
        savings = dedustQuote.expectedOutput - stonfiQuote.expectedOutput;
        savingsPercent = (savings / stonfiQuote.expectedOutput) * 100;
      } else {
        recommended = "STON.fi"; // Default to STON.fi if equal
      }
    }

    const isTonInput = from_asset.toLowerCase() === "ton";
    const isTonOutput = to_asset.toLowerCase() === "ton";
    const fromSymbol = isTonInput ? "GRAM" : "Token";
    const toSymbol = isTonOutput ? "GRAM" : "Token";

    const comparison = {
      stonfi: {
        available: stonfiQuote.available,
        expectedOutput: stonfiQuote.expectedOutput.toFixed(6),
        minOutput: stonfiQuote.minOutput.toFixed(6),
        rate: stonfiQuote.rate.toFixed(6),
        priceImpact: stonfiQuote.priceImpact || "N/A",
        fee: stonfiQuote.fee?.toFixed(6) || "N/A",
        error: stonfiQuote.error,
      },
      dedust: {
        available: dedustQuote.available,
        expectedOutput: dedustQuote.expectedOutput.toFixed(6),
        minOutput: dedustQuote.minOutput.toFixed(6),
        rate: dedustQuote.rate.toFixed(6),
        poolType: dedustQuote.poolType || "N/A",
        fee: dedustQuote.fee?.toFixed(6) || "N/A",
        error: dedustQuote.error,
      },
    };

    let message = `DEX Comparison: ${amount} ${fromSymbol} -> ${toSymbol}\n\n`;
    message += `| DEX      | Output       | Rate          | Fee       |\n`;
    message += `|----------|--------------|---------------|-----------|\n`;

    if (stonfiQuote.available) {
      message += `| STON.fi  | ${stonfiQuote.expectedOutput.toFixed(4)} | ${stonfiQuote.rate.toFixed(6)} | ${stonfiQuote.fee?.toFixed(4) || "N/A"} |\n`;
    } else {
      message += `| STON.fi  | N/A          | N/A           | ${stonfiQuote.error} |\n`;
    }

    if (dedustQuote.available) {
      message += `| DeDust   | ${dedustQuote.expectedOutput.toFixed(4)} | ${dedustQuote.rate.toFixed(6)} | ${dedustQuote.fee?.toFixed(4) || "N/A"} |\n`;
    } else {
      message += `| DeDust   | N/A          | N/A           | ${dedustQuote.error} |\n`;
    }

    message += `\nRecommended: ${recommended}`;
    if (savings > 0) {
      message += ` (+${savings.toFixed(4)} ${toSymbol}, ${savingsPercent.toFixed(2)}% better)`;
    }
    message += `\n\nUse stonfi_swap or dedust_swap to execute on the recommended DEX.`;

    return {
      success: true,
      data: {
        from: isTonInput ? NATIVE_TON_ADDRESS : from_asset,
        to: isTonOutput ? NATIVE_TON_ADDRESS : to_asset,
        amountIn: amount.toString(),
        slippage: `${(slippage * 100).toFixed(2)}%`,
        comparison,
        recommended,
        savings: savings > 0 ? savings.toFixed(6) : "0",
        savingsPercent: savingsPercent > 0 ? `${savingsPercent.toFixed(2)}%` : "0%",
        message,
      },
    };
  } catch (error) {
    log.error({ err: error }, "Error in dex_quote");
    return {
      success: false,
      error: getErrorMessage(error),
    };
  }
};
