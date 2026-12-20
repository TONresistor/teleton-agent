import { useState } from 'react';
import { DashboardDialog } from './DashboardDialog';
import { errMsg } from '../lib/utils';

const LISTS = [
  { key: 'telegram.admin_ids', label: 'Admins', hint: 'People with administrative access.',
    icon: <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1ZM9 12l2 2 4-4" /> },
  { key: 'telegram.allow_from', label: 'Users', hint: 'Users on the direct message allow list.',
    icon: <><circle cx="12" cy="8" r="5" /><path d="M20 21a8 8 0 0 0-16 0" /></> },
  { key: 'telegram.group_allow_from', label: 'Groups', hint: 'Groups on the group chat allow list.',
    icon: <><circle cx="10" cy="8" r="5" /><path d="M18 21a8 8 0 0 0-16 0M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3" /></> },
] as const;

type List = typeof LISTS[number];
interface AllowListsProps {
  getLocal: (key: string) => string;
  onSave: (key: List['key'], values: string[]) => Promise<void>;
}

function parseIds(raw: string): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

export function AllowLists({ getLocal, onSave }: AllowListsProps) {
  const [editing, setEditing] = useState<List | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const group = editing?.key === 'telegram.group_allow_from';
  const placeholder = group ? 'Group ID' : 'User ID';

  const append = () => {
    const value = draft.trim().replace(/^−/, '-');
    if (!(group ? /^-?[1-9]\d*$/ : /^[1-9]\d*$/).test(value) || !Number.isSafeInteger(Number(value))) {
      setError(`Enter a valid ${placeholder.toLowerCase()}.`);
      return;
    }
    if (ids.includes(value)) {
      setError('Already on the list.');
      return;
    }
    return [...ids, value];
  };

  const add = () => {
    const next = append();
    if (!next) return;
    setIds(next);
    setDraft('');
    setError('');
  };

  const save = async () => {
    if (!editing || saving) return;
    const next = draft.trim() ? append() : ids;
    if (!next) return;
    setSaving(true);
    try {
      await onSave(editing.key, next);
      setEditing(null);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <h2>Allow lists</h2>
      <div className="dash-lists">
        {LISTS.map(list => {
          const values = parseIds(getLocal(list.key));
          return (
            <button key={list.key} aria-haspopup="dialog" onClick={() => {
              setEditing(list);
              setIds(values);
              setDraft('');
              setError('');
            }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {list.icon}
              </svg>
              {list.label} <b>{values.length}</b><span className="dash-arrow" />
            </button>
          );
        })}
      </div>
      {editing && (
        <DashboardDialog title={editing.label} onClose={() => setEditing(null)} busy={saving} onConfirm={save} confirmLabel="Save">
          <p>{editing.hint}</p>
          {ids.length === 0 && <p>No entries yet</p>}
          {ids.map(id => (
            <div className="dash-option" key={id}>
              {id}
              <button className="dash-round" aria-label={`Remove ${id}`} disabled={saving}
                onClick={() => { setIds(ids.filter(x => x !== id)); setError(''); }}>×</button>
            </div>
          ))}
          <div className="dash-add">
            <label>
              <span aria-hidden="true">#</span>
              <input autoFocus value={draft} aria-label={placeholder} placeholder={placeholder} disabled={saving}
                onChange={e => { setDraft(e.target.value); setError(''); }}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
            </label>
            <button onClick={add} disabled={saving}>Add</button>
          </div>
          {error && <p role="alert" className="dash-issue">{error}</p>}
        </DashboardDialog>
      )}
    </>
  );
}
