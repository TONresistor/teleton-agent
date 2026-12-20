import { useState, useEffect, useCallback } from 'react';
import { setup, WalletStatus } from '../../lib/api';
import { useSetup } from './SetupContext';
import { WalletIcon } from '../WalletIcon';
import { errMsg } from '../../lib/utils';
import { Loading } from '../Loading';

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [text]);
  return (
    <button type="button" className="btn-ghost btn-sm" onClick={handleCopy} style={{ marginLeft: '8px' }}>
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

export function WalletStep() {
  const { data, setData, prev, next, canAdvance, handleSave, loading, error } = useSetup();
  const userMode = data.telegramMode === 'user';
  const afterLogin = userMode && data.walletAction === 'create-telegram';
  const [status, setStatus] = useState<WalletStatus | null>(afterLogin ? { exists: false } : null);
  const [busy, setBusy] = useState(false);
  const [walletError, setWalletError] = useState('');
  const [phrase, setPhrase] = useState('');
  const [words, setWords] = useState<string[]>([]);
  const telegram = data.walletAction === 'telegram';
  const importing = data.walletAction === 'import';
  const keeping = data.walletAction === 'keep';
  const backingUp = words.length > 0;
  const count = phrase.trim().split(/\s+/).length;
  const valid = count === 24;

  useEffect(() => {
    if (afterLogin) return;
    let cancelled = false;
    setup.getWalletStatus().then((result) => {
      if (cancelled) return;
      setStatus(result);
      setData((current) => ({
        ...current,
        walletAddress: result.address ?? '',
        walletAction: result.exists && result.address ? 'keep' : userMode ? 'telegram' : 'generate',
        mnemonicSaved: false,
      }));
    }).catch((err) => { if (!cancelled) setWalletError(errMsg(err)); });
    return () => { cancelled = true; };
  }, [setData, afterLogin, userMode]);

  function select(action: 'keep' | 'generate' | 'import' | 'telegram') {
    setWalletError('');
    setPhrase('');
    setData({ ...data, walletAction: action, mnemonicSaved: false,
      walletAddress: action === 'keep' || action === 'telegram' ? status?.address ?? '' : '' });
  }

  function back() {
    if (afterLogin) {
      select('telegram');
      prev();
    } else if (importing && !backingUp) select('generate');
    else if (status?.exists && !keeping && !backingUp) select('keep');
    else prev();
  }

  async function createOrImport() {
    if (busy || (importing && !valid)) return;
    setBusy(true);
    setWalletError('');
    try {
      const result = importing
        ? { ...await setup.importWallet(phrase.trim(), 'w5r1'), mnemonic: phrase.trim().split(/\s+/) }
        : await setup.generateWallet(afterLogin ? 'tg' : 'w5r1');
      setWords(result.mnemonic);
      setPhrase('');
      setData({ ...data, walletAddress: result.address, mnemonicSaved: false });
    } catch (err) {
      setWalletError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  if (!status && !walletError) return <Loading text="Checking wallet..." />;

  return (
    <div className="step-content">
      <h2 className="step-title">{backingUp ? 'Back up your wallet' : 'TON Wallet'}</h2>
      {status && (backingUp || keeping) && (
        <>
          <div className="card">
            <div className="helper-text">{keeping ? 'Current wallet' : 'Wallet address'}</div>
            <div className="form-row" style={{ alignItems: 'center' }}>
              <span className="mono" style={{ wordBreak: 'break-all' }}>{data.walletAddress}</span>
              <CopyButton text={data.walletAddress} />
            </div>
          </div>
          {keeping && (
            <div className="wallet-hint">
              Your agent will keep using this wallet.
              <button type="button" disabled={loading} onClick={() => select(userMode ? 'telegram' : 'generate')}>Change wallet</button>
            </div>
          )}
        </>
      )}
      {status && !keeping && !backingUp && (
        <>
          <p className="step-description">
            {afterLogin ? 'This Telegram account has no wallet yet. Create one to link it to your account.' : userMode ? 'Choose how your agent will send and receive TON.' : 'Your bot will use a local TON wallet on this device.'}
          </p>
          {status.exists && <div className="warning-card">Changing wallets will replace your current wallet in Teleton. Save its recovery phrase first.</div>}
          {userMode && !afterLogin && (
            <div className="wallet-options">
              <button type="button" disabled={busy} aria-pressed={telegram} onClick={() => select('telegram')}>
                <span className="wallet-icon-row">
                  <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
                    <circle cx="16" cy="16" r="16" fill="#269fdf"/>
                    <path fill="white" d="M6.6 15.4 23.3 9c1.2-.5 1.8.1 1.5 1.6l-2.7 12.5c-.2 1.1-.9 1.4-1.9.7L13.9 19c-.8-.6-.6-1.1.1-1.7l6.3-5.3c.4-.4.1-.6-.4-.3l-8.3 5.2c-.6.4-1.1.4-1.8.2l-3.2-1c-.6-.2-.6-.5 0-.7Z"/>
                  </svg>
                  <span>Recommended</span>
                </span>
                <strong>Telegram Wallet</strong>
                <small>Use the wallet linked to your Telegram account or create one after signing in.</small>
              </button>
              <button type="button" disabled={busy} aria-pressed={!telegram} onClick={() => select('generate')}>
                <span className="wallet-icon-row"><WalletIcon /></span>
                <strong>Local Wallet</strong>
                <small>Create a separate wallet for your agent on this device, independent of Telegram.</small>
              </button>
            </div>
          )}
          {telegram ? (
            <div className="wallet-hint">
              Already have a wallet on this Telegram account?
              <strong>Your agent will use the existing one.</strong>
            </div>
          ) : importing ? (
            <div className="form-group">
              <label htmlFor="wallet-phrase">Recovery phrase (24 words)</label>
              <textarea id="wallet-phrase" value={phrase} disabled={busy} spellCheck={false} autoComplete="off"
                onChange={(e) => setPhrase(e.target.value)} className="w-full mono" rows={3} />
            </div>
          ) : !afterLogin && (
            <div className="wallet-hint">
              Already have a local TON wallet?
              <button type="button" disabled={busy} onClick={() => select('import')}>Import recovery phrase</button>
            </div>
          )}
        </>
      )}
      {backingUp && (
        <>
          <div className="warning-card">Write down these {words.length} words in order. Store them securely offline and never share them.</div>
          <ol className="mnemonic-grid">
            {words.map((word, i) => <li key={i} className="mnemonic-word"><span className="num">{i + 1}.</span>{word}</li>)}
          </ol>
          <div className="form-row" style={{ justifyContent: 'flex-end' }}><CopyButton text={words.join(' ')} /></div>
          <label className="label-inline">
            <input type="checkbox" checked={data.mnemonicSaved} disabled={loading}
              onChange={(e) => setData({ ...data, mnemonicSaved: e.target.checked })} />
            I have saved my recovery phrase
          </label>
        </>
      )}
      {(walletError || error) && <div className="alert error">{walletError || error}</div>}
      <div className="setup-nav" style={{ justifyContent: 'space-between' }}>
        <button type="button" className="btn-ghost" onClick={back} disabled={busy || loading || (backingUp && !data.mnemonicSaved)}>Back</button>
        {status && (telegram || keeping || backingUp ? (
          <button type="button" onClick={userMode && !afterLogin ? next : handleSave} disabled={!canAdvance || loading}>
            {userMode && !afterLogin ? 'Next: Telegram' : loading ? 'Saving...' : 'Finish Setup'}
          </button>
        ) : (
          <button type="button" onClick={createOrImport} disabled={busy || (importing && !valid)}>
            {busy ? 'Working...' : importing ? 'Import Wallet' : afterLogin ? 'Create Telegram Wallet' : 'Create Local Wallet'}
          </button>
        ))}
      </div>
    </div>
  );
}
