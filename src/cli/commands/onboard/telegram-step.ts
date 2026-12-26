import {
  type createPrompter,
  input,
  select,
  confirm,
  password,
  inquirerTheme as theme,
  noteBox,
  TON,
  GREEN,
  CYAN,
  DIM,
} from "../../prompts.js";
import { type Workspace } from "../../../workspace/manager.js";
import { TELETON_ROOT } from "../../../workspace/paths.js";
import { writeFileSync } from "fs";
import { join } from "path";
import { TelegramUserClient } from "../../../telegram/client.js";
import YAML from "yaml";
import { getErrorMessage } from "../../../utils/errors.js";
import type ora from "ora";
import type { OnboardOptions } from "../onboard.js";
import { buildConfig } from "./config-builder.js";
import { validateAndFetchBot, validateBotTokenFormat } from "./telegram-validation.js";
import { authenticateWithQr } from "./qr-auth.js";
import { STEPS, redraw, type OnboardState } from "./wizard.js";

/**
 * Step 5: Telegram — bot token (bot mode) or API credentials and auth method (user mode).
 * In bot mode it returns the resolved bot token/username; in user mode it
 * returns the captured credentials. Unset fields keep their incoming values.
 */
export async function stepTelegram(
  options: OnboardOptions,
  telegramMode: "user" | "bot",
  spinner: ReturnType<typeof ora>
): Promise<{
  botToken?: string;
  botUsername?: string;
  apiId?: number;
  apiHash?: string;
  phone?: string;
  authMethod?: "phone" | "qr";
}> {
  redraw(5);

  if (telegramMode === "bot") {
    noteBox(
      "Create or use an existing bot with @BotFather on Telegram:\n" +
        "1. Send /newbot and follow the instructions\n" +
        "2. Copy the bot token (format: 123456:ABC-DEF...)\n" +
        "3. Start the bot by sending /start to it",
      "Bot Token",
      TON
    );

    const tokenInput = await password({
      message: "Bot token (from @BotFather)",
      theme,
      validate: (value = "") => validateBotTokenFormat(value),
    });
    const botToken = tokenInput;
    let botUsername: string | undefined;

    // Validate and fetch bot username
    spinner.start(DIM("Validating bot token..."));
    const result = await validateAndFetchBot(botToken);
    if (result.ok) {
      botUsername = result.username;
      spinner.succeed(DIM(`Bot verified: @${botUsername}`));
    } else if (result.networkError) {
      spinner.warn(DIM("Could not validate bot token (network error) — saving anyway"));
    } else {
      spinner.warn(DIM("Bot token validation failed — saving anyway"));
    }

    STEPS[5].value = botUsername ? `@${botUsername}` : "bot token set";
    return { botToken, botUsername };
  }

  noteBox(
    "To get your API credentials:\n" +
      "\n" +
      "  1. Go to https://my.telegram.org/apps\n" +
      "  2. Log in with your phone number\n" +
      '  3. Click "API development tools"\n' +
      "  4. Create an application (any name/short name works)\n" +
      "  5. Copy the API ID (number) and API Hash (hex string)\n" +
      "\n" +
      "⚠ Do NOT use a VPN — Telegram will block the login page.",
    "Telegram",
    TON
  );

  const envApiId = process.env.TELETON_TG_API_ID;
  const envApiHash = process.env.TELETON_TG_API_HASH;
  const envPhone = process.env.TELETON_TG_PHONE;

  const apiIdStr = options.apiId
    ? options.apiId.toString()
    : await input({
        message: envApiId ? "API ID (from env)" : "API ID (from my.telegram.org)",
        default: envApiId,
        theme,
        validate: (value) => {
          if (!value || isNaN(parseInt(value))) return "Invalid API ID (must be a number)";
          return true;
        },
      });
  const apiId = parseInt(apiIdStr);

  const apiHash = options.apiHash
    ? options.apiHash
    : await input({
        message: envApiHash ? "API Hash (from env)" : "API Hash (from my.telegram.org)",
        default: envApiHash,
        theme,
        validate: (value) => {
          if (!value || value.length < 10) return "Invalid API Hash";
          return true;
        },
      });

  const authMethod = await select({
    message: "Telegram login method",
    default: "phone",
    theme,
    choices: [
      { value: "qr" as const, name: "Scan QR code in this terminal" },
      { value: "phone" as const, name: "Enter phone number and verification code" },
    ],
  });

  const phone =
    authMethod === "phone"
      ? options.phone ||
        (await input({
          message: envPhone ? "Phone number (from env)" : "Phone number (international format)",
          default: envPhone,
          theme,
          validate: (value) => {
            if (!value || !value.startsWith("+")) return "Must start with +";
            return true;
          },
        }))
      : "";

  STEPS[5].value = authMethod === "qr" ? "QR code" : phone;
  return { apiId, apiHash, phone, authMethod };
}

/** Step 6: Connect — build+save config, optionally authenticate with Telegram. */
export async function stepConnect(
  state: OnboardState,
  workspace: Workspace,
  spinner: ReturnType<typeof ora>,
  prompter: ReturnType<typeof createPrompter>
): Promise<boolean> {
  redraw(6);

  // Build config (shared with the non-interactive flow via buildConfig)
  const config = buildConfig({
    provider: state.selectedProvider,
    apiKey: state.apiKey,
    baseUrl: state.selectedProvider === "local" ? state.localBaseUrl : undefined,
    model: state.selectedModel,
    maxAgenticIterations: parseInt(state.maxAgenticIterations, 10),
    telegramMode: state.telegramMode,
    apiId: state.apiId,
    apiHash: state.apiHash,
    phone: state.phone,
    userId: state.userId,
    dmPolicy: state.dmPolicy,
    groupPolicy: state.groupPolicy,
    requireMention: state.requireMention,
    execMode: state.execMode,
    botToken: state.botToken,
    botUsername: state.botUsername,
    tonapiKey: state.tonapiKey,
    toncenterApiKey: state.toncenterApiKey,
    tavilyApiKey: state.tavilyApiKey,
    gocoonPort: state.selectedProvider === "gocoon" ? state.gocoonInstance : undefined,
    sessionPath: workspace.sessionPath,
    workspaceRoot: workspace.root,
  });

  // Phone and bot setups already have all required fields. QR setup receives
  // the account phone only after Telegram authorizes the scan.
  if (state.authMethod !== "qr" || state.telegramMode === "bot") {
    spinner.start(DIM("Saving configuration..."));
    writeFileSync(workspace.configPath, YAML.stringify(config), { encoding: "utf-8", mode: 0o600 });
    spinner.succeed(DIM(`Configuration saved: ${workspace.configPath}`));
  }

  // Telegram authentication
  let telegramConnected = false;
  if (state.telegramMode === "bot") {
    console.log(`\n  ${DIM("Bot mode — no Telegram auth required. Ready to start.")}\n`);
    STEPS[6].value = "Bot mode ✓";
    telegramConnected = true;
  } else {
    const connectNow = await confirm({
      message:
        state.authMethod === "qr"
          ? "Connect to Telegram now with a QR code?"
          : `Connect to Telegram now? ${DIM("(verification code will be sent to your phone)")}`,
      default: true,
      theme,
    });

    if (connectNow) {
      if (state.authMethod === "phone") {
        console.log(
          `\n  ${DIM("Connecting to Telegram... Check your phone for the verification code.")}`
        );
      }
      try {
        let me: { firstName?: string; username?: string; phone?: string } | undefined;
        if (state.authMethod === "qr") {
          me = await authenticateWithQr(state.apiId, state.apiHash);
          state.phone = me.phone ? (me.phone.startsWith("+") ? me.phone : `+${me.phone}`) : "";
        } else {
          const sessionPath = join(TELETON_ROOT, "telegram_session.txt");
          const client = new TelegramUserClient({
            apiId: state.apiId,
            apiHash: state.apiHash,
            phone: state.phone,
            sessionPath,
          });
          await client.connect();
          me = client.getMe();
          await client.disconnect();
        }
        telegramConnected = true;
        const displayName = `${me?.firstName || ""}${me?.username ? ` (@${me.username})` : ""}`;
        console.log(`  ${GREEN("✓")} ${DIM("Telegram connected as")} ${CYAN(displayName)}\n`);
        STEPS[6].value = `Connected${me?.username ? ` (@${me.username})` : ""}`;
      } catch (error) {
        prompter.warn(
          `Telegram connection failed: ${getErrorMessage(error)}\n` +
            "You can authenticate later when running: teleton start"
        );
        STEPS[6].value = "Auth on first start";
      }
    } else {
      console.log(`\n  ${DIM("You can authenticate later when running: teleton start")}\n`);
      STEPS[6].value = "Auth on first start";
    }
  }

  // QR auth normally supplies the account phone. Collect it only when Telegram
  // omitted it or QR auth was skipped, so the saved user config remains valid.
  if (state.telegramMode === "user" && !state.phone) {
    state.phone = await input({
      message: "Account phone number (international format, required by config)",
      theme,
      validate: (value) => (value?.startsWith("+") ? true : "Must start with +"),
    });
  }
  if (
    state.telegramMode === "user" &&
    (state.authMethod === "qr" || config.telegram.phone !== state.phone)
  ) {
    config.telegram.phone = state.phone;
    writeFileSync(workspace.configPath, YAML.stringify(config), { encoding: "utf-8", mode: 0o600 });
  }

  return telegramConnected;
}
