import { useEffect, useLayoutEffect, useState, useRef, Fragment } from 'react';
import { api, type TaskData, type RecurringTaskData } from '../lib/api';
import { formatDate, formatDateTime, errMsg, prefersReducedMotion } from '../lib/utils';
import { SearchBar } from '../components/SearchBar';
import { PageTitle } from '../components/Layout';
import { PillTabs } from '../components/PillTabs';
import { List, ListRow } from '../components/List';
import { CodeBlock } from '../components/CodeBlock';
import { useResource } from '../hooks/useResource';
import { RefreshButton } from '../components/RefreshButton';
import { Alert } from '../components/Alert';
import { SkeletonRows } from '../components/Skeleton';
import { toast } from '../lib/toast';
import { useConfirm } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';

type TaskStatus = TaskData['status'];
type Task = TaskData;

const STATUS_COLORS: Record<TaskStatus, string> = {
  pending: 'var(--warning)',
  in_progress: 'var(--accent)',
  done: 'var(--green)',
  failed: 'var(--red)',
  cancelled: 'var(--text-secondary)',
};

const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: 'Pending',
  in_progress: 'Running',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const STATUSES: TaskStatus[] = ['pending', 'in_progress', 'done', 'failed', 'cancelled'];

function StatusLabel({ status }: { status: TaskStatus }) {
  const label = useRef<HTMLSpanElement>(null);
  const prior = useRef(status);
  useLayoutEffect(() => {
    if (prior.current === status) return;
    prior.current = status;
    if (prefersReducedMotion()) return;
    const row = label.current?.closest('.task-row');
    const animation = row?.animate?.([
      { backgroundColor: `color-mix(in srgb, ${STATUS_COLORS[status]} 16%, transparent)` },
      { backgroundColor: 'transparent' },
    ], { duration: 280, easing: 'ease' });
    return () => animation?.cancel();
  }, [status]);
  return <span ref={label} style={{ color: STATUS_COLORS[status], fontWeight: 600 }}>{STATUS_LABELS[status]}</span>;
}

function PriorityDots({ priority }: { priority: number }) {
  if (priority === 0) return null;
  const filled = Math.min(priority, 5);
  return (
    <span className="task-prio" title={`Priority ${priority}/10`}>
      {'●'.repeat(filled)}{'○'.repeat(5 - filled)}
    </span>
  );
}

function truncate(s: string | null | undefined, max: number): string {
  if (!s) return '';
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function prettyJson(raw: string): string {
  try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return raw; }
}

function KV({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <span className="task-kv-label">{label}</span>
      <span className="task-kv-value">{children}</span>
    </>
  );
}

function RecurringTaskHistory({ id }: { id: string }) {
  const { data: runs, loading, error, reload } = useResource(
    () => api.recurringTaskRuns(id).then((response) => response.data ?? []),
    [id],
  );

  return (
    <div>
      <div className="task-detail-actions"><strong>History</strong><RefreshButton onRefresh={reload} /></div>
      {error && <Alert type="error" message={error} />}
      {loading ? <SkeletonRows /> : runs?.length === 0 ? <p>No runs yet.</p> : (
        <List>
          {runs?.map((run) => (
            <ListRow key={run.id} title={formatDateTime(run.scheduledFor)}
              subtitle={run.error || run.result || STATUS_LABELS[run.status]}
              trailing={STATUS_LABELS[run.status]} />
          ))}
        </List>
      )}
    </div>
  );
}

export function Tasks() {
  const confirm = useConfirm();
  const [filter, setFilter] = useState<TaskStatus | ''>('');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [recurringOpenId, setRecurringOpenId] = useState<string | null>(null);
  const [changingSchedule, setChangingSchedule] = useState(false);

  const [cleanMenuOpen, setCleanMenuOpen] = useState(false);
  const cleanRef = useRef<HTMLDivElement>(null);

  const { data: tasks, loading, error, reload, setError } = useResource<Task[]>(
    () => api.tasksList().then((r) => r.data ?? []),
    [],
  );
  const recurring = useResource(() => api.recurringTasksList().then((response) => response.data ?? []), []);

  const changeSchedule = async (id: string, status: RecurringTaskData['status']) => {
    if (status === 'cancelled' && !(await confirm({
      message: 'Cancel future runs of this task?', confirmLabel: 'Cancel task',
    }))) return;
    setChangingSchedule(true);
    try {
      await api.changeRecurringTaskStatus(id, status);
      await recurring.reload();
    } catch (error) {
      recurring.setError(errMsg(error));
    } finally {
      setChangingSchedule(false);
    }
  };

  const allTasks = tasks ?? [];

  // Poll only while a task is active (pending/in_progress).
  const hasActiveTask = allTasks.some((t) => t.status === 'pending' || t.status === 'in_progress');
  useEffect(() => {
    if (!hasActiveTask) return;
    const id = setInterval(reload, 5000);
    return () => clearInterval(id);
  }, [hasActiveTask, reload]);

  // Close clean dropdown on outside click.
  useEffect(() => {
    if (!cleanMenuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (cleanRef.current && !cleanRef.current.contains(e.target as Node)) setCleanMenuOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [cleanMenuOpen]);

  const handleClean = async (status: TaskStatus) => {
    setCleanMenuOpen(false);
    const n = counts[status] || 0;
    if (!(await confirm({
      message: `Permanently delete all ${n} ${STATUS_LABELS[status].toLowerCase()} task${n === 1 ? '' : 's'}? This cannot be undone.`,
      destructive: true,
      confirmLabel: `Delete ${n}`,
    }))) return;
    try {
      await api.tasksClean(status);
      reload();
      toast.success('Tasks cleared');
    } catch (err) {
      setError(errMsg(err));
      toast.error(errMsg(err));
    }
  };

  const cancelTask = async (id: string) => {
    if (!(await confirm({ message: 'Cancel this task?', confirmLabel: 'Cancel task' }))) return;
    try {
      await api.tasksCancel(id);
      reload();
      toast.success('Task cancelled');
    } catch (err) {
      setError(errMsg(err));
      toast.error(errMsg(err));
    }
  };

  const deleteTask = async (id: string) => {
    if (!(await confirm({ message: 'Permanently delete this task?', destructive: true, confirmLabel: 'Delete' }))) return;
    try {
      await api.tasksDelete(id);
      reload();
      if (openId === id) setOpenId(null);
      toast.success('Task deleted');
    } catch (err) {
      setError(errMsg(err));
      toast.error(errMsg(err));
    }
  };

  const counts = allTasks.reduce((acc, t) => { acc[t.status] = (acc[t.status] || 0) + 1; return acc; }, {} as Record<string, number>);
  const terminalStatuses = (['done', 'failed', 'cancelled'] as TaskStatus[]).filter((s) => (counts[s] || 0) > 0);

  const statusFiltered = filter ? allTasks.filter((t) => t.status === filter) : allTasks;
  const q = query.trim().toLowerCase();
  const filteredTasks = q
    ? statusFiltered.filter((t) =>
        t.description.toLowerCase().includes(q) ||
        (t.reason ?? '').toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q))
    : statusFiltered;

  const filterOptions = [
    { value: '' as const, label: `All ${allTasks.length}` },
    ...STATUSES.map((s) => ({ value: s, label: `${STATUS_LABELS[s]} ${counts[s] || 0}` })),
  ];

  return (
    <div>
      <div className="header">
        <PageTitle>Tasks</PageTitle>
        <p>Scheduled and queued agent tasks</p>
      </div>

      {error && <Alert type="error" message={error} onDismiss={() => setError(null)} style={{ marginBottom: '14px' }} />}
      {recurring.error && <Alert type="error" message={recurring.error} />}

      {!!recurring.data?.length && (
        <section style={{ marginBottom: '16px' }}>
          <h2>Recurring tasks</h2>
          <List>
            {recurring.data.map((task) => {
              const isOpen = recurringOpenId === task.id;
              const cadence = task.recurrence.frequency === 'daily'
                ? `Daily at ${task.recurrence.time} (${task.recurrence.timezone})`
                : `Every ${task.recurrence.everySeconds % 60 === 0 ? `${task.recurrence.everySeconds / 60} min` : `${task.recurrence.everySeconds} s`}`;
              return (
                <Fragment key={task.id}>
                  <ListRow title={task.description}
                    subtitle={`${cadence} · ${task.nextRunAt ? `Next: ${formatDateTime(task.nextRunAt)}` : task.status}`}
                    disclosure expanded={isOpen} onClick={() => setRecurringOpenId(isOpen ? null : task.id)} />
                  {isOpen && (
                    <div className="ios-sublist task-detail">
                      {task.status !== 'cancelled' && (
                        <div className="task-detail-actions">
                          <button className="btn-ghost btn-sm" disabled={changingSchedule}
                            onClick={() => void changeSchedule(task.id, task.status === 'active' ? 'paused' : 'active')}>
                            {task.status === 'active' ? 'Pause' : 'Resume'}
                          </button>
                          <button className="btn-danger btn-sm" disabled={changingSchedule}
                            onClick={() => void changeSchedule(task.id, 'cancelled')}>Cancel</button>
                        </div>
                      )}
                      <RecurringTaskHistory id={task.id} />
                    </div>
                  )}
                </Fragment>
              );
            })}
          </List>
        </section>
      )}

      {/* Filters */}
      <div style={{ marginBottom: '10px', overflowX: 'auto' }}>
        <PillTabs value={filter} options={filterOptions} onChange={setFilter} ariaLabel="Filter by status" />
      </div>

      {/* Controls */}
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '14px' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <SearchBar value={query} onChange={setQuery} placeholder="Search tasks…" />
        </div>
        {terminalStatuses.length > 0 && (
          <div ref={cleanRef} style={{ position: 'relative' }}>
            <button className="btn-ghost btn-sm" onClick={() => setCleanMenuOpen((v) => !v)}>Clean</button>
            {cleanMenuOpen && (
              <div className="custom-select-menu" style={{ position: 'absolute', top: '100%', right: 0, marginTop: '4px', zIndex: 10, minWidth: '170px' }}>
                {terminalStatuses.map((s) => (
                  <div key={s} className="custom-select-option" onClick={() => handleClean(s)} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="task-dot" style={{ background: STATUS_COLORS[s] }} />
                    {STATUS_LABELS[s]} ({counts[s]})
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <RefreshButton onRefresh={() => Promise.all([reload(), recurring.reload()])} />
      </div>

      {loading && tasks === null ? (
        <SkeletonRows />
      ) : filteredTasks.length === 0 ? (
        <div className="card" style={{ padding: 0 }}>
          <EmptyState
            title={q || filter ? 'No matching tasks' : 'No tasks yet'}
            description={
              q ? 'No tasks match your search.'
                : filter ? `No ${STATUS_LABELS[filter].toLowerCase()} tasks.`
                : 'Scheduled and queued tasks will appear here.'
            }
          />
        </div>
      ) : (
        <List>
          {filteredTasks.map((task) => {
            const isOpen = openId === task.id;
            const active = task.status === 'pending' || task.status === 'in_progress';
            return (
              <Fragment key={task.id}>
                <ListRow
                  className="task-row"
                  leading={<span className={`task-dot${task.status === 'in_progress' ? ' pulse' : ''}`} style={{ background: STATUS_COLORS[task.status] }} />}
                  title={truncate(task.description, 120)}
                  subtitle={
                    <span>
                      <StatusLabel status={task.status} />
                      {' · '}
                      {task.scheduledFor ? `scheduled ${formatDate(task.scheduledFor)}` : `created ${formatDate(task.createdAt)}`}
                      {task.reason ? ` · ${truncate(task.reason, 60)}` : ''}
                    </span>
                  }
                  trailing={<PriorityDots priority={task.priority} />}
                  disclosure
                  expanded={isOpen}
                  onClick={() => setOpenId(isOpen ? null : task.id)}
                />
                {isOpen && (
                  <div className="ios-sublist task-detail">
                    <div className="task-kv">
                      <KV label="ID"><code>{task.id}</code></KV>
                      <KV label="Priority">{task.priority}/10</KV>
                      <KV label="Description">{task.description}</KV>
                      {task.reason && <KV label="Reason">{task.reason}</KV>}
                      <KV label="Created by">{task.createdBy || '—'}</KV>
                      <KV label="Created">{formatDateTime(task.createdAt)}</KV>
                      <KV label="Scheduled">{formatDateTime(task.scheduledFor)}</KV>
                      <KV label="Started">{formatDateTime(task.startedAt)}</KV>
                      <KV label="Completed">{formatDateTime(task.completedAt)}</KV>
                      {task.dependencies.length > 0 && <KV label="Depends on">{task.dependencies.length} task(s)</KV>}
                      {task.dependents.length > 0 && <KV label="Dependents">{task.dependents.length} task(s)</KV>}
                    </div>

                    {task.payload && (
                      <CodeBlock header="Payload" maxHeight={150}>{prettyJson(task.payload)}</CodeBlock>
                    )}
                    {task.result && (
                      <CodeBlock header={<span style={{ color: 'var(--green)' }}>Result</span>} maxHeight={200}>{truncate(task.result, 2000)}</CodeBlock>
                    )}
                    {task.error && (
                      <CodeBlock header={<span style={{ color: 'var(--red)' }}>Error</span>} maxHeight={150}>{task.error}</CodeBlock>
                    )}

                    <div className="task-detail-actions">
                      {active && <button className="btn-ghost btn-sm" onClick={() => cancelTask(task.id)}>Cancel task</button>}
                      <button className="btn-danger btn-sm" onClick={() => deleteTask(task.id)}>Delete</button>
                    </div>
                  </div>
                )}
              </Fragment>
            );
          })}
        </List>
      )}
    </div>
  );
}
