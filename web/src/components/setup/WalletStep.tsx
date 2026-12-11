import { useState, useEffect, useCallback } from 'react';
import { setup, WalletStatus } from '../../lib/api';
import type { StepProps } from '../../pages/Setup';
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

export function WalletStep({ data, onChange }: StepProps) {
  const [walletStatus, setWalletStatus] = useState<WalletStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [selectedWalletType, setWalletType] = useState<'tg' | 'w5r1'>(
    data.walletAction === 'import' ? 'w5r1' : 'tg',
  );
  const supportsTelegramWallet = data.telegramMode === 'user';
  const walletType = supportsTelegramWallet ? selectedWalletType : 'w5r1';
  const [error, setError] = useState('');
  const [mnemonicWords, setMnemonicWords] = useState<string[]>([]);
  const importWords = data.mnemonic.trim().split(/\s+/);
  const validImportLength = importWords.length === 24 ||
    (walletType === 'tg' && importWords.length === 12);

  useEffect(() => {
    let cancelled = false;
    setup.getWalletStatus()
      .then((s) => {
        if (cancelled) return;
        setWalletStatus(s);
        if (s.exists && s.address) {
          onChange((current) => ({ ...current, walletAddress: s.address ?? '', walletAction: 'keep' }));
        }
      })
      .catch((err) => { if (!cancelled) setError(errMsg(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [onChange]);

  const handleAction = async () => {
    setActionLoading(true);
    setError('');
    try {
      if (data.walletAction === 'import') {
        if (!validImportLength) {
          setError(walletType === 'tg' ? 'Use a native Telegram recovery phrase of 12 or 24 words.' : 'Mnemonic must be exactly 24 words.');
          return;
        }
        const result = await setup.importWallet(data.mnemonic.trim(), walletType);
        onChange({ ...data, walletAddress: result.address });
        setMnemonicWords(importWords);
      } else {
        const result = await setup.generateWallet(walletType);
        onChange({ ...data, walletAddress: result.address });
        setMnemonicWords(result.mnemonic);
      }
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) return <Loading text='Checking wallet...' />;

  const showMnemonic = mnemonicWords.length > 0;
  const actionNeeded = data.walletAction !== 'keep' && !showMnemonic;

  return (
    <div className="step-content">
      <h2 className="step-title">TON Wallet</h2>
      <p className="step-description">
        Your agent needs a TON wallet to send and receive crypto. You can create a new one or import an existing wallet.
      </p>

      {error && <div className="alert error">{error}</div>}

      {walletStatus?.exists && walletStatus.address && !showMnemonic && (
        <div className="card">
          <div className="helper-text" style={{ marginTop: 0, marginBottom: '4px' }}>Current wallet</div>
          <div className="mono" style={{ wordBreak: 'break-all' }}>
            {walletStatus.address}
          </div>
        </div>
      )}

      {!showMnemonic && (
        <div className="form-group">
          {(walletStatus?.exists ? ['keep', 'generate', 'import'] : ['generate', 'import']).map((action) => (
            <label key={action} className="label-inline" style={{ marginBottom: '8px' }}>
              <input
                type="radio"
                name="walletAction"
                value={action}
                checked={data.walletAction === action}
                onChange={() => {
                  setWalletType(action === 'import' ? 'w5r1' : 'tg');
                  onChange({ ...data, walletAction: action as 'keep' | 'generate' | 'import', mnemonic: '', mnemonicSaved: false });
                }}
              />
              <span>
                {action === 'keep' && 'Keep existing wallet'}
                {action === 'generate' && 'Generate new wallet'}
                {action === 'import' && 'Import from mnemonic'}
              </span>
            </label>
          ))}
        </div>
      )}

      {supportsTelegramWallet && data.walletAction !== 'keep' && !showMnemonic && (
        <div className="form-group">
          <label htmlFor="wallet-type">Wallet type</label>
          <select id="wallet-type" value={walletType} onChange={(event) => setWalletType(event.target.value as 'tg' | 'w5r1')}>
            <option value="tg">TgWallet (Telegram compatible)</option>
            <option value="w5r1">V5R1</option>
          </select>
        </div>
      )}
      {data.walletAction === 'import' && !showMnemonic && (
        <div className="form-group">
          <label>Recovery Phrase ({walletType === 'tg' ? '12 or 24' : '24'} words)</label>
          <textarea
            value={data.mnemonic}
            onChange={(e) => onChange({ ...data, mnemonic: e.target.value })}
            placeholder="word1 word2 word3 ... word24"
            className="w-full mono"
            style={{ minHeight: '80px' }}
          />
        </div>
      )}

      {walletType === 'tg' && data.walletAction !== 'keep' && (
        <p className="helper-text">
          If the Telegram account already has a wallet, import its native recovery phrase.
          A new TgWallet is linked automatically when the account has no wallet.
        </p>
      )}
      {actionNeeded && data.walletAction !== 'keep' && (
        <button onClick={handleAction} disabled={actionLoading || (data.walletAction === 'import' && !validImportLength)} type="button">
          {actionLoading ? <><span className="spinner sm" /> Working...</> : data.walletAction === 'generate' ? 'Generate Wallet' : 'Import Wallet'}
        </button>
      )}

      {showMnemonic && (
        <>
          {data.walletAddress && (
            <div className="card" style={{ marginBottom: '16px' }}>
              <div style={{ color: 'var(--text-secondary)', marginBottom: '4px' }}>Wallet Address</div>
              <div className="form-row" style={{ alignItems: 'center' }}>
                <span className="mono" style={{ fontWeight: 600, fontSize: '14px', wordBreak: 'break-all', color: 'var(--text-primary)' }}>
                  {data.walletAddress}
                </span>
                <CopyButton text={data.walletAddress} />
              </div>
            </div>
          )}

          <div className="warning-card">
            <strong>WRITE DOWN THESE 24 WORDS</strong>
            <br />
            This is your only way to recover your wallet. Store them securely offline. Never share them.
          </div>

          <ol className="mnemonic-grid">
            {mnemonicWords.map((word, idx) => (
              <li key={idx} className="mnemonic-word">
                <span className="num">{idx + 1}.</span>
                {word}
              </li>
            ))}
          </ol>
          <div className="form-row" style={{ justifyContent: 'flex-end', marginBottom: '8px' }}>
            <CopyButton text={mnemonicWords.join(' ')} />
          </div>

          <div className="form-group" style={{ marginTop: '16px' }}>
            <label className="label-inline" style={{ color: 'var(--text-primary)' }}>
              <input
                type="checkbox"
                checked={data.mnemonicSaved}
                onChange={(e) => onChange({ ...data, mnemonicSaved: e.target.checked })}
              />
              <span style={{ fontWeight: 500 }}>I have saved my recovery phrase</span>
            </label>
          </div>
        </>
      )}
    </div>
  );
}
