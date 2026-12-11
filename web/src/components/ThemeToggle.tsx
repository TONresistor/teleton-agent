import { useTheme } from '../hooks/useTheme';
import type { ResolvedTheme } from '../lib/theme';

const OPTIONS: { mode: ResolvedTheme; label: string; glyph: string }[] = [
  { mode: 'light', label: 'Light', glyph: '☀' },
  { mode: 'dark', label: 'Dark', glyph: '☾' },
];

export function ThemeToggle() {
  const { resolved, setMode } = useTheme();

  return (
    <div className="theme-toggle" data-active-theme={resolved} role="group" aria-label="Theme">
      {OPTIONS.map((opt) => (
        <button
          key={opt.mode}
          type="button"
          className={`theme-toggle-btn${resolved === opt.mode ? ' active' : ''}`}
          aria-pressed={resolved === opt.mode}
          title={opt.label}
          onClick={() => setMode(opt.mode)}
        >
          <span aria-hidden="true">{opt.glyph}</span>
        </button>
      ))}
    </div>
  );
}
