import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { toast } from '../lib/toast';

interface Wallet {
  fundAddress: string;
  ownerAddress: string;
  balanceTon: string;
  balanceNano: string;
  funded: boolean;
  recommendedFundingTon: string;
}
interface GocoonStatus {
  installed: boolean;
  version: string | null;
  wallet: Wallet | null;
  runner: boolean;
}
type WEvent = { stage: string; status: string; message: string };

export function useGocoonStatus() {
  const [status, setStatus] = useState<GocoonStatus | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [withdrawRunning, setWithdrawRunning] = useState(false);
  const [events, setEvents] = useState<WEvent[]>([]);
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    try {
      const result = await api.gocoonStatus();
      if (result.success && id === request.current) setStatus(result.data);
    } catch {
      // Retain the last snapshot on transient connectivity failures.
    }
  }, []);

  useEffect(() => {
    void refresh();
    const invalidate = () => { request.current++; };
    return invalidate;
  }, [refresh]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    // Check once on mount to resume a job, then poll serially until completion.
    async function check() {
      try {
        const result = await api.gocoonWithdrawStatus();
        if (!active || !result.success) return;
        const job = result.data;
        setEvents(job.events);
        if (!withdrawRunning) {
          if (job.running) setWithdrawRunning(true);
          return;
        }
        if (job.done) {
          active = false;
          setWithdrawRunning(false);
          setConfirmText('');
          if (job.error) toast.error(job.error);
          else toast.success('Withdraw complete');
          void refresh();
        }
      } catch {
        // Retry the status check only. Never repeat the withdrawal.
      } finally {
        if (active && withdrawRunning) timer = setTimeout(check, 1500);
      }
    }

    if (withdrawRunning) timer = setTimeout(check, 1500);
    else void check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [refresh, withdrawRunning]);

  function trackWithdrawal() {
    setEvents([]);
    setWithdrawRunning(true);
  }

  return { status, refresh, withdrawRunning, events, trackWithdrawal, confirmText, setConfirmText };
}
