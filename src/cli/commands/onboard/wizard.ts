import { wizardFrame, type StepDef } from "../../prompts.js";
import { type SupportedProvider } from "../../../config/providers.js";
import { type Policy } from "./config-builder.js";

// ── Progress steps ────────────────────────────────────────────────────

export const STEPS: StepDef[] = [
  { label: "Agent", desc: "Name" },
  { label: "Provider", desc: "LLM, key & model" },
  { label: "Config", desc: "Policies" },
  { label: "Modules", desc: "Optional API keys" },
  { label: "Wallet", desc: "TON blockchain" },
  { label: "Telegram", desc: "Credentials" },
  { label: "Connect", desc: "Telegram auth" },
];

// ── Helpers ────────────────────────────────────────────────────────────

export function redraw(currentStep: number): void {
  console.clear();
  console.log();
  console.log(wizardFrame(currentStep, STEPS));
  console.log();
}

// ── Interactive wizard state ──────────────────────────────────────────

/** Mutable state shared across the interactive wizard steps. */
export interface OnboardState {
  selectedProvider: SupportedProvider;
  selectedModel: string;
  apiKey: string;
  localBaseUrl: string;
  gocoonInstance: number;
  apiId: number;
  apiHash: string;
  phone: string;
  authMethod: "phone" | "qr";
  userId: number;
  telegramMode: "user" | "bot";
  botToken: string | undefined;
  botUsername: string | undefined;
  dmPolicy: Policy;
  groupPolicy: Policy;
  requireMention: boolean;
  maxAgenticIterations: string;
  execMode: "off" | "yolo";
  tonapiKey: string | undefined;
  toncenterApiKey: string | undefined;
  tavilyApiKey: string | undefined;
}
