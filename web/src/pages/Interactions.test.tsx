import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../components/ConfirmDialog';
import { ListRow } from '../components/List';
import { Hooks } from './Hooks';
import { Soul } from './Soul';
import { Tasks } from './Tasks';

const { tasksList, updateBlocklist } = vi.hoisted(() => ({
  tasksList: vi.fn(),
  updateBlocklist: vi.fn(),
}));
vi.mock('../lib/api', () => ({ api: {
  getSoulFile: async () => ({ data: { content: 'Original' } }),
  getBlocklist: async () => ({ data: { enabled: true, keywords: [], message: '' } }),
  getTriggers: async () => ({ data: [] }),
  recurringTasksList: async () => ({ data: [] }),
  tasksList,
  updateBlocklist,
} }));
vi.mock('../components/Layout', () => ({ PageTitle: () => null }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('keeps the draft on cancelled navigation and discards only on confirmation', async () => {
  const router = createMemoryRouter([
    { path: '/', element: <div>Home</div> },
    { path: '/soul', element: <Soul /> },
  ], { initialEntries: ['/', '/soul'] });
  const page = render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>);
  const editor = await page.findByDisplayValue('Original');
  fireEvent.change(editor, { target: { value: 'Draft' } });
  await act(() => router.navigate('/'));
  await act(async () => { fireEvent.click(page.getByText('Cancel')); });
  expect(page.getByDisplayValue('Draft')).toBe(editor);
  await act(() => router.navigate(-1));
  await act(async () => { fireEvent.click(page.getByText('Discard')); });
  await page.findByText('Home');
});

it('flushes the latest pending blocklist exactly once when leaving before the debounce', async () => {
  const page = render(<Hooks />);
  const field = await page.findByPlaceholderText('Add a keyword…');
  vi.useFakeTimers();
  fireEvent.change(field, { target: { value: 'sample' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  fireEvent.change(page.getByPlaceholderText('Message sent when a message is blocked…'), { target: { value: 'Blocked' } });
  expect(updateBlocklist).not.toHaveBeenCalled();
  page.unmount();
  await vi.advanceTimersByTimeAsync(0);
  expect(updateBlocklist).toHaveBeenCalledWith({ enabled: true, keywords: ['sample'], message: 'Blocked' }, true);
  await vi.advanceTimersByTimeAsync(500);
  expect(updateBlocklist).toHaveBeenCalledTimes(1);
});

it('expands from the chevron while keeping trailing actions independent', () => {
  const open = vi.fn();
  const page = render(<ListRow title="Notes" disclosure expanded={false} onClick={open}
    trailing={<button>Rename</button>} />);
  fireEvent.click(page.getByText('Rename'));
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(page.container.querySelector('.ios-row-chevron svg')!);
  expect(open).toHaveBeenCalledTimes(1);
});

it('keeps the focused task mounted during and after an active poll', async () => {
  const task = { id: 'daily', status: 'pending', description: 'Daily digest', priority: 1 };
  let finish!: (result: unknown) => void;
  tasksList.mockResolvedValueOnce({ data: [task] })
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  vi.useFakeTimers();
  const page = render(<Tasks />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  const row = page.getByRole('button', { name: /Daily digest/ });
  row.focus();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(tasksList).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(row);
  await act(async () => finish({ data: [{ ...task, status: 'done' }] }));
  expect(row.textContent).toContain('Done');
  expect(document.activeElement).toBe(row);
});
