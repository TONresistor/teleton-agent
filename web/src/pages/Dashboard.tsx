import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAgentStatus } from '../hooks/useAgentStatus';
import { useConfigState } from '../hooks/useConfigState';
import { useResource } from '../hooks/useResource';
import { AgentControl } from '../components/AgentControl';
import { ModeSwitch } from '../components/ModeSwitch';
import { AllowLists } from '../components/AllowLists';
import { ExecSettingsPanel } from '../components/ExecSettingsPanel';
import { Segmented } from '../components/Segmented';
import { DashboardDialog, DashboardPicker } from '../components/DashboardDialog';
import { DashboardChats } from '../components/DashboardChats';
import { ModelSelect } from '../components/ModelSelect';
import { ProviderSwitchZone, PROVIDER_OPTIONS, PROVIDER_LABELS } from '../components/ProviderControl';
import { api, type StatusData, type ConversationChat } from '../lib/api';
import { timeAgo } from '../lib/utils';
import { SkeletonRows } from '../components/Skeleton';
import { Alert } from '../components/Alert';
import { TokenActivity } from '../components/TokenActivity';
import { GramIcon } from '../components/GramIcon';

const POLICIES = [
  { value: 'open', label: 'All' },
  { value: 'allowlist', label: 'Allow list' },
  { value: 'admin-only', label: 'Admins' },
  { value: 'disabled', label: 'Off' },
];

function AgentSummary({ status, chat, onOpen }: {
  status: StatusData;
  chat?: ConversationChat;
  onOpen: (chat: ConversationChat) => void;
}) {
  const { state, error } = useAgentStatus();
  const name = status.agentIdentity?.firstName || 'Agent';
  const activity = status.agentActivity;
  const label = error ? 'Unavailable' : { stopped: 'Stopped', starting: 'Starting…', running: 'Running', stopping: 'Stopping…' }[state];
  const chatName = chat?.title || chat?.username || activity?.lastChatName || chat?.id;
  const age = activity?.lastProcessedAt ? timeAgo(activity.lastProcessedAt / 1000) : null;
  const when = !age || age === 'now' ? 'just now' : /^\d+[mhd]$/.test(age)
    ? age.replace(/m$/, ' min') + ' ago' : 'on ' + age;

  return (
    <>
      <div className="dash-line">
        <div className="dash-agent-avatar" aria-hidden="true">{Array.from(name)[0].toUpperCase()}</div>
        <div className="dash-id">
          <div className="dash-line">
            <h2 title={name}>{name}</h2>
            <span className="dash-state" data-running={state === 'running' && !error}>{label}</span>
            <AgentControl agentName={name} />
          </div>
          {status.agentIdentity?.username && <div className="dash-handle">@{status.agentIdentity.username}</div>}
        </div>
      </div>
      <div className="dash-status">
        <div>{error ? 'Activity unavailable' : state !== 'running' ? 'Agent ' + label.toLowerCase()
          : activity?.processing ? 'Processing a message' : 'Waiting for messages'}</div>
        <div className="dash-last">
          {age ? 'Last active ' + when : 'No recent processing yet'}
          {age && chatName && <> in {chat
            ? <button onClick={() => onOpen(chat)} title={chatName}><span>{chatName}</span> <b className="dash-arrow" /></button>
            : chatName}</>}
        </div>
      </div>
    </>
  );
}

export function Dashboard() {
  const config = useConfigState();
  const { loading, error, setError, status, stats, getLocal, saveConfig, pendingMeta } = config;
  const navigate = useNavigate();
  const [live, setLive] = useState<StatusData | null>(null);
  const [selected, setSelected] = useState<ConversationChat | null>(null);
  const [showPolicy, setShowPolicy] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState('');
  const [showWallet, setShowWallet] = useState(false);
  const [provider, setProvider] = useState('');
  const wallet = useResource(() => api.getWallet().then(r => r.data), []);
  const chats = useResource(() => api.getConversations().then(r => r.data ?? []), []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const { data } = await api.getStatus();
        if (active) setLive(data);
      } catch {
        // Keep the last known status while the agent is reconnecting.
      } finally {
        if (active) timer = setTimeout(poll, 1000);
      }
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  const agent = live ?? status;

  return (
    <>
      <header className="dash-head">
        <h1>Dashboard</h1>
        <button className="dash-wallet" onClick={() => setShowWallet(true)} aria-haspopup="dialog">
          <GramIcon /><strong>{wallet.data?.balance ?? '—'}</strong> <span>GRAM</span><b className="dash-arrow" />
        </button>
      </header>
      {error && <Alert type="error" message={error} onDismiss={() => setError(null)} />}
      {loading ? (
        <div className="dash-grid">
          {[0, 1, 2, 3].map(i => <div className="dash-panel" key={i}><SkeletonRows rows={4} /></div>)}
        </div>
      ) : !agent || !stats ? (
        <button onClick={config.loadData}>Retry loading dashboard</button>
      ) : (
        <div className="dash-grid">
          <section className="dash-panel dash-agent">
            <AgentSummary status={agent} chat={chats.data?.find(c => c.id === agent.agentActivity?.lastChatId)} onOpen={setSelected} />
            <div className="dash-property dash-first">
              <span>Telegram mode</span>
              <ModeSwitch dashboard />
            </div>
            <div className="dash-property">
              <span>Provider</span>
              <DashboardPicker title="Provider" value={getLocal('agent.provider')}
                options={PROVIDER_OPTIONS} labels={PROVIDER_LABELS} onChange={setProvider} />
            </div>
            <div className="dash-property">
              <span>Model</span>
              <ModelSelect dashboard provider={getLocal('agent.provider')} value={getLocal('agent.model')}
                models={config.modelOptions} onSave={v => saveConfig('agent.model', v)} />
            </div>
          </section>

          <TokenActivity usage={agent.tokenUsage} />

          <DashboardChats chats={chats.data} error={chats.error} reload={chats.reload}
            messageCount={stats.messages} selected={selected} onSelect={setSelected} />

          <section className="dash-panel dash-access">
            <div className="dash-line dash-access-head">
              <h2>Access policy</h2>
              <button className="dash-info" onClick={() => setShowPolicy(true)} aria-label="Access policy details">i</button>
            </div>
            {(['telegram.dm_policy', 'telegram.group_policy'] as const).map(key => {
              const label = key === 'telegram.dm_policy' ? 'Direct messages' : 'Group chats';
              const saving = savingPolicy === key;
              return (
                <div key={key} className="dash-property">
                  <span className="dash-policy-label">
                    {label}
                    {saving && <span className="inline-pending" role="status">Saving…</span>}
                  </span>
                  <Segmented ariaLabel={label} options={POLICIES} value={getLocal(key)}
                    disabled={!!savingPolicy}
                    onChange={async value => {
                      if (value === getLocal(key)) return;
                      setSavingPolicy(key);
                      try { await saveConfig(key, value); }
                      finally { setSavingPolicy(''); }
                    }} />
                </div>
              );
            })}
            <div className="dash-rule" />
            <AllowLists getLocal={getLocal} onSave={async (key, values) => {
              await api.setConfigKey(key, values);
              config.loadData();
            }} />
            {agent.platform === 'linux' && <ExecSettingsPanel getLocal={getLocal} saveConfig={saveConfig} />}
          </section>
        </div>
      )}

      {showWallet && (
        <DashboardDialog title="Wallet" onClose={() => setShowWallet(false)} confirmLabel="View wallet" onConfirm={() => navigate('/wallet')}>
          <p>Total balance</p>
          <strong className="dash-balance">{wallet.data?.balance ?? '—'} GRAM</strong>
          <p>{wallet.error || wallet.data?.address || (wallet.loading ? 'Loading…' : 'No wallet configured')}</p>
        </DashboardDialog>
      )}
      {showPolicy && (
        <DashboardDialog title="Access policy" onClose={() => setShowPolicy(false)}>
          All lets everyone contact the agent. Allow list limits replies to selected users or groups.
          Admins limits replies to administrators. Off disables replies for that type of chat.
        </DashboardDialog>
      )}
      {provider && (
        <DashboardDialog title={'Switch to ' + PROVIDER_LABELS[PROVIDER_OPTIONS.indexOf(provider)] + '?'}
          onClose={() => setProvider('')} confirmLabel="Switch provider" onConfirm={() => {
            setProvider('');
            void config.handleProviderChange(provider);
          }}>
          The next message will use the new provider’s default model.
        </DashboardDialog>
      )}
      {config.pendingProvider && pendingMeta && (
        <DashboardDialog title="Provider credentials" onClose={config.handleProviderCancel} busy={config.pendingValidating}>
          <ProviderSwitchZone pendingMeta={pendingMeta} pendingApiKey={config.pendingApiKey}
            setPendingApiKey={config.setPendingApiKey} pendingValidating={config.pendingValidating}
            pendingError={config.pendingError || error} setPendingError={config.setPendingError}
            onConfirm={config.handleProviderConfirm} onCancel={config.handleProviderCancel} />
        </DashboardDialog>
      )}
    </>
  );
}
