import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Conversations } from './Conversations';

const fetchMessages = vi.hoisted(() => vi.fn());
vi.mock('../lib/api', () => ({ api: {
  getConversations: async () => ({ data: ['Alice', 'Bob'].map(id => ({ id, title: id, type: 'dm' })) }),
  getConversationMessages: fetchMessages,
} }));
vi.mock('../components/Layout', () => ({ PageTitle: () => null }));
vi.mock('../components/ChatAvatar', () => ({ ChatAvatar: () => null }));

afterEach(cleanup);

it('keeps the selected conversation when an earlier request finishes last', async () => {
  let finishFirst!: (value: unknown) => void;
  fetchMessages.mockReturnValueOnce(new Promise(resolve => { finishFirst = resolve; }))
    .mockResolvedValueOnce({ data: [{ id: '2', text: 'Second reply', timestamp: 1 }] });
  const page = render(<Conversations />);
  fireEvent.click(await page.findByText('Alice'));
  fireEvent.click(page.getByText('Bob'));
  await page.findByText('Second reply');
  await act(async () => finishFirst({ data: [{ id: '1', text: 'First reply', timestamp: 1 }] }));
  expect(page.queryByText('First reply')).toBeNull();
  expect(page.getByText('Second reply')).toBeTruthy();
});
