import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { setup } from '../../lib/api';
import { SetupProvider, useSetup } from './SetupContext';
import { WalletStep } from './WalletStep';

vi.mock('../../lib/api', () => ({ setup: {
  getWalletStatus: vi.fn(), generateWallet: vi.fn(), importWallet: vi.fn(), useTelegramWallet: vi.fn(), saveConfig: vi.fn(),
} }));
afterEach(cleanup);

function Wizard() {
  const { data, setData, step, next, saved, error } = useSetup();
  if (saved) return <span>Complete</span>;
  if (error) return <span>{error}</span>;
  if (step === 3 || data.walletAction === 'create-telegram') return <WalletStep />;
  if (step === 5) return <button onClick={() => setData({ ...data, authSessionId: 'session',
    telegramUser: { id: 1, firstName: 'Test', username: 'test', phone: '1234567890' },
  })}>Connect</button>;
  return <button onClick={() => {
    setData({ ...data, riskAccepted: true, provider: 'codex', model: 'gpt-6.1-terra', userId: 1, apiId: 123, apiHash: 'a'.repeat(32) });
    if (data.riskAccepted) next();
  }}>Advance</button>;
}

function start(exists = false) {
  vi.mocked(setup.getWalletStatus).mockResolvedValue({ exists, address: exists ? 'existing' : undefined });
  render(<SetupProvider><Wizard /></SetupProvider>);
  for (let i = 0; i < 4; i++) fireEvent.click(screen.getByText('Advance'));
}

async function connect() {
  start();
  await screen.findByText('Your agent will use the existing one.');
  expect(screen.queryByText('Import recovery phrase')).toBeNull();
  fireEvent.click(screen.getByText('Next: Telegram'));
  fireEvent.click(screen.getByText('Advance'));
  expect(setup.generateWallet).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Connect'));
}

it('uses the connected account wallet without generating a new one', async () => {
  vi.mocked(setup.useTelegramWallet).mockResolvedValue({ exists: true, address: 'existing' });
  await connect();
  await screen.findByText('Complete');
  expect(setup.useTelegramWallet).toHaveBeenCalledWith('session', '');
  expect(setup.generateWallet).not.toHaveBeenCalled();
  expect(setup.importWallet).not.toHaveBeenCalled();
});

it('does not treat a failed lookup as an empty wallet', async () => {
  vi.mocked(setup.useTelegramWallet).mockRejectedValue(new Error('Unavailable'));
  await connect();
  await screen.findByText('Unavailable');
  expect(setup.generateWallet).not.toHaveBeenCalled();
  expect(setup.saveConfig).not.toHaveBeenCalled();
});

it.each([['Telegram', 'tg'], ['Local', 'w5r1']] as const)('creates a %s wallet and requires backup', async (name, version) => {
  vi.mocked(setup.generateWallet).mockResolvedValue({ address: 'test', mnemonic: Array(24).fill('example') });
  if (name === 'Telegram') {
    vi.mocked(setup.useTelegramWallet).mockResolvedValue({ exists: false });
    await connect();
  } else {
    start();
    fireEvent.click(await screen.findByText('Local Wallet'));
  }
  fireEvent.click(await screen.findByText('Create ' + name + ' Wallet'));
  await screen.findByRole('checkbox');
  const next = screen.getByText<HTMLButtonElement>(name === 'Local' ? 'Next: Telegram' : 'Finish Setup');
  expect(setup.generateWallet).toHaveBeenCalledWith(version);
  expect(next.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  expect(next.disabled).toBe(false);
  if (name === 'Telegram') {
    fireEvent.click(next);
    await screen.findByText('Complete');
    expect(setup.useTelegramWallet).toHaveBeenCalledTimes(1);
  }
});

it('keeps 24-word local import available', async () => {
  vi.mocked(setup.importWallet).mockResolvedValue({ address: 'test' });
  start();
  fireEvent.click(await screen.findByText('Local Wallet'));
  fireEvent.click(screen.getByText('Import recovery phrase'));
  const phrase = Array(24).fill('example').join(' ');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: phrase } });
  fireEvent.click(screen.getByText('Import Wallet'));
  await screen.findByText(/Write down these 24 words/);
  expect(setup.importWallet).toHaveBeenCalledWith(phrase, 'w5r1');
});

it('keeps the existing wallet unless explicitly replaced', async () => {
  start(true);
  fireEvent.click(await screen.findByText('Change wallet'));
  fireEvent.click(screen.getByText('Back'));
  expect(screen.getByText('existing')).toBeTruthy();
  expect(setup.generateWallet).not.toHaveBeenCalled();
  expect(setup.importWallet).not.toHaveBeenCalled();
});
