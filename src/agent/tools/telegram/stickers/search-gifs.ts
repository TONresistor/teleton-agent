import { Type } from "@sinclair/typebox";
import { Api } from "telegram";
import type { Tool, ToolExecutor, ToolResult } from "../../types.js";
import { getErrorMessage } from "../../../../utils/errors.js";
import { createLogger } from "../../../../utils/logger.js";
import { getClient } from "../../../../sdk/telegram-utils.js";

const log = createLogger("Tools");

/**
 * Parameters for telegram_search_gifs tool
 */
interface SearchGifsParams {
  query: string;
  limit?: number;
}

/**
 * Tool definition for searching GIFs
 */
export const telegramSearchGifsTool: Tool = {
  name: "telegram_search_gifs",
  description:
    "Search for GIFs via @gif bot. Returns queryId + result IDs needed by telegram_send_gif. Examples: 'happy', 'dancing', 'thumbs up'.",
  parameters: Type.Object({
    query: Type.String({
      description: "Search query for GIFs. Example: 'happy', 'dancing', 'thumbs up', 'laughing'",
    }),
    limit: Type.Optional(
      Type.Number({
        description: "Maximum number of GIFs to return (default: 10, max: 50)",
        minimum: 1,
        maximum: 50,
      })
    ),
  }),
};

/**
 * Executor for telegram_search_gifs tool
 */
export const telegramSearchGifsExecutor: ToolExecutor<SearchGifsParams> = async (
  params,
  context
): Promise<ToolResult> => {
  try {
    const { query, limit = 10 } = params;

    // Get underlying GramJS client
    const gramJsClient = getClient(context.bridge);

    // Get @gif bot entity
    const gifBot = await gramJsClient.getEntity("@gif");

    // Search for GIFs using inline bot query
    const result = await gramJsClient.invoke(
      new Api.messages.GetInlineBotResults({
        bot: gifBot,
        peer: "me",
        query,
        offset: "",
      })
    );

    const gifs = result.results.slice(0, limit).map((res, idx: number) => ({
      id: res.id,
      type: res.type,
      title: res.title || `GIF ${idx + 1}`,
    }));

    return {
      success: true,
      data: {
        queryId: result.queryId.toString(),
        gifs,
        totalFound: result.results.length,
        usage: "To send a GIF: telegram_send_gif(chatId, queryId='<queryId>', resultId='<gif id>')",
      },
    };
  } catch (error) {
    log.error({ err: error }, "Error searching GIFs");
    return {
      success: false,
      error: getErrorMessage(error),
    };
  }
};
