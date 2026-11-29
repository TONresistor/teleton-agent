import { GocoonPanel } from '../components/GocoonPanel';
import { PageTitle } from '../components/Layout';

export function Gocoon() {
  return (
    <div>
      <div className="header">
        <PageTitle>Gocoon</PageTitle>
        <p>Decentralized LLM on TON. Install, fund, top up, and withdraw.</p>
      </div>
      <GocoonPanel />
    </div>
  );
}
