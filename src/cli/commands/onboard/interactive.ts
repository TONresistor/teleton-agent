import {
  type createPrompter,
  input,
  select,
  confirm,
  inquirerTheme as theme,
  wizardFrame,
  noteBox,
  finalSummaryBox,
  TON,
  GREEN,
  DIM,
  RED,
} from "../../prompts.js";
import { ensureWorkspace, isNewWorkspace, type Workspace } from "../../../workspace/manager.js";
import { writeFileSync, readFileSync, existsSync } from "fs";
import ora from "ora";
import type { OnboardOptions } from "../onboard.js";
import { STEPS, redraw, type OnboardState } from "./wizard.js";
import { stepProvider } from "./provider-step.js";
import { stepWallet } from "./wallet-step.js";
import { stepTelegram, stepConnect } from "./telegram-step.js";
import { stepConfig, stepModules } from "./settings-step.js";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Step 0: Agent — security warning, workspace, name, Telegram mode.
 * Returns the workspace/spinner shared by later steps, plus the agent name and
 * mode. Returns null when the user declines to overwrite an existing config.
 */
async function stepAgent(
  options: OnboardOptions,
  prompter: ReturnType<typeof createPrompter>
): Promise<{
  workspace: Workspace;
  spinner: ReturnType<typeof ora>;
  agentName: string;
  telegramMode: "user" | "bot";
} | null> {
  redraw(0);

  noteBox(
    "Your Teleton agent will have FULL CONTROL over:\n" +
      "\n" +
      "  • TELEGRAM: Read, send, and delete messages on your behalf\n" +
      "  • TON WALLET: A new wallet will be generated that the agent\n" +
      "    can use to send transactions autonomously\n" +
      "\n" +
      "We strongly recommend using a dedicated Telegram account.\n" +
      "Only fund the generated wallet with amounts you're comfortable\n" +
      "letting the agent manage.",
    "Security Warning",
    RED
  );

  const acceptRisk = await confirm({
    message: "I understand the risks and want to continue",
    default: false,
    theme,
  });

  if (!acceptRisk) {
    console.log(`\n  ${DIM("Setup cancelled — you must accept the risks to continue.")}\n`);
    process.exit(1);
  }

  // Workspace
  const spinner = ora({ color: "cyan" });
  spinner.start(DIM("Creating workspace..."));
  const workspace = await ensureWorkspace({
    workspaceDir: options.workspace,
    ensureTemplates: true,
    silent: true,
  });
  const isNew = isNewWorkspace(workspace);
  spinner.succeed(DIM(`Workspace: ${workspace.root}`));

  if (!isNew) {
    prompter.warn("Existing configuration detected");
    const shouldOverwrite = await confirm({
      message: "Overwrite existing configuration?",
      default: false,
      theme,
    });
    if (!shouldOverwrite) {
      console.log(`\n  ${DIM("Setup cancelled — existing configuration preserved.")}\n`);
      return null;
    }
  }

  // Agent name
  const agentName = await input({
    message: "Give your agent a name (optional)",
    default: "Agent",
    theme,
  });

  if (agentName && agentName.trim() && existsSync(workspace.identityPath)) {
    const identity = readFileSync(workspace.identityPath, "utf-8");
    const updated = identity.replace("[Your name - pick one or ask your human]", agentName.trim());
    writeFileSync(workspace.identityPath, updated, "utf-8");
  }

  const telegramMode = await select({
    message: "Telegram mode",
    default: "user",
    theme,
    choices: [
      {
        value: "user" as const,
        name: "User Account (full power)",
        description: "Log in with your personal Telegram account",
      },
      {
        value: "bot" as const,
        name: "Bot Telegram (simpler setup)",
        description: "Use a Telegram bot token — no phone number needed",
      },
    ],
  });

  STEPS[0].value = agentName;
  return { workspace, spinner, agentName, telegramMode };
}

export async function runInteractiveOnboarding(
  options: OnboardOptions,
  prompter: ReturnType<typeof createPrompter>
): Promise<void> {
  // ── Mutable shared state ──
  const state: OnboardState = {
    selectedProvider: "anthropic",
    selectedModel: "",
    apiKey: "",
    localBaseUrl: "",
    gocoonInstance: 10000,
    apiId: 0,
    apiHash: "",
    phone: "",
    authMethod: "phone",
    userId: 0,
    telegramMode: "user",
    botToken: undefined,
    botUsername: undefined,
    dmPolicy: "admin-only",
    groupPolicy: "admin-only",
    requireMention: true,
    maxAgenticIterations: "5",
    execMode: "off",
    tonapiKey: undefined,
    toncenterApiKey: undefined,
    tavilyApiKey: undefined,
  };

  // Intro
  console.clear();
  console.log();
  console.log(wizardFrame(0, STEPS));
  console.log();
  await sleep(800);

  // Step 0: Agent
  const agentResult = await stepAgent(options, prompter);
  if (!agentResult) return; // user declined to overwrite existing config
  const { workspace, spinner } = agentResult;
  state.telegramMode = agentResult.telegramMode;

  // Step 1: Provider
  const provider = await stepProvider(options, prompter);
  state.selectedProvider = provider.selectedProvider;
  state.apiKey = provider.apiKey;
  state.localBaseUrl = provider.localBaseUrl;
  state.gocoonInstance = provider.gocoonInstance;
  state.selectedModel = provider.selectedModel;

  // Step 2: Config
  const cfg = await stepConfig(options, state.telegramMode);
  state.userId = cfg.userId;
  state.dmPolicy = cfg.dmPolicy;
  state.groupPolicy = cfg.groupPolicy;
  state.requireMention = cfg.requireMention;
  state.maxAgenticIterations = cfg.maxAgenticIterations;
  state.execMode = cfg.execMode;

  // Step 3: Modules
  const modules = await stepModules(state.telegramMode, spinner);
  state.botToken = modules.botToken;
  state.botUsername = modules.botUsername;
  state.tonapiKey = modules.tonapiKey;
  state.toncenterApiKey = modules.toncenterApiKey;
  state.tavilyApiKey = modules.tavilyApiKey;

  // Step 4: Wallet (produced + persisted inside the step; not needed downstream)
  await stepWallet(spinner, state.telegramMode);

  // Step 5: Telegram
  const telegram = await stepTelegram(options, state.telegramMode, spinner);
  if (telegram.botToken !== undefined) state.botToken = telegram.botToken;
  if (telegram.botUsername !== undefined) state.botUsername = telegram.botUsername;
  if (telegram.apiId !== undefined) state.apiId = telegram.apiId;
  if (telegram.apiHash !== undefined) state.apiHash = telegram.apiHash;
  if (telegram.phone !== undefined) state.phone = telegram.phone;
  if (telegram.authMethod !== undefined) state.authMethod = telegram.authMethod;

  // Step 6: Connect
  const telegramConnected = await stepConnect(state, workspace, spinner, prompter);

  // ════════════════════════════════════════════════════════════════════
  // Final summary
  // ════════════════════════════════════════════════════════════════════
  console.clear();
  console.log();
  console.log(wizardFrame(STEPS.length, STEPS));
  console.log();
  console.log(finalSummaryBox(STEPS, telegramConnected));
  console.log();
  console.log(
    `  ${GREEN.bold("✔")} ${GREEN.bold("Setup complete!")} ${DIM(`Config saved to ${workspace.configPath}`)}`
  );
  console.log(`  ${TON.bold("⚡")} Good luck!\n`);
}
