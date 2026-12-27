import { ReactNode } from 'react';
import { Outlet } from 'react-router';

interface ShellProps {
  sidebar: ReactNode;
  children?: ReactNode;
  topRight?: ReactNode;
}

export function Shell({ sidebar, children, topRight }: ShellProps) {
  return (
    <div
      className="container"
      style={{ position: 'relative', alignItems: 'stretch' }}
    >
      {topRight && <div className="shell-topright">{topRight}</div>}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <img src="/logo_dark.png" alt="Teleton" style={{ height: '72px' }} />
        </div>
        {sidebar}
      </aside>

      {/* Main content — offset to account for sidebar + its margins */}
      <main
        className="main"
        style={{ marginLeft: 0 }}
      >
        {children ?? <Outlet />}
      </main>
    </div>
  );
}
