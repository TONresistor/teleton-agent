import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  busy?: boolean;
  confirmLabel?: string;
  onConfirm?: () => void;
  destructive?: boolean;
}

export function DashboardDialog({ title, onClose, children, busy, confirmLabel, onConfirm, destructive }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className="dash-dialog" aria-labelledby={titleId}
      onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
      onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="dash-box">
        <div className="dash-line">
          <h2 id={titleId}>{title}</h2>
          <button className="dash-round" aria-label="Close" disabled={busy} onClick={onClose}>×</button>
        </div>
        <div className="dash-body">{children}</div>
        {onConfirm && (
          <div className="dash-actions">
            <button disabled={busy} onClick={onClose}>Cancel</button>
            <button disabled={busy} className={destructive ? 'dash-danger' : 'dash-primary'} onClick={onConfirm}>
              {busy ? 'Please wait…' : confirmLabel}
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}

interface PickerProps {
  title: string;
  value: string;
  options: string[];
  labels: string[];
  onChange: (value: string) => void;
  disabled?: boolean;
}

export function DashboardPicker({ title, value, options, labels, onChange, disabled }: PickerProps) {
  const [open, setOpen] = useState(false);
  const label = labels[options.indexOf(value)] ?? value;
  return (
    <>
      <button className="dash-select" aria-label={`${title}: ${label}`} aria-haspopup="dialog"
        disabled={disabled || !options.length} onClick={() => setOpen(true)}>
        <span>{label || '—'}</span><b className="dash-arrow down" />
      </button>
      {open && (
        <DashboardDialog title={title} onClose={() => setOpen(false)}>
          {options.map((option, i) => (
            <button key={option} className="dash-option" aria-pressed={option === value}
              onClick={() => { setOpen(false); if (option !== value) onChange(option); }}>
              {labels[i]}
            </button>
          ))}
        </DashboardDialog>
      )}
    </>
  );
}
