import { Type, type Static } from "@sinclair/typebox";
import { Api } from "telegram";
import { getClient, resolveChannel } from "../../../../sdk/telegram-utils.js";
import { getErrorMessage } from "../../../../utils/errors.js";
import type { Tool, ToolExecutor } from "../../types.js";

const parameters = Type.Object({
  channel: Type.String({ description: "Broadcast channel username or numeric chat ID." }),
  enabled: Type.Boolean({ description: "True to add the channel to News, false to remove it." }),
});

export const telegramSetChannelNewsTool: Tool = {
  name: "telegram_set_channel_news",
  description: "Add an existing Telegram channel to News (Added) or remove it from the feed.",
  parameters,
};

export const telegramSetChannelNewsExecutor: ToolExecutor<Static<typeof parameters>> = async (
  { channel, enabled },
  context
) => {
  try {
    const client = getClient(context.bridge);
    const entity = await resolveChannel(context.bridge, channel);
    if (!entity.broadcast) {
      return { success: false, error: "Only broadcast channels can be managed in News." };
    }

    await client.invoke(new Api.channels.EditChannelNews({ channel: entity, news: enabled }));

    return {
      success: true,
      data: { channelId: entity.id.toString(), channelTitle: entity.title, inNews: enabled },
    };
  } catch (error) {
    return { success: false, error: getErrorMessage(error) };
  }
};
