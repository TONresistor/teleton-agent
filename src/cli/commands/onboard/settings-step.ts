import {
  input,
  select,
  confirm,
  password,
  inquirerTheme as theme,
  noteBox,
  TON,
  DIM,
} from "../../prompts.js";
import type ora from "ora";
import type { OnboardOptions } from "../onboard.js";
import { type Policy } from "./config-builder.js";
import { validateAndFetchBot, validateBotTokenFormat } from "./telegram-validation.js";
import { STEPS, redraw } from "./wizard.js";

/**
 * Prompt for an optional integration key: ask to enable, show a note, then
 * collect+validate the key. Returns the entered value, or undefined if skipped.
 * Callers handle assignment and `extras.push` based on the return value.
 */
async function promptOptionalKey(opts: {
  confirmMsg: string;
  note: string;
  noteTitle: string;
  inputMsg: string;
  validate: (value: string) => true | string;
}): Promise<string | undefined> {
  const enable = await confirm({
    message: opts.confirmMsg,
    default: false,
    theme,
  });

  if (!enable) return undefined;

  noteBox(opts.note, opts.noteTitle, TON);
  return input({
    message: opts.inputMsg,
    theme,
    validate: (v = "") => opts.validate(v),
  });
}

/** Step 2: Config — admin user ID, DM/group policies, iterations, exec mode. */
export async function stepConfig(
  options: OnboardOptions,
  telegramMode: "user" | "bot"
): Promise<{
  userId: number;
  dmPolicy: Policy;
  groupPolicy: Policy;
  requireMention: boolean;
  maxAgenticIterations: string;
  execMode: "off" | "yolo";
}> {
  redraw(2);

  // Admin User ID
  noteBox(
    "To get your Telegram User ID:\n" +
      "1. Open @userinfobot on Telegram\n" +
      "2. Send /start\n" +
      "3. Note the ID displayed",
    "User ID",
    TON
  );

  const userIdStr = options.userId
    ? options.userId.toString()
    : await input({
        message: "Your Telegram User ID (for admin rights)",
        theme,
        validate: (value) => {
          if (!value || isNaN(parseInt(value))) return "Invalid User ID";
          return true;
        },
      });
  const userId = parseInt(userIdStr);

  let dmPolicy: Policy = "admin-only";
  let groupPolicy: Policy = "admin-only";
  let requireMention = true;
  if (telegramMode === "bot") {
    dmPolicy = "admin-only";
    groupPolicy = "admin-only";
    requireMention = true;
  } else {
    dmPolicy = await select({
      message: "DM policy (private messages)",
      default: "admin-only",
      theme,
      choices: [
        {
          value: "admin-only" as const,
          name: "Admin Only",
          description: "Only admins can DM the agent",
        },
        { value: "allowlist" as const, name: "Allowlist", description: "Only specific users" },
        { value: "open" as const, name: "Open", description: "Reply to everyone" },
        { value: "disabled" as const, name: "Disabled", description: "Ignore all DMs" },
      ],
    });

    groupPolicy = await select({
      message: "Group policy",
      default: "admin-only",
      theme,
      choices: [
        {
          value: "admin-only" as const,
          name: "Admin Only",
          description: "Only admins can trigger the agent",
        },
        { value: "allowlist" as const, name: "Allowlist", description: "Only specific groups" },
        { value: "open" as const, name: "Open", description: "Reply in all groups" },
        { value: "disabled" as const, name: "Disabled", description: "Ignore all group messages" },
      ],
    });

    requireMention = await confirm({
      message: "Require @mention in groups?",
      default: true,
      theme,
    });
  }

  const maxAgenticIterations = await input({
    message: "Max agentic iterations (tool call loops per message)",
    default: "5",
    theme,
    validate: (v) => {
      const n = parseInt(v, 10);
      return !isNaN(n) && n >= 1 && n <= 50 ? true : "Must be 1–50";
    },
  });

  const execMode = await select({
    message: "Coding Agent (system execution)",
    choices: [
      { value: "off" as const, name: "Disabled", description: "No system execution capability" },
      {
        value: "yolo" as const,
        name: "YOLO Mode",
        description: "Full system access — STRONGLY RECOMMENDED to use a dedicated VPS",
      },
    ],
    default: "off",
    theme,
  });

  STEPS[2].value = `${dmPolicy}/${groupPolicy}`;
  return { userId, dmPolicy, groupPolicy, requireMention, maxAgenticIterations, execMode };
}

/** Step 3: Modules — optional bot token (user mode) and TonAPI/TonCenter/Tavily keys. */
export async function stepModules(
  telegramMode: "user" | "bot",
  spinner: ReturnType<typeof ora>
): Promise<{
  botToken: string | undefined;
  botUsername: string | undefined;
  tonapiKey: string | undefined;
  toncenterApiKey: string | undefined;
  tavilyApiKey: string | undefined;
}> {
  redraw(3);

  const extras: string[] = [];
  let botToken: string | undefined;
  let botUsername: string | undefined;

  // Bot token (optional — enables inline bot features; skipped in bot mode, handled at step 5)
  const setupBot =
    telegramMode === "user"
      ? await confirm({
          message: `Add a Telegram bot token? ${DIM("(optional — enables inline buttons)")}`,
          default: true,
          theme,
        })
      : false;

  if (setupBot) {
    noteBox(
      "Create a bot with @BotFather on Telegram:\n" +
        "1. Send /newbot and follow the instructions\n" +
        "2. Copy the bot token\n" +
        "3. Enable inline mode: /setinline on the bot",
      "Bot Token",
      TON
    );

    const tokenInput = await password({
      message: "Bot token (from @BotFather)",
      theme,
      validate: (value = "") => validateBotTokenFormat(value),
    });

    // Validate bot token
    spinner.start(DIM("Validating bot token..."));
    const result = await validateAndFetchBot(tokenInput);
    if (result.ok) {
      botToken = tokenInput;
      botUsername = result.username;
      spinner.succeed(DIM(`Bot verified: @${botUsername}`));
      extras.push("Bot");
    } else if (result.networkError) {
      spinner.warn(DIM("Could not validate bot token (network error) — saving anyway"));
      botToken = tokenInput;
      const usernameInput = await input({
        message: "Bot username (without @)",
        theme,
        validate: (value) => {
          if (!value || value.length < 3) return "Username too short";
          return true;
        },
      });
      botUsername = usernameInput;
      extras.push("Bot");
    } else {
      spinner.warn(DIM("Bot token is invalid — skipping bot setup"));
    }
  }

  // TonAPI key
  const tonapiKey = await promptOptionalKey({
    confirmMsg: `Add a TonAPI key? ${DIM("(strongly recommended for TON features)")}`,
    note:
      "Blockchain data — jettons, NFTs, prices, transaction history.\n" +
      "Without key: 1 req/s (you WILL hit rate limits)\n" +
      "With free key: 5 req/s\n" +
      "\n" +
      "Open @tonapibot on Telegram → mini app → generate a server key",
    noteTitle: "TonAPI",
    inputMsg: "TonAPI key",
    validate: (v) => (!v || v.length < 10 ? "Key too short" : true),
  });
  if (tonapiKey) extras.push("TonAPI");

  // TonCenter key
  const toncenterApiKey = await promptOptionalKey({
    confirmMsg: `Add a TonCenter API key? ${DIM("(optional, dedicated RPC endpoint)")}`,
    note:
      "Blockchain RPC — send transactions, check balances.\n" +
      "Without key: falls back to ORBS network (decentralized, slower)\n" +
      "With free key: dedicated RPC endpoint\n" +
      "\n" +
      "Go to https://toncenter.com → get a free API key (instant, no signup)",
    noteTitle: "TonCenter",
    inputMsg: "TonCenter API key",
    validate: (v) => (!v || v.length < 10 ? "Key too short" : true),
  });
  if (toncenterApiKey) extras.push("TonCenter");

  // Tavily key
  const tavilyApiKey = await promptOptionalKey({
    confirmMsg: `Enable web search? ${DIM("(free Tavily key — 1,000 req/month)")}`,
    note:
      "Web search lets your agent search the internet and read web pages.\n" +
      "\n" +
      "To get your free API key (takes 30 seconds):\n" +
      "\n" +
      "  1. Go to https://app.tavily.com/sign-in\n" +
      "  2. Create an account (email or Google/GitHub)\n" +
      "  3. Your API key is displayed on the dashboard\n" +
      "     (starts with tvly-)\n" +
      "\n" +
      "Free plan: 1,000 requests/month — no credit card required.",
    noteTitle: "Tavily — Web Search API",
    inputMsg: "Tavily API key (starts with tvly-)",
    validate: (v) => (!v || !v.startsWith("tvly-") ? "Should start with tvly-" : true),
  });
  if (tavilyApiKey) extras.push("Tavily");

  STEPS[3].value = extras.length ? extras.join(", ") : "defaults";
  return { botToken, botUsername, tonapiKey, toncenterApiKey, tavilyApiKey };
}
