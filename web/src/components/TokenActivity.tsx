import { useEffect, useState } from 'react';
import { api, type StatusData, type TokenActivityBucket, type TokenActivityPeriod } from '../lib/api';

const PERIODS = {
  day: { label: 'Day', description: 'today', count: 24 },
  week: { label: 'Week', description: 'this week', count: 168 },
  month: { label: '30 days', description: 'in 30 days', count: 30 },
};
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOURS = ['00', '04', '08', '12', '16', '20', '23'];
const DAYS = ['29 days ago', '21d', '14d', '7d', 'Today'];

function level(ratio: number) {
  if (ratio === 0) return 0;
  if (ratio < 0.26) return 1;
  if (ratio < 0.46) return 2;
  return ratio < 0.7 ? 3 : 4;
}

export function TokenActivity({ usage }: { usage: StatusData['tokenUsage'] }) {
  const [period, setPeriod] = useState<TokenActivityPeriod>('week');
  const [buckets, setBuckets] = useState<TokenActivityBucket[] | null>(null);
  const [error, setError] = useState(false);
  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [focus, setFocus] = useState(0);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      api.getTokenActivity(period)
        .then(result => {
          if (active) { setBuckets(result.data ?? []); setError(false); }
        })
        .catch(() => { if (active) setError(true); });
    };
    refresh();
    const timer = setInterval(refresh, 60_000);
    return () => { active = false; clearInterval(timer); };
  }, [period]);

  const weekly = period === 'week';
  const cells = buckets ?? Array.from({ length: PERIODS[period].count }, () => ({ label: '', tokens: 0 }));
  const max = Math.max(1, ...cells.map(bucket => bucket.tokens));
  const total = cells.reduce((sum, bucket) => sum + bucket.tokens, 0);
  const selected = hovered ?? pinned;
  const describe = (i: number) => {
    const { label, tokens } = cells[i];
    const time = weekly ? WEEKDAYS[Math.floor(i / 24)] + ' ' + label.slice(-5) : period === 'day' ? label.slice(-5) : label;
    return time + ' · ' + tokens.toLocaleString('en-US') + ' tokens';
  };
  const directions: Record<string, number> = {
    ArrowLeft: -1, ArrowRight: 1, ArrowUp: weekly ? -24 : -1, ArrowDown: weekly ? 24 : 1,
  };

  return (
    <section className="dash-panel dash-usage">
      <div className="dash-line">
        <h2>Token usage</h2>
        <div className="dash-seg" role="group" aria-label="Token activity period">
          {(Object.keys(PERIODS) as TokenActivityPeriod[]).map(value => (
            <button key={value} aria-pressed={period === value} onClick={() => {
              if (period === value) return;
              setPeriod(value);
              setBuckets(null);
              setError(false);
              setPinned(null);
              setHovered(null);
              setFocus(0);
            }}>
              {PERIODS[value].label}
            </button>
          ))}
        </div>
      </div>
      <div className="dash-count">
        <strong>{buckets ? total.toLocaleString('en-US') : '—'}</strong>
        <span>{error ? 'Activity unavailable' : buckets ? 'tokens ' + PERIODS[period].description : 'Loading activity…'}</span>
      </div>
      <div className="dash-chart" role="group" aria-label="Token activity">
        {weekly && <div className="dash-weekdays">{WEEKDAYS.map(day => <span key={day}>{day}</span>)}</div>}
        <div className={weekly ? 'dash-squares' : 'dash-bars'} data-ready={!!buckets}>
          {cells.map(({ tokens }, i) => (
            <button key={i} disabled={!buckets} aria-label={describe(i)} aria-pressed={pinned === i}
              className={'level-' + level(tokens / max)}
              style={weekly ? undefined : { height: Math.max(2, 100 * tokens / max) + '%' }}
              tabIndex={i === focus ? 0 : -1}
              onMouseEnter={() => setHovered(i)} onMouseLeave={() => setHovered(null)}
              onFocus={() => { setFocus(i); setHovered(i); }} onBlur={() => setHovered(null)}
              onClick={() => setPinned(pinned === i ? null : i)}
              onKeyDown={e => {
                if (e.key === 'Escape') { setPinned(null); setHovered(null); return; }
                const delta = directions[e.key];
                if (!delta) return;
                e.preventDefault();
                const next = e.currentTarget.parentElement?.children[i + delta];
                if (next instanceof HTMLButtonElement) next.focus({ preventScroll: true });
              }}
            />
          ))}
        </div>
        <div className="dash-axis">{(period === 'month' ? DAYS : HOURS).map(x => <span key={x}>{x}</span>)}</div>
      </div>
      <div className="dash-totals">
        <div className="dash-detail" aria-live="polite">
          {selected !== null && cells[selected] ? describe(selected) : (
            <>Total <b>{usage.totalTokens.toLocaleString('en-US')}</b> tokens <span>·</span>{' '}
              {usage.costIncomplete ? 'Cost incomplete' : <><b>${usage.totalCost.toFixed(3)}</b> spent</>}</>
          )}
        </div>
        <div className="dash-scale" aria-hidden="true">
          <span>Low</span>{[0, 1, 2, 3, 4].map(n => <i key={n} className={'level-' + n} />)}<span>High</span>
        </div>
      </div>
    </section>
  );
}
