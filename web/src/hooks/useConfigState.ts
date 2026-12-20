import { useEffect, useState, useCallback } from 'react';
import { api, StatusData, MemoryStats, ToolRagStatus, ConfigKeyData } from '../lib/api';
import { mergeModelOptions } from '../lib/model-options';
import { errMsg } from '../lib/utils';

export interface ProviderMeta {
  needsKey: boolean;
  needsBaseUrl: boolean;
  keyHint: string;
  keyPrefix: string | null;
  consoleUrl: string;
  displayName: string;
}

export function useConfigState() {
  const [status, setStatus] = useState<StatusData | null>(null);
  const [stats, setStats] = useState<MemoryStats | null>(null);
  const [toolRag, setToolRag] = useState<ToolRagStatus | null>(null);
  const [configKeys, setConfigKeys] = useState<ConfigKeyData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modelOptions, setModelOptions] = useState<Array<{ value: string; name: string }>>([]);

  // Provider switch gating state
  const [pendingProvider, setPendingProvider] = useState<string | null>(null);
  const [pendingMeta, setPendingMeta] = useState<ProviderMeta | null>(null);
  const [pendingApiKey, setPendingApiKey] = useState('');
  const [pendingValidating, setPendingValidating] = useState(false);
  const [pendingError, setPendingError] = useState<string | null>(null);

  // Server input state — last known values from API (for dirty detection)
  const [serverInputs, setServerInputs] = useState<Record<string, string>>({});

  // Local input state — decoupled from server values to avoid sending empty/partial values
  const [localInputs, setLocalInputs] = useState<Record<string, string>>({});

  const loadData = useCallback(() => {
    return Promise.all([api.getStatus(), api.getMemoryStats(), api.getConfigKeys(), api.getToolRag()])
      .then(([statusRes, statsRes, configRes, ragRes]) => {
        setStatus(statusRes.data);
        setStats(statsRes.data);
        setToolRag(ragRes.data);
        setConfigKeys(configRes.data);
        // Sync both server and local inputs from API values
        const inputs: Record<string, string> = {};
        for (const c of configRes.data) {
          if (c.value != null) inputs[c.key] = c.value;
        }
        setServerInputs(inputs);
        setLocalInputs(inputs);
        setLoading(false);
      })
      .catch((err) => {
        setError(err.message);
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const getLocal = (key: string): string => localInputs[key] ?? '';
  const getServer = (key: string): string => serverInputs[key] ?? '';
  const cancelLocal = (key: string): void => {
    setLocalInputs((prev) => ({ ...prev, [key]: serverInputs[key] ?? '' }));
  };

  const saveConfig = async (key: string, value: string) => {
    if (!value.trim()) return; // never send empty values
    try {
      setError(null);
      await api.setConfigKey(key, value.trim());
      await loadData();
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const saveToolRag = async (update: { enabled?: boolean; topK?: number; alwaysInclude?: string[]; skipUnlimitedProviders?: boolean }) => {
    try {
      const res = await api.updateToolRag(update);
      setToolRag(res.data);
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const setLocal = (key: string, value: string) => {
    setLocalInputs((prev) => ({ ...prev, [key]: value }));
  };

  // Load model options without mutating the configured selection
  const currentProvider = getLocal('agent.provider');
  const currentModel = getLocal('agent.model');
  useEffect(() => {
    if (!currentProvider) return;
    let cancelled = false;
    setModelOptions([]);
    api.getModelsForProvider(currentProvider).then((res) => {
      if (cancelled) return;
      const models = mergeModelOptions(
        res.data.map((m) => ({ value: m.value, name: m.name })),
        currentModel
      );
      setModelOptions(models);
    }).catch(() => { if (!cancelled) setModelOptions([]); });
    return () => { cancelled = true; };
  }, [currentProvider, currentModel]);

  // Handle provider change — gate on API key
  const handleProviderChange = async (newProvider: string) => {
    if (newProvider === currentProvider || pendingValidating) return;
    setError(null);
    try {
      const res = await api.getProviderMeta(newProvider);
      const meta = res.data;
      if (!meta.needsKey && !meta.needsBaseUrl) {
        // No key needed — save directly
        await api.switchProvider(newProvider);
        await loadData();
        setPendingProvider(null);
        setPendingMeta(null);
      } else {
        // Show the gated transition zone
        setPendingProvider(newProvider);
        setPendingMeta(meta);
        setPendingApiKey(meta.needsBaseUrl ? 'http://localhost:11434/v1' : '');
        setPendingError(null);
      }
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const handleProviderConfirm = async () => {
    if (!pendingProvider || !pendingMeta || pendingValidating) return;
    const input = pendingApiKey.trim();
    if (!input) {
      setPendingError(pendingMeta.needsBaseUrl ? 'Base URL is required' : 'API key is required');
      return;
    }
    setPendingValidating(true);
    setPendingError(null);
    try {
      await api.switchProvider(pendingProvider, pendingMeta.needsBaseUrl ? { baseUrl: input } : { apiKey: input });
      await loadData();
      setPendingProvider(null);
      setPendingMeta(null);
      setPendingApiKey('');
    } catch (err) {
      setPendingError(errMsg(err));
    } finally {
      setPendingValidating(false);
    }
  };

  const handleProviderCancel = () => {
    setPendingProvider(null);
    setPendingMeta(null);
    setPendingApiKey('');
    setPendingError(null);
  };

  return {
    loading, error, setError, status, stats, toolRag, configKeys,
    localInputs, getLocal, getServer, setLocal, cancelLocal, saveConfig, saveToolRag,
    modelOptions, pendingProvider, pendingMeta, pendingApiKey, setPendingApiKey,
    pendingValidating, pendingError, setPendingError,
    handleProviderChange, handleProviderConfirm, handleProviderCancel, loadData,
  };
}
