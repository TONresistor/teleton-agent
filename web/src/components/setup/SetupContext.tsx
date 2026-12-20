import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode, type Dispatch, type SetStateAction } from 'react';
import { setup, SetupConfig } from '../../lib/api';
import { errMsg } from '../../lib/utils';

// ── Step metadata ───────────────────────────────────────────────────

const ALL_STEPS = [
  { id: 'welcome',  label: 'Welcome' },
  { id: 'provider', label: 'Provider' },
  { id: 'config',   label: 'Config' },
  { id: 'wallet',   label: 'Wallet' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'connect',  label: 'Connect' },
];

const BOT_EXCLUDED_STEPS = new Set(['telegram', 'connect']);

export function getSteps(telegramMode: 'user' | 'bot') {
  if (telegramMode === 'bot') return ALL_STEPS.filter((s) => !BOT_EXCLUDED_STEPS.has(s.id));
  return ALL_STEPS;
}

// ── Shared types ────────────────────────────────────────────────────

export interface WizardData {
  riskAccepted: boolean;
  agentName: string;
  provider: string;
  apiKey: string;
  gocoonPort: number;
  localUrl: string;
  apiId: number;
  apiHash: string;
  phone: string;
  userId: number;
  mode: 'quick' | 'advanced';
  telegramMode: 'user' | 'bot';
  model: string;
  customModel: string;
  dmPolicy: string;
  groupPolicy: string;
  requireMention: boolean;
  maxIterations: number;
  botToken: string;
  botUsername: string;
  tonapiKey: string;
  toncenterKey: string;
  tavilyKey: string;
  walletAction: 'keep' | 'generate' | 'import' | 'telegram' | 'create-telegram';
  walletAddress: string;
  mnemonicSaved: boolean;
  authSessionId: string;
  telegramUser: { id: number; firstName: string; username: string; phone?: string } | null;
  authMode: 'qr' | 'phone';
  skipConnect: boolean;
  webuiEnabled: boolean;
  execMode: 'off' | 'yolo';
}

export interface StepProps {
  data: WizardData;
  onChange: Dispatch<SetStateAction<WizardData>>;
}

const DEFAULTS: WizardData = {
  riskAccepted: false,
  agentName: 'Agent',
  provider: '',
  apiKey: '',
  gocoonPort: 10000,
  localUrl: 'http://localhost:11434/v1',
  apiId: 0,
  apiHash: '',
  phone: '',
  userId: 0,
  mode: 'quick',
  telegramMode: 'user',
  model: '',
  customModel: '',
  dmPolicy: 'admin-only',
  groupPolicy: 'admin-only',
  requireMention: true,
  maxIterations: 5,
  botToken: '',
  botUsername: '',
  tonapiKey: '',
  toncenterKey: '',
  tavilyKey: '',
  walletAction: 'generate',
  walletAddress: '',
  mnemonicSaved: false,
  authSessionId: '',
  telegramUser: null,
  authMode: 'qr',
  skipConnect: false,
  webuiEnabled: false,
  execMode: 'off',
};

// ── Validation ──────────────────────────────────────────────────────

function validateStep(step: number, data: WizardData): boolean {
  switch (step) {
    case 0:
      return data.riskAccepted;
    case 1:
      if (!data.provider) return false;
      if (data.provider === 'gocoon') {
        return data.gocoonPort >= 1 && data.gocoonPort <= 65535;
      }
      if (data.provider === 'local') {
        try { new URL(data.localUrl); return true; }
        catch { return false; }
      }
      if (data.provider === 'codex' || data.provider === 'grok-build') return true;
      return data.apiKey.length > 0;
    case 2: {
      // Config
      if (data.provider !== 'gocoon' && data.provider !== 'local') {
        const modelValue = data.model === '__custom__' ? data.customModel : data.model;
        if (!modelValue) return false;
      }
      if (data.telegramMode === 'bot' && !data.botToken) return false;
      return data.userId > 0 && data.maxIterations >= 1 && data.maxIterations <= 50;
    }
    case 3:
      // Wallet: if generated/imported, must confirm mnemonic saved
      if (data.walletAction === 'telegram') return data.telegramMode === 'user';
      if (data.walletAction === 'keep') return true;
      if (!data.walletAddress) return false;
      return data.mnemonicSaved;
    case 4:
      // Telegram — phone required only for phone auth mode
      if (data.apiId <= 0 || data.apiHash.length < 10) return false;
      if (data.authMode === 'phone') return data.phone.startsWith('+');
      return true;
    case 5:
      if (data.walletAction === 'create-telegram') return data.mnemonicSaved && !!data.walletAddress;
      return data.telegramUser !== null && (data.authMode === 'phone' || !!data.telegramUser.phone || /^\+\d{5,15}$/.test(data.phone));
    default:
      return false;
  }
}

// ── Context ─────────────────────────────────────────────────────────

interface SetupContextValue {
  step: number;
  data: WizardData;
  loading: boolean;
  error: string;
  saved: boolean;
  launching: boolean;
  launchError: string;
  canAdvance: boolean;
  setData: Dispatch<SetStateAction<WizardData>>;
  next: () => void;
  prev: () => void;
  handleSave: () => Promise<void>;
  handleLaunch: () => Promise<void>;
}

const SetupContext = createContext<SetupContextValue | null>(null);

export function useSetup(): SetupContextValue {
  const ctx = useContext(SetupContext);
  if (!ctx) throw new Error('useSetup must be used inside SetupProvider');
  return ctx;
}

// ── Provider ────────────────────────────────────────────────────────

export function SetupProvider({ children }: { children: ReactNode }) {
  const [step, setStep] = useState(0);
  const [data, setData] = useState<WizardData>(DEFAULTS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState('');

  const steps = getSteps(data.telegramMode);
  const canAdvance = validateStep(step, data);

  const next = useCallback(() => {
    if (canAdvance) setStep((s) => Math.min(s + 1, steps.length - 1));
  }, [canAdvance, steps.length]);

  const prev = useCallback(() => {
    setStep((s) => Math.max(s - 1, 0));
  }, []);

  const buildConfig = useCallback((): SetupConfig => {
    const resolvedModel =
      data.model === '__custom__'
        ? data.customModel
        : data.model || undefined;

    const qrPhone = data.authMode === 'qr' ? data.telegramUser?.phone : undefined;
    return {
      agent: {
        provider: data.provider,
        ...(data.provider !== 'gocoon' && data.provider !== 'local' && data.apiKey ? { api_key: data.apiKey } : {}),
        ...(data.provider === 'local' ? { base_url: data.localUrl } : {}),
        ...(resolvedModel ? { model: resolvedModel } : {}),
        max_agentic_iterations: data.maxIterations,
      },
      telegram: {
        ...(data.telegramMode === 'bot' ? { mode: 'bot' as const } : {}),
        api_id: data.apiId,
        api_hash: data.apiHash,
        phone: qrPhone ? `+${qrPhone.replace(/^\+/, '')}` : data.phone,
        admin_ids: [data.userId],
        owner_id: data.userId,
        dm_policy: data.telegramMode === 'bot' ? 'admin-only' : data.dmPolicy,
        group_policy: data.groupPolicy,
        require_mention: data.telegramMode === 'bot' ? true : data.requireMention,
        ...(data.botToken ? { bot_token: data.botToken } : {}),
        ...(data.botUsername ? { bot_username: data.botUsername } : {}),
      },
      ...(data.provider === 'gocoon' ? { gocoon: { port: data.gocoonPort } } : {}),
      ...(data.tonapiKey ? { tonapi_key: data.tonapiKey } : {}),
      ...(data.toncenterKey ? { toncenter_api_key: data.toncenterKey } : {}),
      ...(data.tavilyKey ? { tavily_api_key: data.tavilyKey } : {}),
      capabilities: { exec: { mode: data.execMode } },
      webui: { enabled: true },
    };
  }, [data]);

  // Final save: writes config.yaml and marks the wizard complete (→ SetupComplete).
  const handleSave = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (data.walletAction === 'telegram' && data.telegramMode === 'user') {
        const wallet = await setup.useTelegramWallet(data.authSessionId, data.walletAddress);
        if (!wallet.exists) {
          setData((current) => ({ ...current, walletAction: 'create-telegram', mnemonicSaved: false }));
          return;
        }
        setData((current) => ({ ...current, walletAction: 'keep', walletAddress: wallet.address ?? '' }));
      }
      await setup.saveConfig(buildConfig());
      setSaved(true);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setLoading(false);
    }
  }, [buildConfig, data]);

  // Once launched, the setup endpoint no longer exists. Retry only the handoff.
  const launchToken = useRef<string | null>(null);
  const handleLaunch = useCallback(async () => {
    setLaunching(true);
    setLaunchError('');
    try {
      launchToken.current ??= (await setup.launch()).token;
      await setup.pollHealth();
      window.location.replace(`/auth/exchange?token=${encodeURIComponent(launchToken.current)}`);
    } catch (err) {
      setLaunchError(err instanceof TypeError
        ? 'Could not reach the setup server. Check your connection and try again.'
        : errMsg(err));
      setLaunching(false);
    }
  }, []);

  // Wait for QR authorization before validating the required account phone.
  // If Telegram omits it, ConnectStep collects it for a manual save.
  useEffect(() => {
    if (step !== steps.length - 1 || data.telegramMode !== 'user' || !data.telegramUser) return;
    if (data.walletAction === 'create-telegram') return;
    if (data.authMode === 'qr' && !data.telegramUser.phone) return;
    if (!saved && !loading && !error) void handleSave();
  }, [step, steps.length, data.telegramMode, data.telegramUser, data.authMode, data.walletAction, saved, loading, error, handleSave]);

  return (
    <SetupContext.Provider
      value={{
        step,
        data,
        loading,
        error,
        saved,
        launching,
        launchError,
        canAdvance,
        setData,
        next,
        prev,
        handleSave,
        handleLaunch,
      }}
    >
      {children}
    </SetupContext.Provider>
  );
}
