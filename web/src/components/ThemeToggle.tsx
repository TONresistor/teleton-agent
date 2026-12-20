import { useTheme } from '../hooks/useTheme';
import type { ResolvedTheme } from '../lib/theme';

const OPTIONS: { mode: ResolvedTheme; label: string; glyph: string }[] = [
  { mode: 'light', label: 'Light', glyph: '☀' },
  { mode: 'dark', label: 'Dark', glyph: '☾' },
];

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { resolved, setMode } = useTheme();

  return (
    <div className={compact ? 'dash-theme' : 'theme-toggle'} data-active-theme={resolved} role="group" aria-label="Theme">
      {OPTIONS.map((opt) => (
        <button
          key={opt.mode}
          type="button"
          className={compact ? undefined : `theme-toggle-btn${resolved === opt.mode ? ' active' : ''}`}
          aria-pressed={resolved === opt.mode}
          title={opt.label}
          onClick={() => setMode(opt.mode)}
        >
          {compact ? (
            <svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
              {opt.mode === 'dark' ? <path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401" fill="currentColor" /> : (
                <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></>
              )}
            </svg>
          ) : <span aria-hidden="true">{opt.glyph}</span>}
        </button>
      ))}
    </div>
  );
}
