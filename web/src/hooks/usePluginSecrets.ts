import { useState } from 'react';
import { api, type PluginSecretsInfo } from '../lib/api';
import { useConfirm } from '../components/ConfirmDialog';
import { errMsg } from '../lib/utils';
import { toast } from '../lib/toast';

export function usePluginSecrets(setError: (message: string) => void) {
  const confirm = useConfirm();
  // Inline secrets state (installed tab)
  const [expandedSecrets, setExpandedSecrets] = useState<string | null>(null);
  const [secretsInfo, setSecretsInfo] = useState<PluginSecretsInfo | null>(null);
  const [editingSecret, setEditingSecret] = useState<string | null>(null);
  const [secretInput, setSecretInput] = useState('');

  // Inline secrets helpers
  const toggleSecrets = async (pluginId: string) => {
    if (expandedSecrets === pluginId) {
      setExpandedSecrets(null);
      setEditingSecret(null);
      return;
    }
    try {
      const res = await api.getPluginSecrets(pluginId);
      setSecretsInfo(res.data);
      setExpandedSecrets(pluginId);
      setEditingSecret(null);
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const saveSecret = async (pluginId: string, key: string) => {
    if (!secretInput.trim()) return;
    try {
      await api.setPluginSecret(pluginId, key, secretInput.trim());
      setEditingSecret(null);
      setSecretInput('');
      const res = await api.getPluginSecrets(pluginId);
      setSecretsInfo(res.data);
      toast.success('Secret saved');
    } catch (err) {
      setError(errMsg(err));
      toast.error(errMsg(err));
    }
  };

  const removeSecret = async (pluginId: string, key: string) => {
    if (!(await confirm({ message: `Remove secret "${key}"?`, destructive: true, confirmLabel: 'Remove' }))) return;
    try {
      await api.unsetPluginSecret(pluginId, key);
      const res = await api.getPluginSecrets(pluginId);
      setSecretsInfo(res.data);
      toast.success('Secret removed');
    } catch (err) {
      setError(errMsg(err));
      toast.error(errMsg(err));
    }
  };

  return { expandedSecrets, secretsInfo, editingSecret, setEditingSecret, secretInput, setSecretInput, toggleSecrets, saveSecret, removeSecret };
}
