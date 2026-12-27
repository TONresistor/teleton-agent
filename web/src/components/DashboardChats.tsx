import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type ConversationChat } from '../lib/api';
import { prefersReducedMotion, timeAgo } from '../lib/utils';
import { useResource } from '../hooks/useResource';
import { DashboardDialog } from './DashboardDialog';
import { ChatAvatar } from './ChatAvatar';
import { EmptyState } from './EmptyState';
import { SkeletonRows } from './Skeleton';

interface Props {
  chats: ConversationChat[] | null;
  error: string | null;
  reload: () => Promise<void>;
  messageCount: number;
  selected: ConversationChat | null;
  onSelect: (chat: ConversationChat | null) => void;
}

function nameOf(chat: ConversationChat) {
  return chat.title || chat.username || chat.id;
}

function Thread({ chat, back }: { chat: ConversationChat; back: () => void }) {
  const { data, loading, error, reload } = useResource(
    () => api.getConversationMessages(chat.id).then(r => (r.data ?? []).slice().reverse()), [chat.id],
  );
  const bubbles = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (bubbles.current) bubbles.current.scrollTop = bubbles.current.scrollHeight;
  }, [data]);

  return (
    <div className="dash-thread" onKeyDown={e => { if (e.key === 'Escape') back(); }}>
      <div className="dash-line dash-thread-head">
        <button className="dash-round" autoFocus onClick={back} aria-label="Back to recent chats"><b className="dash-arrow left" /></button>
        <h2>{nameOf(chat)}</h2>
        <span>{chat.message_count} messages</span>
      </div>
      <div className="dash-bubbles" ref={bubbles}>
        {loading ? <SkeletonRows rows={3} /> : error ? (
          <EmptyState title={error} action={<button onClick={reload}>Retry</button>} />
        ) : !data?.length ? <EmptyState title="No messages" /> : (
          <>
            <span className="dash-bubble-time">{timeAgo(chat.last_message_at)}</span>
            {data.map(msg => (
              <div key={msg.id} className={'dash-bubble' + (msg.is_from_agent ? ' out' : '')}
                title={new Date(msg.timestamp * 1000).toLocaleString()}>
                {msg.text || '[' + (msg.media_type || 'media') + ']'}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

export function DashboardChats({ chats, error, reload, messageCount, selected, onSelect }: Props) {
  const [all, setAll] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const returning = useRef<{ id: string; from: DOMRect } | null>(null);

  const back = () => {
    const title = panel.current?.querySelector('.dash-thread-head h2');
    if (selected && title) returning.current = { id: selected.id, from: title.getBoundingClientRect() };
    onSelect(null);
  };

  useLayoutEffect(() => {
    const root = panel.current;
    const origin = returning.current;
    if (selected || !root || !origin) return;
    returning.current = null;
    const rows = Array.from(root.querySelectorAll<HTMLButtonElement>('.dash-chat'));
    const match = rows.find(row => row.dataset.chatId === origin.id);
    (match ?? root.querySelector<HTMLButtonElement>('.dash-link'))?.focus({ preventScroll: true });
    const title = match?.querySelector('b');
    if (!title || !title.animate || prefersReducedMotion()) return;

    const to = title.getBoundingClientRect();
    const dx = origin.from.left - to.left;
    const dy = origin.from.top - to.top;
    title.animate([
      { transform: `translate(${dx}px, ${dy}px)`, fontSize: '19px', fontWeight: 630 },
      { transform: 'none', fontSize: '16px', fontWeight: 560 },
    ], { duration: 240, easing: 'cubic-bezier(.42,0,.23,1)' });
    const rest = root.querySelectorAll('.dash-recent-head, .dash-chat-time, .chat-avatar, .dash-chat-copy > *');
    for (const item of rest) {
      if (item !== title) item.animate([{ opacity: 0 }, { opacity: 1 }], { delay: 130, duration: 110, fill: 'backwards' });
    }
  }, [selected]);

  const row = (chat: ConversationChat) => (
    <button className="dash-chat" key={chat.id} data-chat-id={chat.id} onClick={() => { setAll(false); onSelect(chat); }}>
      <ChatAvatar chatId={chat.id} name={nameOf(chat)} />
      <span className="dash-chat-copy">
        <b>{nameOf(chat)}</b>
        <span>{chat.last_message || chat.type + ' · ' + chat.message_count + ' msgs'}</span>
      </span>
      <span className="dash-chat-time">{timeAgo(chat.last_message_at)}</span>
    </button>
  );

  return (
    <section className="dash-panel dash-recent" ref={panel}>
      {selected ? <Thread key={selected.id} chat={selected} back={back} /> : (
        <>
          <div className="dash-line dash-recent-head">
            <h2>Recent chats</h2>
            <span className="dash-msgs">{messageCount.toLocaleString()} messages</span>
            {!!chats?.length && <button className="dash-link" onClick={() => setAll(true)}>View all <b className="dash-arrow" /></button>}
          </div>
          {error ? <EmptyState title={error} action={<button onClick={reload}>Retry</button>} />
            : !chats ? <SkeletonRows rows={4} />
            : !chats.length ? <EmptyState title="No conversations yet" description="Chat activity appears here once the agent starts talking." />
            : <div className="dash-chat-list">{chats.slice(0, 5).map(row)}</div>}
          {all && <DashboardDialog title="Chats" onClose={() => setAll(false)}>
            <div className="dash-chat-list">{chats?.map(row)}</div>
          </DashboardDialog>}
        </>
      )}
    </section>
  );
}
