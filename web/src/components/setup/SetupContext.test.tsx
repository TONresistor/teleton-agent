import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { setup } from '../../lib/api';
import { SetupProvider, useSetup } from './SetupContext';

vi.mock('../../lib/api', () => ({ setup: { saveConfig: vi.fn(), launch: vi.fn(), pollHealth: vi.fn() } }));
afterEach(cleanup);

function reachConnect(authMode: 'qr' | 'phone', phone = '') {
  const { result } = renderHook(useSetup, { wrapper: SetupProvider });
  act(() => result.current.setData((data) => ({
    ...data, riskAccepted: true, provider: 'codex', model: 'gpt-6.3-astra',
    userId: 1, walletAction: 'keep', apiId: 123, apiHash: 'a'.repeat(32), authMode, phone,
  })));
  for (let i = 0; i < 5; i++) act(() => result.current.next());
  expect(result.current.step).toBe(5);
  expect(setup.saveConfig).not.toHaveBeenCalled();
  return result;
}

const account = { id: 1, firstName: 'Test', username: 'test' };

it.each([
  ['qr', '', '1234567890'],
  ['qr', '', '+1234567890'],
  ['phone', '+1234567890', undefined],
] as const)('saves once after %s authorization with %s / %s', async (mode, input, phone) => {
  const result = reachConnect(mode, input);
  await act(async () => result.current.setData((data) => ({
    ...data, telegramUser: { ...account, phone },
  })));
  expect(setup.saveConfig).toHaveBeenCalledTimes(1);
  expect(vi.mocked(setup.saveConfig).mock.calls[0][0].telegram.phone).toBe('+1234567890');
  expect(result.current.saved).toBe(true);
});

it('waits for manual input when Telegram omits the QR account phone', async () => {
  const result = reachConnect('qr');
  act(() => result.current.setData((data) => ({ ...data, telegramUser: account })));
  expect(result.current.canAdvance).toBe(false);
  act(() => result.current.setData((data) => ({ ...data, phone: '+1234567890' })));
  expect(result.current.canAdvance).toBe(true);
  expect(setup.saveConfig).not.toHaveBeenCalled();
  await act(() => result.current.handleSave());
  expect(vi.mocked(setup.saveConfig).mock.calls[0][0].telegram.phone).toBe('+1234567890');
});

it.each(['off', 'yolo'] as const)('sends the selected coding agent mode %s', async (execMode) => {
  const { result } = renderHook(useSetup, { wrapper: SetupProvider });
  act(() => result.current.setData(data => ({ ...data, execMode })));
  await act(() => result.current.handleSave());
  expect(vi.mocked(setup.saveConfig).mock.calls[0][0].capabilities.exec.mode).toBe(execMode);
});

it('retries the dashboard connection without launching a second agent', async () => {
  const { result } = renderHook(useSetup, { wrapper: SetupProvider });
  vi.mocked(setup.launch).mockResolvedValue({ token: 'test' });
  vi.mocked(setup.pollHealth).mockRejectedValue(new Error('Still starting'));
  await act(() => result.current.handleLaunch());
  expect(result.current.launchError).toBe('Still starting');
  expect(result.current.launching).toBe(false);
  await act(() => result.current.handleLaunch());
  expect(setup.launch).toHaveBeenCalledTimes(1);
  expect(setup.pollHealth).toHaveBeenCalledTimes(2);
});
