import { useState } from 'react';
import { DashboardDialog, DashboardPicker } from './DashboardDialog';

interface ExecSettingsPanelProps {
  getLocal: (key: string) => string;
  saveConfig: (key: string, value: string) => Promise<void>;
}

export function ExecSettingsPanel({ getLocal, saveConfig }: ExecSettingsPanelProps) {
  const [dialog, setDialog] = useState<'info' | 'confirm' | null>(null);
  const enabled = getLocal('capabilities.exec.mode') === 'yolo';
  const action = enabled ? 'Disable' : 'Enable';
  const apply = () => {
    setDialog(null);
    void saveConfig('capabilities.exec.mode', enabled ? 'off' : 'yolo');
  };

  return (
    <>
      <div className="dash-rule" />
      <div className="dash-line dash-coding">
        <h2>Coding agent</h2>
        <button className="dash-info" onClick={() => setDialog('info')} aria-label="About Coding agent">i</button>
        <DashboardPicker
          title="Coding access"
          value={getLocal('capabilities.exec.scope') || 'admin-only'}
          options={['admin-only', 'allowlist', 'all']}
          labels={['Admins only', 'Allow list', 'Everyone']}
          onChange={v => saveConfig('capabilities.exec.scope', v)}
        />
        <button className="dash-switch" role="switch" aria-checked={enabled}
          aria-label="Coding agent" onClick={() => setDialog('confirm')}><span /></button>
      </div>
      {dialog && (
        <DashboardDialog title={dialog === 'info' ? 'Coding agent' : `${action} coding agent?`}
          onClose={() => setDialog(null)} confirmLabel={action} onConfirm={dialog === 'confirm' ? apply : undefined}>
          {dialog === 'info' ? 'Allows the agent to run commands on the host. Changes require a restart.'
            : enabled ? 'The agent will lose command access after restart.'
            : 'The agent will be able to run commands on the host after restart.'}
        </DashboardDialog>
      )}
    </>
  );
}
