import { useState, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAgentStatus } from '../hooks/useAgentStatus';
import { errMsg } from '../lib/utils';
import { DashboardDialog } from './DashboardDialog';

const API_BASE = '/api';
const MAX_START_RETRIES = 3;
const RETRY_DELAYS = [1000, 2000, 4000];

function jitter(ms: number): number {
  return ms + ms * 0.3 * Math.random();
}

export function AgentControl({ agentName }: { agentName?: string }) {
  const { state, error } = useAgentStatus();
  const [inflight, setInflight] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => {
    abortRef.current?.abort();
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
  }, []);

  const displayState = error && state === 'stopped' ? 'error' : state;
  const clearRetry = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setRetrying(false);
  }, []);

  const doStart = useCallback(async (attempt = 0): Promise<void> => {
    setInflight(true);
    setActionError(null);
    abortRef.current = new AbortController();

    try {
      const res = await fetch(`${API_BASE}/agent/start`, {
        method: 'POST',
        credentials: 'include',
        signal: AbortSignal.timeout(10_000),
      });
      const json = await res.json();

      if (!res.ok && json.error) {
        throw new Error(json.error);
      }
    } catch (err) {
      if (abortRef.current?.signal.aborted) return;
      if (!retryTimerRef.current && attempt < MAX_START_RETRIES) {
        setRetrying(true);
        const delay = jitter(RETRY_DELAYS[attempt] ?? 4000);
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          doStart(attempt + 1);
        }, delay);
        setActionError(errMsg(err));
        setInflight(false);
        return;
      }
      setActionError(errMsg(err));
      setRetrying(false);
    } finally {
      setInflight(false);
      abortRef.current = null;
    }
  }, []);

  const doStop = useCallback(async () => {
    setShowConfirm(false);
    setInflight(true);
    setActionError(null);
    clearRetry();

    try {
      const res = await fetch(`${API_BASE}/agent/stop`, {
        method: 'POST',
        credentials: 'include',
        signal: AbortSignal.timeout(10_000),
      });
      const json = await res.json();

      if (!res.ok && json.error) {
        throw new Error(json.error);
      }
    } catch (err) {
      setActionError(errMsg(err));
    } finally {
      setInflight(false);
    }
  }, [clearRetry]);

  const handleStart = () => {
    clearRetry();
    doStart(0);
  };

  const handleStopClick = () => {
    setShowConfirm(true);
  };

  const showPlay = displayState === 'stopped' || displayState === 'error';
  const showStop = displayState === 'running';

  if (agentName) {
    return (
      <div className="dash-power">
        {(showPlay || showStop) && (
          <button className={showPlay ? 'dash-stop start' : 'dash-stop'} disabled={inflight || retrying}
            onClick={showPlay ? handleStart : handleStopClick}>
            <span aria-hidden="true" />
            {retrying ? 'Retrying…' : showPlay ? (inflight ? 'Starting…' : 'Start agent') : (inflight ? 'Stopping…' : 'Stop agent')}
          </button>
        )}
        {actionError && !retrying && <div className="dash-issue" role="alert">{actionError}</div>}
        {showConfirm && (
          <DashboardDialog title={`Stop ${agentName}?`} onClose={() => setShowConfirm(false)}
            confirmLabel="Stop agent" destructive onConfirm={doStop}>
            Active Telegram sessions will be interrupted.
          </DashboardDialog>
        )}
      </div>
    );
  }

  return (
    <div style={{ padding: 0, marginBottom: 0 }}>
      {/* Action button */}
      {showPlay && !retrying && (
        <button
          onClick={handleStart}
          disabled={inflight}
          style={{
            width: '100%',
            background: 'var(--green-dim)',
            color: 'var(--green)',
            border: '1px solid var(--green-dim)',
            fontSize: '12px',
            padding: '6px 12px',
          }}
        >
          {inflight ? 'Starting...' : 'Start Agent'}
        </button>
      )}

      {showStop && (
        <button
          onClick={handleStopClick}
          disabled={inflight}
          className="btn-danger"
          style={{
            width: '100%',
            fontSize: '12px',
            padding: '6px 12px',
          }}
        >
          {inflight ? 'Stopping...' : 'Stop Agent'}
        </button>
      )}

      {/* Retry indicator */}
      {retrying && (
        <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginTop: '4px' }}>
          Retrying...
        </div>
      )}

      {/* Error message */}
      {actionError && !retrying && (
        <div style={{
          fontSize: '11px',
          color: 'var(--red)',
          marginTop: '4px',
          lineHeight: '1.4',
          wordBreak: 'break-word',
        }}>
          {actionError}
        </div>
      )}

      {/* Stop confirmation dialog — portal to body so it's above the sidebar */}
      {showConfirm && createPortal(
        <div className="modal-overlay" onClick={() => setShowConfirm(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '360px' }}>
            <h2 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '8px' }}>Stop Agent?</h2>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '20px', lineHeight: '1.5' }}>
              Active Telegram sessions will be interrupted.
            </p>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button
                className="btn-ghost"
                onClick={() => setShowConfirm(false)}
                style={{ fontSize: '13px' }}
              >
                Cancel
              </button>
              <button
                className="btn-danger"
                onClick={doStop}
                style={{ fontSize: '13px' }}
              >
                Stop
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

    </div>
  );
}
