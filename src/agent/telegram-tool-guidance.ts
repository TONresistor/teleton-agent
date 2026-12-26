import type { Tool } from "@earendil-works/pi-ai/compat";
import { TELEGRAM_SEND_TOOLS } from "../constants/tools.js";

export function prepareTelegramTools(tools: Tool[] | undefined): Tool[] | undefined {
  if (!tools) return tools;

  return tools.map((tool) => {
    if (!TELEGRAM_SEND_TOOLS.has(tool.name)) return tool;
    if (tool.name === "telegram_send_message") {
      return {
        ...tool,
        description:
          `${tool.description} This action sends immediately. ` +
          "For the current reply, return normal assistant text unless native Rich Message structure is required. " +
          "When rich structure is required, call this tool once and do not return a duplicate confirmation. " +
          "Use it normally for intentional messages to another chat.",
      };
    }
    return {
      ...tool,
      description:
        `${tool.description} This action sends immediately. ` +
        "Do not use this tool to reply to the current inbound message or for progress updates; " +
        "return normal assistant text instead, which Teleton delivers automatically. " +
        "Use it for intentional separate Telegram messages.",
    };
  });
}
