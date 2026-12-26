import {
  input,
  select,
  confirm,
  inquirerTheme as theme,
  noteBox,
  FRAME_WIDTH,
  TON,
  DIM,
  RED,
  WHITE,
  padRight,
  padRightAnsi,
  stripAnsi,
} from "../../prompts.js";
import {
  generateWallet,
  importWallet,
  saveWallet,
  walletExists,
  loadWallet,
  type WalletData,
} from "../../../ton/wallet-service.js";
import type ora from "ora";
import { STEPS, redraw } from "./wizard.js";

async function selectWalletType(
  telegramMode: "user" | "bot",
  defaultType: WalletData["version"]
): Promise<WalletData["version"]> {
  if (telegramMode === "bot") return "w5r1";
  return select<WalletData["version"]>({
    message: "Wallet type",
    default: defaultType,
    theme,
    choices: [
      { value: "w5r1", name: "Existing TON wallet (V5R1)" },
      { value: "tg", name: "Telegram native wallet (TgWallet)" },
    ],
  });
}

/** Prompt for a recovery phrase and import and save the wallet. */
async function importWalletFlow(
  spinner: ReturnType<typeof ora>,
  telegramMode: "user" | "bot"
): Promise<WalletData> {
  const version = await selectWalletType(telegramMode, "w5r1");
  const mnemonicInput = await input({
    message:
      version === "tg"
        ? "Enter your native Telegram recovery phrase (12 or 24 words)"
        : "Enter your 24-word TON mnemonic (space-separated)",
    theme,
    validate: (value = "") => {
      const words = value.trim().split(/\s+/);
      return words.length === 24 || (version === "tg" && words.length === 12)
        ? true
        : `Expected ${version === "tg" ? "12 or 24" : "24"} words, got ${words.length}`;
    },
  });
  spinner.start(DIM("Importing wallet..."));
  const wallet = await importWallet(mnemonicInput.trim().split(/\s+/), version);
  saveWallet(wallet);
  spinner.succeed(DIM(`Wallet imported: ${wallet.address}`));
  return wallet;
}

/** Step 4: Wallet — generate / import / keep, then show the mnemonic backup. */
export async function stepWallet(
  spinner: ReturnType<typeof ora>,
  telegramMode: "user" | "bot"
): Promise<WalletData> {
  redraw(4);

  let wallet: WalletData;
  const existingWallet = walletExists() ? loadWallet() : null;

  if (existingWallet) {
    noteBox(`Existing wallet found: ${existingWallet.address}`, "TON Wallet", TON);

    const walletAction = await select({
      message: "A TON wallet already exists. What do you want to do?",
      default: "keep",
      theme,
      choices: [
        { value: "keep", name: "Keep existing", description: existingWallet.address },
        {
          value: "regenerate",
          name: "Generate new",
          description: "WARNING: old wallet will be lost",
        },
        { value: "import", name: "Import mnemonic", description: "Restore from a recovery phrase" },
      ],
    });

    if (walletAction === "keep") {
      wallet = existingWallet;
    } else if (walletAction === "import") {
      wallet = await importWalletFlow(spinner, telegramMode);
    } else {
      const version = await selectWalletType(telegramMode, "tg");
      spinner.start(DIM("Generating new TON wallet..."));
      wallet = await generateWallet(version);
      saveWallet(wallet);
      spinner.succeed(DIM("New TON wallet generated"));
    }
  } else {
    const walletAction = await select({
      message: "TON Wallet",
      default: "generate",
      theme,
      choices: [
        {
          value: "generate",
          name: "Generate new wallet",
          description: "Create a fresh TON wallet",
        },
        {
          value: "import",
          name: "Import from mnemonic",
          description: "Restore from a recovery phrase",
        },
      ],
    });

    if (walletAction === "import") {
      wallet = await importWalletFlow(spinner, telegramMode);
    } else {
      const version = await selectWalletType(telegramMode, "tg");
      spinner.start(DIM("Generating TON wallet..."));
      wallet = await generateWallet(version);
      saveWallet(wallet);
      spinner.succeed(DIM("TON wallet generated"));
    }
  }

  // Display mnemonic for new/regenerated wallets
  if (!existingWallet || wallet !== existingWallet) {
    const W = FRAME_WIDTH;
    const mnTitle = `  ⚠  BACKUP REQUIRED — WRITE DOWN THESE ${wallet.mnemonic.length} WORDS`;

    console.log();
    console.log(RED(`  ┌${"─".repeat(W)}┐`));
    console.log(RED("  │") + RED.bold(padRight(mnTitle, W)) + RED("│"));
    console.log(RED(`  ├${"─".repeat(W)}┤`));
    console.log(RED("  │") + " ".repeat(W) + RED("│"));

    const cols = 4;
    const wordWidth = Math.max(10, Math.floor((W - 8) / cols) - 5);
    const words = wallet.mnemonic;
    for (let r = 0; r < Math.ceil(words.length / cols); r++) {
      const parts: string[] = [];
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (idx >= words.length) break;
        const num = String(idx + 1).padStart(2, " ");
        parts.push(`${DIM(num + ".")} ${WHITE(padRight(words[idx], wordWidth))}`);
      }
      const line = `  ${parts.join("  ")}`;
      const visPad = W - stripAnsi(line).length;
      console.log(RED("  │") + line + " ".repeat(Math.max(0, visPad)) + RED("│"));
    }

    console.log(RED("  │") + " ".repeat(W) + RED("│"));
    console.log(
      RED("  │") +
        padRightAnsi(DIM("  These words allow you to recover your wallet."), W) +
        RED("│")
    );
    console.log(
      RED("  │") +
        padRightAnsi(DIM("  Without them, you will lose access to your TON."), W) +
        RED("│")
    );
    console.log(
      RED("  │") + padRightAnsi(DIM("  Write them on paper and keep them safe."), W) + RED("│")
    );
    console.log(RED("  │") + " ".repeat(W) + RED("│"));
    console.log(RED(`  └${"─".repeat(W)}┘`));
    console.log();

    await confirm({
      message: "I have written down my seed phrase",
      default: true,
      theme,
    });
  }

  STEPS[4].value = `${wallet.address.slice(0, 8)}...${wallet.address.slice(-4)}`;
  return wallet;
}
